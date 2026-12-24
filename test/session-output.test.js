'use strict';
// session-output.js: the output of the sessions that are not the active one goes to its page in
// bundles, in order, and nothing overtakes it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionOutput, HOLD_MS, HOLD_MAX, HURRY_MS } = require('../session-output');

function boot(active = 'a') {
  const sent = [], timers = [];
  const at = { sent, timers, active, time: 1000 };
  at.out = createSessionOutput({
    send: (...args) => sent.push(args), isActive: (id) => id === at.active,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: (n) => { timers[n - 1] = null; }, now: () => at.time,
  });
  at.tick = () => { for (const timer of timers.splice(0)) timer?.fn(); };
  at.session = () => ({ rendererAttached: true });
  return at;
}

test('the active session is sent each piece at once, the others one bundle with the number of its last piece', () => {
  const at = boot();
  const [a, b, c] = [at.session(), at.session(), at.session()];
  at.out.printed(b, 'b', 'one ', 1);
  at.out.printed(a, 'a', 'key', 1);
  at.out.printed(b, 'b', 'two', 2);
  at.out.printed(c, 'c', 'tide', 7);
  assert.deepEqual(at.sent, [['a', 'key', 1]]);
  assert.deepEqual(at.timers.map((timer) => timer.ms), [HOLD_MS], 'one timer for all of them');
  at.tick();
  assert.deepEqual(at.sent.slice(1), [['b', 'one two', 2], ['c', 'tide', 7]]);
  at.tick();
  assert.equal(at.sent.length, 3);
});

test('what a session printed before it became the active one comes before its next piece', () => {
  const at = boot();
  const b = at.session();
  at.out.printed(b, 'b', 'one ', 1);
  at.active = 'b';
  at.out.printed(b, 'b', 'two', 2);
  assert.deepEqual(at.sent, [['b', 'one two', 2]]);
});

test('a question to the terminal does not wait, nor does a lot of text', () => {
  for (const data of ['\x1b[6n', '\x1b[c', '\x1b]52;c;aGk=\x07', '\x1b]11;?\x07', 'x'.repeat(HOLD_MAX)]) {
    const at = boot();
    at.out.printed(at.session(), 'b', data, 1);
    assert.equal(at.sent.length, 1, JSON.stringify(data.slice(0, 12)));
  }
});

test('before terminals get another size all goes out, and nothing is held until they have it', () => {
  const at = boot();
  const b = at.session();
  at.out.printed(b, 'b', 'for the old size ', 1);
  at.out.hurry();
  assert.deepEqual(at.sent, [['b', 'for the old size ', 1]]);
  at.time += HURRY_MS - 1;
  at.out.printed(b, 'b', 'this too', 2);
  assert.deepEqual(at.sent.slice(1), [['b', 'this too', 2]]);
  at.time += 1;
  at.out.printed(b, 'b', 'held', 3);
  assert.equal(at.sent.length, 2);
});

test('nothing goes to a window the session has left, and nothing twice to the one that opened it anew', () => {
  const at = boot();
  const b = at.session();
  at.out.printed(b, 'b', 'lost? ', 1);
  b.rendererAttached = false; // session-handover.js has it for the next window
  at.out.printed(b, 'b', 'no', 2);
  at.tick();
  assert.deepEqual(at.sent, []);
  b.rendererAttached = true;
  at.out.printed(b, 'b', 'before', 3);
  at.out.drop(b);
  at.out.printed(b, 'b', 'after', 4);
  at.out.flushAll();
  assert.deepEqual(at.sent, [['b', 'after', 4]]);
});

test('the registry lets held output out before any other message, before another owner and before another id', () => {
  const Module = require('node:module');
  const { _load } = Module;
  const windows = new Map();
  Module._load = (name, ...rest) => (name === 'electron' ? { BrowserWindow: { fromId: (id) => windows.get(id) || null, getAllWindows: () => [...windows.values()], fromWebContents: () => null } } : _load(name, ...rest));
  let registry;
  try { delete require.cache[require.resolve('../window-registry')]; registry = require('../window-registry'); } finally { Module._load = _load; }
  const got = [];
  windows.set(1, { id: 1, isDestroyed: () => false, webContents: { send: (...args) => got.push(args.slice(0, 3)) } });
  registry.register(windows.get(1));
  registry.setOwner('b', 1);
  const out = createSessionOutput({ send: (id, data, mark) => registry.sendToOwner(id, 'terminal-data', id, data, mark), isActive: () => false, setTimer: () => 1, clearTimer() {} });
  registry.onBeforeSend(out.flushAll);
  const session = { rendererAttached: true };
  const after = (act) => { got.length = 0; out.printed(session, 'b', 'text', 1); act(); return got.map(([channel, id]) => `${channel} ${id}`); };
  assert.deepEqual(after(() => registry.sendToOwner('b', 'cli-busy-state', 'b')), ['terminal-data b', 'cli-busy-state b']);
  assert.deepEqual(after(() => registry.broadcast('process-exited', 'b')), ['terminal-data b', 'process-exited b']);
  assert.deepEqual(after(() => registry.sendToOwner('b', 'terminal-data', 'other')), ['terminal-data other'], 'the output of one does not hurry that of the others');
  assert.deepEqual(after(() => registry.setOwner('b', 2)).at(-1), 'terminal-data b');
  registry.setOwner('b', 1);
  assert.deepEqual(after(() => registry.rekeyOwner('b', 'new')), ['terminal-data b'], 'the page knows it by that id still');
});
