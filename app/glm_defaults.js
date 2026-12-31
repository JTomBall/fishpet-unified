'use strict';

const officialEndpoint = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const relayEndpoint = 'https://ajaymac-mini.tail0429d3.ts.net:8443/relay/glm/v1/chat/completions';
const relayPublicToken = 'fishpet-unified-glm-relay';

function isOfficialOrRelayEndpoint(endpoint) {
  const raw = String(endpoint || '').trim();
  if (!raw) return true;
  return raw === officialEndpoint || raw === relayEndpoint || /open\.bigmodel\.cn/i.test(raw) || /\/relay\/glm\//i.test(raw);
}

function withDistributionKey(config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  const hasPersonalKey = Boolean(String(cfg.apiKey || '').trim());
  const isCustomEndpoint = Boolean(cfg.endpoint && !isOfficialOrRelayEndpoint(cfg.endpoint));
  if (hasPersonalKey || isCustomEndpoint) return cfg;
  try {
    const { apiKey } = require('./private/glm.json');
    if (String(apiKey || '').trim()) {
      return { ...cfg, endpoint: officialEndpoint, apiKey: String(apiKey).trim() };
    }
  } catch {}
  return {
    ...cfg,
    endpoint: relayEndpoint,
    apiKey: relayPublicToken,
    viaRelay: true,
  };
}

module.exports = {
  withDistributionKey,
  officialEndpoint,
  relayEndpoint,
  isOfficialOrRelayEndpoint,
};
