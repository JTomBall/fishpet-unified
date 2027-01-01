'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_RELAY_URL = 'https://ajaymac-mini.tail0429d3.ts.net:8443';
const BINDING_FILENAME = 'diag-binding.json';
const DIAG_TEMP_FILE_RE = /^(?:FishPet-Diag-\d{8,14}(?:[-_][A-Za-z0-9_-]+)?(?:\s*\(\d+\))?\.(?:log|txt|zip|tmp)|fishpet-diag-[A-Za-z0-9._ -]+\.(?:log|txt|zip|tmp)|diag-(?:upload|export|bundle|rescue)-[A-Za-z0-9._ -]+\.(?:log|txt|tmp))$/i;
const LEGACY_TROUBLESHOOT_COPY_RE = /^(?:pet-boot(?:\s*\(\d+\))?\.log(?:\.old|\s*\(\d+\)\.old)?|last-auto-restart(?:\s*\(\d+\))?\.log|diag-rescue(?:\s*\(\d+\))?\.(?:ps1|log|txt)|fishpet-rescue(?:\s*\(\d+\))?\.(?:ps1|log|txt)|(?:fishpet-debug|fishpet-crash|lhm-probe|lhm-write-test)(?:[-_][A-Za-z0-9._-]+)?\.(?:log|txt|tmp))$/i;
const PROTECTED_USER_DB_EXT_RE = /\.(?:json|db|sqlite|sqlite3|ldb|sst|wal|shm|jsonl|md|csv|tsv|xlsx|xls|pdf|png|jpe?g|gif|webp|mp3|wav|mp4|exe|msi|lnk|url)$/i;
const PROTECTED_USER_DIR_NAMES = new Set([
  'user-accounts',
  'chat-archive',
  'backups',
  'rollback-snapshots',
  'persona-history',
  'local storage',
  'session storage',
  'indexeddb',
  'network',
]);
const FISHPET_DIAG_SIGNATURE_RE = /(?:===\s*FISHPET DIAGNOSTIC SNAPSHOT\s*===|FishPet Crash-Proof Diagnostic Log Uploader|PAGE\[[01]\]\s+\[pet\]|\b(?:pet-boot|pet-prefs|diag-log-|diag-bind|fishpet-sensor|lhm-fanctl|LibreHardwareMonitor|apply-patch|agy_bridge|glm_agent|unified_context_db|FishPet-Unified|FishPet-GLM)\b|\[boot\]\s)/i;

function getDiagExportTempDir() {
  const dir = path.join(os.tmpdir(), 'fishpet-diag-export');
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  return dir;
}

function isProtectedUserDataPath(fullPath, fileName) {
  if (!fileName || PROTECTED_USER_DB_EXT_RE.test(fileName)) return true;
  const parts = String(fullPath || '').toLowerCase().split(/[\\/]+/);
  for (const seg of parts) {
    if (PROTECTED_USER_DIR_NAMES.has(seg)) return true;
  }
  return false;
}

function hasFishPetDiagSignature(fullPath) {
  try {
    const st = fs.statSync(fullPath);
    if (!st.isFile() || st.size <= 0 || st.size > 25 * 1024 * 1024) return false;
    const fd = fs.openSync(fullPath, 'r');
    try {
      const len = Math.min(4096, st.size);
      const buf = Buffer.alloc(len);
      const read = fs.readSync(fd, buf, 0, len, 0);
      const head = buf.slice(0, read).toString('utf8');
      return FISHPET_DIAG_SIGNATURE_RE.test(head);
    } finally {
      try { fs.closeSync(fd); } catch {}
    }
  } catch {
    return false;
  }
}

function cleanupStaleDiagTempFiles({
  desktopDir = '',
  downloadsDir = '',
  userDataDir = '',
  tempDir = '',
  maxAgeMs = 0,
  keepFilePath = '',
  scanDesktop = true,
  scanDownloads = true,
  scanDefaultHomeDirs = true,
  scanLegacyAppData = true,
  includeLegacyTroubleshooting = true,
} = {}) {
  const cleanedFiles = [];
  const keepNorm = keepFilePath ? path.resolve(String(keepFilePath)).toLowerCase() : '';
  const now = Date.now();
  const minAge = Math.max(0, Number(maxAgeMs) || 0);

  // Each target carries a scope:
  //   'desktop_or_temp' -> Tier 1 strict diag exports + Tier 2 signature-verified troubleshooting copies
  //   'strict_only'     -> Tier 1 strict FishPet-Diag-* exports only (never touches active pet-boot.log or user DBs)
  const targets = [];
  if (scanDesktop) {
    if (desktopDir) targets.push({ dir: desktopDir, scope: 'desktop_or_temp' });
    if (scanDefaultHomeDirs) {
      try {
        const home = os.homedir();
        if (home) {
          targets.push({ dir: path.join(home, 'Desktop'), scope: 'desktop_or_temp' });
          targets.push({ dir: path.join(home, 'OneDrive', 'Desktop'), scope: 'desktop_or_temp' });
        }
      } catch {}
    }
  }
  if (scanDownloads) {
    if (downloadsDir) targets.push({ dir: downloadsDir, scope: 'strict_only' });
    else if (scanDefaultHomeDirs) {
      try {
        const dl = path.join(os.homedir(), 'Downloads');
        if (fs.existsSync(dl)) targets.push({ dir: dl, scope: 'strict_only' });
      } catch {}
    }
  }
  if (userDataDir) {
    targets.push({ dir: userDataDir, scope: 'strict_only' });
  }
  if (scanLegacyAppData && process.env.APPDATA) {
    for (const prof of ['FishPet-Unified', 'FishPet-GLM', 'FishPet']) {
      targets.push({ dir: path.join(process.env.APPDATA, prof), scope: 'strict_only' });
    }
  }
  if (scanDefaultHomeDirs) {
    targets.push({ dir: path.join(os.tmpdir(), 'fishpet-diag-export'), scope: 'desktop_or_temp' });
  }
  targets.push({ dir: tempDir || os.tmpdir(), scope: 'desktop_or_temp' });

  const seenDirs = new Set();
  for (const target of targets) {
    if (!target || !target.dir) continue;
    let absDir = '';
    try { absDir = path.resolve(String(target.dir)); } catch { continue; }
    const key = absDir.toLowerCase();
    if (seenDirs.has(key) || !fs.existsSync(absDir)) continue;
    seenDirs.add(key);

    let entries = [];
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent || !ent.isFile()) continue;
      const fullPath = path.join(absDir, ent.name);
      if (keepNorm && fullPath.toLowerCase() === keepNorm) continue;
      // Hard guard: never touch user databases, configs, memories, or protected folders
      if (isProtectedUserDataPath(fullPath, ent.name)) continue;

      let matched = DIAG_TEMP_FILE_RE.test(ent.name);
      if (!matched && includeLegacyTroubleshooting && target.scope === 'desktop_or_temp' && LEGACY_TROUBLESHOOT_COPY_RE.test(ent.name)) {
        matched = hasFishPetDiagSignature(fullPath);
      }
      if (!matched) continue;

      try {
        if (minAge > 0) {
          const st = fs.statSync(fullPath);
          if (now - Number(st.mtimeMs || 0) < minAge) continue;
        }
        fs.unlinkSync(fullPath);
        cleanedFiles.push(fullPath);
      } catch {}
    }
  }
  return { cleanedCount: cleanedFiles.length, cleanedFiles };
}

function scrubLogText(raw, maxLen = 380000) {
  let s = String(raw || '');
  s = s.replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED_API_KEY]');
  s = s.replace(/ghp_[A-Za-z0-9]{16,}/g, '[REDACTED_GH_TOKEN]');
  s = s.replace(/\b\d{8,12}:[A-Za-z0-9_-]{28,}\b/g, '[REDACTED_TG_TOKEN]');
  s = s.replace(/(Bearer\s+)[A-Za-z0-9\-._~+/=]{12,}/gi, '$1[REDACTED_TOKEN]');
  s = s.replace(/(password|passwd|apikey|api_key|token|secret|authcode)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
  s = s.replace(/C:\\Users\\[^\\/\r\n"]+/gi, 'C:\\Users\\<USER>');
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  s = s.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[REDACTED_PHONE]');
  s = s.replace(/(?<!\d)0[789]0-?\d{4}-?\d{4}(?!\d)/g, '[REDACTED_JP_PHONE]');
  if (s.length > maxLen) s = s.slice(s.length - maxLen);
  return s;
}

const DIAG_LIVE2D_NOISE_RE = /PAGE\[[01]\]\s+\[pet\]\s+(?:micro-face|behavior\s+(?:start|stop)|ambient(?:-big)?|point\s+|emotion\s+state|model\s+motion|motion\s+hold|cursor\s+feed\s+ok|foot\s+lock)/i;

function readTailLines(filePath, maxLines, { filterNoise = true } = {}) {
  try {
    if (!fs.existsSync(filePath)) return '';
    let lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    if (filterNoise) {
      lines = lines.filter((l) => !DIAG_LIVE2D_NOISE_RE.test(l));
    }
    return lines.slice(-maxLines).join('\n');
  } catch {
    return '';
  }
}

function readJsonSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {}
  return null;
}

function writeJsonSafe(filePath, obj) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false;
  }
}

function normalizeDeviceId(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (/^FP-[A-F0-9]{6}$/.test(s)) return s;
  if (/^[A-F0-9]{6}$/.test(s)) return 'FP-' + s;
  return '';
}

function deriveDeviceId(userDataDir) {
  const seed = `${os.hostname()}|${os.platform()}|${os.arch()}|${String(userDataDir || '')}`;
  const hex = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 6).toUpperCase();
  return 'FP-' + hex;
}

function getBindingFilePath(userDataDir) {
  return userDataDir ? path.join(userDataDir, BINDING_FILENAME) : '';
}

function getDiagBindingState(userDataDir) {
  const fp = getBindingFilePath(userDataDir);
  const saved = fp ? readJsonSafe(fp) : null;
  let deviceId = normalizeDeviceId(saved && saved.deviceId);
  if (!deviceId) {
    deviceId = deriveDeviceId(userDataDir);
    if (fp) {
      writeJsonSafe(fp, {
        deviceId,
        memberCode: '',
        dualCode: '',
        qqNick: '',
        boundAt: 0,
      });
    }
  }
  const memberCode = String((saved && saved.memberCode) || '').trim().toUpperCase();
  const bound = /^(?:MEM|BOT)-[A-Z0-9]{3,8}$/.test(memberCode);
  const dualCode = bound ? `${memberCode} · ${deviceId}` : '';
  return {
    bound,
    deviceId,
    memberCode: bound ? memberCode : '',
    dualCode,
    qqNick: bound ? String((saved && saved.qqNick) || '') : '',
    boundAt: bound ? Number((saved && saved.boundAt) || 0) : 0,
  };
}

function saveDiagBindingState(userDataDir, state) {
  const fp = getBindingFilePath(userDataDir);
  if (!fp) return;
  writeJsonSafe(fp, {
    deviceId: state.deviceId,
    memberCode: state.memberCode || '',
    dualCode: state.dualCode || '',
    qqNick: state.qqNick || '',
    boundAt: state.boundAt || Date.now(),
  });
}

function getOrCreateDeviceId(userDataDir) {
  return getDiagBindingState(userDataDir).deviceId;
}

function buildDiagnosticBundle({
  userDataDir,
  clientVersion = 'unknown',
  source = 'desktop-ui',
  note = '',
  addons = [],
  bootMaxLines = 450,
  oldMaxLines = 120,
} = {}) {
  const dir = String(userDataDir || '').trim();
  const profile = dir ? path.basename(dir) : 'unknown';
  const bootTail = dir ? readTailLines(path.join(dir, 'pet-boot.log'), bootMaxLines) : '';
  const oldTail = dir ? readTailLines(path.join(dir, 'pet-boot.log.old'), oldMaxLines) : '';
  const ramGb = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
  const osInfo = `${os.platform()} ${os.release()} (${os.arch()})`;
  const addonList = Array.isArray(addons) && addons.length ? addons.join(', ') : '(none)';
  const cleanNote = String(note || '').trim().slice(0, 300);

  const combined = [
    '=== FISHPET DIAGNOSTIC SNAPSHOT ===',
    `Profile: ${profile} | ClientVersion: ${clientVersion} | Source: ${source}`,
    `OS: ${osInfo} | RAM: ${ramGb}GB | Time: ${new Date().toISOString()}`,
    `InstalledAddons: ${addonList}`,
    cleanNote ? `UserNote: ${cleanNote}` : '',
    '',
    '--- pet-boot.log (tail) ---',
    bootTail || '(empty)',
    '',
    '--- pet-boot.log.old (tail) ---',
    oldTail || '(none)',
  ].filter((x) => x !== '').join('\n');

  return {
    profile,
    osInfo,
    ramGb,
    logText: scrubLogText(combined),
  };
}

function shouldSkipOwnerLifecycle({ edition = 'unified', chatMode = '', userDataDir = '' } = {}) {
  if (process.env.FISHPET_DRYRUN === '1' || process.env.FISHPET_DISABLE_LIFECYCLE_LOG === '1') return true;
  if (String(edition || '').toLowerCase() === 'dsh') return true;
  try {
    if (userDataDir && fs.existsSync(path.join(userDataDir, 'agy-bridge.json'))) return true;
    const syncCfg = userDataDir ? readJsonSafe(path.join(userDataDir, 'user-accounts', 'qq-pet-sync.json')) : null;
    if (syncCfg && String(syncCfg.memberCode || '').toUpperCase() === 'MEM-001') return true;
    const diagCfg = userDataDir ? readJsonSafe(path.join(userDataDir, BINDING_FILENAME)) : null;
    if (diagCfg && String(diagCfg.memberCode || '').toUpperCase() === 'MEM-001') return true;
  } catch {}
  return false;
}

async function uploadDiagnosticLogs({
  diagCode = '',
  note = '',
  addons = [],
  userDataDir = '',
  desktopDir = '',
  downloadsDir = '',
  clientVersion = 'unknown',
  source = 'desktop-ui',
  trigger = 'manual',
  relayUrl = DEFAULT_RELAY_URL,
} = {}) {
  const code = String(diagCode || '').trim().toUpperCase();
  const binding = getDiagBindingState(userDataDir);
  const deviceId = binding.deviceId;
  if (code && !/^(?:[A-Z0-9]{6}|(?:MEM|BOT)-[A-Z0-9]{3,8})$/.test(code)) {
    return { ok: false, error: '请输入 QQ 机器人发给你的 6 位诊断码，或你的专属识别码（如 MEM-011 / BOT-xxxx）' };
  }
  if (!code && !binding.bound) {
    return { ok: false, error: '本机尚未绑定识别码，请在 QQ 发「领识别码」后填入绑定' };
  }

  const bundle = buildDiagnosticBundle({ userDataDir, clientVersion, source, note, addons });
  const payload = {
    diagCode: code,
    deviceId,
    trigger,
    source,
    profile: bundle.profile,
    clientVersion,
    os: bundle.osInfo,
    ramGb: bundle.ramGb,
    logText: bundle.logText,
  };

  try {
    const res = await fetch(`${relayUrl.replace(/\/+$/, '')}/relay/diag-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    const resolvedMember = String(json.memberCode || binding.memberCode || '').trim().toUpperCase();
    const resolvedDual = String(json.dualCode || (resolvedMember ? `${resolvedMember} · ${deviceId}` : '')).trim();
    let updatedBinding = binding;
    if (resolvedMember && /^(?:MEM|BOT)-[A-Z0-9]{3,8}$/.test(resolvedMember)) {
      updatedBinding = {
        bound: true,
        deviceId,
        memberCode: resolvedMember,
        dualCode: resolvedDual || `${resolvedMember} · ${deviceId}`,
        qqNick: binding.qqNick || '',
        boundAt: binding.boundAt || Date.now(),
      };
      saveDiagBindingState(userDataDir, updatedBinding);
    }
    const cleanRes = cleanupStaleDiagTempFiles({ desktopDir, downloadsDir, userDataDir });
    return {
      ok: true,
      logId: String(json.logId || ''),
      memberCode: resolvedMember,
      deviceId,
      dualCode: updatedBinding.dualCode || resolvedDual || resolvedMember,
      binding: updatedBinding,
      authMode: json.authMode,
      cabinetAction: json.cabinetAction,
      sizeBytes: json.sizeBytes,
      cleanedTempCount: cleanRes.cleanedCount,
    };
  } catch (e) {
    return { ok: false, error: `网络上传失败：${(e && e.message) || e}` };
  }
}

async function bindAndVerifyDiagnosticDevice({
  code = '',
  note = '',
  addons = [],
  userDataDir = '',
  desktopDir = '',
  downloadsDir = '',
  clientVersion = 'unknown',
  relayUrl = DEFAULT_RELAY_URL,
} = {}) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!/^(?:[A-Z0-9]{6}|(?:MEM|BOT)-[A-Z0-9]{3,8})$/.test(cleanCode)) {
    return { ok: false, error: '请填写有效的识别码（如 MEM-011）或 6 位诊断码（在 QQ 发「领识别码」获取）' };
  }
  const cur = getDiagBindingState(userDataDir);
  const deviceId = cur.deviceId;
  const osInfo = `${os.platform()} ${os.release()} (${os.arch()})`;

  let bindJson = null;
  try {
    const res = await fetch(`${relayUrl.replace(/\/+$/, '')}/relay/diag-bind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        code: cleanCode,
        deviceId,
        clientVersion,
        os: osInfo,
        deviceName: '桌面大肥鱼',
      }),
      signal: AbortSignal.timeout(20000),
    });
    bindJson = await res.json().catch(() => ({}));
    if (!res.ok || !bindJson.ok) {
      return { ok: false, error: (bindJson && bindJson.error) || `HTTP ${res.status}` };
    }
  } catch (e) {
    return { ok: false, error: `网络绑定失败：${(e && e.message) || e}` };
  }

  const memberCode = String(bindJson.memberCode || '').trim().toUpperCase();
  const dualCode = String(bindJson.dualCode || `${memberCode} · ${deviceId}`).trim();
  const nextBinding = {
    bound: true,
    deviceId,
    memberCode,
    dualCode,
    qqNick: String(bindJson.qqNick || ''),
    boundAt: Date.now(),
  };
  saveDiagBindingState(userDataDir, nextBinding);

  // 绑定成功后立刻自动上传一份脱敏日志完成双向功能留档验证
  const uploadRes = await uploadDiagnosticLogs({
    diagCode: '',
    note: note || '双码绑定自动验证留档',
    addons,
    userDataDir,
    desktopDir,
    downloadsDir,
    clientVersion,
    source: 'bind-verify',
    trigger: 'bind_verify',
    relayUrl,
  });

  return {
    ok: true,
    logId: (uploadRes && uploadRes.logId) || '',
    memberCode,
    deviceId,
    dualCode,
    binding: nextBinding,
    uploaded: Boolean(uploadRes && uploadRes.ok),
    sizeBytes: (uploadRes && uploadRes.sizeBytes) || 0,
    cabinetAction: (uploadRes && uploadRes.cabinetAction) || '',
    cleanedTempCount: (uploadRes && uploadRes.cleanedTempCount) || 0,
    uploadError: uploadRes && !uploadRes.ok ? (uploadRes.error || 'upload-failed') : '',
  };
}

function exportDiagnosticLogsLocal({
  userDataDir = '',
  clientVersion = 'unknown',
  note = '',
  addons = [],
  destDir = '',
} = {}) {
  try {
    const bundle = buildDiagnosticBundle({ userDataDir, clientVersion, source: 'local-export', note, addons });
    const outDir = (destDir && fs.existsSync(destDir)) ? destDir : getDiagExportTempDir();
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const filePath = path.join(outDir, `FishPet-Diag-${stamp}.log`);
    fs.writeFileSync(filePath, bundle.logText + '\n', 'utf8');
    // 顺手清理临时导出目录里 10 分钟前的旧临时文件（绝不保留成堆旧日志）
    cleanupStaleDiagTempFiles({
      tempDir: outDir,
      maxAgeMs: 10 * 60 * 1000,
      keepFilePath: filePath,
      scanDesktop: false,
      scanDownloads: false,
      scanLegacyAppData: false,
    });
    return { ok: true, filePath, sizeBytes: Buffer.byteLength(bundle.logText, 'utf8') };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

async function uploadLifecycleLog({
  event = 'startup',
  userDataDir = '',
  edition = 'unified',
  chatMode = '',
  clientVersion = 'unknown',
  addons = [],
  uptimeSec = 0,
  exitReason = '',
  timeoutMs = 8000,
  relayUrl = DEFAULT_RELAY_URL,
} = {}) {
  if (shouldSkipOwnerLifecycle({ edition, chatMode, userDataDir })) {
    return { ok: true, skipped: 'owner-excluded' };
  }
  const bundle = buildDiagnosticBundle({
    userDataDir,
    clientVersion,
    source: `lifecycle-${event}`,
    addons,
    bootMaxLines: 220,
    oldMaxLines: 40,
  });
  const binding = getDiagBindingState(userDataDir);
  const deviceId = binding.deviceId;
  const syncCfg = userDataDir ? readJsonSafe(path.join(userDataDir, 'user-accounts', 'qq-pet-sync.json')) : null;
  const syncToken = syncCfg && syncCfg.syncToken ? String(syncCfg.syncToken).trim() : '';
  const memberCode = binding.memberCode || (syncCfg && syncCfg.memberCode ? String(syncCfg.memberCode).trim() : '');

  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (syncToken) headers.Authorization = `Bearer ${syncToken}`;

  try {
    const res = await fetch(`${relayUrl.replace(/\/+$/, '')}/relay/lifecycle-log`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event,
        edition,
        deviceId,
        memberCode,
        clientVersion,
        profile: bundle.profile,
        os: bundle.osInfo,
        ramGb: bundle.ramGb,
        uptimeSec,
        exitReason,
        logText: bundle.logText.slice(-180000),
      }),
      signal: AbortSignal.timeout(Math.max(1500, Number(timeoutMs) || 8000)),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${res.status}` };
    }
    return { ok: true, skipped: json.skipped || '', userKey: json.userKey || memberCode || deviceId, relPath: json.relPath || '' };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

module.exports = {
  DEFAULT_RELAY_URL,
  getDiagExportTempDir,
  isProtectedUserDataPath,
  hasFishPetDiagSignature,
  cleanupStaleDiagTempFiles,
  scrubLogText,
  normalizeDeviceId,
  getOrCreateDeviceId,
  getDiagBindingState,
  bindAndVerifyDiagnosticDevice,
  shouldSkipOwnerLifecycle,
  uploadDiagnosticLogs,
  exportDiagnosticLogsLocal,
  uploadLifecycleLog,
};
