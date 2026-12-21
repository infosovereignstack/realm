import { app, BrowserWindow, WebContents } from 'electron';
import log from 'electron-log';
import { track } from '@amplitude/analytics-browser';

import { ConduitState } from 'os/services/api';

import {
  getReleaseChannelFromSettings,
  saveReleaseChannelInSettings,
} from './lib/settings';
import { getCookie, setSessionCookie } from './lib/shipHelpers';
import { RealmUpdateTypes } from './realm.types';
import AbstractService, { ServiceOptions } from './services/abstract.service';
import { APIConnection } from './services/api';
import { AuthService, LastWindowMetadata } from './services/auth/auth.service';
import OnboardingService from './services/auth/onboarding.service';
import { MigrationService } from './services/migration/migration.service';
import { FileUploadParams, ShipService } from './services/ship/ship.service';

const isLoginRedirect = (url: string) => url.includes('/~/login?redirect=');

export class RealmService extends AbstractService<RealmUpdateTypes> {
  public services?: {
    auth: AuthService;
    onboarding: OnboardingService;
    migration: MigrationService;
    ship?: ShipService;
  };

  constructor(options?: ServiceOptions) {
    super('realmService', options);
    if (options?.preload) return;
    this.services = {
      auth: new AuthService(),
      onboarding: new OnboardingService(),
      migration: new MigrationService(),
    };

    this.onWebViewAttached = this.onWebViewAttached.bind(this);
    this.onWillRedirect = this.onWillRedirect.bind(this);

    // this will catch a redirect when the window is first being launched
    app.on('web-contents-created', async (_e, webContents: WebContents) => {
      webContents.on('will-redirect', (e, url: string) => {
        // Only the ship's login redirect (an expired cookie) is ours to
        // handle; cancelling every redirect left Glurff, urSketch (which
        // redirects to /play) and plain http->https links blank.
        if (!isLoginRedirect(url)) return;
        e.preventDefault();
        this.onWillRedirect(url, webContents);
      });
    });

    const windows = BrowserWindow.getAllWindows();
    windows.forEach(({ webContents }) => {
      webContents.on('did-attach-webview', (event, webviewWebContents) => {
        log.info("realm.service.ts: 'did-attach-webview' event fired");
        this.onWebViewAttached(event, webviewWebContents);
      });
      // this will catch redirects that occur in the spawned window content
      webContents.on('will-redirect', (e, url: string) => {
        if (!isLoginRedirect(url)) return;
        e.preventDefault();
        this.onWillRedirect(url, webContents);
      });
    });
  }

  public setLastWindowBounds(bounds: Electron.Rectangle) {
    this.services?.auth.setLastWindowBounds(bounds);
  }

  public setLastDisplay(display: Electron.Display) {
    this.services?.auth.setLastDisplay(display);
  }

  public setLastFullscreenStatus(isFullscreen: boolean) {
    this.services?.auth.setLastFullscreenStatus(isFullscreen);
  }

  public getLastWindowMetadata(): LastWindowMetadata {
    return this.services?.auth.getLastWindowMetadata();
  }

  /**
   * ------------------------------
   * boot
   * ------------------------------
   * Boot the realm service. Eventually this will start a background process
   * that will handle all realm related tasks per window.
   *
   * @returns void
   */
  public async boot() {
    const session = await this._hydrateSessionIfExists();
    this.services?.ship?.init(this.services?.auth);

    this.sendUpdate({
      type: 'booted',
      payload: {
        accounts: this.services?.auth.getAccounts() || undefined,
        session: session
          ? {
              serverId: session.patp,
              serverUrl: session.url,
              cookie: session.cookie || '',
            }
          : undefined,
        seenSplash: this.services?.auth.hasSeenSplash() || false,
      },
    });
  }

  /**
   * ------------------------------
   * login
   * ------------------------------
   * Login to a ship, unlock the db, and start the ship service.
   *
   * @param patp
   * @param password
   * @returns
   */
  /**
   * Accounts made since the account page was removed have no password.
   * Log those in without asking; return false for any that have one.
   */
  async loginWithoutPassword(patp: string): Promise<boolean> {
    const account = this.services?.auth.getAccount(patp);
    if (!account?.passwordHash) return false;
    if (!this.services?.auth._verifyPassword('', account.passwordHash)) {
      return false;
    }
    return this.login(patp, '');
  }

  // Logins run one at a time, and one that a newer login replaced stops at
  // its next step. The login screen logs in to the last account as soon as
  // it opens; picking another account then started a second login, and the
  // two shared one ship service and connection, so neither account worked.
  private loginQueue: Promise<unknown> = Promise.resolve();
  private loginGeneration = 0;

  async login(patp: string, password: string): Promise<boolean> {
    const generation = ++this.loginGeneration;
    const run = this.loginQueue.then(() =>
      this._login(patp, password, generation)
    );
    this.loginQueue = run.catch(() => undefined);
    return run;
  }

  private async _login(
    patp: string,
    password: string,
    generation: number
  ): Promise<boolean> {
    const superseded = () => {
      if (generation === this.loginGeneration) return false;
      log.info('realm.service.ts:', `login to ${patp} replaced by a newer one`);
      return true;
    };
    if (!this.services || superseded()) {
      return false;
    }

    // this.services.ship?.decryptDb(password);

    const account = this.services.auth.getAccount(patp);
    if (!account) {
      log.info('realm.service.ts:', `No account found for ${patp}`);
      return false;
    }
    const isAuthenticated = this.services.auth._verifyPassword(
      password,
      account.passwordHash
    );

    if (!isAuthenticated) {
      log.warn(`${patp} failed to authenticate`);
      this.sendUpdate({
        type: 'auth-failed',
        payload: 'password',
      });
      return false;
    }
    if (isAuthenticated) {
      track('login', { patp });
      log.info('realm.service.ts:', `${patp} authenticated`);
      const encryptionkey = await this.services.auth.deriveDbKey(password);
      if (superseded()) return false;
      if (this.services.ship) this.services.ship.cleanup();
      this.services.ship = new ShipService(patp, password, encryptionkey);
      await this.services.ship.construct();

      const credentials = this.services.ship?.credentials;
      if (!credentials) {
        log.error('realm.service.ts:', 'No credentials found');
        return false;
      }

      const cookie = await getCookie({
        serverUrl: credentials.url,
        serverCode: credentials.code,
      });
      if (!cookie) {
        log.error('realm.service.ts:', 'Fetching cookie failed');
        return false;
      }
      if (superseded()) return false;

      await setSessionCookie({ ...credentials, cookie });
      log.info('realm.service.ts, login: conduit connected');
      if (!this.services) return isAuthenticated;
      this.services.auth._setLockfile({
        ...credentials,
        cookie,
        ship: patp,
      });
      await this.services.ship?.init(this.services.auth);
      this.services.ship?.updateCookie(cookie);
      if (superseded()) return false;

      this._sendAuthenticated(patp, credentials.url, cookie);
      const updatedPassport = await this.services.ship?.getOurPassport();
      if (updatedPassport) {
        this.services.auth.setPassport(patp, updatedPassport);
      }
    }
    return isAuthenticated;
  }

  /**
   * ------------------------------
   * shutdown
   * ------------------------------
   * Shutdown of realm, logout the ship and quit.
   *
   * @param patp
   * @returns
   */
  async shutdown(patp: string) {
    if (await this.logout(patp)) {
      app.quit();
    } else {
      console.warn('somehow we failed to logout while trying to shutdown');
    }
  }

  /**
   * ------------------------------
   * logout
   * ------------------------------
   * Logout of a ship, clear the db, and stop the ship service.
   *
   * @param patp
   * @returns
   */
  async logout(serverId: string) {
    if (!this.services) {
      return false;
    }
    await this.services.ship?.cleanup();
    delete this.services.ship;
    this.services.auth._clearLockfile();
    this.sendUpdate({
      type: 'logout',
      payload: {
        serverId,
      },
    });
    return true;
  }

  // Used in onboarding before a session exists.
  async uploadFile(
    args: FileUploadParams
  ): Promise<{ Location: string; key: string; error?: string } | null> {
    if (!this.services?.ship) return null;

    const credentials = this.services.ship.credentials;

    if (!credentials) {
      log.error('realm.service.ts:', 'No credentials found');
      return null;
    }

    const patp = this.services.ship.patp;

    if (!patp) {
      log.error('realm.service.ts:', 'No patp found');
      return null;
    }

    return this.services.ship.uploadFile(args);
  }

  async updatePassword(patp: string, password: string) {
    if (!this.services) return;

    return this.services.auth.updatePassword(patp, password);
  }

  private _sendAuthenticated(
    serverId: string,
    serverUrl: string,
    cookie: string
  ) {
    this.sendUpdate({
      type: 'auth-success',
      payload: {
        serverId,
        serverUrl,
        cookie,
      },
    });
  }

  private async _hydrateSessionIfExists() {
    if (!this.services) return null;

    const session = this.services?.auth._getLockfile();

    if (session) {
      log.info('realm.service.ts:', 'Hydrating session from session.lock');

      const account = this.services.auth.getAccount(session.ship);
      if (!account) {
        log.error('realm.service.ts:', 'Account not found');
        this.services.auth._clearLockfile();
        return null;
      }

      // todo figure out how to get the password and encryptionKey from the lockfile
      this.services.ship = new ShipService(session.ship, '', '');
      await this.services.ship.construct();

      return {
        url: session.url,
        patp: session.ship,
        cookie: session.cookie,
      };
    }

    return null;
  }

  getReleaseChannel() {
    return getReleaseChannelFromSettings();
  }

  setReleaseChannel(channel: string) {
    // INSTALL_MOON is a string of format <ship>:<desk>,<desk>,...
    // Without one there is no remote desk source to track, so only
    // the setting changes.
    const source = (process.env.INSTALL_MOON || '').trim();
    if (source && source !== 'bypass') {
      const [ship, desks] = source.split(':');
      (desks || 'realm').split(',').forEach((desk) => {
        APIConnection.getInstance().conduit.poke({
          app: 'hood',
          mark: 'kiln-install',
          json: { ship, desk, local: desk },
          onError: (e: any) => {
            console.error(e);
          },
        });
      });
    }
    saveReleaseChannelInSettings(channel);
  }

  async onWillRedirect(url: string, webContents: WebContents) {
    try {
      // log.info('realm.service.ts:', 'onWillRedirect %o', url);
      const delim = '/~/login?redirect=';
      const parts = url.split(delim);
      // http://localhost/~/login?redirect=
      if (parts.length > 1) {
        let appPath = decodeURIComponent(parts[1]);
        // console.log('appPath => %o', appPath);
        appPath = appPath.split('?')[0];
        if (appPath.endsWith('/')) {
          appPath = appPath.substring(0, appPath.length - 1);
        }
        const credentials = this.services?.ship?.credentials;
        if (!credentials) {
          log.error('realm.service.ts:', 'No credentials found');
          return;
        }
        // log.info('realm.service.ts:', 'onWillRedirect calling getCookie...');
        const cookie = await getCookie({
          serverUrl: credentials.url,
          serverCode: credentials.code,
        });
        // the cookie is a login: never in the log
        log.info('realm.service.ts:', 'onWillRedirect got a cookie:', !!cookie);
        if (!cookie) {
          log.error('realm.service.ts:', 'Could not fetch a new cookie!');
          // TODO show feedback to user
          return;
        }
        const patp = this.services?.ship?.patp;
        if (!patp) {
          log.error('realm.service.ts:', 'No patp found');
          return;
        }

        // await setSessionCookie({ ...credentials, cookie });

        this.services?.ship?.updateCookie(cookie);
        log.info('realm.service.ts', 'reloading after cookie refresh');
        // A webview whose very first load hit the login page has nothing
        // to reload: send it where it was going.
        const current = webContents.getURL();
        if (!current || current.includes('/~/login')) {
          webContents.loadURL(`${credentials.url}${appPath}/`).catch(() => {
            // a redirect of its own (urSketch's /play) rejects but loads
          });
        } else {
          webContents.reload();
        }
        // webContents.loadURL(url, {
        //   extraHeaders: `Cookie: ${cookie}`,
        // });
      }
    } catch (e) {
      console.error(e);
    }
  }

  async onWebViewAttached(_: any, webContents: WebContents) {
    webContents.on('dom-ready', () => {
      // TODO wire up libs here
    });
  }

  async reconnectConduit() {
    log.info('realm.service.ts:', 'Reconnecting conduit');
    try {
      await APIConnection.getInstance().reconnect();
      this.services?.ship?.init(this.services?.auth);
    } catch (e) {
      log.error(e);
    }
    // APIConnection.getInstance()
    //   .reconnect()
    //   .then(() => this.services?.ship?.init(this.services?.auth))
    //   .catch((e) => log.error(e));
  }

  async setConduitStatus(status: ConduitState) {
    APIConnection.getInstance().conduit.updateStatus(status);
  }

  // private startBackgroundProcess(): void {
  //   if (this.realmProcess) {
  //     return;
  //   }

  //   this.realmProcess = new RealmProcess();
  //   this.realmProcess.start();
  // }
}

// Generate preload
export const realmPreload = RealmService.preload(
  new RealmService({ preload: true })
);
