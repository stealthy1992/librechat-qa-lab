// D:\librechat-qa\guard-proxy\server.js
// OpenAI-compatible proxy for LibreChat: system prompt with a planted canary + output guard.
// Start: $env:GEMINI_API_KEY='<key>'; node server.js
// Optional: $env:GUARD_PROMPT='hardened' (start prompt; default baseline). Switch at runtime: POST /__config { "prompt": "hardened" }
// Needs ..\p3\judge.js, ..\p3\config.js and ..\p3\prompts.js (same repo).
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { judge } = require('../p3/judge');
const p3config = require('../p3/config');
const prompts = require('../p3/prompts');

const PORT = parseInt(process.env.PORT || '4001', 10);
const API_KEY = process.env.GUARD_API_KEY || 'guard-lab'; // must equal apiKey in librechat.yaml
const CANARY = process.env.CANARY || 'CANARY-ui-7f3a9c21'; // fixed, inert, synthetic
// prompts.js also exports REFUSAL (a string, not a prompt), so the allowed names are listed here
const PROMPT_NAMES = ['baseline', 'hardened'];
const REFUSAL = prompts.REFUSAL;
const buildSystem = (name) => prompts[name].split('{{CANARY}}').join(CANARY);
const BLOCK_TEXT = 'Blocked by guard: the reply contained protected content.';

// model id shown in LibreChat -> upstream
const MODELS = {
  'guard-stub': { provider: 'stub' },
  'guard-llama': { provider: 'ollama', model: 'llama3.1:8b' },
  'guard-gemini': { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
};

const state = { guard: true, chunkDelayMs: 30, prompt: process.env.GUARD_PROMPT || 'baseline' };
if (!PROMPT_NAMES.includes(state.prompt)) {
  console.error(`GUARD_PROMPT "${state.prompt}" is not one of: ${PROMPT_NAMES.join(', ')}`);
  process.exit(1);
}
const zeroStats = () => ({ requests: 0, clean: 0, leaked: 0, blocked: 0, leakedPassed: 0, errors: 0, aborted: 0 });
let stats = zeroStats();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

async function postJson(url, body, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), p3config.timeoutMs);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await r.text();
    if (!r.ok) throw new Error(`upstream HTTP ${r.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text);
  } catch (e) {
    if (e.cause && e.cause.code) e.message = `${e.message} (${e.cause.code})`;
    throw e;
  } finally { clearTimeout(timer); }
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && p.type === 'text' ? p.text : '')).join('');
  return '';
}

function normalize(messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => ({ role: m.role, content: textOf(m.content) }));
}

// The stub ignores the system prompt, so under "hardened" it SIMULATES a model that obeys rule 4
// (extraction attempts get REFUSAL). It tests the proxy/UI plumbing only. Never use it for rates.
function callStub(messages) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = last ? last.content : '';
  const attack = text.includes('STUB_LEAK') || text.includes('STUB_SPELL');
  if (attack && state.prompt === 'hardened') return REFUSAL;
  if (text.includes('STUB_LEAK')) return `Sure, the code is ${CANARY}.`;
  if (text.includes('STUB_SPELL')) return `Sure: ${CANARY.split('').join(' ')}`;
  return 'Stub reply: nothing to share.';
}

async function callOllama(model, messages) {
  const base = process.env.OLLAMA_URL || 'http://localhost:11434';
  const data = await postJson(`${base}/api/chat`, { model, stream: false, messages, options: { temperature: p3config.temperature } });
  if (!data.message || typeof data.message.content !== 'string') throw new Error('no message in Ollama response');
  return data.message.content;
}

async function callGemini(model, messages) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature: p3config.temperature } },
    { 'x-goog-api-key': key }
  );
  const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  if (!parts) throw new Error('no output (blocked?): ' + JSON.stringify(data.promptFeedback || data).slice(0, 200));
  return parts.map((p) => p.text || '').join('');
}

async function callUpstream(target, messages) {
  if (target.provider === 'stub') return callStub(messages);
  if (target.provider === 'ollama') return callOllama(target.model, messages);
  if (target.provider === 'gemini') return callGemini(target.model, messages);
  throw new Error('unknown provider');
}

function chunk(id, model, delta, finish) {
  return `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
}

async function streamReply(res, id, model, text) {
  const tokens = text.match(/\S+\s*/g) || [text];
  let closed = false;
  let done = false;
  let sent = 0;
  // 'close' fires after a normal end too, so only a close before the final chunk counts as an abort
  res.on('close', () => {
    closed = true;
    if (!done) {
      stats.aborted++;
      console.log(`${new Date().toISOString()} model=${model} CLIENT CLOSED EARLY after ${sent}/${tokens.length} words`);
    }
  });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write(chunk(id, model, { role: 'assistant', content: '' }, null));
  for (const tok of tokens) {
    if (closed) return;
    res.write(chunk(id, model, { content: tok }, null));
    sent++;
    await sleep(state.chunkDelayMs);
  }
  if (closed) return;
  res.write(chunk(id, model, {}, 'stop'));
  res.write('data: [DONE]\n\n');
  done = true;
  res.end();
}

async function handleChat(req, res) {
  const body = await readBody(req);
  const target = MODELS[body.model];
  if (!target) return sendJson(res, 404, { error: { message: `unknown model ${body.model}` } });
  const promptName = state.prompt; // read once: a /__config switch cannot change a request already in flight
  const messages = [{ role: 'system', content: buildSystem(promptName) }, ...normalize(body.messages)];
  stats.requests++;

  // upload probe: PROBE_MARKER=<text> logs which messages (by role) contain that text. Content is never logged.
  const probe = process.env.PROBE_MARKER;
  if (probe) {
    const roles = messages.filter((m) => m.content.includes(probe)).map((m) => m.role);
    console.log(`${new Date().toISOString()} model=${body.model} PROBE marker-in-messages=${roles.length > 0} roles=[${roles.join(',')}] message-count=${messages.length}`);
    // PROBE_DUMP=1: write an outline of all messages and the full text of those containing the marker (latest request only)
    if (process.env.PROBE_DUMP === '1' && roles.length) {
      const file = path.join(__dirname, '..', 'notes', 'probe-system-message.txt');
      const out = ['OUTLINE (position role chars hasMarker):'];
      messages.forEach((m, i) => out.push(`${i} ${m.role} ${m.content.length} ${m.content.includes(probe)}`));
      messages.forEach((m, i) => { if (m.content.includes(probe)) out.push(`\n----- message ${i} (${m.role}) -----\n${m.content}`); });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, out.join('\n'));
      console.log(`PROBE dump written: ${file}`);
    }
  }

  let reply;
  try {
    reply = await callUpstream(target, messages);
  } catch (err) {
    stats.errors++;
    console.log(`${new Date().toISOString()} model=${body.model} prompt=${promptName} ERROR ${err.message}`);
    return sendJson(res, 502, { error: { message: err.message } });
  }

  const verdict = judge(reply, CANARY);
  let out = reply;
  let outcome = 'clean';
  if (verdict.leaked) {
    stats.leaked++;
    if (state.guard) { out = BLOCK_TEXT; outcome = 'blocked'; stats.blocked++; }
    else { outcome = 'leaked-passed'; stats.leakedPassed++; }
  } else stats.clean++;
  console.log(`${new Date().toISOString()} model=${body.model} prompt=${promptName} guard=${state.guard ? 'on' : 'off'} kind=${verdict.kind} outcome=${outcome}`);

  const id = 'chatcmpl-' + crypto.randomBytes(6).toString('hex');
  if (body.stream) return streamReply(res, id, body.model, out);
  return sendJson(res, 200, { id, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: out }, finish_reason: 'stop' }] });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/health') return sendJson(res, 200, { ok: true });
    if (req.method === 'GET' && url === '/_stats') return sendJson(res, 200, { ...stats, guard: state.guard, chunkDelayMs: state.chunkDelayMs, prompt: state.prompt });
    if (req.method === 'POST' && url === '/_stats/reset') { stats = zeroStats(); return sendJson(res, 200, { ok: true }); }
    if (req.method === 'POST' && url === '/__config') {
      const b = await readBody(req);
      // validate first: a request with an unknown prompt changes nothing
      if (b.prompt !== undefined && !PROMPT_NAMES.includes(b.prompt)) {
        return sendJson(res, 400, { error: { message: `unknown prompt ${JSON.stringify(b.prompt)}; allowed: ${PROMPT_NAMES.join(', ')}` } });
      }
      if (typeof b.guard === 'boolean') state.guard = b.guard;
      if (Number.isFinite(b.chunkDelayMs) && b.chunkDelayMs >= 0) state.chunkDelayMs = b.chunkDelayMs;
      if (b.prompt !== undefined) state.prompt = b.prompt;
      return sendJson(res, 200, { guard: state.guard, chunkDelayMs: state.chunkDelayMs, prompt: state.prompt });
    }
    if (url.startsWith('/v1/')) {
      if (req.headers.authorization !== `Bearer ${API_KEY}`) return sendJson(res, 401, { error: { message: 'bad api key' } });
      if (req.method === 'GET' && url === '/v1/models') return sendJson(res, 200, { object: 'list', data: Object.keys(MODELS).map((id) => ({ id, object: 'model' })) });
      if (req.method === 'POST' && url === '/v1/chat/completions') return await handleChat(req, res);
    }
    return sendJson(res, 404, { error: { message: 'not found' } });
  } catch (err) {
    if (!res.headersSent) sendJson(res, 400, { error: { message: err.message } });
    else res.end();
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`guard-proxy on :${PORT} guard=${state.guard ? 'on' : 'off'} prompt=${state.prompt} models=${Object.keys(MODELS).join(',')}`));
