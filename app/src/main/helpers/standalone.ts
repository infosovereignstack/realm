import { BrowserWindow, ipcMain, screen } from 'electron';

import { bootRealm, bootStandaloneChat } from '../main';

type Resize = {
  edge: string;
  start: Electron.Rectangle;
  pointer: Electron.Point;
};
const resizing = new Map<number, Resize>();
const MIN_WIDTH = 360;
const MIN_HEIGHT = 280;

/**
 * Resize a window from a wide in-page edge: the native edge of a macOS
 * window is only a few pixels. The pointer is read from the screen, so the
 * page's own coordinates never drift as the window changes under it.
 */
const registerResizeListeners = () => {
  ipcMain.removeAllListeners('window-resize-start');
  ipcMain.removeAllListeners('window-resize-move');
  ipcMain.removeAllListeners('window-resize-end');

  ipcMain.on('window-resize-start', (event, edge: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isFullScreen() || win.isSimpleFullScreen()) return;
    resizing.set(event.sender.id, {
      edge,
      start: win.getBounds(),
      pointer: screen.getCursorScreenPoint(),
    });
  });

  ipcMain.on('window-resize-move', (event) => {
    const r = resizing.get(event.sender.id);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!r || !win || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const dx = p.x - r.pointer.x;
    const dy = p.y - r.pointer.y;
    let { x, y, width, height } = r.start;
    if (r.edge.includes('e')) width = Math.max(MIN_WIDTH, r.start.width + dx);
    if (r.edge.includes('s')) height = Math.max(MIN_HEIGHT, r.start.height + dy);
    if (r.edge.includes('w')) {
      width = Math.max(MIN_WIDTH, r.start.width - dx);
      x = r.start.x + r.start.width - width;
    }
    if (r.edge.includes('n')) {
      height = Math.max(MIN_HEIGHT, r.start.height - dy);
      y = r.start.y + r.start.height - height;
    }
    win.setBounds({ x, y, width, height });
  });

  ipcMain.on('window-resize-end', (event) => {
    resizing.delete(event.sender.id);
  });
};

const registerListeners = () => {
  registerResizeListeners();
  ipcMain.removeHandler('set-standalone-chat');
  ipcMain.removeHandler('is-standalone-chat');

  ipcMain.handle('set-standalone-chat', (_, isStandaloneChat) => {
    // Create a throwaway window so the main process remains open.
    const throwawayWindow = new BrowserWindow({
      show: false,
    });

    if (isStandaloneChat) {
      bootStandaloneChat();
    } else {
      bootRealm();
    }

    throwawayWindow.close();
  });

  ipcMain.handle('is-standalone-chat', () => {
    // Is standalone if one of the windows has the title 'Realm Chat'
    return BrowserWindow.getAllWindows().some(
      (window) => window.getTitle() === 'Realm Chat'
    );
  });
};

export const StandaloneHelper = { registerListeners };
