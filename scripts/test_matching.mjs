#!/usr/bin/env node
// Node test of the matcher: typing each clue answer letter by letter solves exactly that
// clue; typing the key solves the key and fills every first letter. Runs on every day file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, freshState } from '../app/src/lib/game/engine.js';
import { normalize } from '../app/src/lib/game/acrostic-core.js';

const daysDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'lib', 'game', 'data', 'days');

/** Simulate the answer box: one keystroke at a time; '<' = Backspace. Returns the box text. */
function typeText(eng, text, box = '') {
  for (const ch of text) {
    box = ch === '<' ? box.slice(0, -1) : box + ch;
    const r = eng.match(box);
    if (r.box !== null) box = r.box;
  }
  return box;
}

/** All targets (answers, fact words, key) where one is a strict prefix of another. */
function prefixPairs(eng) {
  const keys = [...eng.targets.keys()];
  const out = [];
  for (const a of keys) for (const b of keys) if (b.length > a.length && b.startsWith(a)) out.push([a, b]);
  return out;
}
const opened = (S, eng, s) => eng.targets.get(s).every((t) => t.cells.every((n) => S.known[n]));

let total = 0, passed = 0;
const check = (ok, msg) => { total++; if (ok) passed++; else console.log('FAIL ' + msg); };

for (const f of fs.readdirSync(daysDir).filter((x) => /^\d+\.json$/.test(x)).sort()) {
  const P = JSON.parse(fs.readFileSync(path.join(daysDir, f), 'utf8'));
  let ok = 0;
  P.clues.forEach((cl, c) => {
    const S = freshState(P);
    const eng = createEngine(P, S);
    typeText(eng, cl.answer);
    const solved = S.solvedClues.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
    const good = solved.length === 1 && solved[0] === c && cl.cells.every((n) => S.entries[n] === cl.answer[cl.cells.indexOf(n)]);
    check(good, `${f} clue ${c + 1} "${cl.answer}": solved clues = [${solved}]`);
    if (good) ok++;
  });
  const S = freshState(P);
  const eng = createEngine(P, S);
  typeText(eng, normalize(P.key));
  const firsts = P.clues.every((cl, c) => S.entries[cl.cells[0]] === cl.answer[0] && S.known[cl.cells[0]]);
  const keyGood = S.keySolved && firsts;
  check(keyGood, `${f} key "${P.key}": keySolved=${S.keySolved}, firsts filled=${firsts}`);
  // prefix pairs (БОЛЬ / БОЛЬШЕ): the longer one opens when typed straight through,
  // after the short one was opened earlier, and after a typo fixed with Backspace;
  // a held short hit followed by another word leaves only that word in the box.
  const pairs = prefixPairs(createEngine(P, freshState(P)));
  for (const [a, b] of pairs) {
    for (const [how, run] of [
      ['straight', (e) => typeText(e, b)],
      ['short first', (e) => { typeText(e, a); return typeText(e, b, ''); }],
      ['typo', (e) => typeText(e, a + 'Ъ<' + b.slice(a.length))],
    ]) {
      const S = freshState(P), e = createEngine(P, S);
      const box = run(e);
      // the box may keep b only while a still longer unopened target starts with it
      const boxOk = box === '' || (box === b && pairs.some(([x, y]) => x === b && !opened(S, e, y)));
      check(opened(S, e, a) && opened(S, e, b) && boxOk, `${f} prefix ${a}/${b} (${how}): a=${opened(S, e, a)} b=${opened(S, e, b)} box="${box}"`);
    }
  }
  console.log(`${f} (${P.id}): clues ${ok}/${P.clues.length}, key ${keyGood ? 'OK' : 'FAIL'}, prefix pairs ${pairs.length}`);
}
console.log(`PASS ${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
