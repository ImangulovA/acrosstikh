<script>
  // End screen content (the platform's end card renders this): key, fact, source, emoji tally.
  import { parseFact, normalize } from './acrostic-core.js';
  import { keyBreaks, squares } from './engine.js';

  let { puzzle, result } = $props();

  const letters = [...normalize(puzzle.key)];
  const breaks = keyBreaks(puzzle);
  const tally = $derived(squares({ how: result?.how || [], helped: result?.helped || {} }));
  const src = puzzle.source && (puzzle.source.url || puzzle.source.title) ? puzzle.source : null;
</script>

<div class="end-panel">
  <p class="lbl">Ключ</p>
  <div class="keyline">
    {#each letters as ch, i}
      <span class="key-cell">{ch}</span>
      {#if breaks.has(i) && i < letters.length - 1}<span class="key-gap"></span>{/if}
    {/each}
  </div>
  <p class="lbl">{puzzle.key}{puzzle.key_note ? `: ${puzzle.key_note}` : ''}</p>
  <blockquote class="fact">{puzzle.fact}</blockquote>
  {#if src}
    <p class="lbl">
      Источник:
      {#if src.url}<a href={src.url} target="_blank" rel="noopener">{src.title || src.url}</a>{:else}<span>{src.title}</span>{/if}
    </p>
  {/if}
  <p class="tally" aria-label="Как решены слова">{tally}</p>
</div>

<style>
  .end-panel { margin-top: 8px; }
  .lbl { color: var(--muted); font-size: 13px; margin: 8px 0 4px; }
  .keyline { display: flex; gap: 2px; flex-wrap: wrap; justify-content: center; }
  .key-cell {
    width: clamp(20px, calc((100vw - 70px) / 12), 28px); height: 34px; border-radius: 4px; border: 1.5px solid var(--accent-2); background: color-mix(in srgb, var(--accent-2) 14%, var(--surface)); color: var(--accent-2);
    display: grid; place-items: center; font-weight: 800; font-size: 18px;
  }
  .key-gap { width: 10px; }
  .fact {
    margin: 12px 0 4px; padding: 10px 12px; border: var(--border); border-left: 6px solid var(--good); background: var(--surface);
    border-radius: 8px; font-size: 17px; text-align: left;
  }
  a { color: var(--ink); font-weight: 600; }
  .tally { font-size: 20px; letter-spacing: 2px; margin: 10px 0 0; word-break: break-all; }
</style>
