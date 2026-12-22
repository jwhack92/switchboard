'use strict';

// How the Sessions list moves (public/sidebar-motion.js): which changes wait
// while the pointer is over it, and which of its blocks slid where. The page
// side is checked by the stand-in scenario fit-12.

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/sidebar-motion.js');

test('holdOrder: the displayed order stays, a new id is held back, a vanished id is kept from the live list', () => {
  assert.deepEqual(M.holdOrder(['a', 'b', 'c'], ['d', 'c', 'a']),
    { order: ['a', 'b', 'c'], keepOld: ['b'], holdBack: ['d'] });
});

test('holdOrder with nothing changed holds nothing', () => {
  assert.deepEqual(M.holdOrder(['a', 'b'], ['a', 'b']), { order: ['a', 'b'], keepOld: [], holdBack: [] });
});

test('a held list still takes the new element of every row it keeps: only membership and order are held', () => {
  const next = ['c', 'x', 'a'];
  const { order, keepOld } = M.holdOrder(['a', 'b', 'c', 'd'], next);
  assert.deepEqual(order, ['a', 'b', 'c', 'd']);
  assert.deepEqual(keepOld.filter((id) => next.includes(id)), []);
  assert.deepEqual(keepOld, ['b', 'd']);
});

test('flipDeltas: only ids present before and after that moved', () => {
  const before = new Map([['a', 0], ['b', 32], ['gone', 64], ['c', 96]]);
  const after = new Map([['a', 0], ['new', 32], ['b', 64], ['c', 70]]);
  assert.deepEqual([...M.flipDeltas(before, after)], [['b', -32], ['c', 26]]);
});

test('flipDeltas: a difference too small to see is no move', () => {
  assert.equal(M.flipDeltas(new Map([['a', 10.2]]), new Map([['a', 10]])).size, 0);
});

test('motionMs: 200, or 0 with reduced motion', () => {
  assert.equal(M.motionMs(false), 200);
  assert.equal(M.motionMs(true), 0);
});

test('renamedRows: the row of a session that got a new id is the row of that new id', () => {
  const signals = new Map([['new', { priorIds: ['first', 'old'] }], ['other', { priorIds: [] }]]);
  assert.deepEqual([...M.renamedRows(signals)], [['si-old', 'si-new']]);
});

test('while a name is typed in a row the rows keep their places, wherever the pointer is', (t) => {
  let box = {};
  let drawn = 0;
  globalThis.document = { querySelector: (selector) => (selector === '#sidebar-content .session-rename-input' ? box : null) };
  globalThis.refreshSidebar = () => { drawn += 1; };
  t.after(() => { delete globalThis.document; delete globalThis.refreshSidebar; });
  M.letGo();
  assert.equal(M.isHeld(), true);
  M.owe();
  M.release();
  assert.equal(drawn, 0);
  box = null;
  M.release(); // sidebar.js, once the box is gone
  assert.equal(M.isHeld(), false);
  assert.equal(drawn, 1);
});

test('after a press the rows keep their places as long as a second click can follow', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let drawn = 0;
  globalThis.refreshSidebar = () => { drawn += 1; };
  t.after(() => { delete globalThis.refreshSidebar; });
  M.letGo();
  M.press();
  M.owe();
  M.release();
  assert.deepEqual([M.isHeld(), drawn], [true, 0]);
  t.mock.timers.tick(600);
  assert.deepEqual([M.isHeld(), drawn], [false, 1]);
  M.press();
  M.letGo(); // a session is started right after a click
  assert.equal(M.isHeld(), false);
});
