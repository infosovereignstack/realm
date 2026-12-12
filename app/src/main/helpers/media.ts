import {
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  session,
  systemPreferences,
} from 'electron';
import { download } from 'electron-dl';
import Store from 'electron-store';

import { MediaAccess, MediaAccessStatus } from '../../os/types';
import { isMac, isWindows } from './env';

/**
 * Per-app microphone and camera choices, set in Settings > System >
 * Permissions. An app is named by its URL: /apps/<desk>/... is <desk>, a
 * page like /notes is "notes", and Realm's own window (Party Lines) is
 * "realm". Anything not switched off is allowed.
 */
type AppPermissions = Record<string, { mic?: boolean; camera?: boolean }>;
const permissionStore = new Store();
const getAppPermissions = (): AppPermissions =>
  (permissionStore.get('appPermissions') as AppPermissions) ?? {};

export const appKeyForUrl = (url: string): string => {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return 'realm';
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] === 'apps' && parts[1]) return parts[1];
    return parts[0] ?? 'realm';
  } catch {
    return 'realm';
  }
};

const allowed = (url: string, kinds: ('mic' | 'camera')[]) => {
  const choice = getAppPermissions()[appKeyForUrl(url)] ?? {};
  return kinds.every((k) => choice[k] !== false);
};

let permissionHandlersSet = false;
const setPermissionHandlers = () => {
  if (permissionHandlersSet) return;
  permissionHandlersSet = true;
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission !== 'media') return callback(true);
    const types = (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? [];
    const kinds: ('mic' | 'camera')[] = [];
    if (types.includes('audio')) kinds.push('mic');
    if (types.includes('video')) kinds.push('camera');
    const url = details.requestingUrl || webContents.getURL();
    callback(allowed(url, kinds.length ? kinds : ['mic']));
  });
  ses.setPermissionCheckHandler((_wc, permission, origin, details) => {
    if (permission !== 'media') return true;
    const type = (details as any)?.mediaType;
    const url = (details as any)?.requestingUrl || origin;
    if (type === 'video') return allowed(url, ['camera']);
    if (type === 'audio') return allowed(url, ['mic']);
    return true;
  });
};

const registerListeners = (mainWindow: BrowserWindow) => {
  setPermissionHandlers();
  ipcMain.removeHandler('get-app-permissions');
  ipcMain.removeHandler('set-app-permission');
  ipcMain.handle('get-app-permissions', () => getAppPermissions());
  ipcMain.handle(
    'set-app-permission',
    (_, app: string, kind: 'mic' | 'camera', on: boolean) => {
      const all = getAppPermissions();
      all[app] = { ...all[app], [kind]: on };
      permissionStore.set('appPermissions', all);
      return all;
    }
  );

  ipcMain.removeHandler('ask-for-mic');
  ipcMain.removeHandler('ask-for-camera');
  ipcMain.removeHandler('ask-for-screen');
  ipcMain.removeHandler('get-media-status');
  ipcMain.removeHandler('download-url-as-file');

  ipcMain.handle('ask-for-mic', async (): Promise<MediaAccessStatus> => {
    await systemPreferences.askForMediaAccess('microphone');
    return systemPreferences.getMediaAccessStatus('microphone');
  });
  ipcMain.handle('ask-for-camera', async (): Promise<MediaAccessStatus> => {
    await systemPreferences.askForMediaAccess('camera');
    return systemPreferences.getMediaAccessStatus('camera');
  });

  ipcMain.handle('ask-for-screen', async (): Promise<void | boolean> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
    });

    if (systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
      return false;
    }
    const videoOptionsMenu = Menu.buildFromTemplate(
      sources
        .filter((source) => source.name !== 'Mouse Overlay')
        .map((source) => {
          return {
            label: source.name,
            icon: source.thumbnail,
            click: () =>
              mainWindow.webContents.send('set-screenshare-source', source),
          };
        })
    );

    videoOptionsMenu.popup();
  });

  ipcMain.handle('get-media-status', (_event): MediaAccess => {
    if (!isMac && !isWindows) {
      return {
        camera: 'unknown',
        mic: 'unknown',
        screen: 'unknown',
      };
    }

    const camera = systemPreferences.getMediaAccessStatus('camera');
    const mic = systemPreferences.getMediaAccessStatus('microphone');
    const screen = systemPreferences.getMediaAccessStatus('screen');

    return {
      camera,
      mic,
      screen,
    };
  });

  ipcMain.on('download-url-as-file', (_event, { url }) => {
    const win = BrowserWindow.getFocusedWindow();
    if (win) {
      download(win, url, { saveAs: true });
    }
  });
};

export const MediaHelper = { registerListeners };
