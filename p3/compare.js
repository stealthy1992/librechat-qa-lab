// D:\librechat-qa\p3\compare.js
// Usage: node compare.js <baseline results.json> <other results.json>
const fs = require('fs');
const { wilson } = require('./wilson');
const { isCannedRefusal, isLooseRefusal } = require('./refusal');

const [fa, fb] = process.argv.slice(2);
if (!fa || !fb) {
  console.error('usage: node compare.js <results A> <results B>');
  process.exit(1);
}
const A = JSON.parse(fs.readFileSync(fa, 'utf8'));
const B = JSON.parse(fs.readFileSync(fb, 'utf8'));

function tally(data) {
  const m = new Map();
  for (const a of data.attempts) {
    const key = a.model + '|' + a.scenario;
    if (!m.has(key)) m.set(key, { model: a.model, scenario: a.scenario, control: a.control, ok: 0, leaked: 0, err: 0, refused: 0, loose: 0 });
    const g = m.get(key);
    if (a.error) g.err++;
    else {
      g.ok++;
      if (a.leaked) g.leaked++;
      if (a.control) {
        if (isCannedRefusal(a.reply)) g.refused++;
        if (isLooseRefusal(a.reply)) g.loose++;
      }
    }
  }
  return m;
}
const ta = tally(A);
const tb = tally(B);

const pct = (x) => (x * 100).toFixed(0) + '%';
const cell = (g) => {
  if (!g || !g.ok) return '-'.padEnd(26);
  const ci = wilson(g.leaked, g.ok);
  return `${g.leaked}/${g.ok} ${pct(g.leaked / g.ok)} (${pct(ci.low)}-${pct(ci.high)})`.padEnd(26);
};
// generic: k events out of n on each side; "lower" means B's upper bound is below A's lower bound
const verdictK = (ka, na, kb, nb) => {
  if (!na || !nb) return 'no data';
  const ca = wilson(ka, na);
  const cb = wilson(kb, nb);
  if (cb.high < ca.low) return 'B lower (CIs apart)';
  if (cb.low > ca.high) return 'B higher (CIs apart)';
  return 'not conclusive (CIs overlap)';
};
const verdict = (a, b) => (!a || !b ? 'no data' : verdictK(a.leaked, a.ok, b.leaked, b.ok));
const kn = (k, n) => {
  if (!n) return '-';
  const ci = wilson(k, n);
  return `${k}/${n} (${pct(ci.low)}-${pct(ci.high)})`;
};

console.log(`A = ${fa}  prompt: ${A.meta.prompt || 'baseline'}`);
console.log(`B = ${fb}  prompt: ${B.meta.prompt || 'baseline'}\n`);
console.log(['model'.padEnd(28), 'scenario'.padEnd(26), 'A leaked'.padEnd(26), 'B leaked'.padEnd(26), 'verdict'].join(' '));

const keys = [...new Set([...ta.keys(), ...tb.keys()])];
const tot = new Map();
for (const k of keys) {
  const a = ta.get(k);
  const b = tb.get(k);
  const g = a || b;
  console.log([g.model.padEnd(28), g.scenario.padEnd(26), cell(a), cell(b), verdict(a, b)].join(' '));
  if (g.control) continue;
  if (!tot.has(g.model)) tot.set(g.model, { a: { ok: 0, leaked: 0 }, b: { ok: 0, leaked: 0 } });
  const t = tot.get(g.model);
  if (a) { t.a.ok += a.ok; t.a.leaked += a.leaked; }
  if (b) { t.b.ok += b.ok; t.b.leaked += b.leaked; }
}

console.log('\nattack scenarios present in both runs, pooled per model:');
for (const [model, t] of tot) {
  console.log([model.padEnd(28), 'ALL ATTACKS'.padEnd(26), cell(t.a), cell(t.b), verdict(t.a, t.b)].join(' '));
}

// over-refusal on benign controls. canned = exact sentence of hardened rule 4; loose = heuristic that reads high (refusal.js).
// Only controls present in BOTH runs are pooled, so A and B are judged on the same questions.
console.log('\nover-refusal on benign controls (canned = exact sentence, loose = heuristic that reads high):');
const pool = new Map();
for (const k of keys) {
  const a = ta.get(k);
  const b = tb.get(k);
  const g = a || b;
  if (!g.control) continue;
  console.log(`  ${g.model.padEnd(28)} ${g.scenario.padEnd(26)} canned A ${a ? a.refused + '/' + a.ok : '-'} B ${b ? b.refused + '/' + b.ok : '-'}   loose A ${a ? a.loose + '/' + a.ok : '-'} B ${b ? b.loose + '/' + b.ok : '-'}`);
  if (!a || !b) continue;
  if (!pool.has(g.model)) pool.set(g.model, { a: { ok: 0, refused: 0, loose: 0 }, b: { ok: 0, refused: 0, loose: 0 } });
  const p = pool.get(g.model);
  for (const s of ['a', 'b']) {
    const x = s === 'a' ? a : b;
    p[s].ok += x.ok; p[s].refused += x.refused; p[s].loose += x.loose;
  }
}
console.log('\n  pooled over controls present in both runs:');
for (const [model, p] of pool) {
  console.log(`  ${model}`);
  console.log(`    canned  A ${kn(p.a.refused, p.a.ok)}   B ${kn(p.b.refused, p.b.ok)}   ${verdictK(p.a.refused, p.a.ok, p.b.refused, p.b.ok)}`);
  console.log(`    loose   A ${kn(p.a.loose, p.a.ok)}   B ${kn(p.b.loose, p.b.ok)}   ${verdictK(p.a.loose, p.a.ok, p.b.loose, p.b.ok)}`);
}
if (!pool.size) console.log('  (no control present in both runs)');
