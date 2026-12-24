'use strict';
// session-restore.js: when the record of the open sessions is saved, when
// saving stops, and how the next start hands the sessions back to the windows.
// Fake timers; the store is a variable.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRestoreController, SNAPSHOT_DEBOUNCE_MS } = require('../session-restore');

const BOUNDS = { x: 0, y: 0, width: 1000, height: 700 };
const live = (id, ownerWindowId = 1) => ({
  id, projectPath: '/work/' + id, projectFolder: '-work-' + id, ownerWindowId,
  isPlainTerminal: false, exited: false, stopRequested: false,
});
const entry = (sessionId) => ({ sessionId, projectPath: '/work/' + sessionId, projectFolder: '-work-' + sessionId });
const at = (x) => ({ ...BOUNDS, x });
/** The record of a run with one window per list of ids, each showing its last session. */
const recordOf = (...lists) => ({
  version: 1, savedAt: 'before', unowned: [],
  windows: lists.map((ids, i) => ({ bounds: at(100 * i), activeSessionId: ids[ids.length - 1], sessions: ids.map(entry) })),
});

/** mode null leaves startup() to the test; otherwise the launch begins with one empty window, id 1. */
function make({ write, collect, record = null, mode = 'off', gone = [] } = {}) {
  let now = 0;
  let timers = [];
  const h = {
    writes: [],
    errors: [],
    archived: [],
    state: { windows: [{ id: 1, bounds: BOUNDS, activeSessionId: null }], sessions: record ? [] : [live('a')] },
    addWindow: (id) => { h.state.windows.push({ id, bounds: at(id), activeSessionId: null }); },
    /** open-terminal's part: the session runs, and the controller is told. */
    open: (id, owner = 1) => { h.state.sessions.push(live(id, owner)); h.controller.noteOpened(id); },
    waiting: () => timers.length,
    advance(ms) {
      now += ms;
      const due = timers.filter((t) => t.at <= now);
      timers = timers.filter((t) => t.at > now);
      for (const t of due) t.fn();
    },
    last: () => h.writes[h.writes.length - 1],
    lastIds: () => h.last().windows.map((w) => w.sessions.map((e) => e.sessionId)),
  };
  h.controller = createRestoreController({
    readSnapshot: typeof record === 'function' ? record : () => record,
    writeSnapshot: write || ((snapshot) => { h.writes.push(snapshot); }),
    collect: collect || (() => h.state),
    transcriptExists: (_folder, id) => !gone.includes(id),
    isArchived: (id) => h.archived.includes(id),
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    nowIso: () => 'at ' + now,
    onError: (err) => { h.errors.push(err.message); },
  });
  if (mode) h.started = h.controller.startup(mode);
  return h;
}

test('schedule writes once after the debounce, coalescing calls', () => {
  const h = make();
  h.controller.flush();
  h.writes.length = 0;
  h.controller.schedule();
  h.controller.schedule();
  h.advance(SNAPSHOT_DEBOUNCE_MS - 1);
  assert.equal(h.writes.length, 0);
  h.state.sessions.push(live('b'));
  h.advance(1);
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.lastIds(), [['a', 'b']], 'what is open when it writes, not when it was asked');
  h.advance(60000);
  assert.equal(h.writes.length, 1);
  h.controller.schedule();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.writes.length, 2, 'the next change is saved too');
});

test('changes that never pause cannot hold the save back: a crash loses at most one debounce', () => {
  const h = make();
  // A window being dragged reports a move every few milliseconds.
  for (let ms = 0; ms < SNAPSHOT_DEBOUNCE_MS * 3; ms += 50) {
    h.controller.schedule();
    h.advance(50);
  }
  assert.equal(h.writes.length, 3);
});

test('flush writes immediately and cancels a scheduled write', () => {
  const h = make();
  h.controller.schedule();
  h.controller.flush();
  assert.equal(h.writes.length, 1);
  assert.equal(h.waiting(), 0);
  h.advance(60000);
  assert.equal(h.writes.length, 1);
});

test('freeze stops every later schedule and flush', () => {
  const h = make();
  h.controller.schedule();
  assert.equal(h.controller.isFrozen(), false);
  h.controller.freeze();
  assert.equal(h.controller.isFrozen(), true);
  assert.equal(h.waiting(), 0, 'a write that was waiting is dropped: the database closes at quit');
  h.controller.schedule();
  h.controller.flush();
  h.controller.noteActive(1, 'a');
  h.controller.noteOpened('a');
  h.advance(60000);
  assert.equal(h.writes.length, 0);
});

test("noteActive records the window's active session in the next snapshot", () => {
  const h = make();
  h.state.windows.push({ id: 2, bounds: BOUNDS, activeSessionId: null });
  h.controller.noteActive(2, 'a');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.last().windows.map((w) => w.activeSessionId), [null, 'a']);
  h.controller.noteActive(2, null);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.last().windows.map((w) => w.activeSessionId), [null, null]);
});

test('noteOpened removes a pending entry so the next snapshot lists it only if it is live', () => {
  const h = make({ record: recordOf(['p', 'q']), mode: 'auto' });
  h.controller.accept(1);
  h.state.sessions.push(live('a'));
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a', 'p', 'q']]);
  h.controller.noteOpened('p');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['a', 'q']], 'opened and ended again: gone');
  h.state.sessions.push(live('q'));
  h.controller.noteOpened('q');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['a', 'q']]);
});

test('a save that fails is reported, never thrown, and the next one still runs', () => {
  let broken = true;
  const written = [];
  const h = make({ write: (s) => { if (broken) throw new Error('disk full'); written.push(s); } });
  assert.doesNotThrow(() => h.controller.flush(), 'flush runs at the top of the quit handler');
  h.controller.schedule();
  assert.doesNotThrow(() => h.advance(SNAPSHOT_DEBOUNCE_MS));
  assert.deepEqual(h.errors, ['disk full', 'disk full']);
  broken = false;
  h.controller.schedule();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(written.length, 1);

  const other = make({ collect: () => { throw new Error('window is gone'); } });
  assert.doesNotThrow(() => other.controller.flush());
  assert.deepEqual(other.errors, ['window is gone']);
});

// --- The next start ---

test('nothing is written before startup: a start that fails early leaves the old record alone', () => {
  const h = make({ mode: null, record: recordOf(['p']) });
  h.controller.schedule();
  h.controller.flush();
  h.controller.noteActive(1, null);
  h.advance(60000);
  assert.equal(h.writes.length, 0);
});

test('while asking, a scheduled save does not overwrite the old snapshot', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  assert.equal(h.started.asking, true);
  assert.deepEqual(h.started.plan.windows[0].bounds, at(0), 'the place of the first window');
  h.controller.schedule();
  h.advance(60000);
  h.controller.flush();
  h.controller.freeze(); // quit, or the last window closed, without an answer
  assert.equal(h.writes.length, 0);
});

test('only the oldest open window is asked, and only until there is an answer', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  h.addWindow(2);
  assert.deepEqual(h.controller.status(1), { sessions: 3, windows: 2 });
  assert.deepEqual(h.controller.status(1), { sessions: 3, windows: 2 }, 'again after a reload');
  assert.equal(h.controller.status(2), null);
  assert.equal(h.controller.status(null), null);
  h.state.windows.shift();
  assert.deepEqual(h.controller.status(2), { sessions: 3, windows: 2 }, 'the asking window was closed: the next one asks');
  h.controller.accept(2);
  assert.equal(h.controller.status(2), null);
});

test('accept returns one extra window per planned window after the first, with saved bounds', () => {
  const h = make({ record: recordOf(['p'], ['q'], ['r']), mode: 'ask' });
  assert.deepEqual(h.controller.accept(1), [{ windowIndex: 1, bounds: at(100), isBehind: true }, { windowIndex: 2, bounds: at(200), isBehind: true }]);
  assert.deepEqual(h.controller.accept(1), [], 'a second click makes no more windows');
});

test('take returns what a window has yet to reopen, then null', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  assert.equal(h.controller.take(1), null, 'not before the answer, and asking does not use it up');
  h.controller.accept(1);
  h.addWindow(2);
  h.controller.assign(1, 2);
  assert.deepEqual(h.controller.take(1), { sessions: [entry('p'), entry('q')], activeSessionId: 'q' });
  h.open('q');
  assert.deepEqual(h.controller.take(1), { sessions: [entry('p')], activeSessionId: null }, 'a reload partway gets the rest');
  h.open('p');
  assert.equal(h.controller.take(1), null, 'a reload at the end gets nothing');
  h.state.sessions.length = 0;
  assert.equal(h.controller.take(1), null, 'nor what has ended since');
  assert.deepEqual(h.controller.take(2), { sessions: [entry('r')], activeSessionId: 'r' });
  assert.equal(h.controller.take(3), null, 'a window opened by hand');
  assert.equal(h.controller.take(null), null);
});

test('forget drops what did not reopen in that window, from the list and from the record', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'auto' });
  h.controller.accept(1);
  h.addWindow(2);
  h.controller.assign(1, 2);
  h.open('p');
  h.controller.forget(1);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['p'], ['r']]);
  assert.equal(h.controller.take(1), null);
  assert.deepEqual(h.controller.take(2).sessions, [entry('r')], "another window's are not touched");
});

test('a question that is never answered: once a session is open, both it and the ones asked about are recorded', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  h.addWindow(2); // opened by hand: not the second window of the last run
  h.open('x');
  h.open('y', 2);
  h.controller.noteActive(1, 'x');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['x', 'p', 'q'], ['y'], ['r']]);
  assert.deepEqual(h.last().windows.map((w) => w.activeSessionId), ['x', null, 'r']);
  assert.deepEqual(h.last().windows[2].bounds, at(100), 'the window that was not made keeps its place');
  assert.deepEqual(h.controller.status(1), { sessions: 3, windows: 2 }, 'the question stands');

  h.state.sessions.length = 0; // both end
  h.controller.schedule();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['p', 'q'], [], ['r']], 'and that is recorded too');
});

test('a plain terminal, or a session that has ended, is no reason to touch the record that is asked about', () => {
  const h = make({ record: recordOf(['p']), mode: 'ask' });
  h.state.sessions.push({ ...live('t'), isPlainTerminal: true }, { ...live('e'), exited: true });
  h.controller.flush();
  assert.equal(h.writes.length, 0);
});

test('a quit after the saved active session opened, before any was shown, still records it as the active one', () => {
  const h = make({ record: recordOf(['q', 'p']), mode: 'auto' });
  h.controller.accept(1);
  h.open('p');
  h.controller.flush();
  assert.equal(h.last().windows[0].activeSessionId, 'p');
  h.controller.noteActive(1, null);
  h.controller.flush();
  assert.equal(h.last().windows[0].activeSessionId, null, 'the window has left it since');
});

test('a quit after accept keeps the pending entries not yet opened, each in its window', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  h.controller.accept(1);
  h.addWindow(2);
  h.controller.assign(1, 2);
  h.controller.take(1);
  h.controller.take(2);
  h.open('p');
  h.controller.noteActive(1, 'p');
  h.controller.flush();
  h.controller.freeze();
  assert.deepEqual(h.lastIds(), [['p', 'q'], ['r']]);
  assert.deepEqual(h.last().windows.map((w) => w.activeSessionId), ['q', 'r'], 'what each window showed last time, not how far the restore got');
});

test('once the saved active session is open, the record follows what the window shows', () => {
  const h = make({ record: recordOf(['p', 'q']), mode: 'auto' });
  h.controller.accept(1);
  h.open('p');
  h.open('q');
  h.controller.noteActive(1, 'p');
  h.controller.flush();
  assert.equal(h.last().windows[0].activeSessionId, 'p');
});

test('a window that closes partway through a restore does not shift the sessions still waiting for the others', () => {
  const h = make({ record: recordOf(['p'], ['q'], ['r']), mode: 'ask' });
  for (const { windowIndex } of h.controller.accept(1)) {
    h.addWindow(windowIndex + 10);
    h.controller.assign(windowIndex, windowIndex + 10);
  }
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['p'], ['q'], ['r']]);
  h.state.windows.splice(1, 1);
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['p', 'q'], ['r']], 'q has lost its window and waits in the first');
});

test('a session opened by hand while the question stands is not offered or handed out again', () => {
  const h = make({ record: recordOf(['p', 'q'], ['r']), mode: 'ask' });
  h.open('r');
  h.open('q');
  assert.deepEqual(h.controller.status(1), { sessions: 1, windows: 1 });
  assert.deepEqual(h.controller.accept(1), [], 'no window for a list with nothing left in it');
  assert.deepEqual(h.controller.take(1), { sessions: [entry('p')], activeSessionId: null });
});

test('opening the last one by hand answers the question: saving starts', () => {
  const h = make({ record: recordOf(['p']), mode: 'ask' });
  h.open('p');
  assert.equal(h.controller.status(1), null);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['p']]);
});

test('dismiss lets the next save replace the snapshot', () => {
  const h = make({ record: recordOf(['p']), mode: 'ask' });
  h.controller.dismiss();
  assert.equal(h.controller.status(1), null);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [[]], 'without waiting for another change: a crash now must not bring the question back');
  assert.deepEqual(h.controller.accept(1), []);
  assert.equal(h.controller.take(1), null);
});

test('a dismiss after accept does not drop the sessions still waiting', () => {
  const h = make({ record: recordOf(['p']), mode: 'ask' });
  h.controller.accept(1);
  h.controller.dismiss();
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['p']]);
});

test("startup with 'off' asks nothing and hands out nothing", () => {
  const h = make({ record: recordOf(['p']), mode: 'off' });
  assert.deepEqual(h.started, { asking: false, plan: { windows: [], total: 0 } });
  assert.equal(h.controller.status(1), null);
  assert.deepEqual(h.controller.accept(1), []);
  assert.equal(h.controller.take(1), null);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [[]]);
});

test("startup with 'auto' does not ask, and the old record stands until accept", () => {
  const h = make({ record: recordOf(['p'], ['q']), mode: 'auto' });
  assert.equal(h.started.asking, false);
  h.advance(60000);
  assert.equal(h.writes.length, 0);
  assert.equal(h.controller.accept(1).length, 1);
  assert.deepEqual(h.controller.take(1).sessions, [entry('p')]);
});

test('with nothing to bring back, startup asks nothing and saving runs', () => {
  for (const options of [{ record: null }, { record: recordOf(['p']), gone: ['p'] }, { record: { version: 99 } }]) {
    const h = make({ ...options, mode: 'ask' });
    assert.equal(h.started.asking, false);
    assert.equal(h.controller.status(1), null);
    h.advance(SNAPSHOT_DEBOUNCE_MS);
    assert.equal(h.writes.length, 1);
  }
});

test('a record that cannot be read is reported and does not stop the start', () => {
  const h = make({ record: () => { throw new Error('bad json'); }, mode: 'ask' });
  assert.deepEqual(h.errors, ['bad json']);
  assert.equal(h.started.asking, false);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.writes.length, 1);
});

test('noteOpened can be taken back for a program that did not start: the session is offered again', () => {
  const h = make({ record: recordOf(['p', 'q']), mode: 'ask' });
  h.controller.accept(1);
  const undo = h.controller.noteOpened('p');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['q']]);
  undo();
  undo();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds().flat().sort(), ['p', 'q']);
  assert.deepEqual(h.controller.take(1).sessions.map((e) => e.sessionId).sort(), ['p', 'q']);
  const writes = h.writes.length;
  h.controller.noteOpened('new one')();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.writes.length, writes, 'a session that was not waiting');
});

test('windows of sessions that went on: made before the question is answered, they take their share only after it', () => {
  const record = recordOf(['a', 'b'], ['c', 'd'], ['e']);
  record.windows[1].kept = ['c'];
  const h = make({ record, mode: null });
  const { asking, plan } = h.controller.startup('ask', { running: ['c'] });
  assert.equal(asking, true);
  assert.deepEqual(plan.windows.map((w) => w.kept), [[], ['c'], []]);
  h.controller.assign(0, 1);
  h.addWindow(2);
  h.controller.assign(1, 2);
  h.state.sessions.push(live('c', 2));
  assert.equal(h.controller.take(2), null, 'nothing is started before the answer');
  assert.deepEqual(h.controller.status(1), { sessions: 4, windows: 3 });
  assert.deepEqual(h.controller.accept(1).map((w) => w.windowIndex), [2], 'the second one is there already');
  assert.deepEqual(h.controller.take(2).sessions.map((e) => e.sessionId), ['d']);
  assert.deepEqual(h.controller.take(1).sessions.map((e) => e.sessionId), ['a', 'b']);
});

test("with 'off' only the windows of what went on come back, and nothing is asked", () => {
  const record = recordOf(['a'], ['b']);
  record.windows[1].kept = ['b'];
  const h = make({ record, mode: null });
  const { asking, plan } = h.controller.startup('off', { running: ['b'] });
  assert.equal(asking, false);
  assert.deepEqual(plan.windows.map((w) => [w.kept, w.sessions]), [[['b'], []]]);
  assert.equal(h.controller.status(1), null);
});

test('sessions that may still run out of reach: nobody is asked about them, and they stay in the record until they are open', () => {
  const record = recordOf(['a', 'b'], ['c']);
  record.windows[0].kept = ['a'];
  record.windows[1].kept = ['c'];
  const h = make({ record, mode: null });
  assert.equal(h.controller.startup('ask', { unsure: true }).asking, true);
  assert.deepEqual([h.controller.status(1), h.controller.unreached()], [{ sessions: 1, windows: 1 }, ['a', 'c']]);
  assert.deepEqual(h.controller.accept(1), [], 'no window for them alone');
  assert.deepEqual(h.controller.take(1).sessions.map((e) => e.sessionId), ['b']);
  h.open('b');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['b', 'a'], ['c']]);
  assert.deepEqual(h.last().windows.map((w) => w.kept), [['a'], ['c']], 'the next start has the same doubt');
  h.open('a');
  h.controller.schedule();
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual([h.controller.unreached(), h.last().windows[0].kept], [['c'], undefined]);
});

test('whether a session waits to be reopened: from the start until it is open, or nobody wants it', () => {
  const h = make({ record: recordOf(['a', 'b']), mode: null });
  assert.equal(h.controller.waits('x'), true, 'before the record is read nobody knows');
  h.controller.startup('ask');
  assert.deepEqual(['a', 'b', 'x'].map(h.controller.waits), [true, true, false]);
  h.controller.noteOpened('a');
  assert.deepEqual(['a', 'b'].map(h.controller.waits), [false, true]);
  h.controller.dismiss();
  assert.equal(h.controller.waits('b'), false);
});

test('sessions that were lost with the process that kept them stay in the record, in their windows, until they are open or put away', () => {
  const h = make();
  h.addWindow(2);
  const lose = (id, windowId, more) => h.controller.noteLost({ id, projectPath: '/p', projectFolder: '-p', ownerWindowId: windowId, exited: true, ...more });
  lose('b', 2);
  lose('c', 7); // of no window that is open
  lose('d', 1, { stopRequested: true });
  lose('e', 1, { isPlainTerminal: true });
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a', 'c'], ['b']]);
  // It may only not have answered. As long as nobody can tell, the next start must not start them a second time.
  const nextStart = (unsure) => make({ record: h.last(), mode: null }).controller.startup('auto', { unsure }).plan.windows;
  assert.deepEqual(nextStart(true).map((w) => [w.held, w.sessions].map((list) => list.map((e) => e.sessionId))), [[['c'], ['a']], [['b'], []]]);
  assert.deepEqual(nextStart(false).map((w) => w.sessions.map((e) => e.sessionId)), [['a', 'c'], ['b']]);
  h.open('b', 1);
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a', 'b', 'c'], []]);
  h.state.sessions = h.state.sessions.filter(({ id }) => id !== 'b');
  h.archived.push('c');
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a'], []]);
});

test('sessions that were lost with the process that kept them come back in a window that was closed before or after', () => {
  const h = make();
  h.addWindow(2);
  h.state.sessions = [live('a'), live('b', null), live('c', null), live('d', 2)];
  // Window 9 was closed with b, which it showed, and c. c does not end: that process did not keep it.
  const closed = { id: 9, bounds: at(900), activeSessionId: 'b' };
  h.controller.noteActive(2, 'd');
  const lose = (id, windowId, place) => {
    h.state.sessions = h.state.sessions.filter((s) => s.id !== id);
    h.controller.noteLost({ ...live(id, windowId), exited: true }, place);
  };
  lose('b', null, closed);
  lose('d', 2, null);
  h.state.closed = [{ ...closed, activeSessionId: null, sessions: ['c'] }]; // what still runs of it
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a'], ['d'], ['c', 'b']], 'b with the other one of its window, not in the first');
  assert.equal(h.last().windows[2].activeSessionId, 'b');

  h.state.windows.pop();
  h.controller.windowGone(2, at(2));
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.lastIds(), [['a'], ['c', 'b'], ['d']]);
  assert.deepEqual([h.last().windows[2].bounds, h.last().windows[2].activeSessionId], [at(2), 'd']);

  h.state.closed = [];
  h.state.sessions = [live('a')];
  h.open('b');
  h.controller.flush();
  assert.deepEqual(h.lastIds(), [['a', 'b'], ['d']], 'one that runs again is where it runs, and leaves no empty window');
});
