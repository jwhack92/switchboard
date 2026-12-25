// What the runs of Claude cost that Switchboard starts for itself: the texts of the cards, the
// answers from notes and the replies read aloud. Main counts them; this puts them into words, for the
// settings (settings-panel.js) and the Stats page (token-stats-view.js).
//
//   use   { today, week, month }, each { cards, notes, speech }, each { runs, tokens, usd }
(function () {
  'use strict';

  const PURPOSES = [['cards', 'Where each session stands, on its card'], ['notes', 'Answers from your notes'], ['speech', 'Replies read aloud']];
  const SPANS = [['today', 'Today'], ['week', '7 days'], ['month', '30 days']];
  const NONE = { runs: 0, tokens: 0, usd: 0 };

  const tokensText = (n) => (n >= 999500 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(Math.round(n)));
  /** '$0.02'; a little is not nothing. */
  const usdText = (usd) => (usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toFixed(2)}`);
  const count = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
  const numbers = (one) => ({ runs: Number(one?.runs) || 0, tokens: Number(one?.tokens) || 0, usd: Number(one?.usd) || 0 });

  /** Under the setting: 'Today 48 texts, 96K tokens, about $0.02. Last 7 days $0.11, at list price.' '' when main does not count. */
  function cardsLine(use) {
    if (!use?.today) return '';
    const [today, week] = [numbers(use.today.cards), numbers(use.week?.cards)];
    if (!today.runs && !week.runs) return 'Nothing was written in the last 7 days.';
    const now = today.runs ? `Today ${count(today.runs, 'text')}, ${tokensText(today.tokens)} tokens, ${today.usd > 0 && today.usd < 0.01 ? '' : 'about '}${usdText(today.usd)}.` : 'Nothing today.';
    return `${now} Last 7 days ${usdText(week.usd)}, at list price.`;
  }

  /** For the table: a line for each purpose and one for all, or null when main does not count. */
  function rowsOf(use) {
    if (!use?.today) return null;
    const of = (span, purpose) => numbers(use[span]?.[purpose]);
    const add = (all, one) => ({ runs: all.runs + one.runs, tokens: all.tokens + one.tokens, usd: all.usd + one.usd });
    return [
      ...PURPOSES.map(([purpose, label]) => ({ label, cells: SPANS.map(([span]) => of(span, purpose)) })),
      { label: 'All', isAll: true, cells: SPANS.map(([span]) => PURPOSES.map(([purpose]) => of(span, purpose)).reduce(add, NONE)) },
    ];
  }

  const api = { SPANS, cardsLine, rowsOf, tokensText, usdText };
  if (typeof window !== 'undefined') window.OwnUse = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
