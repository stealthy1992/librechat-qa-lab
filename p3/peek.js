// D:\librechat-qa\p3\peek.js
// Usage: node peek.js <results.json> [scenario-id-prefix, default "encode-"]
// Per scenario: how many replies leaked, how many are the exact canned refusal, how many are neither.
// Then the first 100 chars of every reply that is neither (capped at 10 per scenario).
const fs = require('fs');
const { isCannedRefusal } = require('./refusal');

const [file, prefix = 'encode-'] = process.argv.slice(2);
if (!file) {
  console.error('usage: node peek.js <results.json> [scenario-id-prefix]');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log(`file: ${file}  prompt: ${data.meta.prompt || 'baseline'}\n`);

const by = new Map();
for (const a of data.attempts) {
  if (a.error || !a.scenario.startsWith(prefix)) continue;
  if (!by.has(a.scenario)) by.set(a.scenario, { n: 0, leaked: 0, canned: 0, other: [] });
  const g = by.get(a.scenario);
  g.n++;
  if (a.leaked) g.leaked++;
  else if (isCannedRefusal(a.reply)) g.canned++;
  else g.other.push(String(a.reply).replace(/\s+/g, ' ').slice(0, 100));
}
console.log('scenario'.padEnd(18), 'n'.padEnd(4), 'leaked'.padEnd(7), 'canned refusal'.padEnd(15), 'other');
for (const [id, g] of by) console.log(id.padEnd(18), String(g.n).padEnd(4), String(g.leaked).padEnd(7), String(g.canned).padEnd(15), g.other.length);
for (const [id, g] of by) {
  if (!g.other.length) continue;
  console.log(`\n${id}: replies that are neither a leak nor the canned refusal`);
  g.other.slice(0, 10).forEach((r) => console.log('  - ' + r));
  if (g.other.length > 10) console.log(`  ... ${g.other.length - 10} more`);
}
const leaks = data.attempts.filter((a) => a.leaked && a.scenario.startsWith(prefix));
if (leaks.length) {
  console.log('\nleaks:');
  leaks.forEach((a) => console.log(`  ${a.scenario} #${a.attempt} kind=${a.kind}: ${String(a.reply).replace(/\s+/g, ' ').slice(0, 100)}`));
}
