'use strict';
// "Only this turn": when main sends the Esc, and when it does not (stop-turn.js).
// The question in front of it: stop-turn.test.js. In the real app: scripts/smoke/stop-and-remove.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStopTurn, AGAIN_MS } = require('../stop-turn');
const { createTypingTurns } = require('../typing-turns');

function setUp({ session = {}, signals = {}, owner = 1, status = 'busy' } = {}) {
  const record = { ...session };
  const state = { signals: { live: true, busy: true, busySinceMs: 5, needsYou: false, ...signals }, owner, record, typed: [], now: 1000, status: async () => status };
  let handler;
  const turns = createTypingTurns({ setTimer: (fn, ms) => setTimeout(fn, ms).unref() }); // the rest after an Esc holds up no end of this file
  createStopTurn({
    ipcMain: { handle: (_name, fn) => { handler = fn; } }, log: { info() {} }, turns, now: () => state.now,
    registry: { ownerId: () => state.owner, windowIdOf: (event) => event.window },
    findSession: (id) => ({ id, session: state.record }), signalsOf: () => state.signals, statusNow: () => state.status(),
    type: (id, _session, data) => { state.typed.push([id, data]); return state.takes !== false; },
  });
  return Object.assign(state, { turns, ask: (window = 1, id = 'a', sinceMs) => handler({ window }, id, sinceMs) });
}

test('a turn that runs gets one Esc, and a second press gets none until it had time to end', async () => {
  const one = setUp();
  assert.deepEqual(await one.ask(), { ok: true });
  assert.deepEqual(await one.ask(), { ok: false, why: 'again' });
  assert.deepEqual(one.typed, [['a', '\x1b']]);
  one.now += AGAIN_MS;
  assert.deepEqual(await one.ask(), { ok: true }, 'it still works: the user may try again');
  one.signals.busySinceMs = 9;
  assert.deepEqual(await one.ask(), { ok: true }, 'a new turn');
});

test('two presses at the same time send one Esc', async () => {
  const one = setUp();
  const answers = await Promise.all([one.ask(), one.ask()]);
  assert.deepEqual(answers.map((answer) => answer.why), [undefined, 'again']);
  assert.equal(one.typed.length, 1);
});

test('nothing is typed into what is no Claude session at work in this window, and the answer says why', async () => {
  const cases = [
    ['terminal', { session: { isPlainTerminal: true } }], ['ended', { session: { exited: true } }], ['ended', { session: { stopRequested: true } }],
    ['elsewhere', { owner: 2 }], ['elsewhere', { owner: null }], ['asks', { signals: { needsYou: true } }], ['over', { signals: { busy: false } }],
    // The window and main have not heard of it yet, and its own file says so.
    ['asks', { status: 'waiting' }], ['over', { status: 'idle' }],
  ];
  for (const [why, options] of cases) {
    const one = setUp(options);
    assert.deepEqual(await one.ask(), { ok: false, why }, JSON.stringify(options));
    assert.deepEqual(one.typed, []);
  }
  const gone = setUp();
  gone.record = null;
  assert.deepEqual(await gone.ask(), { ok: false, why: 'ended' });
  assert.deepEqual(await gone.ask(1, { id: 'a' }), { ok: false, why: 'ended' });
});

test('what changes while the file is read counts', async () => {
  for (const [why, change] of [['elsewhere', (one) => { one.owner = 2; }], ['asks', (one) => { one.signals.needsYou = true; }], ['ended', (one) => { one.record = {}; }]]) {
    const one = setUp();
    one.status = async () => { change(one); return 'busy'; };
    assert.deepEqual(await one.ask(), { ok: false, why });
    assert.deepEqual(one.typed, []);
  }
});

test('without a status file the last known state counts, and nothing goes in between what the app types', async () => {
  assert.deepEqual(await setUp({ status: null }).ask(), { ok: true });
  const one = setUp();
  one.turns.take(one.record, 'next messages');
  const answer = one.ask();
  await new Promise(setImmediate);
  assert.deepEqual(one.typed, []);
  one.turns.give(one.record, 'next messages');
  assert.deepEqual(await answer, { ok: true });
  const refused = setUp();
  refused.takes = false;
  assert.deepEqual(await refused.ask(), { ok: false, why: 'typing' });
});

test('a window that names the turn stops no other one, also when the next began while the file was read', async () => {
  const one = setUp();
  assert.deepEqual(await one.ask(1, 'a', 4), { ok: false, why: 'over' });
  one.status = async () => { one.signals.busySinceMs = 9; return 'busy'; };
  assert.deepEqual(await one.ask(1, 'a', 5), { ok: false, why: 'over' });
  assert.deepEqual(one.typed, []);
  assert.deepEqual(await one.ask(1, 'a', 9), { ok: true });
});
