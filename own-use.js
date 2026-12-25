'use strict';
// own-use.js: what Claude Code cost that the app started for itself: the texts on the cards (card-texts.js),
// questions to the notes (ask-notes-ipc.js) and answers made short to be read aloud (speech-ipc.js).
//
// Sums for each day, purpose and model, kept for 90 days, and never a text. usd is what the program says of a
// run, at list price: with a plan it is a part of the usage and no money. One that was ended before it could say
// so is taken to have cost what the others of its model did for as many tokens.

const { two } = require('./values');

const PURPOSES = ['cards', 'notes', 'speech'];
const KEPT_DAYS = 90;
const SPANS = { today: 1, week: 7, month: 30 };
const NUMBERS = ['input', 'cached', 'written', 'output', 'usd'];

const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
/** The first of the last `days` days, today being one of them. */
const firstDay = (nowMs, days) => { const date = new Date(nowMs); date.setDate(date.getDate() - days + 1); return dayOf(date); };
const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const tokensOf = (row) => count(row.input) + count(row.cached) + count(row.written) + count(row.output);

/**
 * load() and save(rows) keep [{ day, purpose, model, runs, input, cached, written, output, usd }].
 * onChange(sums) is called after each run that was added.
 */
function createOwnUse({ load, save, log, onChange = () => {}, now = Date.now }) {
  let rows = [];
  try { rows = (load() || []).filter((row) => PURPOSES.includes(row?.purpose) && typeof row.day === 'string'); } catch (err) { log.error('[own-use] not read:', err.message); }

  function usdOfToken(model) {
    const same = rows.filter((row) => row.model === model && row.usd > 0);
    const sum = (of) => same.reduce((all, row) => all + of(row), 0);
    return sum((row) => row.usd) / (sum(tokensOf) || 1);
  }

  /** One run. spent: what createSpent() of own-claude.js says of it, or null when nothing is known. */
  function note(purpose, model, spent) {
    if (!PURPOSES.includes(purpose)) return;
    const day = dayOf(new Date(now()));
    let row = rows.find((one) => one.day === day && one.purpose === purpose && one.model === model);
    if (!row) rows.push(row = { day, purpose, model, runs: 0, ...Object.fromEntries(NUMBERS.map((name) => [name, 0])) });
    const usd = spent?.usd ?? tokensOf(spent || {}) * usdOfToken(model);
    row.runs += 1;
    for (const name of NUMBERS) row[name] += count(name === 'usd' ? usd : spent?.[name]);
    const first = firstDay(now(), KEPT_DAYS);
    rows = rows.filter((one) => one.day >= first);
    try { save(rows); } catch (err) { log.error('[own-use] not saved:', err.message); }
    try { onChange(sums()); } catch (err) { log.error('[own-use] not told:', err.message); }
  }

  /** { today, week, month }, each { cards, notes, speech } of { runs, tokens, usd }. */
  const sums = () => Object.fromEntries(Object.entries(SPANS).map(([span, days]) => {
    const first = firstDay(now(), days);
    return [span, Object.fromEntries(PURPOSES.map((purpose) => {
      const sum = { runs: 0, tokens: 0, usd: 0 };
      for (const row of rows) {
        if (row.purpose !== purpose || row.day < first) continue;
        sum.runs += count(row.runs);
        sum.tokens += tokensOf(row);
        sum.usd += count(row.usd);
      }
      return [purpose, sum];
    }))];
  }));

  return { note, sums, registerIpc: (ipcMain) => ipcMain.handle('own-use', sums) };
}

module.exports = { createOwnUse, KEPT_DAYS };
