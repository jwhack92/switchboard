'use strict';
// What Claude Code cost that the app ran for itself: what each answer cost (own-claude.js), and the sums (own-use.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSpent, launcher, troubleOf } = require('../own-claude');
const { loadPriceTable } = require('../token-prices');
const { createOwnUse, KEPT_DAYS } = require('../own-use');

const DAY = 24 * 60 * 60_000;
const NOON = new Date(2030, 5, 15, 12).getTime();
const log = { error: (...words) => { throw new Error(words.join(' ')); } };
const usage = (input, output) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 5, cache_creation_input_tokens: 2 });

test('the cost on a result line is of the whole process so far, its tokens are of the one answer', () => {
  const spent = createSpent('claude-haiku-5-5');
  assert.deepEqual(spent.result({ usage: usage(100, 10), total_cost_usd: 0.25 }), { model: 'claude-haiku-5-5', input: 100, cached: 5, written: 2, output: 10, usd: 0.25 });
  assert.equal(spent.result({ usage: usage(100, 10), total_cost_usd: 0.75 }).usd, 0.5);
  assert.equal(spent.result({ usage: usage(100, 10), total_cost_usd: 0.1 }).usd, 0.1, 'it was counted anew');
  assert.deepEqual(spent.result({}), { model: 'claude-haiku-5-5', input: 0, cached: 0, written: 0, output: 0, usd: 0 });
});

test('an answer that was ended counts as far as it was told, a message in several lines once', () => {
  const [model] = Object.keys(loadPriceTable().models);
  const spent = createSpent(model);
  assert.equal(spent.lost(), null);
  for (let i = 0; i < 3; i++) spent.heard({ type: 'assistant', message: { id: 'a', usage: usage(1000, 1) } });
  spent.heard({ type: 'assistant', message: { id: 'b', usage: usage(500, 1) } });
  const lost = spent.lost();
  assert.deepEqual([lost.input, lost.cached, lost.output], [1500, 10, 2]);
  assert.ok(lost.usd > 0 && lost.usd < 0.1, String(lost.usd));
  assert.equal(spent.lost(), null);
});

test('with the pieces of an answer its input is known before its first word, and the words that came count', () => {
  const spent = createSpent('claude-haiku-5-5');
  const piece = (event) => spent.heard({ type: 'stream_event', event });
  piece({ type: 'message_start', message: { id: 'a', usage: usage(1000, 1) } });
  let lost = spent.lost(80, 400);
  assert.deepEqual([lost.input, lost.cached, lost.output], [1000, 5, 100]);
  piece({ type: 'message_start', message: { id: 'b', usage: usage(1000, 1) } });
  piece({ type: 'message_delta', usage: { output_tokens: 70 } });
  spent.heard({ type: 'assistant', message: { id: 'b', usage: usage(1000, 1) } });
  lost = spent.lost(80, 8);
  assert.deepEqual([lost.input, lost.output], [1000, 70], 'one message, told in three lines');
});

test('the sums of today, 7 days and 30 days, by purpose', () => {
  let nowMs = NOON - 40 * DAY;
  let stored = null;
  const use = createOwnUse({ load: () => stored, save: (rows) => { stored = structuredClone(rows); }, log, now: () => nowMs });
  const one = { input: 100, cached: 10, written: 5, output: 20, usd: 0.5 };
  use.note('cards', 'small', one);
  for (const days of [29, 6, 0]) { nowMs = NOON - days * DAY; use.note('cards', 'small', one); }
  use.note('cards', 'large', one);
  use.note('notes', 'small', null);
  use.note('else', 'small', one);
  const sums = use.sums();
  assert.deepEqual(sums.today, { cards: { runs: 2, tokens: 270, usd: 1 }, notes: { runs: 1, tokens: 0, usd: 0 }, speech: { runs: 0, tokens: 0, usd: 0 } });
  assert.deepEqual([sums.week.cards.runs, sums.month.cards.runs], [3, 4]);
  assert.deepEqual(createOwnUse({ load: () => stored, save() {}, log, now: () => nowMs }).sums(), sums, 'after a start');
  assert.ok(stored.every((row) => Object.keys(row).join() === 'day,purpose,model,runs,input,cached,written,output,usd'), 'numbers only');
  nowMs = NOON + (KEPT_DAYS - 1) * DAY;
  use.note('speech', 'small', one);
  assert.deepEqual([...new Set(stored.map((row) => row.purpose))].sort(), ['cards', 'notes', 'speech']);
  nowMs += DAY;
  use.note('speech', 'small', one);
  assert.deepEqual([...new Set(stored.map((row) => row.purpose))], ['speech'], 'older than 90 days');
});

test('each run that was added is told with the new sums, and one who cannot hear it stops nothing', () => {
  const told = [], logged = [];
  let stored = null, isBroken = false;
  const use = createOwnUse({
    load: () => null, save: (rows) => { stored = structuredClone(rows); }, now: () => NOON, log: { error: (...words) => logged.push(words.join(' ')) },
    onChange: (sums) => { if (isBroken) throw new Error('the window is gone'); told.push(sums); },
  });
  assert.equal(told.length, 0, 'nothing was added yet');
  use.note('cards', 'small', { input: 100, usd: 0.5 });
  use.note('else', 'small', { input: 100, usd: 0.5 });
  assert.deepEqual(told.map((sums) => sums.today.cards), [{ runs: 1, tokens: 100, usd: 0.5 }]);
  assert.deepEqual(told[0], use.sums());
  isBroken = true;
  use.note('cards', 'small', { input: 100, usd: 0.5 });
  assert.deepEqual([use.sums().today.cards.runs, stored[0].runs, logged], [2, 2, ['[own-use] not told: the window is gone']]);
});

test('a bare name of the program is not looked for in the folder it is started in', () => {
  assert.equal(launcher({ claudeProgram: () => 'claude' })(['-p']).error, 'Claude Code was not found on this computer.');
  assert.deepEqual(launcher({ claudeProgram: () => process.execPath })(['-p']), { file: process.execPath, args: ['-p'] });
  assert.deepEqual(troubleOf('Not logged in', undefined), { isLimit: false, isLogin: true });
});

test('a run that was ended early costs what the others of its model did for as many tokens', () => {
  const spent = createSpent('no-such-model');
  assert.equal(spent.lost(), null);
  const lost = spent.lost(401);
  assert.deepEqual(lost, { model: 'no-such-model', input: 101, cached: 0, written: 0, output: 0, usd: null }, 'four letters are about a token');
  const use = createOwnUse({ load: () => null, save() {}, log, now: () => NOON });
  use.note('cards', 'small', lost);
  assert.equal(use.sums().today.cards.usd, 0, 'nobody can say yet');
  use.note('notes', 'small', { input: 900, output: 100, usd: 0.5 });
  use.note('notes', 'large', { input: 10, output: 0, usd: 9 });
  use.note('cards', 'small', { input: 200, usd: null });
  assert.equal(use.sums().today.cards.usd, 0.1);
});
