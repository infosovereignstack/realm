/**
 * Iris Wallet (NockBox, MIT): the Nockchain wallet Realm ships with.
 *
 * Realm loads the Iris Chrome extension (assets/iris, built by
 * scripts/build-iris.sh) into the default session, the one Urbit app
 * windows use, so every app gets Iris's `window.nockchain` provider. The
 * wallet tray shows Iris's own popup. Electron lacks some Chrome APIs Iris
 * needs; assets/iris-realm/realm-shim.js, which runs inside the extension's
 * worker, supplies them. It asks for the approval windows through
 * realm-bridge.html, a hidden extension page that this file keeps open.
 */
import { app, BrowserWindow, ipcMain, session } from 'electron';
import log from 'electron-log';
import fs from 'fs';
import path from 'path';

import { getAssetPath } from '../util';
import { isLinux } from './env';

// Fixed by the "key" in Iris's manifest (scripts/build-iris.sh)
const IRIS_ID = 'pcigmbigaaeelbcekfkphaalnmcmgjef';

let extensionId: string | null = null;
let bridge: BrowserWindow | null = null;
const approvals = new Map<number, BrowserWindow>();
const removedIds: number[] = [];

const describe = (w: BrowserWindow) => {
  const b = w.getBounds();
  return {
    id: w.id,
    left: b.x,
    top: b.y,
    width: b.width,
    height: b.height,
    focused: w.isFocused(),
    type: 'popup',
    state: 'normal',
    alwaysOnTop: false,
    incognito: false,
    tabs: [{ id: w.webContents.id, windowId: w.id, url: w.webContents.getURL() }],
  };
};

// Realm's own window: not an approval, the bridge or the mouse overlay
const realmWindow = () =>
  BrowserWindow.getAllWindows().find(
    (w) =>
      !w.isDestroyed() &&
      !approvals.has(w.id) &&
      w !== bridge &&
      !w.webContents.getURL().includes('mouse.html')
  ) ?? null;

const handlers: Record<string, (arg: any) => unknown> = {
  'windows.create': (opts: any = {}) => {
    const parent = realmWindow();
    const width = opts.width || 357;
    const height = opts.height || 600;
    // next to the wallet icon, bottom right of Realm's window
    let x: number | undefined;
    let y: number | undefined;
    if (parent) {
      const b = parent.getBounds();
      x = b.x + b.width - width - 24;
      y = Math.max(b.y, b.y + b.height - height - 72);
    }
    const w = new BrowserWindow({
      width,
      height,
      x,
      y,
      parent: parent ?? undefined,
      resizable: false,
      minimizable: false,
      fullscreenable: false,
      title: 'Iris Wallet',
      show: false,
      webPreferences: { session: session.defaultSession },
    });
    const id = w.id;
    approvals.set(id, w);
    w.once('ready-to-show', () => w.show());
    // Wayland gives a hidden window no frames, so a page that animates in is
    // never ready to show (see windows.ts).
    if (isLinux) {
      w.webContents.once('did-finish-load', () => {
        if (!w.isDestroyed() && !w.isVisible()) w.show();
      });
    }
    w.on('closed', () => {
      approvals.delete(id);
      removedIds.push(id);
    });
    if (opts.url) w.loadURL(opts.url);
    return describe(w);
  },
  'windows.get': (id: number) => {
    const w = approvals.get(id);
    return w ? describe(w) : { error: `No window with id: ${id}.` };
  },
  'windows.update': ({ id, info }: { id: number; info: any }) => {
    const w = approvals.get(id);
    if (!w) return { error: `No window with id: ${id}.` };
    if (info?.focused) w.focus();
    return describe(w);
  },
  'windows.remove': (id: number) => {
    approvals.get(id)?.close();
    return {};
  },
  'windows.current': () => {
    const w = realmWindow();
    const b = w?.getBounds() ?? { x: 0, y: 0, width: 1280, height: 800 };
    return {
      id: w?.id ?? -1,
      left: b.x,
      top: b.y,
      width: b.width,
      height: b.height,
      focused: true,
      type: 'normal',
      state: 'normal',
    };
  },
  'windows.all': () => [...approvals.values()].map(describe),
  'windows.removed': () => removedIds.splice(0),
  'tabs.update': ({ tabId, props }: { tabId: number; props: any }) => {
    for (const w of approvals.values()) {
      if (w.webContents.id === tabId) {
        if (props?.url) w.loadURL(props.url);
        return { id: tabId, windowId: w.id, url: props?.url };
      }
    }
    return { notOurs: true };
  },
};

// The hidden page that passes the worker's requests on to `handlers`
const openBridge = () => {
  bridge = new BrowserWindow({
    show: false,
    webPreferences: {
      session: session.defaultSession,
      preload: getAssetPath('iris-realm', 'bridge-preload.js'),
    },
  });
  bridge.webContents.on('render-process-gone', () => {
    if (bridge && !bridge.isDestroyed()) bridge.webContents.reload();
  });
  bridge.loadURL(`chrome-extension://${extensionId}/realm-bridge.html`);
};

ipcMain.handle('iris:bridge', async (event, channel: string, arg: unknown) => {
  if (!bridge || event.sender !== bridge.webContents) return { error: 'denied' };
  const fn = handlers[channel];
  if (!fn) return { error: `Realm can't do ${channel}.` };
  try {
    const r: any = await fn(arg);
    return r && typeof r === 'object' && 'error' in r ? r : { ok: r ?? null };
  } catch (e: any) {
    return { error: String(e?.message ?? e) };
  }
});

let loading: Promise<string | null> | null = null;

// Safe to call more than once: the first call does the work.
export const loadIris = () => (loading ??= load());

/**
 * Realm 0.0.10 and 0.0.11 gave Iris an id that depended on where Realm was
 * installed. Once, carry that wallet over to the fixed id: copy the old
 * extension storage, taking the largest if there are several (an empty
 * one holds only settings).
 */
const adoptOldWallet = () => {
  const dir = path.join(app.getPath('userData'), 'Local Extension Settings');
  if (!fs.existsSync(dir) || fs.existsSync(path.join(dir, IRIS_ID))) return;
  const size = (d: string) =>
    fs
      .readdirSync(d)
      .reduce((n, f) => n + fs.statSync(path.join(d, f)).size, 0);
  const old = fs
    .readdirSync(dir)
    .filter((n) => /^[a-p]{32}$/.test(n))
    .map((n) => ({ n, size: size(path.join(dir, n)) }))
    .sort((a, b) => b.size - a.size)[0];
  if (!old) return;
  fs.cpSync(path.join(dir, old.n), path.join(dir, IRIS_ID), {
    recursive: true,
    filter: (src) => path.basename(src) !== 'LOCK',
  });
  log.info('iris.ts: carried the wallet over from', old.n);
};

const load = async () => {
  const ses = session.defaultSession;
  try {
    try {
      adoptOldWallet();
    } catch (e) {
      log.error('iris.ts: could not carry the old wallet over', e);
    }
    const ext = await ses.extensions.loadExtension(getAssetPath('iris'));
    extensionId = ext.id;
    log.info('iris.ts: loaded Iris Wallet', ext.version, ext.id);
    if (ext.id !== IRIS_ID) log.warn('iris.ts: expected id', IRIS_ID);
    openBridge();
  } catch (e) {
    log.error('iris.ts: could not load Iris Wallet', e);
  }
  return extensionId;
};

ipcMain.handle('iris:info', async () => {
  const id = await loadIris();
  return id ? { id, popup: `chrome-extension://${id}/popup/index.html` } : null;
});

app.on('before-quit', () => {
  approvals.forEach((w) => w.destroy());
  bridge?.destroy();
});
