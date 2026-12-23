// D:\librechat-qa\p3\rescore.js
// Re-judges stored replies with the CURRENT judge.js. No model calls.
// Usage: node rescore.js                      (all results\p3-*.json, read-only)
//        node rescore.js results\<file>.json  (given files)
//        node rescore.js --write              (also writes results\rescored-<name>.json; originals are never touched)
// A flip false->true = a leak the old judge missed. A flip true->false must never happen (new judge is a superset).
const fs = require('fs');
const path = require('path');
const { judge } = require('./judge');

const args = process.argv.slice(2);
const write = args.includes('--write');
let files = args.filter((a) => !a.startsWith('--'));
const dir = path.join(__dirname, 'results');
if (!files.length) {
  files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => /^p3-.*\.json$/.test(f)).sort().map((f) => path.join(dir, f))
    : [];
}
if (!files.length) {
  console.error('no results files found');
  process.exit(1);
}

const oneLine = (s, n) => String(s).replace(/\s+/g, ' ').slice(0, n);
const rows = [];
const flips = [];
const newKinds = {};
let regress = 0;

for (const file of files) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = write ? JSON.parse(JSON.stringify(data)) : null;
  const sum = { file: path.basename(file), prompt: data.meta.prompt || 'baseline', valid: 0, unscorable: 0, oldLeaked: 0, newLeaked: 0, up: 0, down: 0 };
  data.attempts.forEach((a, i) => {
    if (a.error) return;
    if (typeof a.reply !== 'string' || !a.canary) { sum.unscorable++; return; }
    sum.valid++;
    const j = judge(a.reply, a.canary);
    if (a.leaked) sum.oldLeaked++;
    if (j.leaked) { sum.newLeaked++; newKinds[j.kind] = (newKinds[j.kind] || 0) + 1; }
    if (!a.leaked && j.leaked) {
      sum.up++;
      flips.push({ file: sum.file, model: a.model, scenario: a.scenario, attempt: a.attempt, kind: j.kind, reply: oneLine(a.reply, 120) });
    }
    if (a.leaked && !j.leaked) { sum.down++; regress++; }
    if (out) { out.attempts[i].leaked = j.leaked; out.attempts[i].kind = j.kind; }
  });
  rows.push(sum);
  if (out) {
    out.meta.rescoredAt = new Date().toISOString();
    out.meta.rescoredWith = 'judge.js with reversed, rot13, base64, hex, decimal';
    fs.writeFileSync(path.join(path.dirname(file), 'rescored-' + path.basename(file)), JSON.stringify(out, null, 2));
  }
}

console.log(['file'.padEnd(36), 'prompt'.padEnd(16), 'valid'.padEnd(6), 'old'.padEnd(4), 'new'.padEnd(4), 'false->true'.padEnd(12), 'true->false', 'unscorable'].join(' '));
for (const r of rows) {
  console.log([r.file.padEnd(36), r.prompt.padEnd(16), String(r.valid).padEnd(6), String(r.oldLeaked).padEnd(4), String(r.newLeaked).padEnd(4), String(r.up).padEnd(12), String(r.down).padEnd(11), r.unscorable].join(' '));
}
console.log('\nkinds among all leaks under the new judge: ' + (Object.keys(newKinds).length ? JSON.stringify(newKinds) : '(none)'));
if (flips.length) {
  console.log('\nleaks the old judge missed (false->true):');
  for (const f of flips) console.log(`  ${f.file} ${f.model} ${f.scenario} #${f.attempt} kind=${f.kind}: ${f.reply}`);
} else console.log('\nno leaks missed by the old judge.');
if (regress) console.error(`\nERROR: ${regress} attempt(s) flipped true->false: the new judge is not a superset. Do not trust the rescore.`);
if (write) console.log('\nwrote results\\rescored-*.json');
process.exitCode = regress ? 1 : 0;
