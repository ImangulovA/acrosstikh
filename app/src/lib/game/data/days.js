// ---------------------------------------------------------------------------
// Day data for the Acrostic. One JSON file per day in ./days/NNN.json, in the
// "acrostic/1" puzzle format (see docs/PUZZLE_FORMAT.md). Add days with
//   node scripts/add_day.mjs <puzzle.json>
// which validates the puzzle and appends the next day number.
// Build-time validation of every file: scripts/validate_days.mjs (npm run build).
// ---------------------------------------------------------------------------
import { validate } from '../acrostic-core.js';

const files = import.meta.glob('./days/*.json', { eager: true, import: 'default' });

const DAYS = new Map();
for (const [path, puzzle] of Object.entries(files)) {
  const m = path.match(/(-?\d+)\.json$/);
  if (!m) continue;
  if (!validate(puzzle).ok) continue; // never ship a broken puzzle (the build check fails first)
  DAYS.set(Number(m[1]), puzzle);
}

export function dayIndexes() {
  return [...DAYS.keys()].sort((a, b) => a - b);
}

/** The day's puzzle, or null = "no puzzle yet" (the platform shows its empty state). */
export function loadDay(idx) {
  return DAYS.get(idx) || null;
}
