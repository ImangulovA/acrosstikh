#!/usr/bin/env node
// Node test of the matcher: typing each clue answer letter by letter solves exactly that
// clue; typing the key solves the key and fills every first letter. Runs on every day file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine, freshState } from '../app/src/lib/game/engine.js';
import { normalize } from '../app/src/lib/game/acrostic-core.js';

const daysDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'lib', 'game', 'data', 'days');

/** Simulate the answer box: one keystroke at a time, the box clears on a hit. */
function typeText(eng, text) {
  let box = '';
  for (const ch of text) {
    box += ch;
    if (eng.match(box)) box = '';
  }
}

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
  console.log(`${f} (${P.id}): clues ${ok}/${P.clues.length}, key ${keyGood ? 'OK' : 'FAIL'}`);
}
console.log(`PASS ${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
