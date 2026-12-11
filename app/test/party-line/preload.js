const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  sfuStatus: (location) => ipcRenderer.invoke('sfu-status', location),
});
