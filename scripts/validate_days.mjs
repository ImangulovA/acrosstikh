#!/usr/bin/env node
// Validate every day file; exit 1 on any failure. Runs before `npm run build`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPuzzle, listDays } from './add_day.mjs';

const daysDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src', 'lib', 'game', 'data', 'days');
let pass = 0;
const files = listDays();
const ids = new Set();
for (const f of files) {
  let p;
  try { p = JSON.parse(fs.readFileSync(path.join(daysDir, f), 'utf8')); } catch (e) { console.log(`FAIL ${f}: ${e.message}`); continue; }
  const v = checkPuzzle(p);
  if (ids.has(p.id)) { v.ok = false; v.errors.push(`duplicate id ${p.id}`); }
  ids.add(p.id);
  if (v.ok) pass++;
  console.log(`${v.ok ? 'PASS' : 'FAIL'} ${f} (${p.id}): ${v.stats.letters} fact letters, ${v.stats.answers} answers`);
  v.errors.forEach((e) => console.log('   - ' + e));
}
console.log(`PASS ${pass}/${files.length}`);
process.exit(pass === files.length ? 0 : 1);
