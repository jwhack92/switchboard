'use strict';
// The order "By hand" of the Sessions list (public/list-hand.js) in a page: the place of
// work that went on in a new session.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'list-hand.js'), 'utf8');

function page({ order, shown, parts, signals = {} }) {
  const stored = new Map([['sessionHandOrder', JSON.stringify(order)]]);
  const row = (id) => ({ dataset: { sessionId: id }, closest: () => null });
  const window = {
    addEventListener() {},
    SessionChains: { partsOf: ({ sessionId }) => (parts.find((ids) => ids.includes(sessionId)) || [sessionId]).map((id) => ({ sessionId: id })) },
  };
  vm.runInNewContext(SOURCE, {
    window, SessionChains: window.SessionChains, sessionMap: new Map(), sessionSignals: new Map(Object.entries(signals)),
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    document: { getElementById: () => ({ addEventListener() {}, querySelectorAll: () => shown.map(row) }) },
  });
  return { hand: window.ListHand, order: () => JSON.parse(stored.get('sessionHandOrder')) };
}

test('work that goes on in a new session keeps the place its row was given, also after a restart', () => {
  const { hand, order } = page({ order: ['x', 'one', 'y'], shown: ['x', 'three', 'y'], parts: [['one', 'two', 'three']] });
  const place = hand.places();
  assert.deepEqual(['x', 'three', 'y', 'new'].map(place), [0, 1, 2, undefined]);
  assert.equal(place('one'), 1, 'an earlier part has its own');
  hand.begin();
  assert.deepEqual(order(), ['x', 'three', 'one', 'y']);
});

test('after a /clear the place is known before the list has the parts, and a later part does not give its place to an earlier one', () => {
  const { hand } = page({ order: ['x', 'old', 'y', 'late'], shown: [], parts: [['early', 'late']], signals: { now: { priorIds: ['old'] } } });
  assert.deepEqual(['now', 'early'].map(hand.places()), [1, undefined]);
});
