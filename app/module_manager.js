'use strict';

// Unified Cloud Addon Manager
// Downloads, verifies (SHA-256), installs, and uninstalls optional feature packs
// hosted as GitHub Release assets on JTomBall/fishpet-unified.
// Hardened for China GFW networks: prioritizes Tencent EdgeOne mirror + multi-mirror
// fallback + Zero-API direct latest/download fallback (immune to GitHub API 403 rate limits).

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { pipeline } = require('stream/promises');

const RELEASE_API_URL = 'https://api.github.com/repos/JTomBall/fishpet-unified/releases/latest';
const LATEST_DOWNLOAD_BASE = 'https://github.com/JTomBall/fishpet-unified/releases/latest/download';
const API_MIRROR_PREFIXES = [
  'https://edgeone.gh-proxy.com/',
  'https://gh-proxy.org/',
  'https://gh-proxy.com/',
];
const DOWNLOAD_MIRROR_PREFIXES = [
  'https://edgeone.gh-proxy.com/',
  'https://gh-proxy.org/',
  'https://gh-proxy.com/',
  'https://ghfast.top/',
];

const ADDON_CATALOG = [
  {
    id: 'dsh-bridge',
    name: 'DSH 深度桥接插件',
    desc: '本机 DeepSeek Harness 自动发现、托盘无感收纳与情绪记忆插件（DSH 模式推荐）',
    sizeHint: '约 0.3 MB',
    assetName: 'addon-dsh-bridge.zip',
    checkFiles: ['app/dsh_setup.js', 'app/dsh_tray.js', 'plugin/fishpet-emotion.tgz'],
    ownedPaths: ['app/dsh_setup.js', 'app/dsh_tray.js', 'app/dsh-window-ctl.ps1', 'app/dsh-window-ctl.exe', 'plugin/fishpet-emotion.tgz'],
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
    name: '硬件温度传感与风扇温控（必装）',
    desc: '【强制安全模块】.NET 4.8 无头按需温度传感桥 + 主板风扇调速工具（未安装温度传感模块时禁止桌宠接管风扇，防止无温控保护引发过热）',
    sizeHint: '约 2.1 MB',
    required: true,
    assetName: 'addon-hw-sensor.zip',
    checkFiles: ['app/tools/sensor/fishpet-sensor.exe', 'app/tools/lhm-fanctl.exe'],
    ownedPaths: [
      'app/tools/sensor',
      'app/tools/lhm-fanctl.exe',
      'app/tools/lhm-fanctl.dll',
      'app/tools/lhm-fanctl.deps.json',
      'app/tools/lhm-fanctl.runtimeconfig.json',
      'app/tools/LibreHardwareMonitorLib.dll',
      'app/tools/HidSharp.dll',
      'app/tools/DiskInfoToolkit.dll',
      'app/tools/RAMSPDToolkit-NDD.dll',
      'app/tools/BlackSharp.Core.dll',
      'app/tools/System.IO.Ports.dll',
      'app/tools/System.Management.dll',
    ],
  },
  {
    id: 'cloud-sync',
    name: 'MEGA 云备份 & Apple 日历',
    desc: 'MEGA 端到端加密云同步、本地保险箱与 Apple CalDAV / ICS 订阅日历',
    sizeHint: '约 0.4 MB',
    assetName: 'addon-cloud-sync.zip',
    addedInVersion: '1.0',
    checkFiles: ['app/mega_backup.js', 'app/apple_caldav.js'],
    ownedPaths: [
      'app/mega_backup.js',
      'app/backup_vault.js',
      'app/apple_caldav.js',
      'app/calendar-ics.js',
      'app/vendor/megajs-pkg',
    ],
  },
  {
    id: 'game-calendar',
    name: '🎮 二游更新日历',
    desc: '米家5游/鸣潮/异环/方舟/终末地/少前2/1999/蓝色旅谣/蔚蓝档案等14款二游倒计时、6个月折叠日历、单游戏独立周期副本与大肥鱼口癖外部声源播报',
    sizeHint: '约 0.03 MB',
    assetName: 'addon-game-calendar.zip',
    addedInVersion: '1.11',
    hotActivate: true,
    checkFiles: ['app/game_calendar.js', 'app/game-calendar-window.html'],
    ownedPaths: ['app/game_calendar.js', 'app/game-calendar-window.html'],
  },
  {
    id: 'portfolio-guard',
    name: '💰 持仓收益 & 锁盈抛售哨兵',
    desc: '持仓购入记账与实时盈亏、固定门槛锁盈/追踪移动止盈双模式三联警报、盘前/收盘每日复盘卡与桌面可视化进度条面板（通用支持 A股/港股/美股/日股）',
    sizeHint: '约 0.02 MB',
    assetName: 'addon-portfolio-guard.zip',
    addedInVersion: '1.17',
    hotActivate: true,
    checkFiles: ['app/portfolio_tracker.js', 'app/profit_guard.js', 'app/market_ritual.js'],
    ownedPaths: ['app/portfolio_tracker.js', 'app/profit_guard.js', 'app/market_ritual.js'],
  },
  {
    id: 'doc-scanner',
    name: '📄 生活单据拍照入日历',
    desc: '基于内置免费多模态视觉模型，Telegram 拍照一键识别快递不在票/预约单/账单/行程单中的日期、时间、番号与地点，直写 iCloud/本地日历（含精确到达路线）与强提醒',
    sizeHint: '约 0.01 MB',
    assetName: 'addon-doc-scanner.zip',
    addedInVersion: '1.17',
    hotActivate: true,
    checkFiles: ['app/doc_scanner.js'],
    ownedPaths: ['app/doc_scanner.js'],
  },
  {
    id: 'mail-parcel',
    name: '✉️ 多邮箱 IMAP 管家 & 快递追踪',
    desc: '纯标准 IMAP 支持 Gmail / QQ / Foxmail / 网易163·126 / iCloud / Yahoo JP 及自定义邮箱：新邮件自动标已读并安全分类归档（0删除）、每日定时汇总防刷屏（默认12:40/18:00），并自动抓快递单号与送达识图定位',
    sizeHint: '约 0.03 MB',
    assetName: 'addon-mail-parcel.zip',
    addedInVersion: '1.19',
    hotActivate: true,
    checkFiles: ['app/mail_parcel_manager.js', 'app/gmail_imap.js', 'app/parcel_tracker.js'],
    ownedPaths: ['app/mail_parcel_manager.js', 'app/gmail_imap.js', 'app/parcel_tracker.js'],
  },
  {
    id: 'expense-ledger',
    name: '💳 双银行记账 & PDF 自动对账',
    desc: 'MUFG / SMBC 多银行分账管理、邮箱探针 0-Token 自动记账、直传银行入出金明细 PDF 纯本地平账到 ¥0，支持 /chat 口语记录残高、本月消费汇总与商户退款核查',
    sizeHint: '约 0.11 MB',
    assetName: 'addon-expense-ledger.zip',
    addedInVersion: '1.20',
    hotActivate: true,
    checkFiles: ['app/expense_ledger.js', 'app/vendor/adobe-japan1-ucs2.json.gz'],
    ownedPaths: ['app/expense_ledger.js', 'app/vendor/adobe-japan1-ucs2.json.gz'],
  },
  {
    id: 'qq-pet-sync',
    name: '🔗 QQ 群记忆脱敏联动',
    desc: '默认关闭、纯自愿开启：通过 QQ 机器人获取一次性 6 位绑定码，仅在本地提炼脱敏兴趣与二游标签双向同步（绝不上传原始聊天记录），随时可一键解绑清空',
    sizeHint: '约 0.01 MB',
    assetName: 'addon-qq-pet-sync.zip',
    addedInVersion: '1.24',
    hotActivate: true,
    checkFiles: ['app/qq_pet_sync.js'],
    ownedPaths: ['app/qq_pet_sync.js'],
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

function withMirrors(url, { isApi = false } = {}) {
  const s = String(url || '').trim();
  if (!/^https:\/\/(?:api\.)?github\.com\//i.test(s)) return [s];
  if (process.env.FISH_PET_DOWNLOAD_MIRROR === '0') return [s];
  const prefixes = isApi ? API_MIRROR_PREFIXES : DOWNLOAD_MIRROR_PREFIXES;
  return uniqueUrls([...prefixes.map((p) => p + s), s]);
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchReleaseMetadata(fetchImpl) {
  const urls = withMirrors(RELEASE_API_URL, { isApi: true });
  let lastErr = 'release-feed-unavailable';
  for (const url of urls) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, {
        headers: { 'User-Agent': 'FishPet-Unified-ModuleManager', Accept: 'application/vnd.github+json' },
      }, 10000);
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

function isZipFile(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const hdr = Buffer.alloc(2);
    const n = fs.readSync(fd, hdr, 0, 2, 0);
    fs.closeSync(fd);
    return n === 2 && hdr[0] === 0x50 && hdr[1] === 0x4b;
  } catch {
    return false;
  }
}

function stopProcessesUnderDir(targetDir) {
  try {
    const full = path.resolve(targetDir).replace(/\\+$/, '') + '\\';
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const esc = full.replace(/'/g, "''");
    const cmd = `$f='${esc}'; $c=@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($f,[StringComparison]::OrdinalIgnoreCase) }); if($c.Count){ Stop-Process -Id ($c.ProcessId) -Force -ErrorAction SilentlyContinue }`;
    execFileSync(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd], {
      windowsHide: true,
      timeout: 8000,
      stdio: 'ignore',
    });
  } catch {}
}

async function rmWithRetry(targetPath, retries = 4) {
  let lastErr = null;
  for (let i = 0; i < retries; i++) {
    try {
      if (!fs.existsSync(targetPath)) return true;
      fs.rmSync(targetPath, { recursive: true, force: true });
      return true;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  throw lastErr || new Error('rm-failed');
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

function createModuleManager({ rootDir, log = () => {}, fetchImpl = globalThis.fetch }) {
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
      addedInVersion: addon.addedInVersion || '1.0',
      required: addon.required === true,
      hotActivate: addon.hotActivate === true,
      installed: isInstalled(addon),
      busy: busy.has(addon.id),
    }));
  }

  function listNewUninstalled(seenIds = []) {
    const seen = new Set(Array.isArray(seenIds) ? seenIds.map((x) => String(x || '').trim()) : []);
    return list().filter((item) => !item.installed && !seen.has(item.id));
  }

  async function install(id) {
    const addon = ADDON_CATALOG.find((a) => a.id === id);
    if (!addon) return { ok: false, error: 'unknown-addon' };
    if (busy.has(id)) return { ok: false, error: 'addon-busy' };
    busy.add(id);
    const tmpZip = path.join(os.tmpdir(), `fishpet-addon-${id}-${Date.now()}.zip`);
    try {
      log(`addon install start id=${id}`);
      let downloadUrl = `${LATEST_DOWNLOAD_BASE}/${addon.assetName}`;
      let shaUrl = `${LATEST_DOWNLOAD_BASE}/${addon.assetName}.sha256`;
      let expectedSha = '';
      let sourceMode = 'zero-api-fallback';

      const feed = await fetchReleaseMetadata(fetchImpl);
      if (feed.ok) {
        const assets = feed.release.assets || [];
        const asset = assets.find((a) => String(a.name || '').toLowerCase() === addon.assetName.toLowerCase());
        if (asset && asset.browser_download_url) {
          downloadUrl = String(asset.browser_download_url);
          sourceMode = 'release-api';
          if (asset.digest && /^sha256:/i.test(String(asset.digest))) {
            expectedSha = parseSha256(String(asset.digest).replace(/^sha256:/i, ''));
          }
          const shaAsset = assets.find((a) => String(a.name || '').toLowerCase() === (addon.assetName + '.sha256').toLowerCase());
          if (shaAsset && shaAsset.browser_download_url) {
            shaUrl = String(shaAsset.browser_download_url);
          }
        }
      } else {
        log(`addon metadata api unavailable (${feed.error}), using zero-api latest/download fallback`);
      }

      if (!expectedSha && shaUrl) {
        for (const u of withMirrors(shaUrl, { isApi: false })) {
          try {
            const r = await fetchWithTimeout(fetchImpl, u, { headers: { 'User-Agent': 'FishPet-Unified-ModuleManager' } }, 10000);
            if (r.ok) {
              expectedSha = parseSha256(await r.text());
              if (expectedSha) break;
            }
          } catch {}
        }
      }

      let downloaded = false;
      let lastErr = 'download-failed';
      let usedUrl = '';
      for (const u of withMirrors(downloadUrl, { isApi: false })) {
        try {
          const res = await fetchWithTimeout(fetchImpl, u, { headers: { 'User-Agent': 'FishPet-Unified-ModuleManager' } }, 90000);
          if (!res.ok || !res.body) { lastErr = `http-${res.status}`; continue; }
          const ws = fs.createWriteStream(tmpZip);
          for await (const chunk of res.body) {
            if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
          }
          await new Promise((r, j) => ws.end((e) => (e ? j(e) : r())));
          if (!isZipFile(tmpZip)) {
            lastErr = 'invalid-zip-header';
            try { fs.unlinkSync(tmpZip); } catch {}
            continue;
          }
          if (expectedSha) {
            const actualSha = await sha256File(tmpZip);
            if (actualSha !== expectedSha) {
              lastErr = 'sha256-mismatch';
              try { fs.unlinkSync(tmpZip); } catch {}
              continue;
            }
          }
          downloaded = true;
          usedUrl = u;
          break;
        } catch (err) {
          lastErr = (err && err.message) || 'download-error';
          try { fs.unlinkSync(tmpZip); } catch {}
        }
      }
      if (!downloaded) return { ok: false, error: lastErr };

      const extracted = await expandZipToDir(tmpZip, root);
      if (!extracted) return { ok: false, error: 'extract-failed' };
      log(`addon install ok id=${id} mode=${sourceMode} url=${usedUrl}`);
      return { ok: true, id, sourceMode, installed: isInstalled(addon), needsRestart: true, addons: list() };
    } finally {
      busy.delete(id);
      try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch {}
    }
  }

  async function uninstall(id) {
    const addon = ADDON_CATALOG.find((a) => a.id === id);
    if (!addon) return { ok: false, error: 'unknown-addon' };
    if (addon.required === true) return { ok: false, error: 'required-addon-cannot-uninstall' };
    if (busy.has(id)) return { ok: false, error: 'addon-busy' };
    busy.add(id);
    try {
      // Stop any running helper binaries inside the addon folder (e.g., fishpet-sensor.exe) before deletion
      for (const rel of addon.ownedPaths) {
        const target = path.join(root, rel);
        if (fs.existsSync(target)) {
          const stat = fs.statSync(target);
          if (stat.isDirectory()) stopProcessesUnderDir(target);
        }
      }
      await new Promise((r) => setTimeout(r, 250));
      for (const rel of addon.ownedPaths) {
        const target = path.join(root, rel);
        if (fs.existsSync(target)) {
          await rmWithRetry(target);
        }
      }
      log(`addon uninstall ok id=${id}`);
      return { ok: true, id, installed: isInstalled(addon), needsRestart: true, addons: list() };
    } catch (err) {
      return { ok: false, error: (err && err.message) || 'uninstall-failed' };
    } finally {
      busy.delete(id);
    }
  }

  return { list, listNewUninstalled, install, uninstall, catalog: ADDON_CATALOG };
}

module.exports = { createModuleManager, ADDON_CATALOG };
