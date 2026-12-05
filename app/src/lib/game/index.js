// ===========================================================================
// GAME CONFIG for the Russian daily acrostic. See ../../../../docs/GAME_CONTRACT.md.
// ===========================================================================
import GameComponent from './GameComponent.svelte';
import EndPanel from './EndPanel.svelte';
import { dayIndexes as dataDayIndexes, loadDay as dataLoadDay } from './data/days.js';
import { squares } from './engine.js';
import { fmtTime } from '../platform/timer.js';

// Score = -(seconds + 30 per revealed letter + 90 per revealed word); higher is better.
// A given-up puzzle is unscored (null).
const LETTER_PENALTY_S = 30;
const WORD_PENALTY_S = 90;

export const GAME = {
  id: 'acrostic-ru', // MUST stay stable: namespaces saved progress and backend rows
  title: 'Акросстих',
  tagline: 'Угадайте слова по подсказкам и откройте спрятанный факт. Один акросстих в день.',
  // Rules shown on the start screen and in the «Как играть» fold during play.
  howToPlay: [
    'Наверху спрятан короткий факт. Каждая его буква стоит в клетке с номером.',
    'Внизу подсказки. Номер под буквой ответа — это клетка факта, куда она встанет.',
    'Пишите в одно поле: ответ на любую подсказку, слово из факта или весь ключ.',
    'Ключ — первые буквы ответов по порядку. Угадали ключ — открываются первые буквы всех ответов.',
    'Ошибки ничего не стоят. Результат — ваше время, таймер можно поставить на паузу.',
  ],

  // Day 0 = 5 December 2026 (monthIndex 11 = December).
  anchorDate: [2026, 11, 5],

  component: GameComponent,
  endComponent: EndPanel,

  dayIndexes: dataDayIndexes,
  loadDay: dataLoadDay,

  scoreOf(result) {
    if (!result || result.gaveUp || result.ms == null) return null;
    const r = result.reveals || { letters: 0, words: 0 };
    return -(Math.round(result.ms / 1000) + LETTER_PENALTY_S * r.letters + WORD_PENALTY_S * r.words);
  },

  // Results table (platform/results.js; RANK 'acrostic-ru' in games-accounts: less time with penalties).
  // «Итог» = time + 30 s per revealed letter + 90 s per revealed word; gaveUp -> 'gave_up' (platform default).
  scoreLabel: 'Итог',
  fmtScore: (s) => fmtTime(-s * 1000),
  // Revealed letters + words, e.g. «1+0».
  resultCols: (result) => {
    const r = result?.reveals || { letters: 0, words: 0 };
    return { Подсказки: `${r.letters}+${r.words}` };
  },

  // End-screen header and stats (platform asks the game; falls back to its defaults when absent).
  endTitle(result) {
    return result?.gaveUp ? 'Ответы открыты' : '🔤 Решено!';
  },
  endStats(result, ms) {
    const r = result?.reveals || { letters: 0, words: 0 };
    const stats = [{ num: fmtTime(ms ?? result?.ms ?? 0), lbl: 'время' }];
    if (result?.gaveUp) stats.push({ num: `${result.knownBeforeGiveUp ?? 0}/${result.letters ?? '?'}`, lbl: 'букв до сдачи' });
    else if (r.letters + r.words) stats.push({ num: `${r.letters}+${r.words}`, lbl: 'подсказок букв+слов' });
    return stats;
  },

  // Spoiler-free: URL + "#<day> -- <summary>", then one emoji per clue (green = typed, blue = found
  // as a fact word / via the key, yellow = revealed, black = given up).
  shareLine(result, dayIdx, url) {
    const t = result?.ms != null ? fmtTime(result.ms) : '';
    const r = result?.reveals || { letters: 0, words: 0 };
    const summary = result?.gaveUp
      ? `🏳 ${result.knownBeforeGiveUp ?? 0}/${result.letters ?? '?'} букв${t ? ' · ⏱ ' + t : ''}`
      : `✅${t ? ' ⏱ ' + t : ''}${r.letters + r.words ? ` · 💡 ${r.letters}+${r.words}` : ''}`;
    const sq = squares({ how: result?.how || [], helped: result?.helped || {} });
    return `${url} #${dayIdx} -- ${summary}\n${sq}`;
  }
};
