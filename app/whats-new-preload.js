'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('whatsNew', {
  getData: () => ipcRenderer.invoke('pet:whats-new-data'),
  installAddon: (id) => ipcRenderer.invoke('pet:whats-new-install-addon', id),
  dismissAddon: (id) => ipcRenderer.invoke('pet:whats-new-dismiss-addon', id),
  openAddon: (id) => ipcRenderer.invoke('pet:whats-new-open-addon', id),
  restartNow: () => ipcRenderer.invoke('pet:whats-new-restart'),
  close: () => ipcRenderer.send('pet:whats-new-close'),
});
