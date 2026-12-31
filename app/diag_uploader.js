'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_RELAY_URL = 'https://ajaymac-mini.tail0429d3.ts.net:8443';
const BINDING_FILENAME = 'diag-binding.json';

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
    return {
      ok: true,
      memberCode: resolvedMember,
      deviceId,
      dualCode: updatedBinding.dualCode || resolvedDual || resolvedMember,
      binding: updatedBinding,
      authMode: json.authMode,
      cabinetAction: json.cabinetAction,
      sizeBytes: json.sizeBytes,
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
    clientVersion,
    source: 'bind-verify',
    trigger: 'bind_verify',
    relayUrl,
  });

  return {
    ok: true,
    memberCode,
    deviceId,
    dualCode,
    binding: nextBinding,
    uploaded: Boolean(uploadRes && uploadRes.ok),
    sizeBytes: (uploadRes && uploadRes.sizeBytes) || 0,
    cabinetAction: (uploadRes && uploadRes.cabinetAction) || '',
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
    const outDir = (destDir && fs.existsSync(destDir)) ? destDir : (userDataDir || os.tmpdir());
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const filePath = path.join(outDir, `FishPet-Diag-${stamp}.log`);
    fs.writeFileSync(filePath, bundle.logText + '\n', 'utf8');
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
