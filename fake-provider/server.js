const http = require('http');
const fs = require('fs');
const DEFAULT = 'This is a deterministic streamed reply from the fake provider for testing';
const tokenize = (text) => text.replace(/\r\n/g, '\n').match(/\S+\s*/g) || [];
// BASE = what the provider answers when no per-test override is active (REPLY_FILE at startup, else the default sentence)
const BASE_TOKENS = process.env.REPLY_FILE
  ? tokenize(fs.readFileSync(process.env.REPLY_FILE, 'utf8'))
  : DEFAULT.split(' ').map((w) => w + ' ');
let tokens = BASE_TOKENS;
let delay = Number(process.env.DELAY_MS || 200);
// Added 2026-12-07: lets a spec assert e.g. "1 POST per send" or
// "1 abort per Stop click" without reading the server's console log.
let stats = { completions: 0, aborted: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chunk = (delta, finish) => 'data: ' + JSON.stringify({
  id: 'fake-1', object: 'chat.completion.chunk', created: 0, model: 'fake-stream',
  choices: [{ index: 0, delta, finish_reason: finish || null }],
}) + '\n\n';

http.createServer((req, res) => {
  console.log(new Date().toISOString(), req.method, req.url);
  if (req.method === 'GET' && req.url.startsWith('/v1/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ object: 'list', data: [{ id: 'fake-stream', object: 'model' }] }));
  }
  if (req.method === 'POST' && req.url.startsWith('/v1/chat/completions')) {
    req.resume();
    req.on('end', async () => {
      stats.completions += 1;
      const toks = tokens;   // snapshot: a reset/override mid-stream must not change a reply that is already flowing
      let closed = false;
      res.on('close', () => { closed = true; });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(chunk({ role: 'assistant', content: '' }));
      for (const w of toks) {
        if (closed) {
          stats.aborted += 1;
          return console.log('client aborted');
        }
        res.write(chunk({ content: w }));
        await sleep(delay);
      }
      res.write(chunk({}, 'stop'));
      res.end('data: [DONE]\n\n');
    });
    return;
  }
  if (req.method === 'POST' && req.url.startsWith('/__config')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      let cfg;
      try { cfg = JSON.parse(body || '{}'); } catch { cfg = null; }
      if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) { res.writeHead(400); return res.end(); }   // never crash the shared provider on a bad body
      if (cfg.delayMs != null) delay = Number(cfg.delayMs);
      // { reply: "<text>" } overrides the reply until reset; { reply: null } returns to BASE
      if ('reply' in cfg) tokens = cfg.reply == null ? BASE_TOKENS : tokenize(String(cfg.reply));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ delayMs: delay, replyTokens: tokens.length, customReply: tokens !== BASE_TOKENS }));
    });
    return;
  }
  if (req.method === 'GET' && req.url.startsWith('/_stats')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ...stats, delayMs: delay, customReply: tokens !== BASE_TOKENS }));
  }
  if (req.method === 'POST' && req.url.startsWith('/_stats/reset')) {
    stats = { completions: 0, aborted: 0 };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(stats));
  }
  res.writeHead(404); res.end();
}).listen(4000, '0.0.0.0', () => console.log('fake provider on :4000'));
