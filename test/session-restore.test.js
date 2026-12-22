'use strict';
// session-restore.js: when the record of the open sessions is saved, and when
// saving stops. Fake timers; the store is a variable.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createRestoreController, SNAPSHOT_DEBOUNCE_MS } = require('../session-restore');

const BOUNDS = { x: 0, y: 0, width: 1000, height: 700 };
const live = (id, ownerWindowId = 1) => ({
  id, projectPath: '/work/' + id, projectFolder: '-work-' + id, ownerWindowId,
  isPlainTerminal: false, exited: false, stopRequested: false,
});
const waiting = (windowIndex, sessionId) => ({ windowIndex, sessionId, projectPath: '/work/' + sessionId, projectFolder: '-work-' + sessionId });

function make({ write, collect } = {}) {
  let now = 0;
  let timers = [];
  const h = {
    writes: [],
    errors: [],
    state: { windows: [{ id: 1, bounds: BOUNDS, activeSessionId: null }], sessions: [live('a')] },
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
    readSnapshot: () => null,
    writeSnapshot: write || ((snapshot) => { h.writes.push(snapshot); }),
    collect: collect || (() => h.state),
    transcriptExists: () => true,
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    nowIso: () => 'at ' + now,
    onError: (err) => { h.errors.push(err.message); },
  });
  return h;
}

test('schedule writes once after the debounce, coalescing calls', () => {
  const h = make();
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
  const h = make();
  h.controller.setPending([waiting(0, 'p'), waiting(0, 'q')]);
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
