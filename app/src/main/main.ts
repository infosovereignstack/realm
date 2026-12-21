import { app, BrowserWindow, Menu, MenuItem, nativeImage } from 'electron';
import Store from 'electron-store';

import { RealmService } from '../os/realm.service';
import { installTrunkBridge } from '../os/services/ship/trunk/trunk.bridge';
import { checkForUpdates } from './AppUpdater';
import { setRealmCursor } from './helpers/cursorSettings';
import { isMac, isMacWithCameraNotch } from './helpers/env';
import './helpers/iris'; // Iris loads when the wallet tray asks for it
import { DeepLinkHelper } from './helpers/deepLink';
import { GpuFallback } from './helpers/gpuFallback';
import { isUsableBounds, windowWindow } from './helpers/fullscreen';
import { MenuBuilder } from './menu';
import { getAssetPath } from './util';
import {
  createMouseOverlayWindow,
  createRealmWindow,
  createStandaloneChatWindow,
} from './windows';

import './logging';

const store = new Store();

let menuBuilder: MenuBuilder | null;
let realmService: RealmService | null;
export const getRealmService = () => realmService;

// The realm window has a mouse overlay window associated with it.
// The standalone chat window is for booting Realm in a standalone mode
// and does not have a mouse overlay window.
let realmWindow: BrowserWindow | null;
let mouseOverlayWindow: BrowserWindow | null;
let standaloneChatWindow: BrowserWindow | null;

const updateMacDockMenu = (
  macDock: Electron.Dock,
  mode: 'realm' | 'standalone-chat'
) => {
  const currentMenuItems = macDock.getMenu()?.items ?? [];
  const defaultMenuItems =
    currentMenuItems.filter(
      (item) =>
        item.label !== 'Switch to Realm' && item.label !== 'Switch to Chat'
    ) ?? [];
  if (mode === 'realm') {
    const newMenuItem = new MenuItem({
      label: 'Switch to Chat',
      click: bootStandaloneChat,
    });
    macDock.setMenu(Menu.buildFromTemplate([...defaultMenuItems, newMenuItem]));
  } else {
    const newMenuItem = new MenuItem({
      label: 'Switch to Realm',
      click: bootRealm,
    });
    macDock.setMenu(Menu.buildFromTemplate([...defaultMenuItems, newMenuItem]));
  }
};

export const bootRealm = () => {
  store.set('isStandaloneChat', false);

  if (!realmService) {
    realmService = new RealmService();
  }

  if (standaloneChatWindow && !standaloneChatWindow.isDestroyed()) {
    standaloneChatWindow.destroy();
  }

  standaloneChatWindow = null;
  mouseOverlayWindow = null;

  // The system cursor until the ship's settings say otherwise.
  setRealmCursor(false);

  let lastWindowMetadata = undefined;
  if (realmService) {
    lastWindowMetadata = realmService.getLastWindowMetadata();
  }
  realmWindow = createRealmWindow(
    lastWindowMetadata?.isFullscreen,
    lastWindowMetadata?.lastWindowBounds
  );

  // Once: every <webview> an app opens fires ready-to-show again, and
  // re-applying the saved bounds then knocked Realm out of fullscreen.
  realmWindow.once('ready-to-show', () => {
    if (realmService !== null && realmWindow !== null) {
      const lastWindowMetadata = realmService.getLastWindowMetadata();
      const isFullScreen = lastWindowMetadata.isFullscreen ?? true;
      if (isUsableBounds(lastWindowMetadata.lastWindowBounds)) {
        setTimeout(() => {
          realmWindow?.setFullScreen(isFullScreen);
          if (isUsableBounds(lastWindowMetadata?.lastWindowBounds)) {
            realmWindow?.setBounds(lastWindowMetadata.lastWindowBounds);
          }
          realmWindow?.webContents.send('set-fullscreen', isFullScreen);
        }, 0);
      }
    }
  });

  mouseOverlayWindow = createMouseOverlayWindow(realmWindow, realmService);

  menuBuilder = null;

  menuBuilder = new MenuBuilder(realmWindow);
  menuBuilder.buildMenu();

  const realmImage = nativeImage.createFromPath(getAssetPath('icon.png'));
  if (isMac) {
    const macDock = app.dock;
    if (!macDock) return;

    // Change dock icon to realm icon.
    macDock.setIcon(realmImage);
    // Update dock menu to include 'Switch to Chat' menu item.
    updateMacDockMenu(macDock, 'realm');
  } else {
    // On Windows we are able to change the icon of the window itself.
    realmWindow.setIcon(realmImage);
  }

  realmWindow.on('close', () => {
    realmWindow = null;
  });

  mouseOverlayWindow.on('close', () => {
    mouseOverlayWindow = null;
  });
};

export const bootStandaloneChat = () => {
  store.set('isStandaloneChat', true);

  if (!realmService) {
    realmService = new RealmService();
  }

  if (realmWindow && !realmWindow.isDestroyed()) {
    // We need to window the window before closing it, otherwise
    // the Mac menubar isn't reliably restored from simple fullscreen.
    windowWindow(realmWindow, null);
    realmWindow.destroy();
  }

  realmWindow = null;

  setRealmCursor(false);
  standaloneChatWindow = createStandaloneChatWindow();
  mouseOverlayWindow = createMouseOverlayWindow(
    standaloneChatWindow,
    realmService
  );

  menuBuilder = null;

  menuBuilder = new MenuBuilder(standaloneChatWindow);
  menuBuilder.buildMenu();

  const standaloneImage = nativeImage.createFromPath(
    getAssetPath('standalone-chat-icon.png')
  );
  if (isMac) {
    const macDock = app.dock;
    if (!macDock) return;

    // Change dock icon to standalone chat icon.
    macDock.setIcon(standaloneImage);

    // Update dock menu to include 'Switch to Realm' menu item.
    updateMacDockMenu(macDock, 'standalone-chat');
  } else {
    // On Windows we are able to change the icon of the window itself.
    standaloneChatWindow.setIcon(standaloneImage);
  }

  standaloneChatWindow.on('close', () => {
    standaloneChatWindow = null;
  });
};

// Linux: drivers that crash the GPU process make Realm fall back by itself.
// On Linux a second Realm only passes its realm:// link to this one.
const isFirstRealm =
  GpuFallback.start() && DeepLinkHelper.claimSingleInstance();

app
  .whenReady()
  .then(() => {
    if (!isFirstRealm) return;
    installTrunkBridge();
    // Boot whatever the user last used.
    if (store.get('isStandaloneChat')) {
      bootStandaloneChat();
    } else {
      bootRealm();
    }
    // then look for a new version, saying nothing unless there is one
    setTimeout(
      () => checkForUpdates(realmWindow ?? null, 'quiet'),
      5000
    );
    // and again every six hours, for Realms left open
    setInterval(
      () => checkForUpdates(realmWindow ?? null, 'quiet'),
      6 * 60 * 60 * 1000
    );

    app.on('before-quit', () => {
      if (realmWindow?.isSimpleFullScreen() || realmWindow?.isFullScreen()) {
        realmService?.setLastFullscreenStatus(true);
      } else {
        realmService?.setLastFullscreenStatus(false);
      }
      const bounds = realmWindow?.getBounds();
      if (isUsableBounds(bounds)) {
        realmService?.setLastWindowBounds(bounds);
      }

      // For Macs with camera notch we're using simple fullscreen,
      // then this is required to exit the app.
      if (isMacWithCameraNotch()) {
        realmWindow?.isClosable() && realmWindow?.close();
        standaloneChatWindow?.isClosable() && standaloneChatWindow?.close();
        app.exit();
      }
    });
  })
  .catch(console.error);
