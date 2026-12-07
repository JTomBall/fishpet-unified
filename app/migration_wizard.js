'use strict';

// Post-migration mode & cloud addon selection wizard for legacy GLM / PUB users upgraded to FishPet Unified.
const path = require('path');

function createMigrationWizardController({
  appDir,
  BrowserWindow,
  ipcMain,
  getPort,
  getState,
  onApply,
  onSkip,
  onClosed,
  log = () => {},
}) {
  let wizWin = null;
  let closedNotified = false;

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

  function openWindow() {
    if (wizWin && !wizWin.isDestroyed()) {
      try { wizWin.show(); wizWin.focus(); } catch {}
      return true;
    }
    const port = typeof getPort === 'function' ? getPort() : 0;
    if (!port) return false;
    closedNotified = false;
    try {
      wizWin = new BrowserWindow({
        width: 560,
        height: 700,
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
        if (!closedNotified) {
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

  return { openWindow };
}

module.exports = { createMigrationWizardController };
