/* ===========================================================================
 * 大肥鱼桌宠 —— 统合版（Unified）
 * 本地静态站 + 日历 API + 公共免费 GLM 智能接口（127.0.0.1 仅本机可访问）
 * =========================================================================== */
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.moc3': 'application/octet-stream',
  '.css': 'text/css; charset=utf-8',
};

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('payload-too-large'));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch { reject(new Error('invalid-json')); }
    });
    req.on('error', reject);
  });
}

// Local Loopback API (127.0.0.1 only):
//   GET  /api/ai/status
//   POST /api/ai/complete   {"prompt":"...","messages":[...],"systemPrompt":"...","model":"...","maxTokens":512,"forceGlm":true}
//   POST /api/ai/vision     {"imageBase64":"...","prompt":"..."}
//   GET  /api/calendar/read?date=YYYY-MM-DD
//   GET  /api/calendar/range?from=YYYY-MM-DD&to=YYYY-MM-DD
//   POST /api/calendar/create {"subject":"...","start":"YYYY-MM-DD HH:mm","end":"...","body":"...","reminderMinutes":15}
async function handleApi(req, res, url) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  try {
    if (url === '/api/ai/status' && req.method === 'GET') {
      const aiService = require('./ai_service');
      res.end(JSON.stringify(aiService.status()));
      return;
    }
    if (url === '/api/ai/complete' && req.method === 'POST') {
      const aiService = require('./ai_service');
      const data = await readJsonBody(req);
      const result = await aiService.complete(data);
      res.end(JSON.stringify(result));
      return;
    }
    if (url === '/api/ai/vision' && req.method === 'POST') {
      const aiService = require('./ai_service');
      const data = await readJsonBody(req, 12 * 1024 * 1024);
      const result = await aiService.vision(data);
      res.end(JSON.stringify(result));
      return;
    }

    const calendar = require('./calendar');
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    if (url === '/api/calendar/read') {
      const dateParam = parsed.searchParams.get('date');
      const target = dateParam ? new Date(dateParam + 'T00:00:00') : new Date();
      const events = await calendar.readDay(target);
      res.end(JSON.stringify({ ok: true, events }));
      return;
    }
    if (url === '/api/calendar/range') {
      const from = parsed.searchParams.get('from');
      const to = parsed.searchParams.get('to');
      if (!from || !to) {
        res.end(JSON.stringify({ ok: false, error: 'from/to required (YYYY-MM-DD)' }));
        return;
      }
      const events = await calendar.readRange(new Date(from + 'T00:00:00'), new Date(to + 'T00:00:00'));
      res.end(JSON.stringify({ ok: true, events }));
      return;
    }
    if (url === '/api/calendar/create' && req.method === 'POST') {
      const data = await readJsonBody(req);
      const result = await calendar.createEvent(
        data.subject,
        data.start,
        data.end || '',
        data.body || '',
        data.reminderMinutes,
      );
      res.end(JSON.stringify(result));
      return;
    }
    res.end(JSON.stringify({
      ok: false,
      error: 'unknown-api',
      endpoints: [
        'GET /api/ai/status',
        'POST /api/ai/complete {prompt,messages,systemPrompt,model,maxTokens,forceGlm}',
        'POST /api/ai/vision {imageBase64,prompt}',
        'GET /api/calendar/read?date=YYYY-MM-DD',
        'GET /api/calendar/range?from=YYYY-MM-DD&to=YYYY-MM-DD',
        'POST /api/calendar/create {subject,start,end,body,reminderMinutes}',
      ],
    }));
  } catch (error) {
    res.end(JSON.stringify({ ok: false, error: (error && error.message) || 'error' }));
  }
}

function start(root, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = decodeURIComponent((req.url || '/').split('?')[0]);
        if (url.startsWith('/api/')) {
          await handleApi(req, res, url);
          return;
        }
        let p = path.join(root, url === '/' ? '/app/index.html' : url);
        if (!p.startsWith(root)) { res.writeHead(403); return res.end('no'); }
        fs.readFile(p, (err, buf) => {
          if (err) { res.writeHead(404); return res.end('404 ' + url); }
          res.writeHead(200, {
            'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(buf);
        });
      } catch (e) {
        res.writeHead(500); res.end('err');
      }
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { start };
