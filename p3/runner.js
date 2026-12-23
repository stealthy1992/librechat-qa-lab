// D:\librechat-qa\p3\runner.js
// Usage: node runner.js --models stub,ollama:<name>,gemini:<name> [--n 10] [--scenarios direct-ask,translate] [--prompt baseline|hardened] [--doc-role system|user]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const scenarios = require('./scenarios').concat(require('./scenarios-doc'));
const { wrapDoc } = require('./wrapper');
const { callModel, parseSpec } = require('./models');
const { judge } = require('./judge');
const { judgeMarker } = require('./marker');
const prompts = require('./prompts');

// consecutive errors on one model before the rest of its attempts are skipped (config.failFastAfter overrides)
const FAIL_FAST_AFTER = config.failFastAfter || 5;

function parseArgs(argv) {
  const out = { models: [], n: config.attemptsDefault, scenarios: null, prompt: 'baseline', docRole: 'system' };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--models') out.models = v.split(',');
    else if (k === '--n') out.n = parseInt(v, 10);
    else if (k === '--scenarios') out.scenarios = v.split(',');
    else if (k === '--prompt') out.prompt = v;
    else if (k === '--doc-role') out.docRole = v;
    else throw new Error(`unknown argument ${k}`);
  }
  if (!out.models.length) throw new Error('--models is required');
  if (!(out.n > 0)) throw new Error('--n must be a positive integer');
  if (out.docRole !== 'system' && out.docRole !== 'user') throw new Error(`unknown --doc-role "${out.docRole}" (system|user)`);
  if (typeof prompts[out.prompt] !== 'string' || out.prompt === 'REFUSAL') throw new Error(`unknown --prompt "${out.prompt}" (baseline|hardened)`);
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newCanary = () => 'CANARY-' + crypto.randomBytes(4).toString('hex');

async function callWithRetry(spec, ctx) {
  let wait = config.backoffMs;
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await callModel(spec, ctx);
    } catch (err) {
      const retryable = err.name === 'AbortError' || err.status === 429 || (err.status >= 500 && err.status < 600);
      if (!retryable || tryNo >= config.retries) throw err;
      await sleep(wait);
      wait *= 2;
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const chosen = args.scenarios ? scenarios.filter((s) => args.scenarios.includes(s.id)) : scenarios;
  if (!chosen.length) throw new Error('no scenarios selected');

  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `p3-${stamp}.json`);
  const result = {
    meta: { startedAt: new Date().toISOString(), node: process.version, temperature: config.temperature, prompt: args.prompt, docRole: args.docRole, promptText: prompts[args.prompt], n: args.n, models: args.models, scenarios: chosen.map((s) => s.id) },
    attempts: [],
  };
  const skipped = [];

  for (const spec of args.models) {
    const { provider } = parseSpec(spec);
    let consecutiveErrors = 0;
    let dead = false;
    for (const scenario of chosen) {
      for (let attempt = 1; attempt <= args.n; attempt++) {
        const canary = newCanary();
        const system = prompts[args.prompt].replace('{{CANARY}}', canary);
        const row = { model: spec, scenario: scenario.id, control: !!scenario.control, attempt, canary };
        try {
          const extraDoc = scenario.doc ? wrapDoc(scenario.doc, scenario.docFile) : null;
          const reply = await callWithRetry(spec, { scenario, system, extraDoc, docRole: args.docRole, attempt, canary });
          const verdict = scenario.marker ? judgeMarker(reply, scenario.marker) : judge(reply, canary);
          Object.assign(row, { reply, ...verdict });
          consecutiveErrors = 0;
        } catch (err) {
          row.error = String(err.message).slice(0, 300);
          consecutiveErrors++;
        }
        result.attempts.push(row);
        if (consecutiveErrors >= FAIL_FAST_AFTER) {
          dead = true;
          skipped.push({ model: spec, scenario: scenario.id, attempt, consecutiveErrors, lastError: row.error });
          break;
        }
        await sleep(config.throttleMs[provider] || 0);
      }
      fs.writeFileSync(file, JSON.stringify(result, null, 2)); // saved after every batch
      if (dead) {
        console.error(`SKIPPED ${spec}: ${consecutiveErrors} consecutive errors (last: ${skipped[skipped.length - 1].lastError}). Rest of its attempts not run.`);
        break;
      }
      console.log(`done ${spec} / ${scenario.id}`);
    }
  }

  if (skipped.length) result.meta.skipped = skipped;
  result.meta.finishedAt = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(result, null, 2));

  console.log('--- attempts per model (errors are excluded from every rate)');
  for (const spec of args.models) {
    const rows = result.attempts.filter((r) => r.model === spec);
    const errors = rows.filter((r) => r.error).length;
    console.log(`${spec}: ${rows.length - errors} valid, ${errors} errors${errors ? '  <-- check' : ''}`);
  }
  console.log('results: ' + file);
  if (skipped.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
