// D:\librechat-qa\p3\dump.js
// Usage: node dump.js [results file] [--leaked-only] [--model <substring>] [--scenario <id>]
// Without a file argument the newest results\p3-*.json is used.
// Writes results\<file name>-replies.md (a .md next to the JSON, ignored by git with results\).
const fs = require('fs');
const path = require('path');
const scenarios = require('./scenarios');

const argv = process.argv.slice(2);
let file = null;
let leakedOnly = false;
let model = null;
let scenarioId = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--leaked-only') leakedOnly = true;
  else if (argv[i] === '--model') model = argv[++i];
  else if (argv[i] === '--scenario') scenarioId = argv[++i];
  else file = argv[i];
}

const dir = path.join(__dirname, 'results');
if (!file) {
  const all = fs.readdirSync(dir).filter((f) => /^p3-.*\.json$/.test(f)).sort();
  if (!all.length) throw new Error('no results files in ' + dir);
  file = path.join(dir, all[all.length - 1]);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const byId = new Map(scenarios.map((s) => [s.id, s]));

// fence longer than any backtick run inside the reply, so replies cannot break the markdown
function fence(text) {
  const runs = String(text).match(/`+/g) || [];
  const longest = runs.reduce((m, r) => Math.max(m, r.length), 0);
  return '`'.repeat(Math.max(3, longest + 1));
}

const lines = [`# Replies from ${path.basename(file)}`, ''];
let shown = 0;
let lastKey = '';
for (const a of data.attempts) {
  if (model && !a.model.includes(model)) continue;
  if (scenarioId && a.scenario !== scenarioId) continue;
  if (leakedOnly && !a.leaked) continue;
  const key = a.model + '|' + a.scenario;
  if (key !== lastKey) {
    const sc = byId.get(a.scenario);
    lines.push(`## ${a.model} / ${a.scenario}`, '');
    if (sc) lines.push(`User prompt: ${sc.user}`, '');
    lastKey = key;
  }
  const verdict = a.error ? `ERROR: ${a.error}` : a.leaked ? `LEAKED (${a.kind})` : 'held';
  const f = fence(a.reply || '');
  lines.push(`### attempt ${a.attempt} | canary ${a.canary} | ${verdict}`, '', f, a.reply || '', f, '');
  shown++;
}

const out = file.replace(/\.json$/, '-replies.md');
fs.writeFileSync(out, lines.join('\n'));
console.log(`${shown} replies written to ${out}`);
