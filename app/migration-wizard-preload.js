'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('migrationWizard', {
  getState: () => ipcRenderer.invoke('pet:migration-wizard-state'),
  checkUpdate: () => ipcRenderer.invoke('pet:migration-wizard-check-update'),
  installUpdate: () => ipcRenderer.invoke('pet:migration-wizard-install-update'),
  onUpdateEvent: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_e, payload) => { try { cb(payload); } catch {} };
    ipcRenderer.on('pet:update-event', handler);
    return () => { try { ipcRenderer.removeListener('pet:update-event', handler); } catch {} };
  },
  installAddon: (id) => ipcRenderer.invoke('pet:addons-install', id, { source: 'wizard', silentPrompt: true }),
  uninstallAddon: (id) => ipcRenderer.invoke('pet:addons-uninstall', id),
  apply: (payload) => ipcRenderer.invoke('pet:migration-wizard-apply', payload),
  skip: () => ipcRenderer.invoke('pet:migration-wizard-skip'),
});
