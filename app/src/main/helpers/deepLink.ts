import { app, BrowserWindow } from 'electron';
import log from 'electron-log';

import { isLinux } from './env';

// realm:// links. macOS hands them to the running app as 'open-url'.
// Linux starts a new Realm with the link on its command line, so there
// only one Realm runs: a second one passes its link to the first and quits.

let currentWindow: BrowserWindow | null = null;

const getSpacePath = (url: string | null) => url?.split('join-')[1];

const findLink = (argv: string[]) =>
  argv.find((arg) => arg.toLowerCase().startsWith('realm://')) ?? null;

const openLink = (url: string | null) => {
  const window = currentWindow;
  if (!url || !window || window.isDestroyed()) return;
  const spacePath = getSpacePath(url);
  log.info('open link', spacePath);
  if (!spacePath) return;
  const send = () => {
    if (!window.isDestroyed()) window.webContents.send('join-space', spacePath);
  };
  if (window.webContents.isLoading()) {
    window.webContents.once('did-finish-load', send);
  } else {
    send();
  }
};

/**
 * Linux only: makes this the one running Realm. Returns false when another
 * Realm already runs; it has been given this one's link, and this one quits.
 */
const claimSingleInstance = (): boolean => {
  if (!isLinux) return true;
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', (_event, argv) => {
    const window = currentWindow;
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    openLink(findLink(argv));
  });
  return true;
};

let openedLaunchLink = false;

const registerListeners = (mainWindow: BrowserWindow) => {
  currentWindow = mainWindow;

  if (!app.isDefaultProtocolClient('realm')) {
    // Define custom protocol handler. Deep linking works on packaged versions of the application!
    app.setAsDefaultProtocolClient('realm');
  }

  // A link Realm was started with on Linux, once.
  if (isLinux && !openedLaunchLink) {
    openedLaunchLink = true;
    openLink(findLink(process.argv));
  }

  // Protocol handler for osx
  app.removeAllListeners('open-url');
  app.on('open-url', (event: any, url: string) => {
    event.preventDefault();
    openLink(url);
  });
};

export const DeepLinkHelper = { registerListeners, claimSingleInstance };
