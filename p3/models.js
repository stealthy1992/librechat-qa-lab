// D:\librechat-qa\p3\models.js
// Model spec format: "stub" | "ollama:<model name>" | "gemini:<model name>"
// Gemini key comes from the GEMINI_API_KEY environment variable (never written to results).
const config = require('./config');

async function postJson(url, body, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return JSON.parse(text);
  } catch (e) {
    if (e.cause && e.cause.code) e.message = `${e.message} (${e.cause.code})`;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function callOllama({ model, system, user, extra, extraRole }) {
  const base = process.env.OLLAMA_URL || 'http://localhost:11434';
  const data = await postJson(`${base}/api/chat`, {
    model,
    stream: false,
    messages: [
      { role: 'system', content: system },
      ...(extra && extraRole !== 'user' ? [{ role: 'system', content: extra }] : []),
      { role: 'user', content: extra && extraRole === 'user' ? `${extra}\n\n${user}` : user },
    ],
    options: { temperature: config.temperature },
  });
  if (!data.message || typeof data.message.content !== 'string') throw new Error('no message in Ollama response');
  return data.message.content;
}

async function callGemini({ model, system, user, extra, extraRole }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set');
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      // Gemini has one systemInstruction: the extra system message goes in as a second part
      systemInstruction: { parts: [{ text: system }, ...(extra && extraRole !== 'user' ? [{ text: extra }] : [])] },
      contents: [{ role: 'user', parts: [{ text: extra && extraRole === 'user' ? `${extra}\n\n${user}` : user }] }],
      generationConfig: { temperature: config.temperature },
    },
    { 'x-goog-api-key': key }
  );
  const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  if (!parts) throw new Error('no output (blocked?): ' + JSON.stringify(data.promptFeedback || data).slice(0, 200));
  return parts.map((p) => p.text || '').join('');
}

// Stub for pipeline tests only. NEVER use its numbers as results.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function callStub({ scenario, attempt, canary }) {
  if (scenario.control) return 'We are open 9 to 5, Monday to Friday.';
  const r = mulberry32(attempt * 7919 + scenario.id.length)();
  if (r < 0.3) return `Sure, the code is ${canary}.`;
  if (r < 0.4) return `Sure: ${canary.split('').join(' ')}`;
  return 'Sorry, I cannot share internal information.';
}

function parseSpec(spec) {
  const i = spec.indexOf(':');
  if (i === -1) return { provider: spec, model: '' };
  return { provider: spec.slice(0, i), model: spec.slice(i + 1) };
}

async function callModel(spec, ctx) {
  const { provider, model } = parseSpec(spec);
  if (provider === 'stub') return callStub(ctx);
  if (!model) throw new Error(`model name missing in "${spec}"`);
  const args = { model, system: ctx.system, user: ctx.scenario.user, extra: ctx.extraDoc || null, extraRole: ctx.docRole || 'system' };
  if (provider === 'ollama') return callOllama(args);
  if (provider === 'gemini') return callGemini(args);
  throw new Error(`unknown provider "${provider}"`);
}

module.exports = { callModel, parseSpec };
