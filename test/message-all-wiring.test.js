'use strict';
// "Message all sessions" where main.js and preload.js connect it: what the queue
// (message-all.js) is built on, and the calls of the windows. The queue itself is
// tested in test/message-all.test.js, the keys and the exits in main-pty-wiring.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load, peek } = require('../test-support/source-cut');

const CHANNELS = ['message-all-create', 'message-all-go-on', 'message-all-cancel', 'message-all-list', 'message-all-offer', 'message-all-enter', 'message-all-done', 'message-all-wait'];

/** The handlers of main.js, over a queue that only notes its calls. */
function handlers() {
  const calls = [];
  const timers = [];
  const handled = new Map();
  const messageAll = Object.fromEntries(['create', 'goOn', 'cancel', 'snapshot', 'offer', 'enter', 'done']
    .map((name) => [name, (...args) => { calls.push([name, ...args]); return `${name} answered`; }]));
  load(cut('main.js', '// --- IPC: message all sessions ---', '// --- IPC: session signals ---'), {
    file: 'main.js',
    globals: {
      messageAll, ipcMain: { handle: (channel, fn) => handled.set(channel, fn) }, registry: { windowIdOf: () => 7 },
      setTimeout: (fn, ms) => { timers.push(ms); fn(); },
    },
  });
  return { calls, timers, handled, call: (channel, ...args) => handled.get(channel)({}, ...args) };
}

test("each call of a window reaches the queue, with the sender's window where it matters", () => {
  const h = handlers();
  assert.deepEqual([...h.handled.keys()].sort(), [...CHANNELS].sort());
  assert.equal(h.call('message-all-create', 'carry on', ['a']), 'create answered');
  h.call('message-all-go-on', 'carry on', ['a']);
  h.call('message-all-cancel', 1, null);
  h.call('message-all-list');
  assert.equal(h.call('message-all-offer', 'a', 'empty', 5), 'offer answered');
  assert.equal(h.call('message-all-enter', 2, 6), 'enter answered');
  h.call('message-all-done', 2, 'sent', 'Set model to Opus');
  assert.deepEqual(h.calls, [['create', 'carry on', ['a']], ['goOn', 'carry on', ['a']], ['cancel', 1, null], ['snapshot'],
    ['offer', 7, 'a', 'empty', 5], ['enter', 7, 2, 6], ['done', 7, 2, 'sent', 'Set model to Opus']]);
});

test('the wait is bounded', async () => {
  const h = handlers();
  for (const ms of [500, 99999, -1, 'x', undefined]) await h.call('message-all-wait', ms);
  assert.deepEqual(h.timers, [500, 15000, 0, 0, 0]);
});

/** The queue as main.js builds it, over one session, "old" once and "new" now. */
function queue(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const session = { _titleBusy: true, sig: { needsYou: false }, outputMark: 5 };
  const calls = [];
  const guard = { state: 'none' };
  const link = {};
  const note = (name, answer) => (...args) => { calls.push([name, ...args.filter((arg) => arg !== session)]); return answer; };
  const messageAll = peek(load(cut('main.js', '// "Message all sessions" (message-all.js).', '// The model and the effort of a session, shown and changed'), {
    file: 'main.js',
    globals: {
      log: { info() {} },
      resolveLiveSession: (id) => ({ id: 'new', session: id === 'gone' ? null : session }),
      sessionTransitions: { keyOf: () => 'new' }, registry: { ownerId: () => 3, broadcast: note('broadcast') },
      ptyGuard: { stopState: (asked) => (asked === session ? guard.state : 'none'), write: note('write', true) },
      typingTurns: require('../typing-turns').ALONE, sessionSignals: { noteInput: note('noteInput') }, scheduleRuns: { typed: note('run typed') },
      noteLinkTry: note('link'), onLostChange: (listener) => { link.lostChanged = listener; },
    },
    modules: { './message-all': null, './link-again': null },
  }), 'messageAll');
  return { session, calls, guard, link, messageAll };
}

test('the queue finds a session under an earlier id, types through the gate, and its Enter counts as one of the user', (t) => {
  const { session, calls, messageAll } = queue(t);
  assert.equal(messageAll.create('carry on', ['gone']).ok, false);
  assert.equal(messageAll.create('carry on', ['old']).ok, true);
  const [, channel, list, look] = calls.pop();
  assert.deepEqual([channel, list[0].copies[0].sessionId, look], ['message-all-changed', 'new', true]);
  const { copyId } = messageAll.offer(3, 'new', 'empty', 5);
  assert.ok(session._typedAt > 0, 'an answer from "Needs you" looks again first');
  assert.equal(messageAll.enter(3, copyId, 5), 'entered');
  assert.deepEqual(calls.filter(([name]) => name !== 'broadcast'),
    [['write', '\x1b[200~carry on\x1b[201~'], ['write', '\r'], ['noteInput', 'new', '\r'], ['run typed', '\r']]);
});

test('"Connect again": the bridge hears of a try and of one that brought nothing, and a connection takes a line back that waits', (t) => {
  const { session, calls, link, messageAll } = queue(t);
  session._cli = { status: 'idle', at: 0 };
  const tries = () => calls.filter(([name]) => name === 'link').map(([, ...args]) => args);
  messageAll.choose({ what: 'ide', value: 'connect' }, ['old']);
  const { copyId, text } = messageAll.offer(3, 'new', 'empty', 5);
  assert.equal(text, '/mcp reconnect ide');
  messageAll.enter(3, copyId, 5);
  messageAll.done(3, copyId, 'unclear');
  assert.deepEqual(tries(), [['new', true]]);
  t.mock.timers.tick(5000);
  assert.deepEqual(tries(), [['new', true], ['new', 'failed']]);
  messageAll.choose({ what: 'ide', value: 'connect' }, ['old']);
  link.lostChanged('new', false);
  assert.equal(messageAll.snapshot().at(-1).copies[0].state, 'canceled');
});

test('a session that is being stopped gets neither the text nor the Enter', (t) => {
  const { calls, guard, messageAll } = queue(t);
  const written = () => calls.filter(([name]) => name === 'write').length;
  messageAll.create('carry on', ['new']);
  guard.state = 'stopping';
  assert.deepEqual(messageAll.offer(3, 'new', 'empty', 5), { typed: false, reason: 'stopping' });
  assert.equal(written(), 0);
  guard.state = 'none';
  const { copyId } = messageAll.offer(3, 'new', 'empty', 5);
  guard.state = 'stopping';
  assert.equal(messageAll.enter(3, copyId, 5), 'stop');
  assert.equal(written(), 1);
});

test('an answer from "Needs you" is a key of the user for the queue too', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const [, writes] = /createSessionAnswer\(\{[^]*?\n {2}write\(session, data\) \{([^]*?)\n {2}\},/.exec(source);
  assert.match(writes, /messageAll\.typed\(session, data\);/);
});

test('preload passes every call on', () => {
  const calls = [];
  let api = null;
  const ipcRenderer = {
    invoke: (...args) => { calls.push(args); return Promise.resolve(); },
    send() {}, on: (channel, fn) => { if (channel === 'message-all-changed') calls.push([channel, fn]); }, sendSync: () => null,
  };
  load(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), {
    file: 'preload.js',
    globals: { process, window: { addEventListener() {} } },
    modules: { electron: { ipcRenderer, contextBridge: { exposeInMainWorld: (name, value) => { if (name === 'api') api = value; } }, webUtils: {}, webFrame: {} } },
  });
  api.messageAllCreate('carry on', ['a']);
  api.messageAllCancel(1, null);
  api.messageAllList();
  api.messageAllOffer('a', 'empty', 5);
  api.messageAllEnter(2, 6);
  api.messageAllDone(2, 'sent', 'Set model to Opus');
  api.messageAllWait(500);
  assert.deepEqual(calls, [['message-all-create', 'carry on', ['a']], ['message-all-cancel', 1, null], ['message-all-list'],
    ['message-all-offer', 'a', 'empty', 5], ['message-all-enter', 2, 6], ['message-all-done', 2, 'sent', 'Set model to Opus'], ['message-all-wait', 500]]);
  const got = [];
  api.onMessageAllChanged((...args) => got.push(args));
  calls.at(-1)[1]({}, ['list'], true);
  assert.deepEqual(got, [[['list'], true]]);
});
