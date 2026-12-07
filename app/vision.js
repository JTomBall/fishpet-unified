'use strict';

// Unified vision helper backed directly by ai_service (free GLM-4V-Flash with personal key override).
const aiService = require('./ai_service');

function loadConfig() {
  const st = aiService.status();
  return {
    endpoint: st.endpoint,
    model: st.visionModel,
    apiKey: st.available ? 'configured' : '',
    maxWidth: 1280,
    maxHeight: 800,
  };
}

function isConfigured() {
  return aiService.status().available;
}

async function describeImage(imageBase64, prompt = '请用一两句简洁中文描述这张电脑屏幕截图里正在做什么。') {
  const res = await aiService.vision({ imageBase64, prompt });
  if (!res.ok) throw new Error(res.error || 'vision-failed');
  return res.text;
}

module.exports = { loadConfig, isConfigured, describeImage };
