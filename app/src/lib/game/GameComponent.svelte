<script>
  // ===========================================================================
  // Acrostic (Russian). Port of the ui-lab prototype onto the daily-game platform.
  //
  // Platform contract (docs/GAME_CONTRACT.md):
  //   props:     puzzle, dayIdx, saved (resume state), timer (platform timer, with
  //              pause()/unpause()/elapsed())
  //   callbacks: onstart(), onprogress(state), onfinish(result)
  // The game logic lives in ./engine.js (framework-free, node-tested); this file is
  // the view: one answer box for every clue, the fact grid, the clue column.
  // ===========================================================================
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { normChar, parseFact, answerWords, answerPattern, wordsLabel } from './acrostic-core.js';
  import { createEngine, restoreState, mapKeys, keyBreaks, LATIN, KB_ROWS } from './engine.js';

  let { puzzle, dayIdx, timer, saved = null, onstart, onprogress, onfinish } = $props();

  const P = untrack(() => puzzle);
  const G = parseFact(P.fact);
  const N = G.letters.length;
  const K = P.clues.length;
  const breaks = keyBreaks(P);
  // Multi-word answers: word lengths from clues[].display; ends[c] maps the index of a
  // word's last letter to the separator that follows it (' ' or '-').
  const AW = P.clues.map(answerWords);
  // groups[c] = [{ js: [letter indexes of one word], sep }] so a word wraps as a unit.
  const groups = AW.map((ws) => {
    let i = 0;
    return ws.map((w) => ({ js: Array.from({ length: w.len }, () => i++), sep: w.sep }));
  });
  const TIMER_CAP_MS = 99 * 60 * 1000 + 59 * 1000; // display cap 99:59
  const SETTINGS_KEY = 'acrostic-ru:settings';

  let S = $state(restoreState(P, untrack(() => saved)));
  const eng = createEngine(P, S);

  // ---- options (hidden: free cell typing, reveal helpers)
  const qs = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const showLab = qs.get('helpers') === '1' || qs.get('lab') === '1';
  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch (e) { /* ignore */ }
    return { freeTyping: !!s.freeTyping, helpers: !!s.helpers || qs.get('helpers') === '1' };
  }
  let settings = $state({ freeTyping: false, helpers: false });
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ freeTyping: settings.freeTyping, helpers: settings.helpers })); } catch (e) { /* ignore */ }
  }

  // ---- view state
  let cur = $state({ c: 0, j: 0, n: 1, mode: 'clue' });
  let showCursor = $state(false); // default mode: no clue is "current" until a click or a hit
  let paused = $state(false);
  let helpOpen = $state(false);
  let elapsed = $state(0);
  let toastMsg = $state('');
  let toastOn = $state(false);
  let shake = $state(false);
  let popCells = $state(new Set());
  let glowCells = $state(new Set());
  let hitClue = $state(-1);
  let inputEl;
  let clueEls = [];
  let gridEls = [];
  let started = false;
  let finishEmitted = false;
  const timeouts = new Set();
  let ticker = null;

  const later = (fn, ms) => { const id = setTimeout(() => { timeouts.delete(id); fn(); }, ms); timeouts.add(id); };
  const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

  // ---- progress / lifecycle
  function startOnce() {
    if (started) return;
    started = true;
    onstart?.();
  }
  function save() { onprogress?.($state.snapshot(S)); }

  onMount(() => {
    settings = loadSettings();
    started = !!timer?.isRunning?.() || !!saved;
    const first = P.clues.findIndex((_, c) => !S.solvedClues[c]);
    setCursor(P.clues[Math.max(0, first)].cells[0], 'clue');
    ticker = setInterval(() => { elapsed = timer?.elapsed?.() ?? 0; }, 250);
    elapsed = timer?.elapsed?.() ?? 0;
    if (S.solved) emitFinish();
    else if (started) pause(); // returning to a started puzzle: pause overlay first
  });
  onDestroy(() => {
    if (ticker) clearInterval(ticker);
    for (const id of timeouts) clearTimeout(id);
  });

  function emitFinish() {
    if (finishEmitted) return;
    finishEmitted = true;
    const snap = $state.snapshot(S);
    onfinish?.({
      won: !snap.gaveUp,
      gaveUp: snap.gaveUp,
      how: snap.how,
      helped: snap.helped,
      reveals: snap.reveals,
      knownBeforeGiveUp: snap.knownBeforeGiveUp,
      letters: N,
      words: K
    });
  }

  function finish(gaveUp) {
    elapsed = timer?.elapsed?.() ?? elapsed;
    timer?.pause?.(); // freeze the clock; the platform's finish stops it
    S.solved = true;
    S.gaveUp = !!gaveUp;
    save();
    later(emitFinish, gaveUp ? 0 : 600);
  }

  function afterChange() {
    if (eng.isComplete() && !S.solved) finish(false);
    else save();
  }

  // ---- timer / pause
  function fmt(ms) {
    const s = Math.floor(Math.min(ms, TIMER_CAP_MS) / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  function pause() {
    if (S.solved || paused) return;
    elapsed = timer?.elapsed?.() ?? elapsed;
    timer?.pause?.();
    paused = true;
    tick().then(() => document.getElementById('acro-resume')?.focus());
  }
  function resume() {
    if (S.solved || !paused) return;
    paused = false;
    timer?.unpause?.();
    if (!settings.freeTyping && !isTouch()) inputEl?.focus({ preventScroll: true });
  }
  function giveUp() {
    if (S.solved) return;
    if (!confirm('Сдаться и показать ответы? Головоломка будет засчитана как нерешённая.')) return;
    startOnce();
    paused = false;
    eng.giveUp();
    finish(true);
  }

  // ---- matching (default mode)
  function onBoxInput() {
    const v = mapKeys(inputEl.value);
    if (v !== inputEl.value) inputEl.value = v;
    if (v) { startOnce(); if (paused) resume(); }
    tryMatch(v);
  }

  function tryMatch(text, final = false) {
    const { box, hit: r } = eng.match(text, { final });
    if (box !== null) inputEl.value = box;
    if (!r) return false;
    if (r.already) { if (!r.quiet) toast(r.message); save(); return true; }
    toast(r.message);
    const f = r.first;
    if (f.kind === 'answer') showCursor = true; // a key / fact-word hit has no single clue to point at
    setCursor(f.cells[0], f.kind === 'word' ? 'grid' : 'clue');
    flash(f.cells);
    for (const c of r.newly) pulse(P.clues[c].cells);
    if (f.kind === 'answer') { scrollToCursor(); pulseClue(f.c); }
    afterChange();
    return true;
  }

  function submit() {
    if (S.solved) return;
    startOnce();
    if (!inputEl.value.trim()) return;
    if (tryMatch(inputEl.value, true)) return;
    S.misses++;
    shake = false;
    tick().then(() => { shake = true; });
    save();
  }

  // ---- free cell typing (hidden lab option)
  const locked = (n) => S.known[n];
  function step(dir) {
    if (cur.mode === 'grid') {
      for (let n = cur.n + dir; n >= 1 && n <= N; n += dir) if (!locked(n)) { setCursor(n, 'grid'); return true; }
      return false;
    }
    const cells = P.clues[cur.c].cells;
    for (let j = cur.j + dir; j >= 0 && j < cells.length; j += dir) if (!locked(cells[j])) { setCursor(cells[j], 'clue'); return true; }
    return false;
  }
  function freeType(ch) {
    ch = normChar(ch);
    if (!ch || S.solved) return;
    startOnce();
    if (paused) resume();
    if (locked(cur.n) && !step(1)) return;
    const n = cur.n;
    const r = eng.typeLetter(n, ch);
    flash([n]);
    if (r.done) jumpClue(1); else step(1);
    afterChange();
  }
  function freeBackspace() {
    if (S.solved) return;
    if (!locked(cur.n) && S.entries[cur.n]) eng.eraseLetter(cur.n);
    else if (step(-1) && !locked(cur.n)) eng.eraseLetter(cur.n);
    save();
  }

  // ---- helpers (hidden option)
  function revealLetter() {
    if (S.solved) return;
    startOnce();
    const cells = P.clues[cur.c].cells;
    const n = locked(cur.n) ? cells.find((x) => !locked(x)) : cur.n;
    if (!n) return;
    eng.revealLetter(n);
    flash([n]);
    afterChange();
  }
  function revealWord() {
    if (S.solved || S.solvedClues[cur.c]) return;
    startOnce();
    eng.revealWord(cur.c);
    flash(P.clues[cur.c].cells);
    afterChange();
  }

  // ---- cursor / highlight
  function setCursor(n, mode) {
    const o = eng.owner[n];
    cur = { n, c: o.c, j: o.j, mode: mode || cur.mode };
  }
  function onCellClick(n, mode) {
    if (paused && !S.solved) resume();
    startOnce();
    showCursor = true;
    if (cur.n === n && settings.freeTyping) mode = cur.mode === 'grid' ? 'clue' : 'grid';
    setCursor(n, mode);
    if (!settings.freeTyping && !isTouch()) inputEl?.focus({ preventScroll: true });
  }
  function jumpClue(dir) {
    let c = cur.c;
    for (let i = 0; i < K; i++) {
      c = (c + dir + K) % K;
      if (!S.solvedClues[c]) break;
    }
    const cells = P.clues[c].cells;
    setCursor(cells.find((n) => !locked(n)) || cells[0], 'clue');
  }
  async function scrollToCursor() {
    await tick();
    const target = cur.mode === 'grid' ? gridEls[cur.n] : clueEls[cur.c];
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  const inClue = (c) => (settings.freeTyping || showCursor) && cur.c === c;
  const isCur = (n) => settings.freeTyping && cur.n === n;
  const firstLetter = (cl) => (S.known[cl.cells[0]] || settings.freeTyping ? S.entries[cl.cells[0]] : '');
  const keySolved = $derived(S.keySolved || S.solvedClues.every(Boolean));
  const solvedCount = $derived(S.solvedClues.filter(Boolean).length);
  const knownCount = $derived(S.known.filter(Boolean).length);

  // ---- small effects
  function flash(cells) {
    popCells = new Set(cells);
    later(() => { popCells = new Set(); }, 320);
  }
  function pulse(cells) {
    glowCells = new Set([...glowCells, ...cells]);
    later(() => { glowCells = new Set(); }, 900);
  }
  function pulseClue(c) {
    hitClue = -1;
    tick().then(() => { hitClue = c; });
    later(() => { hitClue = -1; }, 950);
  }
  let toastTimer = null;
  function toast(msg) {
    toastMsg = msg;
    toastOn = true;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastOn = false; }, 1600);
  }

  // ---- on-screen keyboard (touch)
  function kbPress(act) {
    if (S.solved) return;
    startOnce();
    if (paused) resume();
    if (settings.freeTyping) {
      if (act === 'back') freeBackspace();
      else if (act !== 'enter') freeType(act);
      return;
    }
    if (act === 'back') inputEl.value = inputEl.value.slice(0, -1);
    else if (act === 'enter') { submit(); return; }
    else inputEl.value += act;
    onBoxInput();
  }

  // ---- global bindings
  function onBoxKey(e) {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape') { e.preventDefault(); inputEl.value = ''; eng.resetHeld(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); jumpClue(e.key === 'ArrowDown' ? 1 : -1); scrollToCursor(); }
  }
  function onDocKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target && e.target.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    if (helpOpen) { if (e.key === 'Escape') helpOpen = false; return; }
    const k = e.key;
    if (!settings.freeTyping) {
      // any letter typed anywhere goes to the answer box
      if (k.length === 1 && (normChar(k) || LATIN[k.toLowerCase()]) && !S.solved) {
        e.preventDefault();
        inputEl.value += normChar(k) || LATIN[k.toLowerCase()];
        inputEl.focus({ preventScroll: true });
        onBoxInput();
      }
      return;
    }
    if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); freeBackspace(); return; }
    if (k === 'ArrowRight' || k === 'ArrowLeft') { e.preventDefault(); step(k === 'ArrowRight' ? 1 : -1); return; }
    if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Tab') { e.preventDefault(); jumpClue(k === 'ArrowUp' || (k === 'Tab' && e.shiftKey) ? -1 : 1); scrollToCursor(); return; }
    if (k === ' ') { e.preventDefault(); setCursor(cur.n, cur.mode === 'grid' ? 'clue' : 'grid'); return; }
    if (k.length === 1) {
      const ch = normChar(k) || LATIN[k.toLowerCase()] || '';
      if (ch) { e.preventDefault(); freeType(ch); }
    }
  }
  function onVisibility() { if (document.hidden && started && !paused && !S.solved) pause(); }
  function onPageHide() { if (started && !S.solved) save(); }
</script>

<svelte:document onkeydown={onDocKey} onvisibilitychange={onVisibility} />
<svelte:window onpagehide={onPageHide} />

<div class="acro" class:free-typing={settings.freeTyping} class:helpers-on={settings.helpers} class:is-paused={paused}>
  <header class="top">
    <div class="brand">
      <h2>{P.title || 'Акросстих'}</h2>
      <p class="muted">{[P.date, `${K} слов, ${N} букв`].filter(Boolean).join(' · ')}</p>
    </div>
    <div class="tools">
      <span class="timer" aria-live="off" title="Время">{fmt(elapsed)}</span>
      <button class="icon-btn" type="button" aria-label={paused ? 'Продолжить' : 'Пауза'} aria-pressed={paused} title="Пауза" onclick={() => (paused ? resume() : pause())}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
      </button>
      <button class="icon-btn" type="button" aria-label="Как играть" title="Как играть" onclick={() => (helpOpen = true)}>?</button>
    </div>
  </header>

  <section class="board" aria-label="Скрытый текст">
    <div class="grid">
      {#each G.words as word, wi}
        <div class="g-word">
          {#each word as t}
            {#if t.type === 'glyph'}
              <span class="g-glyph" aria-hidden="true">{t.ch}</span>
            {:else}
              <button
                type="button"
                class="cell g-cell"
                class:filled={!!S.entries[t.n]}
                class:known={S.known[t.n]}
                class:solved={S.solvedClues[eng.owner[t.n].c]}
                class:in-clue={inClue(eng.owner[t.n].c)}
                class:cur={isCur(t.n)}
                class:pop={popCells.has(t.n)}
                class:just-solved={glowCells.has(t.n)}
                aria-label={`Клетка ${t.n}`}
                bind:this={gridEls[t.n]}
                onclick={() => onCellClick(t.n, 'grid')}
              ><span class="num">{t.n}</span><span class="ch">{S.entries[t.n] || ''}</span></button>
            {/if}
          {/each}
          {#if wi < G.words.length - 1}<span class="g-gap" aria-hidden="true"></span>{/if}
        </div>
      {/each}
    </div>
    <div class="board-foot">
      <div class="keyrow">
        <span class="muted small">Ключ</span>
        <div class="keyline" class:solved={keySolved} aria-label="Первые буквы ответов">
          {#each P.clues as cl, c}
            <span class="key-cell" class:filled={!!firstLetter(cl)} title={`Первая буква ответа ${c + 1}`}>{firstLetter(cl) || ''}</span>
            {#if breaks.has(c) && c < K - 1}<span class="key-gap" aria-hidden="true"></span>{/if}
          {/each}
        </div>
      </div>
      <span class="muted small">{solvedCount}/{K} слов · {knownCount}/{N} букв</span>
    </div>
  </section>

  <section class="clues-wrap" aria-label="Подсказки">
    <ol class="clues">
      {#each P.clues as cl, c}
        <li class="clue" class:solved={S.solvedClues[c]} class:active={settings.freeTyping && cur.c === c} class:hit={hitClue === c} bind:this={clueEls[c]}>
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <div class="clue-head" onclick={() => onCellClick(cl.cells[0], 'clue')}>
            <span class="clue-text">{cl.clue}</span>
            {#if AW[c].length > 1}
              <span class="clue-words" title="ответ из нескольких слов">{wordsLabel(AW[c].length)}</span>
              <span class="clue-len" title="букв в каждом слове">{answerPattern(AW[c])}</span>
            {:else}
              <span class="clue-len" title="букв в ответе">{cl.answer.length}</span>
            {/if}
          </div>
          <div class="row">
            {#each groups[c] as g}
            <span class="r-word">
            {#each g.js as j}
              {@const n = cl.cells[j]}
              <button
                type="button"
                class="cell r-cell"
                class:initial={j === 0}
                class:filled={!!S.entries[n]}
                class:known={S.known[n]}
                class:solved={S.solvedClues[c]}
                class:in-clue={inClue(c)}
                class:cur={isCur(n)}
                class:pop={popCells.has(n)}
                aria-label={`Подсказка ${c + 1}, буква ${j + 1}, клетка ${n}`}
                onclick={() => onCellClick(n, 'clue')}
              ><span class="num">{n}</span><span class="ch">{S.entries[n] || ''}</span></button>
            {/each}
            {#if g.sep === '-'}<span class="w-hyph" aria-hidden="true">-</span>{/if}
            </span>
            {/each}
          </div>
        </li>
      {/each}
    </ol>
  </section>

  {#if showLab}
    <details class="lab" open>
      <summary>Лаборатория</summary>
      <div class="lab-body">
        <label><input type="checkbox" checked={settings.freeTyping} onchange={(e) => { settings.freeTyping = e.currentTarget.checked; saveSettings(); }} /> Свободный ввод букв прямо в клетки</label>
        <label><input type="checkbox" checked={settings.helpers} onchange={(e) => { settings.helpers = e.currentTarget.checked; saveSettings(); }} /> Кнопки «открыть букву / слово» (засчитываются в результат)</label>
      </div>
    </details>
  {/if}

  <div class="dock">
    <div class="dock-inner">
      <div class="current" aria-live="polite">
        <span class="cur-text">{P.clues[cur.c].clue}</span>
      </div>
      <div class="entry">
        <input
          class="answer"
          class:shake
          type="text"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="characters"
          spellcheck="false"
          enterkeyhint="done"
          aria-label="Ответ: слово из подсказки, слово из текста или ключ"
          placeholder="Любой ответ, слово или ключ"
          disabled={settings.freeTyping}
          inputmode={isTouch() ? 'none' : 'text'}
          bind:this={inputEl}
          oninput={onBoxInput}
          onkeydown={onBoxKey}
          onanimationend={() => (shake = false)}
        />
        <button class="enter-btn" type="button" aria-label="Проверить" onpointerdown={(e) => e.preventDefault()} onclick={submit}>⏎</button>
      </div>
      <p class="free-hint small muted">Свободный ввод: печатайте прямо в выделенную клетку. Пробел меняет направление.</p>
      <div class="helpers">
        <button type="button" class="chip" onclick={revealLetter}>Открыть букву</button>
        <button type="button" class="chip" onclick={revealWord}>Открыть слово</button>
      </div>
      <div class="kb" aria-label="Клавиатура">
        {#each KB_ROWS as row, ri}
          <div class="kb-row">
            {#if ri === 2}<button type="button" class="kb-key kb-wide" aria-label="Проверить" onpointerdown={(e) => e.preventDefault()} onclick={() => kbPress('enter')}>⏎</button>{/if}
            {#each [...row] as ch}
              <button type="button" class="kb-key" onpointerdown={(e) => e.preventDefault()} onclick={() => kbPress(ch)}>{ch}</button>
            {/each}
            {#if ri === 2}<button type="button" class="kb-key kb-wide" aria-label="Стереть" onpointerdown={(e) => e.preventDefault()} onclick={() => kbPress('back')}>⌫</button>{/if}
          </div>
        {/each}
      </div>
    </div>
    <div class="toast" class:show={toastOn} role="status">{toastMsg}</div>
  </div>

  {#if paused}
    <div class="overlay">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="acro-pause-title">
        <h2 id="acro-pause-title">Пауза</h2>
        <p class="muted">Таймер остановлен, поле скрыто.</p>
        <div class="modal-actions">
          <button id="acro-resume" type="button" class="primary" onclick={resume}>Продолжить</button>
          <button type="button" class="ghost" onclick={giveUp}>Сдаться</button>
        </div>
      </div>
    </div>
  {/if}

  {#if helpOpen}
    <div class="overlay">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="acro-help-title">
        <h2 id="acro-help-title">Как играть</h2>
        <ul class="help-list">
          <li>Наверху спрятан короткий факт. Каждая его буква стоит в пронумерованной клетке.</li>
          <li>Внизу подсказки. Клетки ответа подписаны номерами: буква уходит в клетку текста с тем же номером.</li>
          <li>Одно поле на все подсказки сразу. Слово принимается, как только совпало: ответ на любую подсказку, любое слово из текста или весь ключ. Оно само встаёт на своё место.</li>
          <li>Первые буквы ответов по порядку составляют ключ. Угадали ключ: открываются первые буквы всех ответов.</li>
          <li>Неверный ответ ничего не стоит: поле просто дрогнет. Время идёт вверх, его можно поставить на паузу.</li>
          <li>Клик по клетке или подсказке подсвечивает, какие клетки к ней относятся.</li>
        </ul>
        <div class="modal-actions"><button type="button" class="primary" onclick={() => (helpOpen = false)}>Понятно</button></div>
      </div>
    </div>
  {/if}
</div>

<style>
  /* Game tokens derive from the platform's (+layout.svelte: --bg --surface --surface-2 --ink --muted --accent
     --accent-2 --good --bad --border --shadow --mono --sans), so the game follows the shared neobrutalist look
     (thick ink borders, hard offset shadows, yellow primary) and its dark theme. Never redefine platform names here. */
  .acro {
    --line: color-mix(in srgb, var(--ink) 35%, var(--surface));
    --sel: var(--accent-2);
    --sel-soft: color-mix(in srgb, var(--accent) 38%, var(--surface));
    --ok: var(--good); --ok-soft: color-mix(in srgb, var(--good) 16%, var(--surface));
    --initial: var(--accent-2); --initial-soft: color-mix(in srgb, var(--accent-2) 14%, var(--surface));
    --danger: var(--bad);
    --shadow-sm: 3px 3px 0 var(--ink);
    --cell: clamp(24px, calc((100vw - 40px) / 12), 40px);
    --rcell: clamp(24px, calc((100vw - 48px) / 12), 34px);
    --pad: 0px;
    color: var(--ink); font: 16px/1.4 var(--sans);
    -webkit-tap-highlight-color: transparent; text-align: left;
  }
  .acro :global(button) { font: inherit; color: inherit; }
  .muted { color: var(--muted); }
  .small { font-size: 13px; }

  /* shared button feel: ink border + hard shadow, pressed = shifted, no shadow */
  .icon-btn, .enter-btn, .primary, .ghost, .chip, .kb-key {
    border: var(--border); box-shadow: var(--shadow-sm); cursor: pointer;
    transition: transform 0.05s, box-shadow 0.05s;
  }
  .icon-btn:active, .enter-btn:active, .primary:active, .ghost:active, .chip:active, .kb-key:active {
    transform: translate(2px, 2px); box-shadow: none;
  }

  /* header */
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 0 12px; }
  .brand h2 { font-size: 22px; font-weight: 800; margin: 0; }
  .brand p { margin: 2px 0 0; font: 13px/1.3 var(--mono); }
  .tools { display: flex; align-items: center; gap: 8px; }
  .timer { font: 700 18px/1 var(--mono); min-width: 58px; text-align: right; font-variant-numeric: tabular-nums; }
  .icon-btn {
    width: 36px; height: 36px; border-radius: 8px; background: var(--surface);
    display: inline-grid; place-items: center; font-weight: 800; padding: 0;
  }
  .icon-btn svg { width: 16px; height: 16px; fill: currentColor; }
  .icon-btn[aria-pressed='true'] { background: var(--accent); color: #111; }

  /* board */
  .board { background: var(--surface); border: var(--border); border-radius: 12px; padding: 12px; }
  .grid { display: flex; flex-wrap: wrap; gap: 3px; align-items: flex-start; }
  .g-word { display: flex; flex-wrap: wrap; gap: 2px; max-width: 100%; }
  .g-gap { width: calc(var(--cell) * 0.45); height: var(--cell); }
  .g-glyph { width: calc(var(--cell) * 0.45); height: var(--cell); display: grid; place-items: end center; font-weight: 800; color: var(--muted); padding-bottom: 2px; }

  .cell {
    position: relative; width: var(--cell); height: var(--cell); padding: 0; cursor: pointer;
    border: 1.5px solid var(--ink); border-radius: 5px; background: var(--surface);
    display: grid; place-items: center; transition: background-color 0.15s, border-color 0.15s;
  }
  .cell .num { position: absolute; top: 1px; left: 2px; font: calc(var(--cell) * 0.24)/1 var(--mono); color: var(--muted); }
  .cell .ch { font-weight: 800; font-size: calc(var(--cell) * 0.5); line-height: 1; margin-top: calc(var(--cell) * 0.14); }
  .cell.in-clue { background: var(--sel-soft); }
  .cell.known { background: var(--ok-soft); border-color: var(--ok); }
  .cell.known .ch { color: var(--ok); }
  .cell.cur { outline: 3px solid var(--sel); outline-offset: -1px; z-index: 1; }
  .cell.pop { animation: pop 0.28s ease-out; }
  .cell.just-solved { animation: glow 0.9s ease-out; }
  @keyframes pop { 0% { transform: scale(0.8); } 70% { transform: scale(1.08); } 100% { transform: scale(1); } }
  @keyframes glow { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--ok) 60%, transparent); } 100% { box-shadow: 0 0 0 8px transparent; } }

  .board-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
  .board-foot > .small { font-family: var(--mono); }
  .keyrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .keyline { display: flex; gap: 2px; flex-wrap: wrap; }
  .key-cell {
    width: 22px; height: 26px; border-radius: 4px; border: 1.5px dashed var(--initial); display: grid; place-items: center;
    font-weight: 800; font-size: 14px; color: var(--initial);
  }
  .key-cell.filled { border-style: solid; background: var(--initial-soft); }
  .keyline.solved .key-cell { border-color: var(--ok); color: var(--ok); background: var(--ok-soft); }
  .key-gap { display: none; width: 10px; }
  .keyline.solved .key-gap { display: block; }

  /* clues */
  .clues-wrap { margin-top: 14px; }
  .clues { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: 1fr; gap: 8px; }
  .clue { background: var(--surface); border: var(--border); border-radius: 10px; padding: 8px 10px; }
  .clue.active { box-shadow: var(--shadow-sm); background: color-mix(in srgb, var(--accent) 12%, var(--surface)); }
  .clue.solved { border-color: var(--line); }
  .clue.solved .clue-text { color: var(--muted); }
  .clue-head { display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
  .clue.hit { animation: clue-hit 0.9s ease-out; }
  @keyframes clue-hit { from { background: var(--sel-soft); } to { background: var(--surface); } }
  .clue-text { flex: 1; }
  .clue-len { font: 12px/1 var(--mono); color: var(--muted); white-space: nowrap; }
  .clue-words {
    font: 700 11px/1 var(--mono); color: var(--accent-2); border: 1.5px solid currentColor; border-radius: 999px;
    padding: 2px 7px; white-space: nowrap; margin-left: auto;
  }
  .clue-words + .clue-len { margin-left: 0; }
  .r-word { display: flex; flex-wrap: wrap; gap: 2px; max-width: 100%; }
  .w-hyph { width: 10px; flex: none; display: grid; place-items: center; font-weight: 800; color: var(--muted); }
  .clue.solved .clue-len::after { content: ' ✓'; color: var(--ok); }
  .row { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 6px; }
  .r-cell { --cell: var(--rcell); }
  .r-cell.initial { border-color: var(--initial); border-width: 2.5px; }
  .r-cell.initial:not(.known) { background: var(--initial-soft); }
  /* a solved first letter keeps the key colour, so the acrostic reads down the column */
  .r-cell.initial.known { background: color-mix(in srgb, var(--initial) 22%, var(--surface)); border-color: var(--initial); }
  .r-cell.initial.known .ch { color: var(--initial); }
  .r-cell.initial.in-clue:not(.known) { background: color-mix(in srgb, var(--initial-soft) 50%, var(--sel-soft)); }

  /* lab panel (hidden: ?lab=1 or ?helpers=1) */
  details.lab { margin-top: 16px; font-size: 14px; color: var(--muted); }
  details.lab summary { cursor: pointer; }
  .lab-body { display: grid; gap: 8px; padding: 8px 0; }

  /* dock (answer box + keyboard) */
  .dock {
    position: sticky; bottom: 0; z-index: 5; margin: 12px -12px 0; background: var(--surface);
    border-top: var(--border); padding-bottom: env(safe-area-inset-bottom); border-radius: 0 0 10px 10px;
  }
  .dock-inner { padding: 10px 12px; display: grid; gap: 8px; }
  .current { display: none; gap: 8px; align-items: baseline; min-height: 22px; font-size: 15px; }
  .free-typing .current { display: flex; }
  .cur-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .entry { display: flex; gap: 8px; }
  .answer {
    flex: 1; min-width: 0; height: 44px; padding: 0 12px; border-radius: 10px; border: var(--border);
    background: var(--surface); color: var(--ink); font: 700 18px/1 var(--sans); letter-spacing: 0.08em; text-transform: uppercase;
  }
  .answer::placeholder { text-transform: none; letter-spacing: 0; font-weight: 400; font-size: 15px; color: var(--muted); }
  .answer:focus { outline: 3px solid var(--accent); outline-offset: 0; }
  .answer.shake { animation: shake 0.35s; border-color: var(--danger); }
  @keyframes shake { 20%, 60% { transform: translateX(-6px); } 40%, 80% { transform: translateX(6px); } }
  .enter-btn { width: 56px; border-radius: 10px; background: var(--accent); color: #111 !important; font-size: 20px; font-weight: 800; }
  .free-hint { display: none; margin: 0; }
  .free-typing .entry { display: none; }
  .free-typing .free-hint { display: block; }
  .helpers { display: none; gap: 8px; }
  .helpers-on .helpers { display: flex; }
  .chip { background: var(--surface); border-radius: 999px; padding: 4px 12px; font-size: 13px; font-weight: 700; }

  .kb { display: none; gap: 6px; user-select: none; }
  @media (pointer: coarse), (max-width: 700px) { .kb { display: grid; } }
  .kb-row { display: flex; gap: 4px; justify-content: center; }
  .kb-key {
    flex: 1 1 0; min-width: 0; max-width: 44px; height: 42px; border-radius: 6px; border-width: 1.5px;
    background: var(--surface); font-weight: 700; font-size: 16px; padding: 0; box-shadow: 2px 2px 0 var(--ink);
  }
  .kb-wide { flex: 1.5 1 0; max-width: 60px; background: var(--surface-2); }

  .toast {
    position: absolute; left: 50%; top: -14px; transform: translate(-50%, -100%); pointer-events: none;
    background: var(--ink); color: var(--surface); padding: 6px 12px; border-radius: 999px; font-size: 14px; font-weight: 600;
    opacity: 0; transition: opacity 0.2s; white-space: nowrap; max-width: calc(100vw - 32px); overflow: hidden; text-overflow: ellipsis;
  }
  .toast.show { opacity: 0.95; }

  /* overlays */
  .is-paused .board, .is-paused .clues-wrap { filter: blur(9px); pointer-events: none; user-select: none; }
  .overlay { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; padding: 16px; background: rgba(0, 0, 0, 0.45); }
  .modal {
    width: min(460px, 100%); max-height: calc(100vh - 32px); overflow: auto; background: var(--surface);
    border: var(--border); border-radius: 12px; padding: 20px; box-shadow: var(--shadow);
  }
  .modal h2 { margin: 0 0 8px; font-weight: 800; }
  .modal-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 16px; }
  .primary { background: var(--accent); color: #111 !important; border-radius: 8px; padding: 10px 18px; font-weight: 800; }
  .ghost { background: var(--surface); border-radius: 8px; padding: 10px 18px; font-weight: 700; }
  .help-list { padding-left: 18px; margin: 0; display: grid; gap: 6px; line-height: 1.45; }

  @media (max-width: 600px) {
    .board { padding: 8px; }
    .dock { margin: 12px -8px 0; }
    .dock-inner { padding: 8px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .cell.pop, .cell.just-solved, .answer.shake { animation: none; }
  }
  @media (orientation: landscape) and (max-height: 480px) {
    .kb-key { height: 34px; }
  }
</style>
