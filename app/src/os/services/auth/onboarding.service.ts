import log from 'electron-log';
import Store from 'electron-store';
import bcrypt from 'bcryptjs';

import { RealmInstallStatus } from '@holium/shared';

import { cleanNounColor, removeHash } from '../../lib/color';
import {
  findShipAt,
  getCookie,
  shipUrlCandidates,
} from '../../lib/shipHelpers';
import {
  CreateAccountPayload,
  CreateMasterAccountPayload,
} from '../../realm.types';
import AbstractService, { ServiceOptions } from '../abstract.service';
import { APIConnection } from '../api';
import { ShipDB } from '../ship/ship.db';
import { DBAccount } from './accounts.table';
import { AuthDB } from './auth.db';
import { MasterAccount } from './masterAccounts.table';
import {
  OnboardingUpdateTypes,
  RealmInstallVersionTest,
} from './onboarding.types';

const keystore = new Store<any>();

type OnboardingCredentials = {
  serverId: string;
  serverUrl: string;
  serverCode: string;
};

export class OnboardingService extends AbstractService<OnboardingUpdateTypes> {
  private authDB?: AuthDB;
  private credentials?: OnboardingCredentials;
  private cookie?: string;
  private cookieAt?: number;

  constructor(options?: ServiceOptions) {
    super('onboardingService', options);
    if (options?.preload) {
      return;
    }
    this.authDB = new AuthDB();
    this.cookieAt = 0;
    log.info('onboarding.service.ts:', 'Constructed.');
  }

  public setCredentials(credentials: OnboardingCredentials) {
    this.credentials = credentials;
  }

  public async createMasterAccount(
    masterAccountPayload: CreateMasterAccountPayload
  ) {
    if (!this.authDB) return;

    // if a master account already exists, return
    try {
      const existingAccount = this.authDB.tables.masterAccounts.findOne(
        `email = "${masterAccountPayload.email}"`
      );
      if (existingAccount) return existingAccount;
    } catch (e) {
      console.error(e);
    }

    // TODO implement password hashing and other account creation logic
    const newAccount = this.authDB.tables.masterAccounts.create({
      email: masterAccountPayload.email,
      encryptionKey: masterAccountPayload.encryptionKey,
      authToken: masterAccountPayload.authToken,
      passwordHash: masterAccountPayload.passwordHash,
    });

    if (newAccount) {
      log.info(
        'auth.service.ts:',
        `Created master account for ${masterAccountPayload.email}`
      );
    } else {
      log.error(
        'auth.service.ts:',
        `Failed to create master account for ${masterAccountPayload.email}`
      );
    }

    return newAccount;
  }

  // Call this from onboarding.
  public async createAccount(
    acc: CreateAccountPayload,
    password: string,
    shipCode: string
  ): Promise<{
    account?: DBAccount;
    masterAccount?: MasterAccount;
  }> {
    if (!this.authDB) return {};

    const masterAccount = this.authDB.tables.masterAccounts.findOne(
      acc.accountId
    );
    if (!masterAccount) {
      log.info(
        'auth.service.ts:',
        `No master account found for ${acc.serverId}`
      );
      return {};
    }

    const existing = this.authDB.tables.accounts.findOne(acc.serverId);
    if (existing) {
      log.info(
        'auth.service.ts:',
        `Account already exists for ${acc.serverId}`
      );
      return { account: existing, masterAccount };
    }

    const newAccount = this.authDB.tables.accounts.create(
      {
        accountId: acc.accountId,
        serverId: acc.serverId,
        serverUrl: acc.serverUrl,
        serverType: acc.serverType,
        avatar: acc.avatar,
        nickname: acc.nickname,
        description: acc.description,
        color: acc.color,
        status: acc.status,
        theme: acc.theme,
        passwordHash: masterAccount?.passwordHash,
      },
      acc.serverId
    );
    this.authDB.addToOrder(acc.serverId);

    const cookie = await this.getCookie({
      serverId: acc.serverId,
      serverUrl: acc.serverUrl,
      serverCode: shipCode,
    });
    log.info('auth.service.ts:', `Got cookie for ${acc.serverId}`);
    this._createShipDB(
      newAccount.serverId,
      password,
      masterAccount.encryptionKey,
      {
        serverUrl: newAccount.serverUrl,
        serverCode: shipCode,
        cookie,
      }
    );

    if (newAccount) {
      this.sendUpdate({
        type: 'account-added',
        payload: {
          account: newAccount,
          order: [],
        },
      });
      return { account: newAccount, masterAccount };
    } else {
      log.info(
        'auth.service.ts:',
        `Failed to create account for ${acc.serverId}`
      );
      return { masterAccount };
    }
  }

  public hashPassword(password: string) {
    return bcrypt.hashSync(password, 10);
  }

  async getPassport() {
    if (!this.credentials)
      return Promise.reject('getPassport: No credentials found');
    log.info('onboarding.service.ts:', 'Getting passport');
    await this._openConduit();
    log.info('onboarding.service.ts:', 'got conduit');
    const passport = await APIConnection.getInstance().conduit.scry({
      app: 'friends',
      path: `/contact/${this.credentials.serverId}`,
    });
    if (passport) {
      passport.color = cleanNounColor(passport.color);
    }
    return passport;
  }

  updatePassword(email: string, password: string) {
    if (!this.authDB) {
      log.error('auth.service.ts:', 'updatePassword', 'No authDB found');
      return false;
    }

    const masterAccount = this.authDB.tables.masterAccounts.findFirst(
      "email = '" + email + "'"
    );
    if (!masterAccount) {
      log.error(
        'auth.service.ts:',
        'updatePassword',
        `No master account found for ${email}`
      );
      return false;
    }

    const accounts = this.authDB.tables.accounts.find(
      `accountId = ${masterAccount.id}`
    );
    if (!accounts || accounts.length === 0) {
      log.error(
        'auth.service.ts:',
        'updatePassword',
        `No accounts found for masterAccount ${masterAccount.id}`
      );
      return false;
    }

    const masterAccountResult = this.authDB.tables.masterAccounts.update(
      masterAccount.id,
      {
        passwordHash: this.hashPassword(password),
      }
    );
    if (masterAccountResult) {
      log.info(
        'auth.service.ts:',
        'updatePassword',
        `Updated password for masterAccount ${masterAccount.id}`
      );
    } else {
      log.error(
        'auth.service.ts:',
        'updatePassword',
        `Failed to update password for masterAccount ${masterAccount.id}`
      );
      return false;
    }

    const results = accounts.map((account) => {
      const accountResult = this.authDB?.tables.accounts.update(
        account.serverId,
        {
          passwordHash: this.hashPassword(password),
        }
      );
      if (accountResult) {
        log.info(
          'auth.service.ts:',
          'updatePassword',
          `Updated password for ${account.serverId}`
        );
        return true;
      } else {
        log.error(
          'auth.service.ts:',
          'updatePassword',
          `Failed to update password for ${account.serverId}`
        );
        return false;
      }
    });

    return results.every((result) => result);
  }

  async updatePassport(
    serverId: string,
    data: {
      nickname: string;
      avatar?: string;
      color?: string;
      bio?: string;
      cover?: string;
    }
  ) {
    if (!this.credentials)
      return Promise.reject('updatePassport: No credentials found');
    log.info('onboarding.service.ts:', 'Getting passport');
    await this._openConduit();
    const preparedData: Record<string, any> = {
      nickname: data.nickname,
      color: data.color ? removeHash(data.color) : null,
      avatar: data.avatar ?? null,
      bio: data.bio || null,
      cover: data.cover ?? null,
    };
    const payload = {
      app: 'friends',
      mark: 'friends-action',
      json: {
        'set-contact': {
          ship: serverId,
          'contact-info': preparedData,
        },
      },
    };
    try {
      APIConnection.getInstance().conduit.poke(payload);
    } catch (e) {
      log.error('onboarding.service.ts:', 'updatePassport', e);
    }
    return preparedData;
  }

  _prepareBuildVersionEnv() {
    const result: RealmInstallVersionTest = {
      success: false, // assume failure
      major: -1,
      minor: -1,
      build: -1,
    };
    console.log('environment variables:');
    console.log(`BUILD_VERSION=${process.env.BUILD_VERSION}`);
    console.log(`ARTIFACT_VERSION=${process.env.ARTIFACT_VERSION}`);
    console.log(`RELEASE_CHANNEL=${process.env.RELEASE_CHANNEL}`);
    console.log(
      `preparing build version env var '${process.env.BUILD_VERSION}'`
    );
    if (!process.env.BUILD_VERSION) {
      console.warn(
        'BUILD_VERSION environment variable not set. skipping installation validation...'
      );
      return result;
    }
    const buildVersion = process.env.BUILD_VERSION.split('.');
    if (buildVersion.length < 3) {
      console.warn(
        `BUILD_VERSION '${buildVersion}' not valid. skipping installation validation...`
      );
      return result;
    }
    // move beyond the v portion of the version string
    if (buildVersion[0].trim().startsWith('v')) {
      buildVersion[0] = buildVersion[0].substring(1);
    }
    // strip the channel
    const idx = buildVersion[2].lastIndexOf('-');
    if (idx !== -1) {
      buildVersion[2] = buildVersion[2].substring(0, idx);
    }
    result.success = true;
    result.major = parseInt(buildVersion[0]);
    result.minor = parseInt(buildVersion[1]);
    result.build = parseInt(buildVersion[2]);
    return result;
  }

  async _testVersion(buildVersion: RealmInstallVersionTest): Promise<boolean> {
    try {
      const res = await APIConnection.getInstance().conduit.scry({
        app: 'bazaar',
        path: `/version`,
      });
      log.info(
        'onboarding.service.ts:',
        'testVersion',
        res.version,
        'vs',
        `${buildVersion.major}.${buildVersion.minor}.${buildVersion.build}`
      );
      const parts = res.version.split('.');
      if (parseInt(parts[0]) > buildVersion.major) {
        return true;
      }
      if (
        parseInt(parts[0]) >= buildVersion.major &&
        parseInt(parts[1]) > buildVersion.minor
      ) {
        return true;
      }
      if (
        parseInt(parts[0]) >= buildVersion.major &&
        parseInt(parts[1]) >= buildVersion.minor &&
        parseInt(parts[2]) >= buildVersion.build
      ) {
        return true;
      }
    } catch (e) {
      console.log(e);
    }
    return false;
  }

  /**
   * Make sure the %realm desk is running on the ship.
   *
   * Holium distributed %realm from its own ships (~hostyv), which are
   * gone. Now the desk is either already on the user's ship (they put
   * it there, see desks/README in this repo), or the build names a ship
   * to install it from with INSTALL_MOON=<ship>:realm.
   */
  async installRealmAgent(): Promise<RealmInstallStatus> {
    if (process.env.INSTALL_MOON === 'bypass') {
      return { success: true };
    }
    try {
      await this._openConduit();
      if (await this._realmAgentsRunning()) {
        log.info('onboarding.service.ts:', '%realm already running');
        return { success: true };
      }
      const source = (process.env.INSTALL_MOON || '').trim();
      if (!source) {
        return {
          success: false,
          message:
            'The %realm desk is not on your ship yet. Put it there first (see the README that came with this build), then try again.',
        };
      }
      const [ship, desks] = source.split(':');
      const desk = (desks || 'realm').split(',')[0];
      try {
        await APIConnection.getInstance().conduit.poke({
          app: 'hood',
          mark: 'kiln-install',
          json: { ship, desk, local: desk },
        });
      } catch (e) {
        log.error('onboarding.service.ts: kiln-install failed', e);
        return {
          success: false,
          message: `Your ship refused to install %${desk} from ${ship}.`,
        };
      }
      log.info('onboarding.service.ts:', 'kiln-install sent', ship, desk);
      // clay sends no gift when an install finishes, so poll %spaces
      const deadline = Date.now() + 10 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        if (await this._realmAgentsRunning()) return { success: true };
      }
      return {
        success: false,
        message: `Timed out installing %${desk} from ${ship}. Make sure ${ship} is running and reachable from your ship, then try again.`,
      };
    } catch (e) {
      log.error(e);
      return { success: false, message: 'Could not reach your ship.' };
    }
  }

  private async _realmAgentsRunning(): Promise<boolean> {
    try {
      const res = await APIConnection.getInstance().conduit.scry({
        app: 'spaces',
        path: '/all',
      });
      return !!res && typeof res === 'object' && 'spaces' in res;
    } catch (e) {
      return false;
    }
  }

  /**
   * Where the ship a person typed the address of really is, and its name:
   * training wheels for addresses typed by hand (localhost:8080, a missing
   * http://, a trailing /, a path copied from the browser…).
   */
  public async findShip(
    url: string,
    ship?: string
  ): Promise<{ url: string; ship: string } | { error: string }> {
    const candidates = shipUrlCandidates(url);
    if (!candidates.length)
      return {
        error:
          'That doesn\u2019t look like an address. Use the one you open your ship at in a browser, like http://localhost:8080.',
      };
    const found = await findShipAt(candidates, ship);
    if (found) return found;
    return {
      error: `Couldn\u2019t find a ship at ${candidates[0]}. Check the address (the one you open your ship at in a browser) and that your ship is running.`,
    };
  }

  public async getCookieAndOpenConduit({
    serverId,
    serverUrl,
    serverCode,
  }: OnboardingCredentials) {
    const coo = await this.getCookie({ serverId, serverUrl, serverCode });
    try {
      await this._openConduit({ serverId, serverUrl, serverCode });
    } catch (e) {
      log.error('onboarding.service.ts:', 'Failed to open the conduit', e);
      throw e;
    }
    return coo;
  }

  public async getCookie({
    serverId,
    serverUrl,
    serverCode,
  }: {
    serverId: string;
    serverUrl: string;
    serverCode: string;
  }) {
    try {
      const now: number = Date.now();
      if (this.cookie && this.cookieAt && now - this.cookieAt < 3000) {
        // cache cookie for 3 seconds to prevent hammering urbit /~/login in quick succession
        return this.cookie;
      }

      const cookie = await getCookie({ serverUrl, serverCode });
      if (!cookie) throw new Error('Failed to get cookie');
      const cookiePatp = cookie.split('=')[0].replace('urbauth-', '');
      const sanitizedCookie = cookie.split('; ')[0];
      // the cookie is a login: never in the log
      log.info('onboarding.service.ts:', 'cookie for', cookiePatp);
      const bare = (s: string) => s.trim().toLowerCase().replace(/^~/, '');

      if (bare(serverId) !== bare(cookiePatp)) {
        throw new Error(
          `That access code belongs to ~${cookiePatp.replace(
            /^~/,
            ''
          )}, not ${serverId}. Check the ship name and access code.`
        );
      }

      this.cookie = sanitizedCookie;
      this.cookieAt = Date.now();

      return sanitizedCookie;
    } catch (e) {
      log.error('onboarding.service.ts:', 'Failed to get cookie', e);
      throw e;
    }
  }

  public getMasterAccount(id: number) {
    if (!this.authDB) {
      log.error('onboarding.service.ts:', 'No authDB');
      return;
    }

    return this.authDB.tables.masterAccounts.findFirst("id = '" + id + "'");
  }

  public getFirstMasterAccount() {
    if (!this.authDB) {
      log.error('onboarding.service.ts:', 'No authDB');
      return;
    }

    return this.authDB.tables.masterAccounts.findFirst();
  }

  public setClientEncryptionKey(key: string) {
    keystore.set('clientEncryptionKey', key);
  }

  public getClientEncryptionKey(): string {
    return keystore.get<any>('clientEncryptionKey');
  }

  public finishOnboarding() {
    this.sendUpdate({
      type: 'onboarding-finished',
    });
  }

  public addServer() {
    this.sendUpdate({
      type: 'add-identity',
    });
  }

  private async _openConduit(creds?: OnboardingCredentials) {
    if (!this.credentials && !creds) {
      return Promise.reject('_openConduit: No credentials');
    }

    const { serverUrl, serverCode, serverId } = (this.credentials ||
      creds) as OnboardingCredentials;
    const cookie = await this.getCookie({ serverId, serverUrl, serverCode });
    return new Promise((resolve, reject) => {
      // after 10 seconds, give up
      setTimeout(() => {
        reject(
          'conduit took too long to open (is the url supposed to be https instead of http?)'
        );
      }, 10000);
      APIConnection.getInstance({
        url: serverUrl,
        code: serverCode,
        ship: serverId,
        cookie,
      })
        .conduit.on('connected', () => {
          resolve(null);
        })
        .on('error', (err: any) => {
          log.error('onboarding.service.ts:', 'Conduit error', err);
          reject(err);
        });
    });
  }

  private _createShipDB(
    serverId: string,
    password: string,
    encryptionKey: string,
    credentials: {
      serverUrl: string;
      serverCode: string;
      cookie: string;
    }
  ) {
    log.info(
      'Creating ship database',
      serverId,
      encryptionKey,
      password,
      credentials
    );
    const newShipDB = new ShipDB(serverId, password, encryptionKey);
    newShipDB.setCredentials(
      credentials.serverUrl,
      credentials.serverCode,
      credentials.cookie
    );

    // never the key itself: main.log is the file people attach to complaints
    log.info(`Created ship database for ${serverId}`);
    return;
  }
}

export default OnboardingService;

// Generate preload
export const onboardingPreload = OnboardingService.preload(
  new OnboardingService({ preload: true })
);
