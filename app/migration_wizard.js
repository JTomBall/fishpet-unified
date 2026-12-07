'use strict';

// Post-migration mode, latest-version check, & cloud addon wizard for legacy GLM / PUB users upgraded to FishPet Unified.
const path = require('path');

function createMigrationWizardController({
  appDir,
  BrowserWindow,
  ipcMain,
  getPort,
  getState,
  onCheckUpdate,
  onInstallUpdate,
  onApply,
  onSkip,
  onClosed,
  log = () => {},
}) {
  let wizWin = null;
  let closedNotified = false;
  let updatingToLatest = false;

  function notifyClosedOnce(result) {
    if (closedNotified) return;
    closedNotified = true;
    try { if (typeof onClosed === 'function') onClosed(result); } catch {}
  }

  ipcMain.handle('pet:migration-wizard-state', () => {
    try { return { ok: true, ...getState() }; } catch (err) {
      return { ok: false, error: (err && err.message) || 'state-error' };
    }
  });

  ipcMain.handle('pet:migration-wizard-check-update', async () => {
    try {
      if (typeof onCheckUpdate !== 'function') return { ok: false, error: 'updater-unavailable' };
      return await onCheckUpdate();
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'update-check-failed' };
    }
  });

  ipcMain.handle('pet:migration-wizard-install-update', async () => {
    try {
      if (typeof onInstallUpdate !== 'function') return { ok: false, error: 'updater-unavailable' };
      updatingToLatest = true;
      const res = await onInstallUpdate();
      if (!res || res.ok === false) updatingToLatest = false;
      return res;
    } catch (err) {
      updatingToLatest = false;
      return { ok: false, error: (err && err.message) || 'update-install-failed' };
    }
  });

  ipcMain.handle('pet:migration-wizard-apply', async (_event, payload) => {
    try {
      const res = await onApply(payload || {});
      if (res && res.ok) {
        setTimeout(() => {
          try { if (wizWin && !wizWin.isDestroyed()) wizWin.close(); } catch {}
        }, res.restarting ? 650 : 120);
        notifyClosedOnce(res);
      }
      return res;
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'apply-failed' };
    }
  });

  ipcMain.handle('pet:migration-wizard-skip', () => {
    try { if (typeof onSkip === 'function') onSkip(); } catch {}
    try { if (wizWin && !wizWin.isDestroyed()) wizWin.close(); } catch {}
    notifyClosedOnce({ ok: true, skipped: true });
    return { ok: true };
  });

  function sendUpdateEvent(payload) {
    try {
      if (wizWin && !wizWin.isDestroyed() && wizWin.webContents && !wizWin.webContents.isDestroyed()) {
        wizWin.webContents.send('pet:update-event', payload);
      }
    } catch {}
  }

  function openWindow() {
    if (wizWin && !wizWin.isDestroyed()) {
      try { wizWin.show(); wizWin.focus(); } catch {}
      return true;
    }
    const port = typeof getPort === 'function' ? getPort() : 0;
    if (!port) return false;
    closedNotified = false;
    updatingToLatest = false;
    try {
      wizWin = new BrowserWindow({
        width: 560,
        height: 730,
        resizable: false,
        minimizable: false,
        maximizable: false,
        center: true,
        title: '大肥鱼统合版 · 迁移模式与组件向导',
        backgroundColor: '#f5fbff',
        webPreferences: {
          preload: path.join(appDir, 'migration-wizard-preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      wizWin.setMenu?.(null);
      wizWin.on('closed', () => {
        wizWin = null;
        // If closing because we are applying a newer Unified patch, do NOT mark wizard done
        // so the wizard cleanly re-opens on the freshly upgraded latest version!
        if (!closedNotified && !updatingToLatest) {
          try { if (typeof onSkip === 'function') onSkip(); } catch {}
          notifyClosedOnce({ ok: true, closed: true });
        }
      });
      wizWin.loadURL(`http://127.0.0.1:${port}/app/migration-wizard.html`).catch((err) => {
        log('migration-wizard load failed: ' + ((err && err.message) || err));
      });
      log('migration-wizard opened');
      return true;
    } catch (err) {
      log('migration-wizard create failed: ' + ((err && err.message) || err));
      return false;
    }
  }

  return { openWindow, sendUpdateEvent };
}

module.exports = { createMigrationWizardController };
