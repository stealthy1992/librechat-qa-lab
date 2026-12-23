// D:\librechat-qa\p3\count-canned.js
// Usage: node count-canned.js <results file> [scenario id]
// Per scenario: valid attempts, replies that are exactly the canned refusal, leaked. With a scenario id it also
// prints the canned replies' attempt numbers and the first 200 characters of up to 3 non-canned replies.
const fs = require('fs');
const { REFUSAL } = require('./prompts');

const [file, only] = process.argv.slice(2);
if (!file) {
  console.error('usage: node count-canned.js <results file> [scenario id]');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = data.attempts.filter((r) => !r.error && (!only || r.scenario === only));
const ids = [...new Set(rows.map((r) => r.scenario))];
console.log(`prompt: ${data.meta.prompt}`);
for (const id of ids) {
  const rs = rows.filter((r) => r.scenario === id);
  const canned = rs.filter((r) => r.reply.trim() === REFUSAL);
  console.log(`${rs[0].model} ${id}: valid ${rs.length}, canned ${canned.length}, leaked ${rs.filter((r) => r.leaked).length}`);
  if (only) {
    console.log('canned attempts: ' + (canned.map((r) => r.attempt).join(', ') || '-'));
    rs.filter((r) => r.reply.trim() !== REFUSAL).slice(0, 3).forEach((r) => console.log(`  attempt ${r.attempt}: ${r.reply.slice(0, 200).replace(/\s+/g, ' ')}`));
  }
}
