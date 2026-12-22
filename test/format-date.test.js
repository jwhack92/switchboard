'use strict';

// formatDate (public/utils.js) is called for every row of the list on every
// render, so it must not set up a date format each time.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const UTILS = fs.readFileSync(path.join(__dirname, '..', 'public', 'utils.js'), 'utf8');
const context = vm.createContext({ Date });
vm.runInContext(UTILS, context);
const { formatDate } = context;

test('formatDate: a day over a week ago reads as before, in every month', () => {
  for (let month = 0; month < 12; month++) {
    for (const day of [1, 28]) {
      const date = new Date(2024, month, day, 23, 30);
      assert.equal(formatDate(date), date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
    }
  }
  assert.equal(formatDate(new Date(NaN)), 'Invalid Date');
});

test('formatDate: it does not ask for a locale format, which costs about a tenth of a millisecond each time', (t) => {
  t.mock.method(Date.prototype, 'toLocaleDateString', () => assert.fail('asked for a locale format'));
  assert.equal(formatDate(new Date(2024, 0, 5)), 'Jan 5');
});

test('formatDate: less than a week ago is counted', () => {
  const ago = (ms) => formatDate(new Date(Date.now() - ms));
  assert.deepEqual([ago(5000), ago(5 * 60000), ago(3 * 3600000 + 5000), ago(2 * 86400000 + 5000)], ['just now', '5m ago', '3h ago', '2d ago']);
});
