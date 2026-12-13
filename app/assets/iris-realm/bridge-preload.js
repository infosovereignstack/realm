// Preload for Realm's hidden Iris bridge page (realm-bridge.html); see
// src/main/helpers/iris.ts.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('realmBridge', {
  invoke: (channel, arg) => ipcRenderer.invoke('iris:bridge', channel, arg),
});
