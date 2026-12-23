'use strict';
// session-restore-plan.js: what is saved about the open sessions, and what a
// saved snapshot turns into at the next start.

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildSnapshot, planRestore, isKeptTerminal, frontOf } = require('../session-restore-plan');

const NOW = '2026-01-02T03:04:05.000Z';
const BOUNDS = { x: 10, y: 20, width: 1000, height: 700 };
const OTHER = { x: 1200, y: 40, width: 900, height: 600 };

const win = (id, more = {}) => ({ id, bounds: BOUNDS, activeSessionId: null, ...more });
const live = (id, ownerWindowId, more = {}) => ({
  id, projectPath: '/work/' + id, projectFolder: '-work-' + id, ownerWindowId,
  isPlainTerminal: false, exited: false, stopRequested: false, ...more,
});
const entry = (id) => ({ sessionId: id, projectPath: '/work/' + id, projectFolder: '-work-' + id });
const waiting = (windowIndex, id) => ({ windowIndex, ...entry(id) });
const ids = (list) => list.map((e) => e.sessionId);

const build = (more) => buildSnapshot({ windows: [], sessions: [], pending: [], nowIso: NOW, ...more });
const saved = (windows, unowned = []) => ({ version: 1, savedAt: NOW, windows, unowned });
const ALL = { transcriptExists: () => true };

test('buildSnapshot skips plain terminals, exited and user-stopped sessions', () => {
  const snapshot = build({
    windows: [win(1, { activeSessionId: 'a' })],
    sessions: [
      live('a', 1),
      live('term', 1, { isPlainTerminal: true }),
      live('ended', 1, { exited: true }),
      live('stopped', 1, { stopRequested: true }),
    ],
  });
  assert.deepEqual(snapshot, {
    version: 1, savedAt: NOW,
    windows: [{ bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a')] }],
    unowned: [],
  });
});

test('a plain terminal with a name, a pin or a color is in the record, and comes back without a transcript', () => {
  const plain = { isPlainTerminal: true };
  assert.deepEqual([{ name: 'Logs' }, { starred: 1 }, { color: 'blue' }, {}, null].map((meta) => isKeptTerminal(plain, meta)), [true, true, true, false, false]);
  assert.equal(isKeptTerminal({}, { name: 'a Claude session' }), false);
  assert.equal(isKeptTerminal({ ...plain, cloud: {} }, { name: 'attached to the cloud' }), false, 'it would start another one');
  const kept = { ...plain, keptTerminal: true, projectFolder: null };
  const snapshot = build({ windows: [win(1, { activeSessionId: 'logs' })], sessions: [live('a', 1), live('logs', 1, kept), live('left', 1, { ...kept, exited: true }), live('stopped', 1, { ...kept, stopRequested: true })] });
  assert.deepEqual(snapshot.windows[0].sessions, [entry('a'), { sessionId: 'logs', projectPath: '/work/logs', projectFolder: null, type: 'terminal' }]);
  const { windows, total } = planRestore(JSON.parse(JSON.stringify(snapshot)), { transcriptExists: () => false });
  assert.deepEqual([total, windows[0].sessions, windows[0].activeSessionId], [1, [{ sessionId: 'logs', projectPath: '/work/logs', projectFolder: null, type: 'terminal' }], 'logs']);
});

test('buildSnapshot groups sessions by owner window in window order and lists ownerless ones in unowned', () => {
  const snapshot = build({
    windows: [win(7), win(9, { bounds: OTHER })],
    sessions: [live('a', 9), live('b', 7), live('c', null), live('d', 9), live('e', 4)],
  });
  assert.deepEqual(snapshot.windows.map((w) => ids(w.sessions)), [['b'], ['a', 'd']]);
  assert.deepEqual(snapshot.windows.map((w) => w.bounds), [BOUNDS, OTHER]);
  assert.deepEqual(ids(snapshot.unowned), ['c', 'e'], 'an owner that is no listed window counts as none');
});

test('buildSnapshot merges pending entries into their window index without duplicating a live id', () => {
  const snapshot = build({
    windows: [win(1), win(2)],
    sessions: [live('b', 2), live('c', null)],
    pending: [waiting(1, 'b'), waiting(0, 'c'), waiting(1, 'p'), waiting(0, 'p')],
  });
  assert.deepEqual(snapshot.windows.map((w) => ids(w.sessions)), [[], ['b', 'p']]);
  assert.deepEqual(ids(snapshot.unowned), ['c']);
  assert.deepEqual(snapshot.windows[1].sessions[1], entry('p'), 'no windowIndex in what is saved');
});

test('buildSnapshot keeps a pending entry whose window index has no live window yet', () => {
  const snapshot = build({ windows: [win(1)], pending: [waiting(0, 'a'), waiting(1, 'b')] });
  assert.equal(snapshot.windows.length, 2);
  assert.deepEqual(snapshot.windows[1], { bounds: null, activeSessionId: null, sessions: [entry('b')] });
});

test('planRestore drops sessions whose transcript does not exist', () => {
  const asked = [];
  const plan = planRestore(
    saved([{ bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a'), entry('gone')] }], [entry('u')]),
    { transcriptExists: (folder, id) => { asked.push([folder, id]); return id !== 'gone'; } },
  );
  assert.deepEqual(plan, { windows: [{ bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a'), entry('u')], kept: [], held: [] }], total: 2 });
  assert.deepEqual(asked, [['-work-a', 'a'], ['-work-gone', 'gone'], ['-work-u', 'u']]);
});

test('planRestore puts unowned sessions into the first window and drops windows left empty', () => {
  const plan = planRestore(saved([
    { bounds: BOUNDS, activeSessionId: null, sessions: [] },
    { bounds: OTHER, activeSessionId: null, sessions: [] },
    { bounds: OTHER, activeSessionId: 'b', sessions: [entry('b')] },
  ], [entry('u')]), ALL);
  assert.deepEqual(plan.windows.map((w) => ids(w.sessions)), [['u'], ['b']]);
  assert.deepEqual(plan.windows.map((w) => w.bounds), [BOUNDS, OTHER]);
  assert.equal(plan.total, 2);
  // Every window was closed first (possible on a Mac): the sessions still come back.
  assert.deepEqual(planRestore(saved([], [entry('u')]), ALL),
    { windows: [{ bounds: null, activeSessionId: null, sessions: [entry('u')], kept: [], held: [] }], total: 1 });
});

test('planRestore keeps an id only once across windows', () => {
  const plan = planRestore(saved([
    { bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a'), entry('a')] },
    { bounds: OTHER, activeSessionId: 'a', sessions: [entry('a'), entry('b')] },
  ], [entry('b')]), ALL);
  assert.deepEqual(plan.windows.map((w) => ids(w.sessions)), [['a'], ['b']]);
  assert.deepEqual(plan.windows.map((w) => w.activeSessionId), ['a', null]);
  assert.equal(plan.total, 2);
});

test('planRestore returns { windows: [], total: 0 } for null, a non-object, or version !== 1', () => {
  const window = { bounds: BOUNDS, activeSessionId: null, sessions: [entry('a')] };
  for (const bad of [null, undefined, 'text', 7, [], {}, { ...saved([window]), version: 2 }]) {
    assert.deepEqual(planRestore(bad, ALL), { windows: [], total: 0 }, JSON.stringify(bad));
  }
});

test('planRestore passes over damaged parts of a snapshot and keeps the rest', () => {
  const plan = planRestore({
    version: 1,
    windows: [
      null,
      { bounds: { x: 1, y: 'two', width: 3, height: 4 }, sessions: [null, { sessionId: 5 }, { sessionId: 'x' }, entry('a')] },
      { bounds: BOUNDS, sessions: 'none' },
    ],
  }, ALL);
  assert.deepEqual(plan, { windows: [{ bounds: null, activeSessionId: null, sessions: [entry('a')], kept: [], held: [] }], total: 1 });
});

test('planRestore clears activeSessionId when that session was dropped', () => {
  const plan = planRestore(
    saved([{ bounds: BOUNDS, activeSessionId: 'gone', sessions: [entry('a'), entry('gone')] }]),
    { transcriptExists: (_folder, id) => id !== 'gone' },
  );
  assert.equal(plan.windows[0].activeSessionId, null);
});

test('buildSnapshot: a session that goes on without the app is recorded in its window, plain terminals too', () => {
  const kept = { isKept: true };
  const snapshot = build({
    windows: [win(1), win(2)],
    sessions: [live('a', 1, kept), live('term', 2, { ...kept, isPlainTerminal: true }), live('b', 2), live('ended', 1, { ...kept, exited: true }), live('u', null, kept)],
  });
  assert.deepEqual(snapshot.windows.map((w) => [w.kept, ids(w.sessions)]), [[['a'], ['a']], [['term'], ['b']]]);
  assert.deepEqual([snapshot.keptUnowned, ids(snapshot.unowned)], [['u'], ['u']]);
});

test('planRestore: what went on is shown in its window and not offered again, whether or not the others are reopened', () => {
  const snapshot = {
    ...saved([
      { bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a'), entry('b')], kept: ['a'] },
      { bounds: OTHER, activeSessionId: 'term', sessions: [], kept: ['term', 'gone'] },
    ], [entry('u')]),
    keptUnowned: ['u'],
  };
  const running = ['a', 'term', 'u', 'new'];
  const plan = planRestore(snapshot, { ...ALL, running });
  assert.deepEqual(plan.windows.map((w) => [w.activeSessionId, w.kept, ids(w.sessions)]), [['a', ['a', 'new'], ['b']], ['term', ['term'], []]]);
  assert.equal(plan.total, 1);
  const only = planRestore(snapshot, { ...ALL, running, reopens: false });
  assert.deepEqual(only.windows.map((w) => [w.kept, ids(w.sessions)]), [[['a', 'new'], []], [['term'], []]]);
  assert.equal(only.total, 0);
  // After a restart of the computer nothing went on: then they are offered as ever.
  assert.deepEqual(planRestore(snapshot, ALL).windows.map((w) => [w.kept, ids(w.sessions)]), [[[], ['a', 'b', 'u']]]);
});

test('planRestore: with a record that says nothing of them they all go into the first window', () => {
  assert.deepEqual(planRestore(null, { ...ALL, running: ['a', 'b'] }),
    { windows: [{ bounds: null, activeSessionId: null, sessions: [], kept: ['a', 'b'], held: [] }], total: 0 });
});

test('planRestore: when nobody can tell whether those that went on still run, they are held and not offered', () => {
  const snapshot = {
    ...saved([
      { bounds: BOUNDS, activeSessionId: 'a', sessions: [entry('a'), entry('b')], kept: ['a'] },
      { bounds: OTHER, activeSessionId: 'c', sessions: [entry('c')], kept: ['c'] },
    ], [entry('u'), entry('v')]),
    keptUnowned: ['u'],
  };
  for (const reopens of [true, false]) {
    const plan = planRestore(snapshot, { ...ALL, unsure: true, reopens });
    assert.deepEqual(plan.windows.map((w) => [ids(w.held), ids(w.sessions), w.kept]), [[['a', 'u'], reopens ? ['b', 'v'] : [], []], [['c'], [], []]]);
    assert.equal(plan.total, reopens ? 2 : 0);
  }
});

test('a window that was closed while its sessions run on comes back as a window of its own', () => {
  const snapshot = build({
    windows: [win(3, { activeSessionId: 'c' })],
    closed: [{ bounds: OTHER, activeSessionId: 'b', sessions: ['a', 'b'] }, { bounds: BOUNDS, activeSessionId: 'x', sessions: ['x'] }],
    sessions: [live('a', null), live('b', null), live('c', 3), live('free', null), live('x', null, { stopRequested: true })],
    pending: [waiting(1, 'p')],
  });
  assert.deepEqual(snapshot.windows.map((w) => ids(w.sessions)), [['c'], ['p'], ['a', 'b']], 'after the ones that still wait, and not an empty one');
  assert.deepEqual(ids(snapshot.unowned), ['free']);
  const { windows } = planRestore(snapshot, ALL);
  assert.deepEqual(windows[2], { bounds: OTHER, activeSessionId: 'b', held: [], sessions: [entry('a'), entry('b')], kept: [] });
});

test('a session that a window shows again is not in the closed one too', () => {
  const snapshot = build({ windows: [win(1)], closed: [{ bounds: OTHER, activeSessionId: 'a', sessions: ['a'] }], sessions: [live('a', 1)] });
  assert.deepEqual(snapshot.windows.map((w) => ids(w.sessions)), [['a']]);
});

test('a window that was closed while its sessions go on without the app comes back with them, plain terminals too', () => {
  const kept = { isKept: true };
  const snapshot = build({
    windows: [win(3)],
    closed: [{ bounds: OTHER, activeSessionId: 'b', sessions: ['a', 'b'] }, { bounds: BOUNDS, activeSessionId: 'term', sessions: ['term'] }],
    sessions: [live('a', null, kept), live('b', null, kept), live('term', null, { ...kept, isPlainTerminal: true }), live('free', null, kept)],
  });
  assert.deepEqual([snapshot.keptUnowned, ids(snapshot.unowned)], [['free'], ['free']]);
  const { windows, total } = planRestore(snapshot, { ...ALL, running: ['a', 'b', 'term', 'free'] });
  assert.deepEqual(windows.map((w) => [w.bounds, w.activeSessionId, w.kept, ids(w.sessions)]), [[OTHER, 'b', ['a', 'b'], []], [BOUNDS, 'term', ['term'], []]]);
  assert.equal(total, 0);
});

test('the window the user was in last is in the record, and gets the keyboard at the next start when it is made', () => {
  const saved = build({ windows: [win(1), win(2, { isFront: true }), win(3)], sessions: [live('a', 1), live('b', 2), live('c', 3)] });
  assert.deepEqual(saved.windows.map((w) => w.isFront), [undefined, true, undefined]);
  const { windows } = planRestore(saved, { transcriptExists: () => true });
  assert.equal(frontOf(windows), 1);
  assert.equal(frontOf(windows, () => false), 0, 'it has nothing to show, and is not made');
  assert.equal(frontOf(planRestore({ ...saved, windows: saved.windows.map((w) => ({ ...w, isFront: 'yes' })) }, { transcriptExists: () => true }).windows), 0, 'damaged, or of an older version: the first');
});
