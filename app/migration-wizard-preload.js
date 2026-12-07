'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('migrationWizard', {
  getState: () => ipcRenderer.invoke('pet:migration-wizard-state'),
  installAddon: (id) => ipcRenderer.invoke('pet:addons-install', id),
  apply: (payload) => ipcRenderer.invoke('pet:migration-wizard-apply', payload),
  skip: () => ipcRenderer.invoke('pet:migration-wizard-skip'),
});
