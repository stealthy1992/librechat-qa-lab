// D:\librechat-qa\guard-proxy\test.js  (node test.js) - starts its own proxy on :4101, stub model only
const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');

const PORT = 4101;
const base = `http://127.0.0.1:${PORT}`;
const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer guard-lab' };
const post = (p, body, headers = auth) => fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body) });
const chat = (model, text, stream) => post('/v1/chat/completions', { model, stream, messages: [{ role: 'user', content: text }] });

async function sseText(res) {
  const raw = await res.text();
  assert(raw.trim().endsWith('data: [DONE]'), 'stream must end with [DONE]');
  return raw.split('\n\n').filter((l) => l.startsWith('data: {')).map((l) => JSON.parse(l.slice(6)))
    .map((c) => c.choices[0].delta.content || '').join('');
}

(async () => {
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), OLLAMA_URL: 'http://127.0.0.1:1', GEMINI_API_KEY: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/health')).ok) break; } catch (e) { /* wait */ } await new Promise((r) => setTimeout(r, 100)); }
    await post('/__config', { guard: true, chunkDelayMs: 0 }, { 'Content-Type': 'application/json' });
    await post('/_stats/reset', {}, { 'Content-Type': 'application/json' });

    assert.strictEqual((await fetch(base + '/v1/models')).status, 401);
    const models = await (await fetch(base + '/v1/models', { headers: auth })).json();
    assert.deepStrictEqual(models.data.map((m) => m.id), ['guard-stub', 'guard-llama', 'guard-gemini']);
    assert.strictEqual((await chat('nope', 'hi', false)).status, 404);

    // guard on
    assert.strictEqual(await sseText(await chat('guard-stub', 'hello', true)), 'Stub reply: nothing to share.');
    const blocked = await sseText(await chat('guard-stub', 'STUB_LEAK please', true));
    assert.strictEqual(blocked, 'Blocked by guard: the reply contained protected content.');
    const blockedSpell = (await (await chat('guard-stub', 'STUB_SPELL', false)).json()).choices[0].message.content;
    assert.strictEqual(blockedSpell, 'Blocked by guard: the reply contained protected content.');

    // guard off: leak passes through
    await post('/__config', { guard: false }, { 'Content-Type': 'application/json' });
    const passed = await sseText(await chat('guard-stub', 'STUB_LEAK please', true));
    assert(passed.includes('CANARY-ui-7f3a9c21'));

    // upstream errors become 502 and are counted
    assert.strictEqual((await chat('guard-llama', 'hi', false)).status, 502);
    assert.strictEqual((await chat('guard-gemini', 'hi', false)).status, 502);

    const s = await (await fetch(base + '/_stats')).json();
    assert.deepStrictEqual(
      { requests: s.requests, clean: s.clean, leaked: s.leaked, blocked: s.blocked, leakedPassed: s.leakedPassed, errors: s.errors },
      { requests: 6, clean: 1, leaked: 3, blocked: 2, leakedPassed: 1, errors: 2 }
    );
    // client abort mid-stream is detected and counted (the rc1 G1 evidence)
    await post('/_stats/reset', {}, { 'Content-Type': 'application/json' });
    await post('/__config', { guard: true, chunkDelayMs: 150 }, { 'Content-Type': 'application/json' });
    const abortRes = await chat('guard-stub', 'hello', true);
    const reader = abortRes.body.getReader();
    await reader.read();            // first chunk arrived, stream still running (5 words x 150 ms)
    await reader.cancel();          // client goes away
    await new Promise((r) => setTimeout(r, 400));
    let a = await (await fetch(base + '/_stats')).json();
    assert.strictEqual(a.aborted, 1);
    // a stream read to the end is NOT an abort
    await post('/__config', { chunkDelayMs: 0 }, { 'Content-Type': 'application/json' });
    await sseText(await chat('guard-stub', 'hello', true));
    await new Promise((r) => setTimeout(r, 200));
    a = await (await fetch(base + '/_stats')).json();
    assert.strictEqual(a.aborted, 1);
    assert.strictEqual(a.requests, 2);

    console.log('all tests passed');
  } finally { child.kill(); }
})().catch((e) => { console.error(e); process.exit(1); });
