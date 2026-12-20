import { BrowserWindow, screen, shell } from 'electron';
import Store from 'electron-store';

import { RealmService } from '../os/realm.service';
import { BrowserHelper } from './helpers/browser';
import { CursorSettingsHelper } from './helpers/cursorSettings';
import { DeepLinkHelper } from './helpers/deepLink';
import { DevHelper } from './helpers/dev';
import { isLinux, isMacWithCameraNotch } from './helpers/env';
import {
  ensureUsableWindow,
  FullScreenHelper,
  fullScreenWindow,
  hasBeenExpanded,
  isUsableBounds,
  windowWindow,
} from './helpers/fullscreen';
import { KeyHelper } from './helpers/key';
import { MediaHelper } from './helpers/media';
import { MouseEventsHelper } from './helpers/mouseEvents';
import { PowerHelper } from './helpers/power';
import { StandaloneHelper } from './helpers/standalone';
import { TitlebarHelper } from './helpers/titlebar';
import { WebViewHelper } from './helpers/webview';
import { getAssetPath, getPreloadPath, resolveHtmlPath } from './util';

const LINUX_START_WIDTH = 960;
const LINUX_START_HEIGHT = 640;

// Wayland sends a window that is not on screen no frames, so a page that
// animates in never paints there and is never ready to show. On Linux the
// windows are shown when their page has loaded as well.
const getDefaultRealmWindowOptions = (
  frame: boolean
): Electron.BrowserWindowConstructorOptions => ({
  show: false,
  frame,
  // We start with a zero size window and enlarge it,
  // to trigger the mouse-in event when the window is shown.
  // Not on Linux: Wayland never paints a zero size window, so it is never
  // ready to show, and Electron crashes if it is shown anyway.
  width: isLinux ? LINUX_START_WIDTH : 0,
  height: isLinux ? LINUX_START_HEIGHT : 0,
  fullscreenable: true, // Explicitly needed for non-Arm64 Macs.
  icon: getAssetPath('icon.png'),
  title: 'Realm',
  fullscreen: false,
  simpleFullscreen: false,
  acceptFirstMouse: true,
  webPreferences: {
    nodeIntegration: true,
    webviewTag: true,
    sandbox: false,
    contextIsolation: true,
    preload: getPreloadPath(),
  },
});

export const createRealmWindow = (
  isFullscreen: boolean | undefined,
  savedBounds: Partial<Electron.Rectangle> | undefined
) => {
  // A saved size too small to see, or on a screen that is gone, is no use.
  const initialBounds = isUsableBounds(savedBounds) ? savedBounds : undefined;
  const frame = isMacWithCameraNotch() ? false : true;
  const newRealmWindow = new BrowserWindow(getDefaultRealmWindowOptions(frame));
  newRealmWindow.setMenuBarVisibility(false);
  newRealmWindow.loadURL(resolveHtmlPath('index.html'));

  WebViewHelper.registerListeners(newRealmWindow);
  DevHelper.registerListeners(newRealmWindow);
  MediaHelper.registerListeners(newRealmWindow);
  BrowserHelper.registerListeners(newRealmWindow);
  PowerHelper.registerListeners(newRealmWindow);
  KeyHelper.registerListeners(newRealmWindow);
  DeepLinkHelper.registerListeners(newRealmWindow);
  TitlebarHelper.registerListeners(newRealmWindow);
  StandaloneHelper.registerListeners();

  newRealmWindow.webContents.on('dom-ready', () => {
    newRealmWindow.webContents.send('add-mouse-listeners', true);
    newRealmWindow.webContents.send('add-key-listeners');
  });
  // The desktop's size, which app windows are sized from. Sent on resize and
  // move too, but the window may finish growing before the page listens.
  newRealmWindow.webContents.on('did-finish-load', () =>
    sendDesktopDimensions(newRealmWindow)
  );

  // Once: webviews fire ready-to-show again (see hasBeenExpanded).
  let shown = false;
  const showRealmWindow = () => {
    if (shown || newRealmWindow.isDestroyed()) return;
    shown = true;
    if (process.env.START_MINIMIZED) {
      newRealmWindow.minimize();
    } else {
      newRealmWindow.show();
    }

    if (
      (isFullscreen === undefined ||
        isFullscreen === true ||
        initialBounds === undefined) &&
      (isLinux || !hasBeenExpanded(newRealmWindow))
    ) {
      fullScreenWindow(newRealmWindow, null);
    } else {
      if (initialBounds !== undefined) {
        newRealmWindow.setBounds(initialBounds);
      }
    }
    // Once it has grown: check it did, and keep it from shrinking to nothing.
    setTimeout(() => ensureUsableWindow(newRealmWindow), 1500);
  };
  newRealmWindow.once('ready-to-show', showRealmWindow);
  if (isLinux) {
    newRealmWindow.webContents.once('did-finish-load', showRealmWindow);
  }

  // Open urls in the user's browser
  newRealmWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url);
    return { action: 'deny' };
  });

  return newRealmWindow;
};

const sendDesktopDimensions = (win: BrowserWindow) => {
  if (win.isDestroyed()) return;
  // The page's area, below any native title bar.
  const bounds = win.getContentBounds();
  win.webContents.send('set-dimensions', {
    width: bounds.width,
    height: bounds.height - (win.isSimpleFullScreen() ? 40 : 0),
  });
};

export const createMouseOverlayWindow = (
  parentWindow: BrowserWindow,
  realmService: RealmService | null
) => {
  // Create a window covering the whole main window.
  const defaultMouseWindowOptions: Electron.BrowserWindowConstructorOptions = {
    show: false,
    title: 'Mouse Overlay',
    parent: parentWindow,
    ...parentWindow.getContentBounds(),
    frame: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    resizable: false,
    focusable: false,
    hasShadow: false,
    skipTaskbar: true,
    transparent: true,
    // Not fullscreen: a fullscreen overlay ignores setBounds, so when Realm
    // was windowed the cursor was drawn offset from the pointer. It follows
    // the parent's content area instead (below).
    fullscreen: false,
    titleBarStyle: 'hidden',
    acceptFirstMouse: true,
    roundedCorners: false,
    webPreferences: {
      sandbox: false,
      devTools: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: getPreloadPath(),
    },
  };
  const newMouseWindow = new BrowserWindow(defaultMouseWindowOptions);
  newMouseWindow.setIgnoreMouseEvents(true);
  newMouseWindow.loadURL(resolveHtmlPath('mouse.html'));

  FullScreenHelper.registerListeners(
    parentWindow,
    newMouseWindow,
    realmService
  );
  CursorSettingsHelper.registerListeners(parentWindow, newMouseWindow);
  MouseEventsHelper.registerListeners(parentWindow, newMouseWindow);

  newMouseWindow.on('ready-to-show', () => {
    newMouseWindow.setBounds(parentWindow.getContentBounds());
    // Realm's own cursor is off on Linux, and a tiling compositor would
    // give the empty overlay a place of its own on screen.
    if (!isLinux) newMouseWindow.show();
  });

  newMouseWindow.on('close', () => {
    if (parentWindow.isClosable()) parentWindow.close();
  });

  parentWindow.on('close', () => {
    if (newMouseWindow.isClosable()) newMouseWindow.close();
  });

  parentWindow.on('resize', () => {
    // Content bounds: cursor positions are measured from the page, below
    // any native title bar.
    newMouseWindow.setBounds(parentWindow.getContentBounds());
    sendDesktopDimensions(parentWindow);
  });

  parentWindow.on('move', () => {
    newMouseWindow.setBounds(parentWindow.getContentBounds());
    sendDesktopDimensions(parentWindow);
  });

  const followParent = () => {
    if (parentWindow.isDestroyed() || newMouseWindow.isDestroyed()) return;
    newMouseWindow.setBounds(parentWindow.getContentBounds());
  };
  parentWindow.on('enter-full-screen', followParent);
  parentWindow.on('leave-full-screen', followParent);
  parentWindow.on('show', followParent);

  return newMouseWindow;
};

const windowStore = new Store();

/**
 * The chat window's saved place if it is still on a screen; otherwise half
 * the screen it opens on, centred.
 */
const getStandaloneChatBounds = (): Electron.Rectangle => {
  const saved = windowStore.get('standaloneChatBounds') as
    | Electron.Rectangle
    | undefined;
  if (
    saved &&
    saved.width >= 320 &&
    saved.height >= 240 &&
    screen.getAllDisplays().some(({ workArea: a }) => {
      const cx = saved.x + saved.width / 2;
      const cy = saved.y + saved.height / 2;
      return (
        cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height
      );
    })
  ) {
    return saved;
  }
  const { workArea } = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint()
  );
  const width = Math.round(workArea.width / 2);
  const height = Math.round(workArea.height / 2);
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height,
  };
};

export const createStandaloneChatWindow = () => {
  const frame = isMacWithCameraNotch() ? false : true;
  const defaultRealmWindowOptions = getDefaultRealmWindowOptions(frame);
  const newStandaloneChatWindow = new BrowserWindow({
    ...defaultRealmWindowOptions,
    title: 'Realm Chat',
    icon: getAssetPath('standalone-chat-icon.png'),
  });
  newStandaloneChatWindow.setMenuBarVisibility(false);
  newStandaloneChatWindow.loadURL(resolveHtmlPath('index.html'));

  WebViewHelper.registerListeners(newStandaloneChatWindow);
  DevHelper.registerListeners(newStandaloneChatWindow);
  MediaHelper.registerListeners(newStandaloneChatWindow);
  BrowserHelper.registerListeners(newStandaloneChatWindow);
  PowerHelper.registerListeners(newStandaloneChatWindow);
  KeyHelper.registerListeners(newStandaloneChatWindow);
  DeepLinkHelper.registerListeners(newStandaloneChatWindow);
  TitlebarHelper.registerListeners(newStandaloneChatWindow);
  StandaloneHelper.registerListeners();

  newStandaloneChatWindow.webContents.on('dom-ready', () => {
    newStandaloneChatWindow.webContents.send('add-mouse-listeners', true);
    newStandaloneChatWindow.webContents.send('add-key-listeners');
  });

  // On Linux it starts at its usual size, so hasBeenExpanded can't tell.
  let placed = false;
  const showChatWindow = () => {
    if (newStandaloneChatWindow.isDestroyed()) return;
    if (isLinux ? !placed : !hasBeenExpanded(newStandaloneChatWindow)) {
      placed = true;
      windowWindow(newStandaloneChatWindow, null);
      newStandaloneChatWindow.setBounds(getStandaloneChatBounds());
    }

    newStandaloneChatWindow.show();
  };
  newStandaloneChatWindow.on('ready-to-show', showChatWindow);
  if (isLinux) {
    newStandaloneChatWindow.webContents.once('did-finish-load', showChatWindow);
  }

  // Remember where the chat window was put and how big it was.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const saveBounds = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (newStandaloneChatWindow.isDestroyed()) return;
      if (
        newStandaloneChatWindow.isFullScreen() ||
        newStandaloneChatWindow.isSimpleFullScreen() ||
        !hasBeenExpanded(newStandaloneChatWindow)
      ) {
        return;
      }
      windowStore.set(
        'standaloneChatBounds',
        newStandaloneChatWindow.getBounds()
      );
    }, 400);
  };
  newStandaloneChatWindow.on('resize', saveBounds);
  newStandaloneChatWindow.on('move', saveBounds);

  // Open standalone URLs in the user's default browser.
  newStandaloneChatWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url);
    return { action: 'deny' };
  });

  return newStandaloneChatWindow;
};
