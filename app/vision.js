'use strict';

// Unified vision helper: uses GLM-4V-Flash to describe screen captures.
// Checks active userData / legacy FishPet dirs first, then falls back to built-in GLM distribution key.
const fs = require('fs');
const path = require('path');

const APPDATA = process.env.APPDATA || '';
const DIRS = [
  process.env.PET_USER_DATA || '',
  path.join(APPDATA, 'FishPet-Unified'),
  path.join(APPDATA, 'FishPet-GLM'),
  path.join(APPDATA, 'FishPet'),
  path.join(APPDATA, 'fishpet'),
].filter(Boolean);

const DEFAULTS = {
  endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  model: 'glm-4v-flash',
  apiKey: '',
  maxWidth: 1280,
  maxHeight: 800,
};

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function loadConfig() {
  const cfg = { ...DEFAULTS };
  for (const dir of DIRS) {
    const v = readJsonSafe(path.join(dir, 'vision.json'));
    if (v && typeof v === 'object') {
      if (v.endpoint) cfg.endpoint = String(v.endpoint).trim();
      if (v.model) cfg.model = String(v.model).trim();
      if (v.apiKey && !cfg.apiKey) cfg.apiKey = String(v.apiKey).trim();
      if (v.maxWidth) cfg.maxWidth = Number(v.maxWidth) || DEFAULTS.maxWidth;
      if (v.maxHeight) cfg.maxHeight = Number(v.maxHeight) || DEFAULTS.maxHeight;
      if (cfg.apiKey) break;
    }
  }
  if (!cfg.apiKey) {
    for (const dir of DIRS) {
      const b = readJsonSafe(path.join(dir, 'agent-bridge.json'));
      const k = b && b.glm && b.glm.apiKey ? String(b.glm.apiKey).trim() : '';
      if (k) { cfg.apiKey = k; break; }
    }
  }
  if (!cfg.apiKey) {
    try {
      const { withDistributionKey } = require('./glm_defaults');
      const withKey = withDistributionKey({ endpoint: cfg.endpoint });
      if (withKey && withKey.apiKey) cfg.apiKey = String(withKey.apiKey).trim();
    } catch {}
  }
  return cfg;
}

function isConfigured() {
  return Boolean(loadConfig().apiKey);
}

async function describeImage(imageBase64, prompt = '请用一两句简洁中文描述这张电脑屏幕截图里正在做什么。') {
  const cfg = loadConfig();
  if (!cfg.apiKey) throw new Error('vision-not-configured');
  const dataUrl = String(imageBase64 || '').startsWith('data:')
    ? String(imageBase64)
    : 'data:image/jpeg;base64,' + String(imageBase64 || '');
  const res = await fetch(cfg.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + cfg.apiKey,
    },
    body: JSON.stringify({
      model: cfg.model || DEFAULTS.model,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: String(prompt) },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      }],
      max_tokens: 180,
      temperature: 0.4,
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error('vision HTTP ' + res.status);
  const data = await res.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  return String(content || '').trim();
}

module.exports = { loadConfig, isConfigured, describeImage };
