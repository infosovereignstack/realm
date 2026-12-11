import { app, session } from 'electron';
import log from 'electron-log';
import { ElectronBlocker } from '@ghostery/adblocker-electron';
import fs from 'fs';
import path from 'path';

import { isDevelopment, isProduction } from './helpers/env';

log.create('main');
log.catchErrors();
log.transports.file.level = 'info';
log.transports.file.resolvePath = () =>
  path.join(app.getPath('userData'), 'main.log');

// Ad blocking for the built-in browser. Optional: if the lists can't be
// fetched, the browser simply works without it.
ElectronBlocker.fromPrebuiltAdsAndTracking(fetch)
  .then((blocker) => {
    blocker.enableBlockingInSession(session.fromPartition('browser-webview'));
  })
  .catch((e) => log.warn('adblocker unavailable:', e?.message ?? e));

process.on('uncaughtException', (err) => {
  try {
    fs.appendFileSync('realmlog.txt', err.stack || err.message);
  } catch (e) {
    console.log(e);
  }
});

if (isProduction) {
  const sourceMapSupport = require('source-map-support');
  sourceMapSupport.install();
}

if (isDevelopment) require('electron-debug')();
