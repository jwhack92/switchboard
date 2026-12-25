'use strict';
// What the runs of Claude cost that the app starts for itself, in words (public/own-use.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cardsLine, rowsOf, usdText, tokensText } = require('../public/own-use');

const one = (runs, tokens, usd) => ({ runs, tokens, usd });
const none = one(0, 0, 0);
const USE = {
  today: { cards: one(48, 96000, 0.021), notes: none, speech: none },
  week: { cards: one(260, 510000, 0.11), notes: one(9, 140000, 0.05), speech: none },
  month: { cards: one(260, 510000, 0.11), notes: one(21, 330000, 0.12), speech: one(8, 21000, 0.009) },
};

test('under the setting it says what the texts of the cards used today and in a week', () => {
  assert.equal(cardsLine(USE), 'Today 48 texts, 96K tokens, about $0.02. Last 7 days $0.11, at list price.');
  assert.equal(cardsLine({ ...USE, today: { cards: one(1, 900, 0.0004) } }), 'Today 1 text, 900 tokens, under $0.01. Last 7 days $0.11, at list price.');
  assert.equal(cardsLine({ ...USE, today: {} }), 'Nothing today. Last 7 days $0.11, at list price.');
  assert.equal(cardsLine({ today: {}, week: {}, month: {} }), 'Nothing was written in the last 7 days.');
  assert.deepEqual([cardsLine(null), cardsLine({}), cardsLine(undefined)], ['', '', ''], 'main does not count it');
});

test('the table has a line for each purpose and one for all', () => {
  const rows = rowsOf(USE);
  assert.deepEqual(rows.map(({ cells }) => cells.map(({ runs }) => runs)), [[48, 260, 260], [0, 9, 21], [0, 0, 8], [48, 269, 289]]);
  assert.equal(rows.at(-1).isAll, true);
  assert.equal(usdText(rows.at(-1).cells[2].usd), '$0.24');
  assert.equal(rowsOf(null), null);
});

test('numbers are short, and a little is not nothing', () => {
  assert.deepEqual([0, 950, 96000, 1250000].map(tokensText), ['0', '950', '96K', '1.3M']);
  assert.deepEqual([0, 0.004, 0.021, 12.5].map(usdText), ['$0.00', 'under $0.01', '$0.02', '$12.50']);
});
