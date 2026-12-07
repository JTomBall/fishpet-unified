'use strict';

// Unified Cloud Addon Manager
// Downloads, verifies (SHA-256), installs, and uninstalls optional feature packs
// hosted as GitHub Release assets on JTomBall/fishpet-unified.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');

const RELEASE_API_URL = 'https://api.github.com/repos/JTomBall/fishpet-unified/releases/latest';
const MIRROR_PREFIXES = ['https://gh-proxy.org/', 'https://gh-proxy.com/'];

const ADDON_CATALOG = [
  {
    id: 'dsh-bridge',
    name: 'DSH 深度桥接插件',
    desc: '本机 DeepSeek Harness 自动发现、托盘无感收纳与情绪记忆插件（DSH 模式推荐）',
    sizeHint: '约 0.3 MB',
    assetName: 'addon-dsh-bridge.zip',
    checkFiles: ['app/dsh_setup.js', 'app/dsh_tray.js', 'plugin/fishpet-emotion.tgz'],
    ownedPaths: ['app/dsh_setup.js', 'app/dsh_tray.js', 'app/dsh-window-ctl.ps1', 'plugin/fishpet-emotion.tgz'],
  },
  {
    id: 'mobile-notify',
    name: 'Telegram / Bark 手机推送',
    desc: 'Telegram /work & /chat 单侧严格接收、/voice 语音开关、桌面双向同步与 Bark 推送',
    sizeHint: '约 0.03 MB',
    assetName: 'addon-mobile-notify.zip',
    checkFiles: ['app/mobile_notify.js'],
    ownedPaths: ['app/mobile_notify.js'],
  },
  {
    id: 'hw-sensor',
    name: '硬件温度传感监控',
    desc: '.NET 4.8 无头按需传感桥，支持读取 CPU / 显卡 / 主板实时温度（空闲 5 分钟自动退出）',
    sizeHint: '约 1.3 MB',
    assetName: 'addon-hw-sensor.zip',
    checkFiles: ['app/tools/sensor/fishpet-sensor.exe'],
    ownedPaths: ['app/tools/sensor'],
  },
  {
    id: 'cloud-sync',
    name: 'MEGA 云备份 & Apple 日历',
    desc: 'MEGA 端到端加密云同步、本地保险箱与 Apple CalDAV / ICS 订阅日历',
    sizeHint: '约 0.4 MB',
    assetName: 'addon-cloud-sync.zip',
    checkFiles: ['app/mega_backup.js', 'app/apple_caldav.js'],
    ownedPaths: [
      'app/mega_backup.js',
      'app/backup_vault.js',
      'app/apple_caldav.js',
      'app/calendar-ics.js',
      'app/vendor/megajs-pkg',
    ],
  },
];

function uniqueUrls(urls) {
  const seen = new Set();
  return urls.filter((u) => {
    const s = String(u || '').trim();
    if (!s || seen.has(s)) return false;
    seen.add(s);
    return true;
  });
}

function withMirrors(url) {
  const s = String(url || '').trim();
  if (!/^https:\/\/(?:api\.)?github\.com\//i.test(s)) return [s];
  if (process.env.FISH_PET_DOWNLOAD_MIRROR === '0') return [s];
  return uniqueUrls([...MIRROR_PREFIXES.map((p) => p + s), s]);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchReleaseMetadata() {
  const urls = withMirrors(RELEASE_API_URL);
  let lastErr = 'release-feed-unavailable';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(url, {
        headers: { 'User-Agent': 'FishPet-Unified-ModuleManager', Accept: 'application/vnd.github+json' },
      }, 20000);
      if (!res.ok) { lastErr = `http-${res.status}`; continue; }
      const json = await res.json();
      if (json && Array.isArray(json.assets)) return { ok: true, release: json };
      lastErr = 'invalid-release-json';
    } catch (err) {
      lastErr = (err && err.message) || 'fetch-error';
    }
  }
  return { ok: false, error: lastErr };
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex').toLowerCase();
}

function parseSha256(text) {
  const m = String(text || '').match(/\b[a-f0-9]{64}\b/i);
  return m ? m[0].toLowerCase() : '';
}

async function expandZipToDir(zipPath, destDir) {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const esc = (v) => String(v).replace(/'/g, "''");
  const cmd = `Expand-Archive -LiteralPath '${esc(zipPath)}' -DestinationPath '${esc(destDir)}' -Force`;
  return new Promise((resolve) => {
    const child = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], {
      windowsHide: true,
    });
    child.on('exit', (code) => resolve(code === 0));
    child.on('error', () => resolve(false));
  });
}

function createModuleManager({ rootDir, log = () => {} }) {
  const root = path.resolve(rootDir);
  const busy = new Set();

  function isInstalled(addon) {
    return addon.checkFiles.every((rel) => fs.existsSync(path.join(root, rel)));
  }

  function list() {
    return ADDON_CATALOG.map((addon) => ({
      id: addon.id,
      name: addon.name,
      desc: addon.desc,
      sizeHint: addon.sizeHint,
      assetName: addon.assetName,
      installed: isInstalled(addon),
      busy: busy.has(addon.id),
    }));
  }

  async function install(id) {
    const addon = ADDON_CATALOG.find((a) => a.id === id);
    if (!addon) return { ok: false, error: 'unknown-addon' };
    if (busy.has(id)) return { ok: false, error: 'addon-busy' };
    busy.add(id);
    const tmpZip = path.join(os.tmpdir(), `fishpet-addon-${id}-${Date.now()}.zip`);
    try {
      log(`addon install start id=${id}`);
      const feed = await fetchReleaseMetadata();
      if (!feed.ok) return { ok: false, error: feed.error || 'feed-failed' };
      const assets = feed.release.assets || [];
      const asset = assets.find((a) => String(a.name || '').toLowerCase() === addon.assetName.toLowerCase());
      if (!asset || !asset.browser_download_url) {
        return { ok: false, error: 'addon-asset-not-found' };
      }

      // Resolve expected SHA-256 from asset digest or .sha256 sidecar
      let expectedSha = '';
      if (asset.digest && /^sha256:/i.test(String(asset.digest))) {
        expectedSha = parseSha256(String(asset.digest).replace(/^sha256:/i, ''));
      }
      if (!expectedSha) {
        const shaAsset = assets.find((a) => String(a.name || '').toLowerCase() === (addon.assetName + '.sha256').toLowerCase());
        if (shaAsset && shaAsset.browser_download_url) {
          for (const u of withMirrors(shaAsset.browser_download_url)) {
            try {
              const r = await fetchWithTimeout(u, { headers: { 'User-Agent': 'FishPet-Unified-ModuleManager' } }, 15000);
              if (r.ok) {
                expectedSha = parseSha256(await r.text());
                if (expectedSha) break;
              }
            } catch {}
          }
        }
      }

      let downloaded = false;
      let lastErr = 'download-failed';
      for (const u of withMirrors(asset.browser_download_url)) {
        try {
          const res = await fetchWithTimeout(u, { headers: { 'User-Agent': 'FishPet-Unified-ModuleManager' } }, 120000);
          if (!res.ok || !res.body) { lastErr = `http-${res.status}`; continue; }
          const ws = fs.createWriteStream(tmpZip);
          for await (const chunk of res.body) {
            if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
          }
          await new Promise((r, j) => ws.end((e) => (e ? j(e) : r())));
          if (expectedSha) {
            const actualSha = await sha256File(tmpZip);
            if (actualSha !== expectedSha) {
              lastErr = 'sha256-mismatch';
              try { fs.unlinkSync(tmpZip); } catch {}
              continue;
            }
          }
          downloaded = true;
          break;
        } catch (err) {
          lastErr = (err && err.message) || 'download-error';
          try { fs.unlinkSync(tmpZip); } catch {}
        }
      }
      if (!downloaded) return { ok: false, error: lastErr };

      const extracted = await expandZipToDir(tmpZip, root);
      if (!extracted) return { ok: false, error: 'extract-failed' };
      log(`addon install ok id=${id}`);
      return { ok: true, id, installed: isInstalled(addon), needsRestart: true, addons: list() };
    } finally {
      busy.delete(id);
      try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch {}
    }
  }

  function uninstall(id) {
    const addon = ADDON_CATALOG.find((a) => a.id === id);
    if (!addon) return { ok: false, error: 'unknown-addon' };
    if (busy.has(id)) return { ok: false, error: 'addon-busy' };
    try {
      for (const rel of addon.ownedPaths) {
        const target = path.join(root, rel);
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true });
        }
      }
      log(`addon uninstall ok id=${id}`);
      return { ok: true, id, installed: isInstalled(addon), needsRestart: true, addons: list() };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'uninstall-failed' };
    }
  }

  return { list, install, uninstall, catalog: ADDON_CATALOG };
}

module.exports = { createModuleManager, ADDON_CATALOG };
