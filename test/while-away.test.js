'use strict';
// "Since you were away", main's half (while-away.js): what counts as news, and who is told of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWhileAway, WORKING_MS } = require('../while-away');
const { createSessionSignals } = require('../session-signals');

const MIN = 60 * 1000;

/** The real signals over invented sessions, as main.js wires them. */
function setUp() {
  const h = { now: 1_000_000_000, sent: [], waiting: [], read: [], agents: {}, aside: new Set() };
  const sessions = new Map();
  let away;
  const signals = createSessionSignals({
    workOf: (id) => (h.agents[id] ? { agents: h.agents[id], more: 0, list: [] } : null),
    activeSessions: sessions, stopStateOf: () => null, faults: () => [], now: () => h.now, setTimer: () => 0, clearTimer() {},
    onChange: (id, entry) => away.changed(id, entry),
  });
  const findSession = (id) => {
    if (sessions.has(id)) return { id, session: sessions.get(id) };
    for (const [key, session] of sessions) if (session.priorIds?.includes(id)) return { id: key, session };
    return { id, session: null };
  };
  away = createWhileAway({
    activeSessions: sessions, findSession, waitingIds: () => h.waiting, isAside: (id) => h.aside.has(id), now: () => h.now,
    registry: { ownerId: () => 1, windowIdOf: (event) => event.window, sendTo: (...args) => h.sent.push(args), broadcast: (...args) => h.sent.push(['all', ...args]) },
    readAway: async (...args) => { h.read.push(args); return null; }, readAnswer: async (...args) => ({ text: args.join() }),
  });
  return Object.assign(h, {
    away, sessions, signals,
    begin(id, more) { sessions.set(id, { projectPath: '/p', _openedAt: h.now, ...more }); signals.noteSpawn(id); },
    busy: (id, on) => signals.noteBusy(sessions.get(id), id, on),
    turn(id, ms) { h.busy(id, true); h.now += ms; h.busy(id, false); },
    asks: (id) => signals.noteNeedsYou(sessions.get(id), id),
    /** In the order of main.js onExit. */
    exit(id, end) {
      const session = sessions.get(id);
      session.exited = true;
      sessions.delete(id);
      signals.noteExit(session, [id], { exitCode: 0, stopRequested: !!session.stopRequested, ...end });
    },
    states: () => Object.fromEntries(away.rows().map((row) => [row.sessionId, row.state])),
  });
}

test('a turn that ended with an error of the service has failed, and is not said to be done', () => {
  const h = setUp();
  h.begin('a');
  h.turn('a', 5000);
  assert.deepEqual(h.states(), { a: 'done' });
  h.signals.noteFailed(h.sessions.get('a'), 'a', 'API Error: 529 Overloaded');
  assert.deepEqual(h.states(), { a: 'failed' });
  assert.equal(h.signals.entry('a').failed, 'API Error: 529 Overloaded');
  h.turn('a', 5000); // it was told to go on
  assert.deepEqual(h.states(), { a: 'done' });
  assert.equal('failed' in h.signals.entry('a'), false);
});

test('each session says how it stands, and one that did nothing is not there', () => {
  const h = setUp();
  for (const id of ['idle', 'done', 'asks', 'works', 'died', 'ended', 'stopped']) h.begin(id);
  h.turn('done', 5 * MIN);
  h.turn('asks', MIN);
  h.asks('asks');
  h.busy('works', true);
  h.exit('died', { exitCode: 3 });
  h.exit('ended', {});
  h.sessions.get('stopped').stopRequested = true;
  h.exit('stopped', { exitCode: 1 });
  h.now += WORKING_MS;
  assert.deepEqual(h.states(), { done: 'done', asks: 'waits', works: 'works', died: 'failed', ended: 'ended' });
  const rows = Object.fromEntries(h.away.rows().map((row) => [row.sessionId, row]));
  assert.equal(rows.done.workedMs, 5 * MIN);
  assert.equal(rows.died.exit.code, 3);
});

test('a plain terminal is no session', () => {
  const h = setUp();
  h.begin('t', { isPlainTerminal: true });
  h.signals.changed('t');
  h.exit('t', { exitCode: 1 });
  assert.deepEqual(h.states(), {});
});

test('what the user has looked at is no news, what comes after is', () => {
  const h = setUp();
  h.begin('a');
  h.turn('a', MIN);
  h.away.seen(['a'], h.now - 1);
  assert.deepEqual(h.states(), { a: 'done' }, 'looked at before the end');
  h.away.seen(['a'], h.now);
  assert.deepEqual(h.states(), {});
  h.now += MIN;
  h.turn('a', 2 * MIN);
  const [row] = h.away.rows();
  assert.equal(row.state, 'done');
  assert.equal(row.workedMs, 2 * MIN, 'the turn that was seen does not count');
  h.exit('a', { exitCode: 1 });
  h.away.seen(['a'], h.now);
  assert.deepEqual(h.states(), {});
});

test('what it did is read from the last look on, or from its start in the app', () => {
  const h = setUp();
  const opened = h.now;
  h.begin('a');
  h.begin('b');
  h.turn('a', MIN);
  h.exit('b', { exitCode: 1 });
  assert.deepEqual(h.away.rows().map((row) => row.since), [opened, opened]);
  h.away.seen(['a'], opened + 5);
  assert.equal(h.away.rows()[0].since, opened + 5);
});

test('a page with another clock cannot mark what is still to come', () => {
  const h = setUp();
  h.begin('a');
  h.away.seen(['a'], h.now + 60 * MIN);
  h.now += MIN;
  h.turn('a', MIN);
  assert.deepEqual(h.states(), { a: 'done' });
});

test('a question that was seen and not answered is left to the count in the status bar', () => {
  const h = setUp();
  h.begin('a');
  h.turn('a', MIN);
  h.asks('a');
  h.away.seen(['a'], h.now);
  h.now += MIN;
  assert.deepEqual(h.states(), {});
});

test('a question that only a notification told of counts too', () => {
  const h = setUp();
  h.begin('a');
  h.signals.changed('a');
  Object.assign(h.sessions.get('a'), { _waiting: true, _waitingSince: h.now + 5 });
  h.waiting = ['a'];
  assert.equal(h.away.rows()[0].state, 'waits');
  assert.equal(h.away.rows()[0].at, h.now + 5);
});

test('a session whose agents go on after its turn still works, and is done when they are', () => {
  const h = setUp();
  h.begin('a');
  h.agents.a = 2;
  h.turn('a', 2 * MIN);
  h.now += 3 * MIN;
  assert.deepEqual([h.states(), h.away.back(1)], [{ a: 'works' }, []]);
  delete h.agents.a;
  h.signals.noteWork('a');
  assert.deepEqual(h.away.rows().map(({ state, at, workedMs }) => [state, at, workedMs]), [['done', h.now, 5 * MIN]]);
});

test('one that is set aside is no news, whatever it does, unless it failed; taken back it is', () => {
  const h = setUp();
  for (const id of ['asks', 'done', 'ended', 'died']) { h.begin(id); h.turn(id, MIN); h.aside.add(id); }
  h.asks('asks');
  h.waiting = ['asks'];
  h.exit('ended', {});
  h.exit('died', { exitCode: 3 });
  assert.deepEqual(h.states(), { died: 'failed' });
  h.aside.clear();
  assert.deepEqual(h.states(), { asks: 'waits', done: 'done', ended: 'ended', died: 'failed' });
});

test('the time of a wait is not time at work', () => {
  const h = setUp();
  const turn = { promptAtMs: h.now, stopAtMs: h.now - 1, readAtMs: h.now, id: 'a' };
  h.begin('a');
  h.sessions.get('a').sig = { busy: false, busySinceMs: null, needsYou: false, turn, lastReadAtMs: Infinity, enterTimer: null };
  h.turn('a', 2 * MIN);
  h.asks('a');
  h.now += 30 * MIN;
  h.sessions.get('a').sig.turn = turn;
  h.turn('a', 3 * MIN); // the hook still says that the turn began at the prompt
  assert.equal(h.away.rows()[0].workedMs, 5 * MIN);
});

test('a session that gets a new id keeps its marks, also when it ends', () => {
  const h = setUp();
  h.begin('old');
  h.turn('old', MIN);
  const session = h.sessions.get('old');
  h.sessions.delete('old');
  Object.assign(session, { priorIds: ['old'], realSessionId: 'new' });
  h.sessions.set('new', session);
  assert.deepEqual(h.states(), { new: 'done' });
  h.away.seen(['old'], h.now);
  assert.deepEqual(h.states(), {}, 'a page can still know it by the old id');
  h.now += MIN;
  h.exit('new', { exitCode: 2 });
  assert.deepEqual(h.states(), { new: 'failed' });
  h.begin('new');
  assert.deepEqual(h.states(), {}, 'it runs again');
});

test('two windows do not tell the same thing twice, and only what is new later', () => {
  const h = setUp();
  h.begin('a');
  h.begin('b');
  h.busy('b', true);
  h.turn('a', 20 * MIN);
  assert.deepEqual(h.away.back(1), [{ sessionId: 'a', state: 'done' }], 'one that still works is not worth a line');
  assert.deepEqual(h.away.back(2), []);
  h.now += MIN;
  h.busy('b', false);
  assert.deepEqual(h.away.back(2), [{ sessionId: 'b', state: 'done' }]);
  assert.deepEqual(h.states(), { a: 'done', b: 'done' }, 'the panel has both still');
});

test('the line goes when its sessions were looked at, and when a panel opens in any window', () => {
  const h = setUp();
  h.begin('a');
  h.begin('b');
  h.turn('a', MIN);
  h.turn('b', MIN);
  h.away.back(1);
  h.away.seen(['a'], h.now);
  assert.deepEqual(h.sent, []);
  h.away.seen(['b'], h.now);
  assert.deepEqual(h.sent, [[1, 'away-note-over']]);
  h.now += MIN;
  h.turn('b', MIN);
  h.away.back(2);
  assert.equal(h.away.list().length, 1);
  assert.deepEqual(h.sent.at(-1), [2, 'away-note-over']);
  assert.deepEqual(h.away.back(1), [], 'read in the panel');
});

test('all marked as seen is told to every window; what came in after the list was made stays', () => {
  const h = setUp();
  h.begin('a');
  h.begin('b');
  h.turn('a', MIN);
  const listed = h.now;
  h.now += 1000;
  h.turn('b', MIN);
  h.away.mark(['a', 'b'], listed);
  assert.deepEqual(h.states(), { b: 'done' });
  assert.deepEqual(h.sent, [['all', 'away-marked', ['a', 'b']]]);
});

test('odd words from a page do nothing', async () => {
  const h = setUp();
  const handlers = {};
  h.away.registerIpc({ on: (name, fn) => { handlers[name] = fn; }, handle: (name, fn) => { handlers[name] = fn; } });
  h.begin('a');
  h.turn('a', MIN);
  handlers['away-seen']({}, null, h.now);
  handlers['away-seen']({}, ['a', 7, null], 'x');
  handlers['away-mark']({}, 'a', NaN);
  assert.equal(await handlers['away-read']({}, { a: 1 }, 5), null);
  assert.equal(await handlers['away-answer']({}, { a: 1 }, 5), null);
  assert.deepEqual(await handlers['away-answer']({}, 'a', 'x'), { text: 'a,0' });
  assert.deepEqual(h.read, []);
  assert.deepEqual(h.states(), { a: 'done' });
});

test('a session that ended while its window was down is named in the line about that, and in no second one', () => {
  const h = setUp();
  h.begin('a');
  h.begin('b');
  h.turn('b', MIN);
  h.exit('a', { exitCode: 4 });
  h.away.told(['a', 'unknown']);
  assert.deepEqual(h.away.back(1), [{ sessionId: 'b', state: 'done' }]);
  assert.equal(h.states().a, 'failed', 'it is in the list all the same');
  h.now += MIN;
  h.exit('b', { exitCode: 1 });
  assert.deepEqual(h.away.back(1), [{ sessionId: 'b', state: 'failed' }], 'a page asks for that line as soon as it has the keyboard');
  h.sent.length = 0;
  h.away.told(['b']);
  assert.deepEqual(h.sent, [[1, 'away-note-over']]);
});

test('one that ended while the app was closed did so then: its time, and how long it worked', () => {
  const h = setUp();
  h.begin('a');
  h.busy('a', true);
  const began = h.now;
  h.now += 8 * 60 * MIN;
  h.sessions.get('a').endedAtMs = began + 5 * MIN; // kept-return.js
  h.exit('a', { exitCode: 3 });
  const [row] = h.away.rows();
  assert.deepEqual([row.state, row.at, row.workedMs, row.exit.atMs], ['failed', began + 5 * MIN, 5 * MIN, began + 5 * MIN]);
});
