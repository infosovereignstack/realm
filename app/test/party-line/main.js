// Electron driver for the party-line test. Uses the real trunk.bridge
// (realm-trunk://protocol.js from the ship, Origin dropped for the call
// server, .status fetched in main), then opens one window per ship.
//
//   SHIP_URL=http://127.0.0.1:8090 electron main.js \
//     'http://127.0.0.1:9080/harness/index.html?role=host&code=...' \
//     'http://127.0.0.1:9081/harness/index.html?role=member&code=...'
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// registers the realm-trunk scheme at import, before ready
const bridge = require('./build/bridge.js');

const urls = process.argv.slice(2).filter((a) => a.startsWith('http'));
const TIMEOUT = 60_000;

app.whenReady().then(async () => {
  bridge.installTrunkBridge();
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(true));
  session.defaultSession.setPermissionCheckHandler(() => true);
  ipcMain.handle('sfu-status', (_e, loc) => bridge.fetchSfuStatus(loc));
  const wins = urls.map((url) => {
    const w = new BrowserWindow({
      show: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
      },
    });
    w.webContents.on('console-message', (e) =>
      console.error(`[page] ${e.message}`)
    );
    w.loadURL(url);
    return w;
  });
  const end = Date.now() + TIMEOUT;
  let results = [];
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 1000));
    results = await Promise.all(
      wins.map((w) => w.webContents.executeJavaScript('window.results'))
    );
    const done = results.every(
      (r) =>
        r &&
        (r.error ||
          (r.audioFrom.length >= urls.length - 1 &&
            r.chat.length >= urls.length &&
            r.data.length >= urls.length - 1))
    );
    if (done) break;
  }
  // give the member's mute a moment to land on the host
  await new Promise((r) => setTimeout(r, 3000));
  results = await Promise.all(
    wins.map((w) => w.webContents.executeJavaScript('window.results'))
  );
  console.log(JSON.stringify(results, null, 2));
  app.exit(0);
});
