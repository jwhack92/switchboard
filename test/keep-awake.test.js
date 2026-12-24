'use strict';
// keep-awake.js: when the system is asked not to sleep, and that it never stays so.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createKeepAwake, LINGER_MS } = require('../keep-awake');

const resting = { live: true, isTerminal: false, busy: false, busySinceMs: null, needsYou: false, turn: null, workflows: null };
const working = { ...resting, busy: true, busySinceMs: 1 };

function boot(stored = { keepAwake: true }) {
  const h = { signals: {}, stored, held: new Set(), starts: [], told: [], timers: new Map(), reads: 0, events: {}, handlers: {} };
  let ids = 0;
  h.awake = createKeepAwake({
    electron: {
      app: { on: (name, run) => { h.events[name] = run; } },
      ipcMain: { handle: (name, run) => { h.handlers[name] = run; } },
      powerSaveBlocker: { start: (type) => { h.starts.push(type); h.held.add(++ids); return ids; }, stop: (id) => { assert.ok(h.held.delete(id), 'stopped once'); } },
    },
    registry: { broadcast: (...args) => h.told.push(args) },
    signals: () => h.signals,
    settings: () => { h.reads++; return h.stored; },
    log: { info() {}, warn() {} },
    setTimer: (run, ms) => { h.timers.set(++ids, { run, ms }); return ids; },
    clearTimer: (id) => h.timers.delete(id),
  });
  h.now = (signals) => { h.signals = signals; h.awake.changed(); };
  h.pass = () => { for (const [id, { run }] of [...h.timers]) { h.timers.delete(id); run(); } };
  return h;
}

test('off, nothing is held, whatever works', () => {
  const h = boot({});
  h.now({ a: working });
  assert.deepEqual([h.starts, h.timers.size, h.handlers['get-keep-awake']()], [[], 0, false]);
});

test('one hold for any number of sessions, and the screen may go dark', () => {
  const h = boot();
  h.now({ a: working });
  h.now({ a: working, b: working });
  assert.deepEqual(h.starts, ['prevent-app-suspension']);
  assert.deepEqual(h.told, [['keep-awake', true]]);
  h.now({ a: resting, b: working });
  assert.equal(h.timers.size, 0, 'one still works');
  assert.equal(h.reads, 1, 'the settings are not read at each change');
});

test('it ends a minute after the last one stopped or asks, counted from then', () => {
  for (const after of [{ a: resting }, { a: { ...working, needsYou: true } }, { a: { ...working, live: false } }, {}]) {
    const h = boot();
    h.now({ a: working });
    h.now(after);
    h.now(after);
    assert.deepEqual([...h.timers.values()].map(({ ms }) => ms), [LINGER_MS], JSON.stringify(after));
    assert.equal(h.held.size, 1);
    h.pass();
    assert.deepEqual([h.held.size, h.told.at(-1)], [0, ['keep-awake', false]]);
  }
});

test('a session that goes on within the minute keeps it', () => {
  const h = boot();
  h.now({ a: working });
  h.now({ a: resting });
  h.now({ a: working });
  h.pass();
  assert.deepEqual([h.held.size, h.starts.length], [1, 1]);
});

test('a plain terminal and a turn that has ended behind a busy title do not count, a workflow does', () => {
  const h = boot();
  h.now({ a: { ...working, isTerminal: true } });
  const ended = { ...working, turn: { promptAtMs: 1, stopAtMs: 5000, readAtMs: 9000 } };
  h.now({ a: ended });
  assert.equal(h.held.size, 0);
  h.now({ a: { ...ended, workflows: { count: 1 } } });
  assert.equal(h.held.size, 1);
});

test('one that is busy after its turn works on, though what it works on is not seen here', () => {
  assert.equal(require('../keep-awake').works({ ...resting, busy: true, busySinceMs: 1, turnOverMs: 5 }), true);
});

test('the setting counts at once, both ways', () => {
  const h = boot({ keepAwake: false });
  h.now({ a: working });
  h.stored = { keepAwake: true };
  h.awake.settingsSaved({ uiScale: 2 });
  assert.equal(h.held.size, 0);
  h.awake.settingsSaved({ keepAwake: true });
  assert.equal(h.held.size, 1);
  h.stored = {};
  h.awake.settingsSaved({ keepAwake: false });
  assert.deepEqual([h.held.size, h.timers.size], [0, 0]);
});

test('nothing is held after the quit, nor begun by what comes later', () => {
  const h = boot();
  h.now({ a: working });
  h.now({ a: resting });
  h.events['will-quit']();
  assert.deepEqual([h.held.size, h.timers.size], [0, 0]);
  h.now({ a: working });
  assert.equal(h.held.size, 0);
});

test('agents in the background are work, a shell there is none', () => {
  const h = boot();
  h.now({ a: { ...resting, work: { agents: 0, list: [{ kind: 'shell' }] } } });
  assert.equal(h.held.size, 0);
  h.now({ a: { ...resting, work: { agents: 1, list: [] } } });
  assert.equal(h.held.size, 1);
  h.now({ a: { ...resting, needsYou: true, work: { agents: 1, list: [] } } });
  assert.equal(h.timers.size, 0, 'they go on while the session asks something');
});
