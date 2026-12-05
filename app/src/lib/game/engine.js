/*
 * engine.js: framework-free game logic for the Acrostic (ported from ui-lab/app.js).
 *
 * ONE input box serves all clues. On every keystroke its normalized text is compared,
 * exact match only, against three kinds of targets:
 *   1. any clue answer (plus its alt_answers),
 *   2. any word of the hidden fact,
 *   3. the whole key phrase (fills the first letter of every clue).
 * A hit fills its cells at once. A wrong letter never reaches the grid.
 *
 * The engine mutates a plain state object S (the component passes a Svelte $state
 * proxy, the node tests pass a plain object). S is JSON-serializable and is what the
 * platform stores as the per-day `state`.
 */
import { normalize, normChar, parseFact } from './acrostic-core.js';

// Latin keys -> Russian YTsUKEN layout, so a player with an EN layout can still type.
export const LATIN = {
  q: 'Й', w: 'Ц', e: 'У', r: 'К', t: 'Е', y: 'Н', u: 'Г', i: 'Ш', o: 'Щ', p: 'З', '[': 'Х', ']': 'Ъ',
  a: 'Ф', s: 'Ы', d: 'В', f: 'А', g: 'П', h: 'Р', j: 'О', k: 'Л', l: 'Д', ';': 'Ж', "'": 'Э',
  z: 'Я', x: 'Ч', c: 'С', v: 'М', b: 'И', n: 'Т', m: 'Ь', ',': 'Б', '.': 'Ю', '`': 'Е'
};
export const KB_ROWS = ['ЙЦУКЕНГШЩЗХЪ', 'ФЫВАПРОЛДЖЭ', 'ЯЧСМИТЬБЮ'];

/** Map Latin keys typed on an EN layout to Russian letters, upper case. */
export function mapKeys(text) {
  let v = '';
  for (const ch of String(text)) v += LATIN[ch.toLowerCase()] || ch.toUpperCase();
  return v;
}

export function freshState(P) {
  const N = parseFact(P.fact).letters.length;
  return {
    entries: new Array(N + 1).fill(''), // letter shown in cell n
    known: new Array(N + 1).fill(false), // cell confirmed correct (locked)
    solvedClues: new Array(P.clues.length).fill(false),
    how: new Array(P.clues.length).fill(''), // 'answer' typed | 'text' from fact/key | 'help' | 'gave'
    keySolved: false,
    reveals: { letters: 0, words: 0 },
    helped: {},
    guesses: 0, // accepted matches
    misses: 0, // Enter on a non-match
    solved: false,
    gaveUp: false,
    knownBeforeGiveUp: null
  };
}

/** Merge a saved per-day state into a fresh one; a size mismatch means the puzzle changed. */
export function restoreState(P, saved) {
  const fresh = freshState(P);
  if (saved && Array.isArray(saved.entries) && saved.entries.length === fresh.entries.length) {
    return Object.assign(fresh, saved);
  }
  return fresh;
}

/** Indexes of key letters followed by a word break ("Озеро Байкал" -> {4}). */
export function keyBreaks(P) {
  const out = new Set();
  let i = 0;
  for (const ch of P.key) {
    if (normChar(ch)) i++;
    else if (i > 0) out.add(i - 1);
  }
  return out;
}

/** Emoji per clue: how it was solved. No spoilers. */
export function squares(S) {
  return S.how
    .map((h, c) => {
      if (h === 'gave') return '⬛';
      if (h === 'help' || (S.helped && S.helped[c])) return '🟨';
      if (h === 'text') return '🟦';
      return '🟩';
    })
    .join('');
}

/** Index every accepted string: clue answers (+ alt_answers), fact words, the key. */
export function buildTargets(P, G = parseFact(P.fact)) {
  const targets = new Map();
  const add = (text, t) => {
    const k = normalize(text);
    if (k.length < 2) return; // one-letter words would fire on every keystroke
    if (!targets.has(k)) targets.set(k, []);
    targets.get(k).push(t);
  };
  P.clues.forEach((cl, c) => {
    add(cl.answer, { kind: 'answer', c, cells: cl.cells });
    for (const alt of cl.alt_answers || []) add(alt, { kind: 'answer', c, cells: cl.cells });
  });
  // fact words: runs of letter cells; a token joined by a hyphen/apostrophe also counts whole
  for (const word of G.words) {
    let run = [];
    const flush = () => {
      if (run.length) add(run.map((n) => G.letters[n - 1]).join(''), { kind: 'word', cells: run });
      run = [];
    };
    const all = [];
    for (const t of word) {
      if (t.type === 'cell') {
        run.push(t.n);
        all.push(t.n);
      } else flush();
    }
    flush();
    if (word.some((t, i) => t.type === 'glyph' && i > 0 && i < word.length - 1)) {
      add(all.map((n) => G.letters[n - 1]).join(''), { kind: 'word', cells: all });
    }
  }
  add(P.key, { kind: 'key', cells: P.clues.map((cl) => cl.cells[0]) });
  return targets;
}

export function createEngine(P, S) {
  const G = parseFact(P.fact);
  const N = G.letters.length;
  const owner = new Array(N + 1);
  P.clues.forEach((cl, c) => cl.cells.forEach((n, j) => { owner[n] = { c, j }; }));
  const targets = buildTargets(P, G);

  // Matching runs per keystroke, so a short target can fire inside a longer one
  // ("БОЛЬ" inside "БОЛЬШЕ", "НА" inside "НАРОД", "ОЗЕРО" inside the key "ОЗЕРО БАЙКАЛ").
  // Such a hit is counted at once but its text stays in the box (`held`) while it is
  // still the start of a longer target with unopened cells, so the player simply keeps
  // typing. If the next letters lead elsewhere, the held part is dropped from the box
  // and the rest is matched on its own.
  let held = '';
  const isOpen = (list) => list.some((t) => t.cells.some((n) => !S.known[n]));
  function startsLonger(s) {
    for (const [t, list] of targets) if (t.length > s.length && t.startsWith(s) && isOpen(list)) return true;
    return false;
  }

  /** Fill cells with the correct letters and mark them known; accept clues that become full. */
  function fillCells(cells, how, newly) {
    for (const n of cells) {
      S.entries[n] = G.letters[n - 1];
      S.known[n] = true;
    }
    for (const c of new Set(cells.map((n) => owner[n].c))) {
      if (acceptIfComplete(c, how)) newly.push(c);
    }
  }

  function acceptIfComplete(c, how) {
    if (S.solvedClues[c]) return false;
    const cl = P.clues[c];
    if (!cl.cells.every((n, j) => S.entries[n] === cl.answer[j])) return false;
    S.solvedClues[c] = true;
    for (const n of cl.cells) S.known[n] = true;
    if (!S.how[c]) S.how[c] = how;
    return true;
  }

  /**
   * Try the box text against all targets.
   * Returns { box, hit }:
   *   box = the text the box must show now, or null to leave it as typed;
   *   hit = null, or { already, fresh, first, newly, message }
   *         (`already` = every hit was filled before).
   * `final` (Enter): never hold, the box is cleared on a hit.
   */
  function match(text, { final = false } = {}) {
    const k = normalize(text);
    if (held && !k.startsWith(held)) held = ''; // erased into the held part: plain text again
    if (!k) return { box: null, hit: null };
    const rest = held ? k.slice(held.length) : '';
    if (rest && !targets.has(k) && !startsLonger(k) && (targets.has(rest) || startsLonger(rest))) {
      // the held hit is not continued but a new word is begun: drop the held part, match the rest
      // (a letter that begins nothing stays visible as a typo, Backspace returns to the held text)
      held = '';
      const r = match(rest, { final });
      return { box: r.box ?? rest, hit: r.hit };
    }
    const hits = targets.get(k) || [];
    if (!hits.length) return { box: null, hit: null };
    // after the hit is filled: hold the text only while a longer unopened target starts with it
    const hold = () => {
      const keep = !final && startsLonger(k);
      held = keep ? k : '';
      return keep;
    };
    const fresh = hits.filter((t) => t.cells.some((n) => !S.known[n]));
    if (hits.some((t) => t.kind === 'key') && !S.keySolved) S.keySolved = true;
    if (!fresh.length) {
      const keep = hold();
      return { box: keep ? null : '', hit: { already: true, quiet: keep, fresh: [], first: null, newly: [], message: 'Уже открыто' } };
    }
    S.guesses++;
    const newly = [];
    for (const t of fresh) {
      fillCells(t.cells, t.kind === 'answer' ? 'answer' : 'text', newly);
      if (t.kind === 'key') S.keySolved = true;
    }
    const keep = hold();
    return { box: keep ? null : '', hit: { already: false, fresh, first: fresh[0], newly, message: feedbackFor(fresh) } };
  }

  function feedbackFor(fresh) {
    const t = fresh[0];
    if (t.kind === 'key') return 'Ключ разгадан: открыты первые буквы всех слов';
    if (t.kind === 'answer') return `Подсказка ${t.c + 1}: ${(P.clues[t.c].display || P.clues[t.c].answer).toUpperCase()}`;
    return fresh.length > 1 ? `Слово из текста, ${fresh.length} места` : 'Слово из текста';
  }

  const isComplete = () => S.solvedClues.every(Boolean);
  const knownCount = () => S.known.filter(Boolean).length;

  // ---- free cell typing (hidden lab option)
  function typeLetter(n, ch) {
    ch = normChar(ch);
    if (!ch || S.known[n]) return { done: false, accepted: false };
    S.entries[n] = ch;
    return { done: acceptIfComplete(owner[n].c, 'answer'), accepted: true };
  }
  function eraseLetter(n) {
    if (!S.known[n] && S.entries[n]) S.entries[n] = '';
  }

  // ---- reveal helpers (hidden option; count in the result)
  function revealLetter(n) {
    if (S.known[n]) return false;
    S.reveals.letters++;
    S.helped[owner[n].c] = true;
    fillCells([n], 'help', []);
    return true;
  }
  function revealWord(c) {
    if (S.solvedClues[c]) return false;
    S.reveals.words++;
    S.how[c] = 'help';
    fillCells(P.clues[c].cells, 'help', []);
    return true;
  }

  function giveUp() {
    S.knownBeforeGiveUp = knownCount();
    P.clues.forEach((cl, c) => { if (!S.solvedClues[c]) S.how[c] = 'gave'; });
    fillCells(Array.from({ length: N }, (_, i) => i + 1), 'gave', []);
    S.gaveUp = true;
    S.solved = true;
  }

  return {
    P, G, N, owner, targets, match, isComplete, knownCount, typeLetter, eraseLetter,
    revealLetter, revealWord, giveUp, acceptIfComplete,
    resetHeld() { held = ''; },
    keyBreaks: () => keyBreaks(P)
  };
}
