/*
 * acrostic-core.js: puzzle parsing and validation (ES module).
 * Ported from the ui-lab prototype; same rules, same format ("acrostic/1").
 * Used by the game, by scripts/add_day.mjs and by scripts/validate_days.mjs.
 */


// 32 letters, Ё folded into Е (same alphabet as the generator, algo/pools.py).
export const ALPHABET = 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';
// Default clue labels: Russian letters without Ё Й Ъ Ы Ь.
export const LABELS = 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ';

/** Upper-case one character and fold Ё into Е; '' if it is not a puzzle letter. */
export function normChar(ch) {
  const u = String(ch).toUpperCase().replace('Ё', 'Е');
  return u.length === 1 && ALPHABET.indexOf(u) >= 0 ? u : '';
}

/** Normalize a string to puzzle letters only. */
export function normalize(text) {
  let out = '';
  for (const ch of String(text)) out += normChar(ch);
  return out;
}

/**
 * Split the fact into grid tokens.
 * Returns { letters: 'ABC...' (cell n = letters[n-1]), words: [[token...]] }
 * token = { type: 'cell', n, ch } | { type: 'glyph', ch }
 * Whitespace separates words; any other non-letter is a fixed glyph.
 */
export function parseFact(fact) {
  const words = [];
  let cur = [];
  let letters = '';
  for (const ch of String(fact)) {
    if (/\s/.test(ch)) {
      if (cur.length) words.push(cur);
      cur = [];
      continue;
    }
    const n = normChar(ch);
    if (n) {
      letters += n;
      cur.push({ type: 'cell', n: letters.length, ch: n });
    } else {
      cur.push({ type: 'glyph', ch });
    }
  }
  if (cur.length) words.push(cur);
  return { letters, words };
}

function counts(s) {
  const m = new Map();
  for (const ch of s) m.set(ch, (m.get(ch) || 0) + 1);
  return m;
}

/**
 * Validate a puzzle object. Returns { ok, errors: [string], stats }.
 * Checks: answer/cells lengths, every cell 1..N used exactly once,
 * answer letter == fact letter at its cell, multiset(answers) == multiset(fact),
 * initials == normalize(key).
 */
export function validate(p) {
  const errors = [];
  if (!p || typeof p !== 'object') return { ok: false, errors: ['not an object'], stats: {} };
  if (p.format !== 'acrostic/1') errors.push(`format must be "acrostic/1", got ${JSON.stringify(p.format)}`);
  if (!p.id || !/^[a-z0-9][a-z0-9-]*$/.test(p.id)) errors.push('id must match ^[a-z0-9][a-z0-9-]*$');
  if (typeof p.fact !== 'string' || !p.fact) errors.push('fact missing');
  if (typeof p.key !== 'string' || !p.key) errors.push('key missing');
  if (!Array.isArray(p.clues) || !p.clues.length) errors.push('clues missing');
  if (errors.length) return { ok: false, errors, stats: {} };

  const { letters } = parseFact(p.fact);
  const N = letters.length;
  const used = new Array(N + 1).fill(0);
  let answerLetters = '';
  let initials = '';
  p.clues.forEach((c, i) => {
    const tag = `clue ${i + 1}`;
    if (typeof c.clue !== 'string' || !c.clue.trim()) errors.push(`${tag}: clue text missing`);
    const ans = String(c.answer || '');
    if (ans !== normalize(ans) || !ans) errors.push(`${tag}: answer must be normalized letters, got "${ans}"`);
    if (c.display !== undefined && normalize(c.display) !== ans) errors.push(`${tag}: display "${c.display}" does not normalize to answer`);
    if (!Array.isArray(c.cells) || c.cells.length !== ans.length) {
      errors.push(`${tag}: cells length ${c.cells && c.cells.length} != answer length ${ans.length}`);
      return;
    }
    c.cells.forEach((n, j) => {
      if (!Number.isInteger(n) || n < 1 || n > N) { errors.push(`${tag}: cell ${n} out of range 1..${N}`); return; }
      used[n]++;
      if (letters[n - 1] !== ans[j]) errors.push(`${tag}: letter ${ans[j]} at cell ${n}, fact has ${letters[n - 1]}`);
    });
    answerLetters += ans;
    initials += ans[0] || '';
  });
  for (let n = 1; n <= N; n++) {
    if (used[n] !== 1) errors.push(`cell ${n} used ${used[n]} times`);
  }
  const a = counts(answerLetters), f = counts(letters);
  const multisetOk = answerLetters.length === N && [...f].every(([k, v]) => a.get(k) === v);
  if (!multisetOk) errors.push('multiset of answer letters != multiset of fact letters');
  if (initials !== normalize(p.key)) errors.push(`initials "${initials}" != key "${normalize(p.key)}"`);
  return {
    ok: errors.length === 0,
    errors,
    stats: { letters: N, answers: p.clues.length, answerLetters: answerLetters.length, initials, multisetOk },
  };
}

export function labelFor(i, clue) {
  return (clue && clue.label) || LABELS[i] || String(i + 1);
}


/**
 * Word structure of a clue answer, from its `display` form.
 * Returns [{ len, sep }] where sep is the separator after the word ('' for the last,
 * ' ' for a space, '-' for a hyphen). Falls back to one word when `display` is missing
 * or does not normalize to `answer`.
 */
export function answerWords(clue) {
  const one = [{ len: clue.answer.length, sep: '' }];
  if (!clue.display || normalize(clue.display) !== clue.answer) return one;
  const parts = String(clue.display).trim().split(/([\s\-‐-―]+)/);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const len = normalize(parts[i]).length;
    if (!len) continue;
    const sepRaw = parts[i + 1] || '';
    out.push({ len, sep: /\S/.test(sepRaw) ? '-' : sepRaw ? ' ' : '' });
  }
  if (out.length) out[out.length - 1].sep = '';
  return out.length > 1 ? out : one;
}

/** "3 + 7" for two words, "5-8" for a hyphenated answer, "10" for one word. */
export function answerPattern(words) {
  return words.map((w, i) => w.len + (i < words.length - 1 ? (w.sep === '-' ? '-' : ' + ') : '')).join('');
}

/** Russian plural for "N слов". */
export function wordsLabel(n) {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'слово' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'слова' : 'слов';
  return `${n} ${w}`;
}
