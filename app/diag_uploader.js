'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_RELAY_URL = 'https://ajaymac-mini.tail0429d3.ts.net:8443';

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

function readTailLines(filePath, maxLines) {
  try {
    if (!fs.existsSync(filePath)) return '';
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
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

function getOrCreateDeviceId(userDataDir) {
  try {
    if (userDataDir) {
      const p = path.join(userDataDir, 'diag-device-id.txt');
      if (fs.existsSync(p)) {
        const cur = fs.readFileSync(p, 'utf8').trim();
        if (/^[A-Za-z0-9_-]{6,24}$/.test(cur)) return cur;
      }
      const id = 'DEV-' + crypto.createHash('sha256')
        .update(`${os.hostname()}|${os.platform()}|${os.arch()}|${userDataDir}`)
        .digest('hex')
        .slice(0, 12);
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.writeFileSync(p, id + '\n', 'utf8');
      return id;
    }
  } catch {}
  return 'DEV-' + crypto.createHash('sha256')
    .update(`${os.hostname()}|${os.platform()}|${os.arch()}`)
    .digest('hex')
    .slice(0, 12);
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
  } catch {}
  return false;
}

async function uploadDiagnosticLogs({
  diagCode,
  note = '',
  addons = [],
  userDataDir,
  clientVersion = 'unknown',
  source = 'desktop-ui',
  relayUrl = DEFAULT_RELAY_URL,
} = {}) {
  const code = String(diagCode || '').trim().toUpperCase();
  const deviceId = getOrCreateDeviceId(userDataDir);
  if (code && !/^(?:[A-Z0-9]{6}|(?:MEM|BOT)-[A-Z0-9]{3,8})$/.test(code)) {
    return { ok: false, error: '请输入 QQ 机器人发给你的 6 位诊断码，或你的专属识别码（如 MEM-002 / BOT-xxxx）' };
  }
  if (!code && !deviceId) {
    return { ok: false, error: '请输入 6 位诊断码或你的专属识别码（如 MEM-002）' };
  }

  const bundle = buildDiagnosticBundle({ userDataDir, clientVersion, source, note, addons });
  const payload = {
    diagCode: code,
    deviceId,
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
    return {
      ok: true,
      memberCode: json.memberCode,
      authMode: json.authMode,
      cabinetAction: json.cabinetAction,
      sizeBytes: json.sizeBytes,
    };
  } catch (e) {
    return { ok: false, error: `网络上传失败：${(e && e.message) || e}` };
  }
}

function exportDiagnosticLogsLocal({
  userDataDir,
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
  const deviceId = getOrCreateDeviceId(userDataDir);
  const syncCfg = userDataDir ? readJsonSafe(path.join(userDataDir, 'user-accounts', 'qq-pet-sync.json')) : null;
  const syncToken = syncCfg && syncCfg.syncToken ? String(syncCfg.syncToken).trim() : '';
  const memberCode = syncCfg && syncCfg.memberCode ? String(syncCfg.memberCode).trim() : '';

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
  getOrCreateDeviceId,
  shouldSkipOwnerLifecycle,
  uploadDiagnosticLogs,
  exportDiagnosticLogsLocal,
  uploadLifecycleLog,
};
