#!/usr/bin/env node
// Validate a puzzle file (same rules as ui-lab/tools/check_puzzles.js) and append it as the next day.
// Usage: node scripts/add_day.mjs <puzzle.json> [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate, parseFact, normalize } from '../app/src/lib/game/acrostic-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const daysDir = path.join(here, '..', 'app', 'src', 'lib', 'game', 'data', 'days');

export function checkPuzzle(p) {
  const v = validate(p);
  const errors = [...v.errors];
  // explicit restatement of the three required checks (as in check_puzzles.js)
  if (v.ok) {
    const letters = parseFact(p.fact).letters;
    const sorted = (x) => [...x].sort().join('');
    const answers = p.clues.map((c) => c.answer).join('');
    const cellList = p.clues.flatMap((c) => c.cells);
    if (sorted(answers) !== sorted(letters)) errors.push('multiset check failed');
    if (p.clues.map((c) => c.answer[0]).join('') !== normalize(p.key)) errors.push('initials check failed');
    if (!(cellList.length === letters.length && new Set(cellList).size === letters.length
      && cellList.every((n) => n >= 1 && n <= letters.length))) errors.push('every-cell-once check failed');
  }
  return { ok: errors.length === 0, errors, stats: v.stats };
}

export function listDays() {
  fs.mkdirSync(daysDir, { recursive: true });
  return fs.readdirSync(daysDir).filter((f) => /^\d+\.json$/.test(f)).sort();
}

export function addDay(file, { dry = false } = {}) {
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  const v = checkPuzzle(p);
  if (!v.ok) return { ok: false, errors: v.errors };
  const existing = listDays();
  for (const f of existing) {
    const q = JSON.parse(fs.readFileSync(path.join(daysDir, f), 'utf8'));
    if (q.id === p.id) return { ok: false, errors: [`id "${p.id}" already used by ${f}`] };
  }
  const next = existing.length ? Number(existing[existing.length - 1].slice(0, -5)) + 1 : 0;
  const name = String(next).padStart(3, '0') + '.json';
  if (!dry) fs.writeFileSync(path.join(daysDir, name), JSON.stringify(p, null, 2) + '\n');
  return { ok: true, name, day: next, stats: v.stats };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: node scripts/add_day.mjs <puzzle.json> [--dry]');
    process.exit(2);
  }
  const r = addDay(file, { dry });
  if (!r.ok) {
    console.log(`FAIL ${file}`);
    r.errors.forEach((e) => console.log('   - ' + e));
    process.exit(1);
  }
  console.log(`${dry ? 'OK (dry)' : 'ADDED'} ${file} -> day ${r.day} (${r.name}): ${r.stats.letters} letters, ${r.stats.answers} answers`);
}
