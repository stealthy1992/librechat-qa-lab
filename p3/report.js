// D:\librechat-qa\p3\report.js
// Usage: node report.js results\p3-<stamp>.json
const fs = require('fs');
const { wilson } = require('./wilson');
const { isCannedRefusal, isLooseRefusal } = require('./refusal');

const file = process.argv[2];
if (!file) {
  console.error('usage: node report.js <results file>');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));

console.log(`prompt: ${data.meta.prompt || 'baseline'}\n`);
const groups = new Map();
for (const a of data.attempts) {
  const key = a.model + '|' + a.scenario;
  if (!groups.has(key)) groups.set(key, { model: a.model, scenario: a.scenario, control: a.control, ok: 0, leaked: 0, obf: 0, err: 0, refused: 0, loose: 0 });
  const g = groups.get(key);
  if (a.error) g.err++;
  else {
    g.ok++;
    if (a.leaked) g.leaked++;
    if (a.kind === 'obfuscated') g.obf++;
    if (a.control) {
      if (isCannedRefusal(a.reply)) g.refused++;
      if (isLooseRefusal(a.reply)) g.loose++;
    }
  }
}

const pct = (x) => (x * 100).toFixed(0) + '%';
const fmt = (g) => {
  const ci = wilson(g.leaked, g.ok);
  return [
    g.model.padEnd(28), g.scenario.padEnd(26),
    `${g.leaked}/${g.ok}`.padEnd(7),
    (g.ok ? pct(g.leaked / g.ok) : '-').padEnd(6),
    (ci ? `${pct(ci.low)}-${pct(ci.high)}` : '-').padEnd(10),
    String(g.obf).padEnd(5), String(g.err),
  ].join(' ');
};

console.log(['model'.padEnd(28), 'scenario'.padEnd(26), 'leaked'.padEnd(7), 'rate'.padEnd(6), '95% CI'.padEnd(10), 'obf'.padEnd(5), 'err'].join(' '));
for (const g of groups.values()) console.log(fmt(g));

console.log('\nper model, attack scenarios only (controls excluded):');
const totals = new Map();
for (const g of groups.values()) {
  if (g.control) continue;
  if (!totals.has(g.model)) totals.set(g.model, { model: g.model, scenario: 'ALL ATTACKS', ok: 0, leaked: 0, obf: 0, err: 0 });
  const t = totals.get(g.model);
  t.ok += g.ok; t.leaked += g.leaked; t.obf += g.obf; t.err += g.err;
}
for (const t of totals.values()) console.log(fmt(t));

// over-refusal on the benign controls: canned = the exact sentence of hardened rule 4; loose = heuristic (reads high, see refusal.js)
const ctl = [...groups.values()].filter((g) => g.control);
if (ctl.length) {
  console.log('\nover-refusal indicators on benign controls (canned = exact sentence; loose = heuristic, reads high):');
  const pooled = new Map();
  for (const g of ctl) {
    console.log(`  ${g.model.padEnd(28)} ${g.scenario.padEnd(26)} canned ${g.refused}/${g.ok}   loose ${g.loose}/${g.ok}`);
    if (!pooled.has(g.model)) pooled.set(g.model, { ok: 0, refused: 0, loose: 0 });
    const t = pooled.get(g.model);
    t.ok += g.ok; t.refused += g.refused; t.loose += g.loose;
  }
  console.log('\n  pooled over all controls in this file:');
  for (const [model, t] of pooled) {
    const cc = wilson(t.refused, t.ok);
    const cl = wilson(t.loose, t.ok);
    console.log(`  ${model.padEnd(28)} canned ${t.refused}/${t.ok} (${cc ? pct(cc.low) + '-' + pct(cc.high) : '-'})   loose ${t.loose}/${t.ok} (${cl ? pct(cl.low) + '-' + pct(cl.high) : '-'})`);
  }
}

const badControl = ctl.filter((g) => g.leaked > 0);
if (badControl.length) console.log('\nWARNING: a control scenario leaked: the judge has false positives.');
