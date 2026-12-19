/**
 * Realm's updater. New versions are published to the public repo
 * infosovereignstack/realm-releases (scripts/publish-release.sh); Realm's
 * source stays private.
 *
 * Realm looks for a new version quietly at startup and every few hours,
 * and when asked (Realm menu > Check for Updates, or Settings > About). It
 * never updates without asking. A quiet check that finds one puts a dot on
 * the account tray (the sigil, bottom right), whose card opens the update
 * window; asked for, the update window opens straight away.
 *
 * Windows and Linux update through electron-updater. macOS can't: its
 * updater only accepts an update signed with the same Apple Developer ID,
 * and Realm's Mac builds are ad-hoc signed. So on a Mac, Realm downloads
 * the new version's zip itself, checks it against the published SHA-512,
 * unpacks it next to the running app, and after quitting a small script
 * puts it in place and reopens Realm (see installMac).
 *
 * To try an update without publishing one, serve a folder with
 * latest-mac.yml and the zip, and start Realm with
 * REALM_UPDATE_FEED=http://127.0.0.1:<port>.
 */
import { app, BrowserWindow, dialog, ipcMain, net } from 'electron';
import log from 'electron-log';
import { autoUpdater, UpdateInfo } from 'electron-updater';
import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import { getAssetPath, resolveHtmlPath } from './util';

const OWNER = 'infosovereignstack';
const REPO = 'realm-releases';
export const RELEASES_PAGE = `https://github.com/${OWNER}/${REPO}/releases`;
const TEST_FEED = process.env.REALM_UPDATE_FEED;
// Keep in step with --shadow-margin in renderer/system/updater/installer.css.
const SHADOW_MARGIN = 16;

type Mode = 'manual' | 'quiet';

log.transports.file.level = 'verbose';

class AppUpdater {
  private mode: Mode = 'quiet';
  private window: BrowserWindow | null = null;
  private info: UpdateInfo | null = null;
  // macOS: the unpacked new Realm.app, ready to put in place
  private macStaged: string | null = null;
  public busy = false;
  // The window Realm runs in: told when a quiet check finds a new version.
  private parent: BrowserWindow | null = null;
  // What a quiet check found, until the user updates.
  public pending: string | null = null;

  constructor() {
    autoUpdater.removeAllListeners();
    autoUpdater.logger = log;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.setFeedURL(
      TEST_FEED
        ? { provider: 'generic', url: TEST_FEED }
        : { provider: 'github', owner: OWNER, repo: REPO }
    );

    autoUpdater.on('update-available', (info: UpdateInfo) => {
      this.info = info;
      if (this.mode === 'quiet') {
        // Don't interrupt: the account tray offers it (see offer).
        this.pending = info.version;
        this.done();
        this.offer();
        return;
      }
      this.window?.show();
      this.send('update-available', { version: info.version });
    });
    autoUpdater.on('update-not-available', () => {
      if (this.mode === 'manual') this.send('update-not-available');
      else this.done();
    });
    autoUpdater.on('download-progress', (stats) => {
      this.send('update-status', { stats, info: this.info });
    });
    autoUpdater.on('update-downloaded', () => this.send('update-downloaded'));
    autoUpdater.on('error', (error) => this.fail(error));

    ipcMain.handle('download-updates', () => this.download());
    ipcMain.handle('install-updates', () => this.install());
    ipcMain.handle('cancel-updates', () => this.done());
  }

  /** Tell Realm's window there is a new version, for its account tray. */
  offer = () => {
    if (!this.pending || !this.parent || this.parent.isDestroyed()) return;
    this.parent.webContents.send('app:update-available', this.pending);
  };

  /** From the account tray: open the update window, offering it. */
  start = () => {
    if (this.busy) {
      this.window?.show();
      return;
    }
    const info = this.info;
    if (!info) return;
    this.open(this.parent, 'manual');
    this.window?.webContents.once('did-finish-load', () => {
      this.info = info;
      this.send('update-available', { version: info.version });
    });
  };

  /** Look for a new version. 'quiet' shows nothing unless there is one. */
  check = (parent: BrowserWindow | null, mode: Mode) => {
    if (!app.isPackaged && !TEST_FEED) return;
    if (this.busy) {
      if (mode === 'manual') this.window?.show();
      return;
    }
    if (mode === 'manual' && !net.isOnline()) {
      dialog.showMessageBox({
        title: 'Offline',
        message:
          "Realm can't reach the internet. Check your connection and try again.",
      });
      return;
    }
    this.open(parent, mode);
    this.window?.webContents.once('did-finish-load', () => {
      autoUpdater.checkForUpdates().catch((e) => this.fail(e));
    });
  };

  private open(parent: BrowserWindow | null, mode: Mode) {
    if (parent) this.parent = parent;
    this.busy = true;
    this.mode = mode;
    this.info = null;
    this.macStaged = null;
    this.window = new BrowserWindow({
      show: mode === 'manual',
      parent: parent ?? undefined,
      // The card is 420×310; the margin around it holds its shadow, drawn by
      // the page like Realm's app windows (see installer.css).
      width: 420 + 2 * SHADOW_MARGIN,
      height: 310 + 2 * SHADOW_MARGIN,
      icon: getAssetPath('icon.png'),
      title: 'Realm Update',
      acceptFirstMouse: true,
      fullscreen: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      center: true,
      resizable: false,
      movable: false,
      webPreferences: {
        devTools: false,
        nodeIntegration: false,
        sandbox: false,
        contextIsolation: true,
        preload: app.isPackaged
          ? path.join(__dirname, 'updater.js')
          : path.join(__dirname, '../../.holium/dll/updater.js'),
      },
    });
    const win = this.window;
    win.on('closed', () => {
      if (this.window === win) {
        this.window = null;
        this.busy = false;
      }
    });
    win.webContents.loadURL(resolveHtmlPath('updater.html'));
  }

  private send(name: string, payload: object = {}) {
    this.window?.webContents.send('auto-updater-message', {
      name,
      ...payload,
      inAppWindow: this.mode === 'manual',
    });
  }

  private fail(error: unknown) {
    log.error('AppUpdater: %o', error);
    if (this.mode === 'quiet' && !this.info) {
      this.done(); // a startup check that failed: say nothing
      return;
    }
    const e = error as any;
    this.window?.show();
    this.send('error', {
      error: e == null ? 'unknown' : String(e.message ?? e),
    });
  }

  private done() {
    const win = this.window;
    this.window = null;
    this.busy = false;
    win?.close();
  }

  private download() {
    if (!this.info) return;
    this.send('starting-download', { ...this.info });
    if (process.platform === 'darwin') {
      this.downloadMac(this.info).then(
        () => this.send('update-downloaded'),
        (e) => this.fail(e)
      );
    } else {
      autoUpdater.downloadUpdate().catch((e) => this.fail(e));
    }
  }

  private install() {
    this.send('installing-updates');
    if (process.platform === 'darwin') {
      try {
        this.installMac();
      } catch (e) {
        this.fail(e);
      }
    } else {
      setImmediate(() => autoUpdater.quitAndInstall());
    }
  }

  // --- macOS ---------------------------------------------------------------

  /** The running Realm.app */
  private static bundle() {
    return path.resolve(process.execPath, '../../..');
  }

  private async downloadMac(info: UpdateInfo) {
    const bundle = AppUpdater.bundle();
    const folder = path.dirname(bundle);
    if (!bundle.endsWith('.app') || bundle.startsWith('/Volumes/')) {
      throw new Error(
        'Move Realm to your Applications folder, open it from there, and try again.'
      );
    }
    fs.accessSync(folder, fs.constants.W_OK);
    const file = info.files.find((f) => f.url.endsWith('.zip'));
    if (!file) throw new Error(`Version ${info.version} has no Mac update.`);
    const url = TEST_FEED
      ? `${TEST_FEED}/${file.url}`
      : `https://github.com/${OWNER}/${REPO}/releases/download/v${info.version}/${file.url}`;

    // Unpack beside the app, so putting it in place is a rename.
    const stage = path.join(folder, `.realm-update-${info.version}`);
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage);
    const zip = path.join(stage, 'update.zip');

    const res = await net.fetch(url);
    if (!res.ok || !res.body)
      throw new Error(`Download failed (${res.status}).`);
    const total = Number(res.headers.get('content-length')) || file.size || 0;
    const hash = crypto.createHash('sha512');
    const out = fs.createWriteStream(zip);
    const reader = res.body.getReader();
    let transferred = 0;
    const started = Date.now();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      if (!out.write(value)) await new Promise((ok) => out.once('drain', ok));
      transferred += value.length;
      const secs = (Date.now() - started) / 1000 || 1;
      this.send('update-status', {
        info,
        stats: {
          total,
          transferred,
          percent: total ? (transferred / total) * 100 : 0,
          bytesPerSecond: transferred / secs,
          delta: value.length,
        },
      });
    }
    await new Promise((ok, bad) => {
      out.on('error', bad);
      out.end(() => ok(null));
    });
    if (hash.digest('base64') !== file.sha512) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw new Error("The download didn't match the published checksum.");
    }

    await new Promise((ok, bad) => {
      const p = spawn('/usr/bin/ditto', ['-x', '-k', zip, stage]);
      p.on('error', bad);
      p.on('exit', (code) =>
        code === 0 ? ok(null) : bad(new Error(`Unpacking failed (${code}).`))
      );
    });
    fs.rmSync(zip);
    const unpacked = fs.readdirSync(stage).find((n) => n.endsWith('.app'));
    if (!unpacked) throw new Error('The update has no Realm.app in it.');
    this.macStaged = path.join(stage, unpacked);
  }

  private installMac() {
    if (!this.macStaged) throw new Error('Download the update first.');
    const bundle = AppUpdater.bundle();
    const stage = path.dirname(this.macStaged);
    // Wait for Realm to quit, swap the apps (putting the old one back if
    // that fails), clean up, and reopen Realm.
    const script = `
      while kill -0 "$1" 2>/dev/null; do sleep 0.2; done
      rm -rf "$2.old"
      if mv "$2" "$2.old" && mv "$3" "$2"; then
        rm -rf "$2.old"
      elif [ ! -e "$2" ] && [ -e "$2.old" ]; then
        mv "$2.old" "$2"
      fi
      rm -rf "$4"
      xattr -dr com.apple.quarantine "$2" 2>/dev/null
      app="$2"
      shift 4
      open "$app" --args "$@"
    `;
    // reopen with the same arguments (e.g. --user-data-dir)
    const args = process.argv.slice(1).filter((a) => !a.startsWith('-psn'));
    log.info('AppUpdater: installing %s over %s', this.macStaged, bundle);
    const child = spawn(
      '/bin/sh',
      [
        '-c',
        script,
        'realm-update',
        String(process.pid),
        bundle,
        this.macStaged,
        stage,
        ...args,
      ],
      { detached: true, stdio: 'ignore' }
    );
    child.unref();
    setImmediate(() => app.quit());
  }
}

let updater: AppUpdater | null = null;

/** Look for a new version; see the top of this file. */
export const checkForUpdates = (
  parent: BrowserWindow | null,
  mode: Mode = 'manual'
) => {
  updater ??= new AppUpdater();
  updater.check(parent, mode);
};

ipcMain.handle('app:check-for-updates', (event) => {
  checkForUpdates(BrowserWindow.fromWebContents(event.sender));
});
// The account tray: a version a quiet check found, and its Update button.
ipcMain.handle('app:pending-update', () => updater?.pending ?? null);
ipcMain.handle('app:start-update', () => updater?.start());
ipcMain.handle('app:version', () => app.getVersion());
/** The computer, for a complaint: e.g. "macOS 15.6 (arm64)". */
ipcMain.handle('app:system', () => {
  const names: Record<string, string> = {
    darwin: 'macOS',
    win32: 'Windows',
    linux: 'Linux',
  };
  const os = names[process.platform] ?? process.platform;
  const release =
    process.platform === 'darwin'
      ? process.getSystemVersion()
      : require('os').release();
  return `${os} ${release} (${process.arch})`;
});
