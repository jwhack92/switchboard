'use strict';
// The per-session signals main keeps for every window (session-signals.js):
// needs you, busy-since, the kept exit, stop state, fault link, spawn time,
// workflow counts and the hook's turn marker. Plain node, fake session records
// in a Map, the clock and the timers injected.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  createSessionSignals, isIntentionalExit, parseTurnMarker, readTurnMarkerFile,
} = require('../session-signals');

const START = 1000000;

/** Fresh signals over a Map holding one Claude record under 'a'. `h.T` is the clock. */
function rig(overrides = {}) {
  const h = {
    T: START, map: new Map(), changes: [], markers: {}, failing: new Set(), read: [], timers: [], faults: [],
  };
  h.rec = { _openedAt: START };
  h.map.set('a', h.rec);
  h.s = createSessionSignals({
    activeSessions: h.map,
    stopStateOf: () => 'none',
    faults: () => h.faults,
    onChange: (id, entry) => h.changes.push([id, entry]),
    now: () => h.T,
    setTimer: (fn, ms) => { const timer = [fn, ms]; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { const i = h.timers.indexOf(timer); if (i >= 0) h.timers.splice(i, 1); },
    readTurnMarker: (id) => {
      h.read.push(id);
      return h.failing.has(id) ? { ok: false, marker: null } : { ok: true, marker: h.markers[id] || null };
    },
    ...overrides,
  });
  return h;
}

const crash = (h, ids, exit = {}) =>
  h.s.noteExit(h.rec, ids, { exitCode: 1, signal: 0, stopRequested: false, ...exit });

test('needs you: set by noteNeedsYou, kept through an idle edge, cleared by the next false-to-true busy edge', () => {
  const { s, rec } = rig();
  s.noteBusy(rec, 'a', true); s.noteNeedsYou(rec, 'a');
  assert.equal(s.entry('a').needsYou, true);
  s.noteBusy(rec, 'a', true);                       // no edge: already busy
  assert.equal(s.entry('a').needsYou, true);
  s.noteBusy(rec, 'a', false);
  assert.equal(s.entry('a').needsYou, true);        // idle does not clear
  s.noteBusy(rec, 'a', true);
  assert.equal(s.entry('a').needsYou, false);
});

test('a plain terminal is never busy here: a program\'s progress report says it works and never that it ended', () => {
  const h = rig();
  const term = { isPlainTerminal: true, _openedAt: h.T };
  h.map.set('t', term);
  h.s.noteBusy(term, 't', true);
  assert.deepEqual([h.s.entry('t').busy, h.s.entry('t').busySinceMs, h.changes.length], [false, null, 0]);
});

test('a claude started by hand in a plain terminal needs you too, until a key answers it or a program works again', () => {
  const h = rig();
  const term = { isPlainTerminal: true, _openedAt: h.T };
  h.map.set('t', term);
  h.s.noteNeedsYou(term, 't', 'Which color?');
  assert.deepEqual([h.s.entry('t').needsYou, h.s.entry('t').isTerminal], [true, true]);
  h.s.noteInput(term, 't', '\r');
  assert.equal(h.s.entry('t').needsYou, false);
  h.s.noteNeedsYou(term, 't', 'Which size?');
  h.s.noteBusy(term, 't', true);
  assert.deepEqual([h.s.entry('t').needsYou, h.s.entry('t').busy, term._asked], [false, false, null]);
  assert.equal(h.changes.length, 4);
  assert.equal(h.timers.length, 0, 'it has no turn marker to read');
});

test('a question that is announced again is said once, and its texts are kept until the CLI works again', () => {
  const h = rig();
  h.s.noteNeedsYou(h.rec, 'a', 'Which color?');
  h.s.noteNeedsYou(h.rec, 'a', 'Claude needs your permission');
  assert.equal(h.changes.length, 1);
  assert.deepEqual([...h.rec._asked], ['Which color?', 'Claude needs your permission']);
  h.s.noteBusy(h.rec, 'a', true);
  assert.equal(h.rec._asked, null, 'the same words can be an ordinary reply next time');
  assert.equal(h.s.entry('a').needsYou, false);
});

test('the keys that answer or dismiss a question end needs you, moving about and typing do not', () => {
  for (const data of ['\x1b[A', '\x1b[B', '\t', ' ', 'x', 'some text', '\x1b[I', '']) {
    const h = rig();
    h.s.noteNeedsYou(h.rec, 'a', 'Which color?');
    h.s.noteInput(h.rec, 'a', data);
    assert.deepEqual([h.s.entry('a').needsYou, h.changes.length], [true, 1], JSON.stringify(data));
  }
  for (const [data, forgets] of [['\r', false], ['2', false], ['\x1b', true], ['\x03', true]]) {
    const h = rig();
    h.s.noteNeedsYou(h.rec, 'a', 'Which color?');
    h.s.noteInput(h.rec, 'a', data);
    assert.deepEqual([h.s.entry('a').needsYou, h.changes.length], [false, 2], JSON.stringify(data));
    assert.equal(h.rec._asked === null, forgets, `${JSON.stringify(data)}: only a dismissed question is forgotten; an answered one may have a next part`);
  }
  const h = rig();
  h.s.noteInput(h.rec, 'a', '\x1b');
  assert.equal(h.changes.length, 0, 'nothing was asked, nothing is sent');
});

test('a key that only turned to the next question: the screen still asks, so needs you comes back', () => {
  const h = rig();
  h.s.noteNeedsYou(h.rec, 'a', 'Two questions');
  h.s.noteInput(h.rec, 'a', '\r');
  h.s.noteScreen('a', 'question');
  assert.equal(h.s.entry('a').needsYou, true);
});

test('a live record with nothing noted: every field at rest, the spawn time taken from the record', () => {
  const { s } = rig();
  assert.deepEqual(s.entry('a'), {
    live: true, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
    spawnedAtMs: START, isTerminal: false, priorIds: [], workflows: null, work: null, turn: null, aside: null,
  });
  assert.equal(s.entry('nobody'), null);
  assert.equal(s.entry(undefined), null);
});

test('busy-since: set on the first busy edge, unchanged by a repeated busy note, cleared on idle', () => {
  const h = rig();
  h.T = 1000; h.s.noteBusy(h.rec, 'a', true); h.T = 5000; h.s.noteBusy(h.rec, 'a', true);
  assert.equal(h.s.entry('a').busySinceMs, 1000);
  h.s.noteBusy(h.rec, 'a', false);
  assert.equal(h.s.entry('a').busySinceMs, null);
});

test('kept exit: an unintended exit is kept under each id given; a stop, a clean exit and a plain terminal keep nothing', () => {
  const h = rig();
  h.map.delete('a');                                   // as main.js does before it tells the signals
  crash(h, ['real', 'start']);
  assert.deepEqual(h.s.entry('real').exit, { code: 1, signal: 0, atMs: h.T });
  assert.deepEqual(h.s.entry('start').exit, { code: 1, signal: 0, atMs: h.T });
  assert.equal(h.s.entry('real').live, false);
  assert.equal(h.s.entry('real').spawnedAtMs, START);
  assert.deepEqual(Object.keys(h.s.snapshot()).sort(), ['real', 'start']);
  crash(h, ['k9'], { exitCode: 0, signal: 9 });
  assert.equal(h.s.entry('k9').exit.signal, 9);
  crash(h, ['clean'], { exitCode: 0 });
  assert.equal(h.s.entry('clean'), null);
  crash(h, ['stopped'], { stopRequested: true });
  assert.equal(h.s.entry('stopped'), null);
  h.s.noteExit({ isPlainTerminal: true }, ['term'], { exitCode: 1, signal: 0, stopRequested: false });
  assert.equal(h.s.entry('term'), null);
});

test('a kept exit keeps the earlier ids of its record and shows no needs-you, busy or turn', () => {
  const h = rig();
  h.rec.priorIds = ['old'];
  h.markers.a = { promptAtMs: 2000, stopAtMs: 1000 };
  h.s.noteBusy(h.rec, 'a', true); h.s.noteNeedsYou(h.rec, 'a');
  h.map.delete('a');
  crash(h, ['a']);
  assert.deepEqual(h.s.entry('a'), {
    live: false, busy: false, busySinceMs: null, needsYou: false, exit: { code: 1, signal: 0, atMs: h.T }, stop: null,
    faultId: null, spawnedAtMs: START, isTerminal: false, priorIds: ['old'], workflows: null, work: null, turn: null, aside: null,
    title: { name: '', projectPath: null },
  });
});

test('a later exit under an id replaces what was kept: an intended one leaves nothing', () => {
  const h = rig();
  h.map.delete('a');
  crash(h, ['a']);
  crash(h, ['a'], { stopRequested: true });
  assert.equal(h.s.entry('a'), null);
});

test('isIntentionalExit agrees with wasIntentionalExit of public/terminal-manager.js on every row', () => {
  const { wasIntentionalExit } = require('../public/terminal-manager');
  for (const [exitCode, signal, stop] of [[0, 0, false], [0, 9, false], [1, 0, false], [1, 0, true], [0, 0, true], [137, 0, false]]) {
    assert.equal(isIntentionalExit({ exitCode, signal, stopRequested: stop }),
      wasIntentionalExit({ exitCode, signal, userStopped: stop }), `${exitCode}/${signal}/${stop}`);
  }
});

test('noteSpawn drops a kept exit: a crashed session that is resumed is no longer red', () => {
  const h = rig();
  h.map.delete('a');
  crash(h, ['a']);
  h.map.set('a', { _openedAt: h.T + 1 });
  h.s.noteSpawn('a');
  assert.equal(h.s.entry('a') && h.s.entry('a').exit, null);
  h.map.delete('a');
  assert.equal(h.s.entry('a'), null, 'the old exit does not come back');
});

test('dismissExit removes the kept exit, reports it once with null, and a second dismiss returns false', () => {
  const h = rig();
  h.map.delete('a');
  crash(h, ['a']);
  h.changes.length = 0;
  assert.equal(h.s.dismissExit('a'), true);
  assert.deepEqual(h.changes, [['a', null]]);
  assert.equal(h.s.dismissExit('a'), false);
  assert.equal(h.s.dismissExit(undefined), false);
  assert.equal(h.changes.length, 1);
});

test('one exit kept under two ids is dismissed, or resumed, under both at once', () => {
  const h = rig();
  h.map.delete('a');
  crash(h, ['real', 'start']);
  h.changes.length = 0;
  assert.equal(h.s.dismissExit('real'), true);
  assert.deepEqual(h.changes, [['real', null], ['start', null]]);
  assert.deepEqual(h.s.snapshot(), {});
  crash(h, ['real', 'start']);
  h.map.set('start', { _openedAt: h.T + 1 });
  h.s.noteSpawn('start');
  assert.equal(h.s.entry('real'), null);
});

test('stop state: stalled and failed are reported, none and stopping are not', () => {
  const entryWithStop = (state) => rig({ stopStateOf: () => state }).s.entry('a');
  assert.equal(entryWithStop('stalled').stop, 'stalled');
  assert.equal(entryWithStop('failed').stop, 'failed');
  assert.equal(entryWithStop('stopping').stop, null);
  assert.equal(entryWithStop('none').stop, null);
});

test('fault link: the newest undismissed fault naming the key, the real id or a prior id; a dismissed one links nothing; a fault with no record makes its own entry', () => {
  const h = rig();
  h.rec.priorIds = ['old'];
  h.faults = [{ id: 'f2', sessionId: 'old', dismissed: false }, { id: 'f1', sessionId: 'a', dismissed: false }];
  assert.equal(h.s.entry('a').faultId, 'f2');
  assert.deepEqual(Object.keys(h.s.snapshot()), ['a'], 'a fault on an earlier id makes no entry of its own');
  assert.equal(h.s.entry('old'), null);

  h.rec.realSessionId = 'real';
  h.faults = [{ id: 'f3', sessionId: 'real', dismissed: false }];
  assert.equal(h.s.entry('a').faultId, 'f3');

  h.faults = [{ id: 'f9', sessionId: 'gone', dismissed: false }, { id: 'f8', sessionId: null, dismissed: false }];
  assert.deepEqual(h.s.snapshot().gone, {
    live: false, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: 'f9',
    spawnedAtMs: null, isTerminal: false, priorIds: [], workflows: null, work: null, turn: null, aside: null,
  });
  assert.deepEqual(Object.keys(h.s.snapshot()).sort(), ['a', 'gone']);

  h.faults = [{ id: 'f9', sessionId: 'gone', dismissed: true }, { id: 'f1', sessionId: 'a', dismissed: true }];
  assert.equal(h.s.entry('a').faultId, null);
  assert.equal('gone' in h.s.snapshot(), false);
});

test('a session that died after its id changed is one error, though its fault names the earlier id', () => {
  const h = rig();
  h.rec.priorIds = ['old'];
  h.faults = [{ id: 'f1', sessionId: 'old', dismissed: false }];
  h.map.delete('a');
  crash(h, ['a']);
  assert.deepEqual(Object.keys(h.s.snapshot()), ['a']);
  assert.equal(h.s.entry('a').faultId, 'f1');
  assert.equal(h.s.entry('old'), null);

  h.s.dismissExit('a');
  assert.deepEqual(Object.keys(h.s.snapshot()), ['old'], 'the fault still shows when only the exit is dismissed');
});

test('a fault list that cannot be read links nothing and throws nothing', () => {
  const { s } = rig({ faults: () => { throw new Error('x'); } });
  assert.equal(s.entry('a').faultId, null);
  assert.deepEqual(Object.keys(s.snapshot()), ['a']);
});

test('signals live on the record: after the record moves to a new key, the snapshot shows them under the new key only, with the old key in priorIds', () => {
  const h = rig();
  h.map.delete('a'); h.map.set('old', h.rec);
  h.s.noteNeedsYou(h.rec, 'old');
  h.map.delete('old'); h.rec.priorIds = ['old']; h.map.set('new', h.rec);
  assert.equal(h.s.snapshot().new.needsYou, true);
  assert.equal('old' in h.s.snapshot(), false);
  assert.deepEqual(h.s.snapshot().new.priorIds, ['old']);
});

test('every note calls onChange once with the id and its new entry', () => {
  const h = rig();
  h.s.noteBusy(h.rec, 'a', true); h.s.noteNeedsYou(h.rec, 'a'); h.s.changed('a');
  h.map.delete('a'); crash(h, ['a']);
  h.map.set('a', { _openedAt: h.T + 1 }); h.s.noteSpawn('a');          // a fresh record, as a resume makes
  assert.deepEqual(h.changes.map(([id]) => id), ['a', 'a', 'a', 'a', 'a']);
  assert.deepEqual(h.changes.map(([, e]) => e && e.needsYou), [false, true, true, false, false]);
  assert.equal(h.changes[3][1].exit.code, 1);
  assert.equal(h.changes[4][1].exit, null);
});

test('agents and shells come from workOf for a live, non-plain record only', () => {
  const work = { agents: 1, more: 0, list: [] };
  const h = rig({ workOf: () => work });
  assert.deepEqual(h.s.entry('a').work, work);
  h.map.set('t', { isPlainTerminal: true });
  assert.equal(h.s.entry('t').work, null);
  h.rec.exited = true;
  assert.equal(h.s.entry('a').work, null);
});

test('workflow counts come from workflowsOf for a live, non-plain record only', () => {
  const wf = { count: 1, started: 8, finished: 3, list: [{ id: 'wf_a', started: 8, finished: 3 }] };
  const h = rig({ workflowsOf: () => wf });
  assert.deepEqual(h.s.entry('a').workflows, wf);
  h.map.set('t', { isPlainTerminal: true });
  assert.equal(h.s.entry('t').workflows, null);
  h.rec.exited = true;
  assert.equal(h.s.entry('a').workflows, null);
});

// The hook's turn marker. A record with no realSessionId is read under its key.
// The clock moves on by 1000 before every read a test expects, so the 500 ms floor never skips it.

test('parseTurnMarker: seconds become ms; a null prompt with a stop is a valid ended marker; a missing or non-number field is no marker', () => {
  assert.deepEqual(parseTurnMarker({ last_prompt_at: 1800000100.5, last_stop_at: 1800000000 }), { promptAtMs: 1800000100500, stopAtMs: 1800000000000 });
  assert.deepEqual(parseTurnMarker({ last_prompt_at: null, last_stop_at: 1800000000, pending: false }), { promptAtMs: null, stopAtMs: 1800000000000 });
  for (const bad of [null, 'x', 7, {}, { last_prompt_at: null, last_stop_at: null }, { last_stop_at: 1 },
    { last_stop_at: '1', last_prompt_at: 1 }, { last_stop_at: 1, last_prompt_at: '2' }, { last_stop_at: NaN, last_prompt_at: 1 }]) {
    assert.equal(parseTurnMarker(bad), null, JSON.stringify(bad));
  }
});

test('readTurnMarkerFile: reads <dir>/<id>.state.json; no file or an id that is not a uuid is no marker; a busy read or cut-off JSON is "not readable now"', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-turn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const ID = '0123abcd-0000-4000-8000-000000000001';
  const file = path.join(dir, ID + '.state.json');
  fs.writeFileSync(file, JSON.stringify({ last_prompt_at: 2, last_stop_at: 1, ultracode: null }));
  assert.deepEqual(readTurnMarkerFile(dir, ID), { ok: true, marker: { promptAtMs: 2000, stopAtMs: 1000 } });
  assert.deepEqual(readTurnMarkerFile(dir, '0123abcd-0000-4000-8000-000000000002'), { ok: true, marker: null });   // ENOENT
  assert.deepEqual(readTurnMarkerFile(dir, '../' + ID), { ok: true, marker: null });
  const failing = (code) => ({ readFileSync: () => { throw Object.assign(new Error(code), { code }); } });
  assert.deepEqual(readTurnMarkerFile(dir, ID, { fs: failing('EBUSY') }), { ok: false, marker: null });
  assert.deepEqual(readTurnMarkerFile(dir, ID, { fs: failing('EPERM') }), { ok: false, marker: null });
  fs.writeFileSync(file, JSON.stringify({ last_prompt_at: null, last_stop_at: null }));
  assert.deepEqual(readTurnMarkerFile(dir, ID), { ok: true, marker: null });                                        // "unknown", not "ended"
  fs.writeFileSync(file, '{"last_prompt_at": 2, "last_st');
  assert.deepEqual(readTurnMarkerFile(dir, ID), { ok: false, marker: null });
});

test('refreshTurns: reads each live Claude record under its current id, tells onChange only on a change; a plain terminal or an exited record is not read', () => {
  const h = rig();
  h.map.set('t', { isPlainTerminal: true, _openedAt: h.T }); h.map.set('x', { exited: true, _openedAt: h.T });
  h.markers.a = { promptAtMs: 2000, stopAtMs: 1000 };
  h.T += 1000; h.s.refreshTurns();
  assert.deepEqual(h.read, ['a']);
  assert.deepEqual(h.s.entry('a').turn, { promptAtMs: 2000, stopAtMs: 1000, readAtMs: h.T });
  assert.deepEqual(h.changes.map(([id]) => id), ['a']);
  h.T += 1000; h.s.refreshTurns();
  assert.equal(h.changes.length, 1);                          // the same marker: no call
  h.markers.a = { promptAtMs: 2000, stopAtMs: 3000 }; h.T += 1000; h.s.refreshTurns();
  assert.deepEqual(h.changes.at(-1)[1].turn, { promptAtMs: 2000, stopAtMs: 3000, readAtMs: h.T });
  delete h.markers.a; h.T += 1000; h.s.refreshTurns();
  assert.equal(h.s.entry('a').turn, null);                    // file gone: back to the title
  assert.equal(h.changes.length, 3);
});

test('refreshTurns: a read that fails keeps the last good marker and reports nothing; a reader that throws does the same and throws nothing', () => {
  const h = rig();
  h.markers.a = { promptAtMs: 2000, stopAtMs: 3000 }; h.T += 1000; h.s.refreshTurns(); h.changes.length = 0;
  h.failing.add('a'); h.T += 1000; h.s.refreshTurns();
  assert.deepEqual([h.s.entry('a').turn.promptAtMs, h.s.entry('a').turn.stopAtMs], [2000, 3000]);
  assert.equal(h.changes.length, 0);
  const s3 = createSessionSignals({
    activeSessions: h.map, stopStateOf: () => 'none', faults: () => [], now: () => h.T + 1000,
    readTurnMarker: () => { throw new Error('x'); },
  });
  assert.doesNotThrow(() => s3.refreshTurns());
  assert.deepEqual([s3.entry('a').turn.promptAtMs, s3.entry('a').turn.stopAtMs], [2000, 3000]);
});

test('refreshDueTurns: a marker is read when the hook has written it, under a new id, and once a minute; not on every tick', () => {
  const h = rig();
  h.map.set('b', { _openedAt: START });
  h.T += 1000; h.s.refreshDueTurns();
  assert.deepEqual(h.read.splice(0), ['a', 'b'], 'the first time');
  for (let i = 0; i < 6; i++) { h.T += 5000; h.s.refreshDueTurns(); }
  assert.deepEqual(h.read, []);
  h.markers.a = { promptAtMs: 2000, stopAtMs: 3000 };
  h.s.noteMarkers(['a', 'unknown']);
  assert.deepEqual(h.read.splice(0), ['a']);
  assert.equal(h.changes.at(-1)[1].turn.stopAtMs, 3000);
  h.s.noteMarkers(null);
  assert.deepEqual(h.read.splice(0), ['b'], 'a was read less than 500 ms ago');
  h.T += 5000; h.s.refreshDueTurns();
  assert.deepEqual(h.read.splice(0), ['a'], 'and follows at the next tick');
  h.rec.realSessionId = 'a2';
  h.T += 5000; h.s.refreshDueTurns();
  assert.deepEqual(h.read.splice(0), ['a2']);
  h.T += 60000; h.s.refreshDueTurns();
  assert.deepEqual(h.read, ['a2', 'b']);
});

test('refreshDueTurns: a read that failed is tried again at the next tick', () => {
  const h = rig();
  h.failing.add('a');
  h.T += 1000; h.s.refreshDueTurns();
  h.T += 5000; h.s.refreshDueTurns();
  h.failing.clear();
  h.T += 5000; h.s.refreshDueTurns();
  h.T += 5000; h.s.refreshDueTurns();
  assert.deepEqual(h.read, ['a', 'a', 'a']);
});

test('refreshDueTurns: a busy title newer than the marker gets the one read that settles it', () => {
  const h = rig();
  h.markers.a = { promptAtMs: 2000, stopAtMs: 3000 }; h.T += 1000; h.s.refreshDueTurns();
  h.T += 10000; h.s.noteBusy(h.rec, 'a', true); h.changes.length = 0; h.read.length = 0;
  h.T += 5000; h.s.refreshDueTurns();
  assert.deepEqual([h.read.length, h.changes.length], [1, 1]);
  h.T += 5000; h.s.refreshDueTurns();
  assert.equal(h.read.length, 1);
});

test('a record read less than 500 ms ago is not read again', () => {
  const h = rig();
  h.T += 1000; h.s.refreshTurns(); h.read.length = 0;
  h.T += 499; h.s.refreshTurns(); assert.deepEqual(h.read, []);
  h.T += 1; h.s.refreshTurns(); assert.deepEqual(h.read, ['a']);
});

test('each busy edge reads that record once, after busy-since is set; a repeated busy note reads nothing', () => {
  const h = rig();
  h.T += 1000; h.s.noteBusy(h.rec, 'a', true); assert.deepEqual(h.read, ['a']);
  h.T += 1000; h.s.noteBusy(h.rec, 'a', true); assert.deepEqual(h.read, ['a']);
  h.T += 1000; h.s.noteBusy(h.rec, 'a', false); assert.deepEqual(h.read, ['a', 'a']);
});

test('an edge whose read finds a new marker reports once, with the marker in the entry', () => {
  const h = rig();
  h.markers.a = { promptAtMs: 2000, stopAtMs: 1000 };
  h.s.noteBusy(h.rec, 'a', true);
  assert.equal(h.changes.length, 1);
  assert.deepEqual(h.changes[0][1].turn, { promptAtMs: 2000, stopAtMs: 1000, readAtMs: h.T });
});

test('the read that ends the title branch is reported once, though the marker did not change', () => {
  const h = rig();
  h.markers.a = { promptAtMs: 2000, stopAtMs: 3000 }; h.T = 10000; h.s.refreshTurns();
  h.T = 20000; h.s.noteBusy(h.rec, 'a', true); h.changes.length = 0;   // busy after the stop: the title branch holds; the edge read is at busySinceMs
  h.T = 21000; h.s.refreshTurns(); assert.equal(h.changes.length, 0);  // 1 s after the edge: still inside the lag
  h.T = 22500; h.s.refreshTurns(); assert.equal(h.changes.length, 1);
  assert.equal(h.changes[0][1].turn.readAtMs, 22500);
  h.T = 30000; h.s.refreshTurns(); assert.equal(h.changes.length, 1);
});

test('an Enter typed into a Claude session reads its marker 1.5 s later, once for Enters close together; other keys, a plain terminal and an exited record arm nothing', () => {
  const h = rig();
  h.s.noteInput(h.rec, 'a', 'x'); assert.equal(h.timers.length, 0);
  h.s.noteInput(h.rec, 'a', 'go\r'); h.s.noteInput(h.rec, 'a', '\r');
  assert.deepEqual(h.timers.map(([, ms]) => ms), [1500]);
  h.T += 2000; h.timers.shift()[0](); assert.deepEqual(h.read, ['a']);
  h.s.noteInput(h.rec, 'a', '\r'); assert.equal(h.timers.length, 1);                   // the timer was released when it fired
  h.map.set('t', { isPlainTerminal: true, _openedAt: h.T }); h.s.noteInput(h.map.get('t'), 't', '\r');
  h.map.set('x', { exited: true, _openedAt: h.T }); h.s.noteInput(h.map.get('x'), 'x', '\r');
  assert.equal(h.timers.length, 1);
});

test('the Enter read follows a re-key made while it waits, and skips a record that is gone; an exit drops the timer', () => {
  const h = rig();
  h.s.noteInput(h.rec, 'a', '\r');
  h.map.delete('a'); h.rec.realSessionId = 'n'; h.map.set('n', h.rec);
  h.T += 2000; h.timers.shift()[0](); assert.deepEqual(h.read, ['n']);
  h.s.noteInput(h.rec, 'n', '\r');
  h.map.delete('n');
  h.T += 2000; h.timers.shift()[0](); assert.deepEqual(h.read, ['n']);
  h.s.noteInput(h.rec, 'n', '\r'); assert.equal(h.timers.length, 1);
  crash(h, ['n']);
  assert.equal(h.timers.length, 0);
});

test('after a re-key the old id\'s marker is not shown; the next refresh reads the new id', () => {
  const h = rig();
  h.markers.a = { promptAtMs: 2000, stopAtMs: 1000 }; h.T += 1000; h.s.refreshTurns();
  h.map.delete('a'); h.rec.realSessionId = 'n'; h.rec.priorIds = ['a']; h.map.set('n', h.rec);    // as rekey() does
  assert.equal(h.s.entry('n').turn, null);
  h.markers.n = { promptAtMs: null, stopAtMs: 5000 }; h.read.length = 0; h.T += 1000; h.s.refreshTurns();
  assert.deepEqual(h.read, ['n']);
  assert.deepEqual(h.s.entry('n').turn, { promptAtMs: null, stopAtMs: 5000, readAtMs: h.T });
});

// main.js cannot be loaded here, so what it hands the module is read as text.
test('main.js gives the signals a turn-marker reader built from claudeCtxDir and CTX_ID_RE, inside a function so nothing is read while main.js loads', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const from = src.indexOf('createSessionSignals({');
  assert.ok(from > 0, 'main.js makes the signals');
  const call = src.slice(from, src.indexOf('});', from));
  assert.match(call, /readTurnMarker: \(id\) => readTurnMarkerFile\(claudeCtxDir\(\), id, \{ idRe: CTX_ID_RE \}\)/);
  assert.equal(src.split('readTurnMarkerFile(').length - 1, 1);                       // one call, the one above
  assert.ok(src.indexOf("ipcMain.handle('read-ctx-state'") > 0);                      // the handler is still there
});

// --- The screen-read fallback ---

test('noteScreen: a question sets needs you, an empty or a draft box clears it, unknown changes nothing', () => {
  const h = rig();
  h.s.noteScreen('a', 'question');
  assert.equal(h.s.entry('a').needsYou, true);
  assert.equal(h.changes.length, 1);
  h.s.noteScreen('a', 'question');
  h.s.noteScreen('a', 'unknown');
  h.s.noteScreen('a', undefined);
  assert.equal(h.s.entry('a').needsYou, true);
  assert.equal(h.changes.length, 1, 'only a change is reported');
  h.s.noteScreen('a', 'empty');
  assert.equal(h.s.entry('a').needsYou, false);
  h.s.noteNeedsYou(h.rec, 'a');
  h.s.noteScreen('a', 'draft');
  assert.equal(h.s.entry('a').needsYou, false);
});

test('noteScreen: a busy, ended, plain or unknown session is ignored', () => {
  const h = rig();
  h.s.noteBusy(h.rec, 'a', true);
  h.s.noteScreen('a', 'question');
  assert.equal(h.s.entry('a').needsYou, false);
  h.map.set('t', { isPlainTerminal: true });
  h.map.set('x', { exited: true });
  h.s.noteNeedsYou(h.map.get('x'), 'x', 'too late');
  h.s.noteScreen('t', 'question');
  h.s.noteScreen('x', 'question');
  h.s.noteScreen('nobody', 'question');
  assert.equal(h.s.entry('t').needsYou, false);
  assert.equal(h.s.entry('x').needsYou, false);
  assert.equal(h.s.entry('nobody'), null);
});

test('answered No: the screen goes back to empty with no busy edge, and needs you clears', () => {
  const h = rig();
  h.s.noteBusy(h.rec, 'a', true);
  h.s.noteNeedsYou(h.rec, 'a');
  h.s.noteBusy(h.rec, 'a', false);
  h.s.noteScreen('a', 'empty');
  assert.equal(h.s.entry('a').needsYou, false);
});

test('main.js answers report-prompt-screen only for the window that owns the session', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const handler = main.slice(main.indexOf("ipcMain.handle('report-prompt-screen'"), main.indexOf('// --- IPC: get-active-sessions ---'));
  assert.match(handler, /registry\.ownerId\(sessionId\) != null && !registry\.isOwner\(sessionId, registry\.windowIdOf\(event\)\)/);
  assert.match(handler, /sessionSignals\.noteScreen\(sessionId, state\)/);
});

test('a session that calls the user has its name and folder along, and no other is asked for them', () => {
  const asked = [];
  const h = rig({ nameOf: (id) => { asked.push(id); return 'Mend the pier'; } });
  h.rec.projectPath = '/work/harbor';
  const title = { name: 'Mend the pier', projectPath: '/work/harbor' };
  h.s.noteBusy(h.rec, 'a', true);
  assert.equal('title' in h.s.entry('a'), false);
  assert.deepEqual(asked, []);
  h.s.noteNeedsYou(h.rec, 'a');
  assert.deepEqual(h.s.entry('a').title, title);
  h.map.delete('a');
  crash(h, ['a']);
  assert.deepEqual(h.s.snapshot().a.title, title);
});

test('sessions end after the database is closed when the app quits: they have no name then, and are told all the same', () => {
  const h = rig({ nameOf: () => { throw new TypeError('The database connection is not open'); } });
  h.s.noteNeedsYou(h.rec, 'a');
  assert.equal(h.s.entry('a').title.name, '');
  h.map.delete('a');
  h.changes.length = 0;
  crash(h, ['a']);
  assert.deepEqual(h.s.snapshot().a.title, { name: '', projectPath: null });
  assert.equal(h.changes.length, 1);
});

test('text that was not sent: told once, gone when it works or was seen, and never of one that works', () => {
  const h = rig();
  h.s.noteUnsent('a', true);
  h.s.noteUnsent('a', true);
  assert.equal(h.s.entry('a').unsent, true);
  assert.equal(h.changes.length, 1);
  h.s.noteUnsent('a', false);
  assert.equal('unsent' in h.s.entry('a'), false);
  h.s.noteUnsent('a', true);
  h.s.noteBusy(h.rec, 'a', true);
  h.s.noteUnsent('a', true);
  h.s.noteBusy(h.rec, 'a', false);
  assert.equal('unsent' in h.s.entry('a'), false);
  assert.doesNotThrow(() => h.s.noteUnsent('gone', true));
});

test('what was typed while it works is kept when its page goes: the next page knows of no keys', () => {
  const h = rig();
  h.s.noteBusy(h.rec, 'a', true);
  h.s.noteUnsent('a', true, true);
  h.s.noteBusy(h.rec, 'a', false);
  assert.equal(h.s.entry('a').unsent, true, 'it still stands there when the turn has ended');
  h.s.noteBusy(h.rec, 'a', true);
  assert.equal('unsent' in h.s.entry('a'), false, 'and was sent now');
});

test('main.js takes that only from the window that has the session', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /ipcMain\.handle\('report-unsent-text', \(event, sessionId, unsent, isLeft\) => \{\n\s+if \(!registry\.isOwner\(sessionId, registry\.windowIdOf\(event\)\)\)/);
});
