'use strict';
// The size a console starts with (start-size.js), what a page says about it, and what it does with the answer.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStartSizes } = require('../start-size');
const { buildSnapshot, planRestore } = require('../session-restore-plan');
const { cut, load } = require('../test-support/source-cut');

test('a console starts with what the page says, then the last size of its window, then that of the session, and else 120x30', () => {
  const sizes = createStartSizes();
  const sizeFor = (asked, windowId = 1, sessionId = 's') => { const { cols, rows, isKnown } = sizes.sizeFor({ asked, windowId, sessionId }); return [cols, rows, isKnown]; };
  assert.deepEqual(sizeFor(null), [120, 30, false]);
  sizes.note(2, 's', 140, 40);
  assert.deepEqual(sizeFor(null), [140, 40, true], 'the session, in another window');
  sizes.note(1, 'other', 170, 54);
  assert.deepEqual(sizeFor(null), [170, 54, true]);
  assert.deepEqual(sizeFor({ cols: 98, rows: 33 }), [98, 33, true]);
  for (const cols of [0, -1, 2, 1.5, NaN, '160', 32000, undefined, null]) {
    assert.deepEqual(sizeFor({ cols, rows: 40 }), [170, 54, true], `not ${cols} columns`);
    assert.deepEqual(sizeFor({ cols: 160, rows: cols }), [170, 54, true], `not ${cols} rows`);
  }
  sizes.note(1, 'other', 0, 0);
  assert.deepEqual(sizeFor(null), [170, 54, true], 'nor is one kept');
  sizes.windowGone(1);
  assert.deepEqual(sizeFor(null, 1, 'new'), [120, 30, false]);
});

test('the record of the open sessions has the size of each, and one from a damaged record is left out', () => {
  const session = (id, cols, rows) => ({ id, projectPath: '/p', projectFolder: 'p', ownerWindowId: 1, cols, rows });
  const saved = JSON.parse(JSON.stringify(buildSnapshot({ windows: [{ id: 1, bounds: null, activeSessionId: null }], sessions: [session('a', 170, 54), session('b')], pending: [], nowIso: '' })));
  saved.windows[0].sessions.push({ sessionId: 'c', projectPath: '/p', projectFolder: 'p', cols: 1e9, rows: 'x' });
  const { windows } = planRestore(saved, { transcriptExists: () => true });
  assert.deepEqual(windows[0].sessions.map(({ sessionId, cols, rows }) => [sessionId, cols, rows]), [['a', 170, 54], ['b', undefined, undefined], ['c', undefined, undefined]]);
});

/** sizeToStartWith() and takeStartSize() with terminals that are `fits` large when they are measured. */
function page({ shown = null, fits = { cols: 160, rows: 51 } } = {}) {
  const openSessions = new Map();
  const ctx = load(cut('public/terminal-manager.js', 'function sizeToStartWith(', '// What a running session printed before'), { file: 'public/terminal-manager.js', globals: {
    openSessions, isPaneShown: (id) => id === shown,
    safeFit: (entry) => { if (!fits) return; entry.terminal.resize(fits.cols, fits.rows); entry.fitted = true; },
  } });
  const add = (sessionId, more = {}) => {
    const entry = { session: { sessionId }, terminal: { cols: 80, rows: 24, resize(cols, rows) { Object.assign(this, { cols, rows }); } }, ...more };
    openSessions.set(sessionId, entry);
    return entry;
  };
  const fitted = (id, cols, rows) => { const entry = add(id, { fitted: true }); entry.terminal.resize(cols, rows); return entry; };
  const says = (entry) => { const size = ctx.sizeToStartWith(entry); return size && `${size.cols}x${size.rows}`; };
  return { ctx, add, fitted, says };
}
const sizeOf = ({ terminal }) => `${terminal.cols}x${terminal.rows}`;

test('a session on screen is measured when its console is asked for', () => {
  const p = page({ shown: 'a' });
  p.fitted('before', 150, 50);
  assert.equal(p.says(p.add('a')), '160x51');
});

test('one behind the others gets the size of the one on screen, then its last one, then that of any other', () => {
  const p = page({ shown: 'a' });
  p.fitted('old', 100, 30);
  p.fitted('a', 160, 51);
  assert.equal(p.says(p.add('b', { lastSize: { cols: 98, rows: 40 } })), '160x51');
  const none = page();
  assert.equal(none.says(none.add('b')), null, 'main has to know');
  assert.equal(none.says(none.add('c', { lastSize: { cols: 98, rows: 40 } })), '98x40');
  none.fitted('old', 100, 30);
  assert.equal(none.says(none.add('d')), '100x30');
  assert.equal(none.says(none.add('e', { lastSize: { cols: 98, rows: 40 } })), '98x40');
  const covered = page({ shown: 'a', fits: null }); // it is the active one, and something lies over it
  covered.fitted('old', 100, 30);
  assert.equal(covered.says(covered.add('a')), '100x30');
});

test('a terminal that nobody sees takes the size its console has started with, and keeps it when it is no guess', () => {
  const p = page({ shown: 'a' });
  const behind = p.add('b');
  p.ctx.takeStartSize(behind, { cols: 160, rows: 51, isKnown: true });
  assert.deepEqual([sizeOf(behind), behind.fitted], ['160x51', true]);
  const guessed = p.add('c');
  p.ctx.takeStartSize(guessed, { cols: 120, rows: 30, isKnown: false });
  assert.deepEqual([sizeOf(guessed), guessed.fitted], ['120x30', undefined], 'it is measured yet');
  const seen = p.fitted('a', 150, 48); // the window got another size meanwhile, and the console is told that one
  p.ctx.takeStartSize(seen, { cols: 160, rows: 51, isKnown: true });
  assert.equal(sizeOf(seen), '150x48');
});
