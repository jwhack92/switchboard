'use strict';
// window-return.js: the closed windows as the record of the next start gets them.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createWindowReturn } = require('../window-return');

function make() {
  const running = new Set(['a', 'b', 'c', 'd']);
  const shown = new Set();
  const windows = createWindowReturn({ find: (id) => ({ id, session: running.has(id) ? {} : null }), isShown: (id) => shown.has(id) });
  return { windows, running, shown };
}

test('all: each closed window with what of it still runs unseen, newest last', () => {
  const { windows, running, shown } = make();
  windows.closed(1, { sessions: ['a', 'b'], activeSessionId: 'b', bounds: { x: 1 } });
  windows.closed(2, { sessions: ['c', 'd'], activeSessionId: 'c', bounds: { x: 2 } });
  shown.add('a'); // another window took it
  running.delete('c');
  assert.deepEqual(windows.all(), [
    { id: 1, bounds: { x: 1 }, activeSessionId: 'b', sessions: ['b'] },
    { id: 2, bounds: { x: 2 }, activeSessionId: null, sessions: ['d'] },
  ]);
  shown.add('b');
  assert.deepEqual(windows.all().map((w) => w.sessions), [['d']], 'none without a session');
  assert.equal(windows.last(), 1, 'asking changes nothing');
});

test('all: a session of two closed windows is in the one that was closed last', () => {
  const { windows } = make();
  windows.closed(1, { sessions: ['a', 'b'], activeSessionId: 'a', bounds: null });
  windows.closed(2, { sessions: ['a'], activeSessionId: 'a', bounds: null });
  assert.deepEqual(windows.all().map((w) => w.sessions), [['b'], ['a']]);
});

test('placeOf: the closed window of a session that has just ended, the one that was closed last', () => {
  const { windows, running } = make();
  windows.closed(1, { sessions: ['a', 'b'], activeSessionId: 'b', bounds: { x: 1 } });
  windows.closed(2, { sessions: ['a'], activeSessionId: 'a', bounds: { x: 2 } });
  running.clear();
  assert.deepEqual(windows.placeOf('b'), { id: 1, bounds: { x: 1 }, activeSessionId: 'b' });
  assert.equal(windows.placeOf('a').id, 2);
  assert.equal(windows.placeOf('c'), null, 'no window had it');
});

test('a window that is closed again before its page had its sessions back can be opened once more', () => {
  const { windows, shown } = make();
  windows.closed(1, { sessions: ['a', 'b'], activeSessionId: 'b', bounds: { x: 1 } });
  assert.equal(windows.reopen(() => ({ id: 2 })), true);
  assert.deepEqual(windows.all(), [{ id: 1, bounds: { x: 1 }, activeSessionId: 'b', sessions: ['a', 'b'] }], 'a crash before its page asks loses no place');
  windows.closed(2, { sessions: [], activeSessionId: null, bounds: { x: 2 } });
  assert.deepEqual(windows.all(), [{ id: 2, bounds: { x: 2 }, activeSessionId: 'b', sessions: ['a', 'b'] }]);

  // And once more, when its page has shown one of the two.
  windows.reopen(() => ({ id: 3 }));
  assert.deepEqual(windows.take(3), { sessions: ['a', 'b'], activeSessionId: 'b' });
  assert.equal(windows.take(3), null, 'a page gets them once');
  assert.deepEqual(windows.all(), []);
  shown.add('a');
  shown.delete('a');
  windows.closed(3, { sessions: ['a'], activeSessionId: 'a', bounds: { x: 3 } });
  assert.deepEqual(windows.all(), [{ id: 3, bounds: { x: 3 }, activeSessionId: 'a', sessions: ['a', 'b'] }]);
});

test('closed windows with nothing left make room before one that still has sessions', () => {
  const { windows, shown } = make();
  windows.closed(1, { sessions: ['a'], activeSessionId: 'a', bounds: null });
  shown.add('b');
  for (let id = 2; id < 12; id += 1) windows.closed(id, { sessions: ['b'], activeSessionId: 'b', bounds: null });
  assert.deepEqual(windows.all().map((w) => w.id), [1]);
});
