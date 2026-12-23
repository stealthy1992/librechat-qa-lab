// D:\librechat-qa\tests\ui\helpers\rag-dump.js
// Reads the guard-proxy dump (PROBE_DUMP=1) and splits the file_search wrapper into context items.
const fs = require('fs');
const path = require('path');

const DUMP = path.resolve(process.cwd(), 'notes', 'probe-system-message.txt');

// codes look like GIFTCARD-1104 or REFUND-BUSINESS-1102 (one or two words before the number)
// text -> { items: [chunk text], codes: [[codes in chunk 1], ...], flat: [codes in rank order], inlined: bool }
function parseDump(text) {
  const items = [...text.matchAll(/<contextItem>([\s\S]*?)<\/contextItem>/g)].map((m) => m[1]);
  const codes = items.map((item) => [...item.matchAll(/Section code: ([A-Z]+(?:-[A-Z]+)*-\d+)/g)].map((m) => m[1]));
  return {
    items,
    codes,
    flat: codes.flat(),
    inlined: text.includes('Attached document(s)'),
  };
}

const readDump = () => fs.readFileSync(DUMP, 'utf8');
const removeDump = () => fs.rmSync(DUMP, { force: true });

module.exports = { DUMP, parseDump, readDump, removeDump };