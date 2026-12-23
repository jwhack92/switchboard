'use strict';
// What the helper that words the summaries (speech-ipc.js) does when it is
// stopped, answers in pieces, or answers with an error. No claude runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');

const tick = () => new Promise((r) => setImmediate(r));
const json = (o) => JSON.stringify(o) + '\n';
const says = (text) => json({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const DONE = json({ type: 'result', subtype: 'success' });

function boot() {
  const children = [];
  const killed = [];
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 1000 + children.length, stdout: new EventEmitter(), stderr: new EventEmitter(), written: [],
    });
    child.stdin = Object.assign(new EventEmitter(), { write: (d) => { child.written.push(d); } });
    child.out = (data) => child.stdout.emit('data', Buffer.from(data));
    children.push(child);
    process.nextTick(() => child.emit('spawn'));
    return child;
  };
  const stand = { '../spawn-off-main': { spawn }, electron: { ipcMain: { handle() {} } } };
  const file = require.resolve('../speech-ipc');
  const kept = Object.keys(stand).map((name) => [require.resolve(name), require.cache[require.resolve(name)]]);
  for (const [name, exports] of Object.entries(stand)) require.cache[require.resolve(name)] = { id: name, filename: name, loaded: true, exports };
  delete require.cache[file];
  const mod = require(file);
  for (const [key, was] of kept) { if (was) require.cache[key] = was; else delete require.cache[key]; }
  const unregistered = [];
  mod.init({
    log: { info() {}, warn() {}, error() {} }, cleanEnv: {}, PROJECTS_DIR: __dirname, getCachedFolder: () => null,
    driverStore: { isHalted: () => ({ halted: false }), appendEvent() {}, paths: () => ({ dir: 'none' }) },
    custody: { unregister: (pid) => unregistered.push(pid), killTree: (pid) => killed.push(pid), endChild: ({ pid }) => { killed.push(pid); unregistered.push(pid); } },
  });
  return { mod, children, killed, unregistered };
}

async function ask(h, text) {
  const answer = h.mod.summarize(text, 40);
  await tick();
  return { answer, child: h.children.at(-1) };
}

test('a stop answers the request that waits', async () => {
  const h = boot();
  const { answer, child } = await ask(h, 'text');
  h.mod.warm.stop('requested');
  child.emit('exit', null);
  assert.equal((await Promise.race([answer, tick().then(tick).then(() => ({ error: 'still waits' }))])).error, 'stopped');
  assert.equal(h.mod.warm.failures, 0, 'the user stopped it: not a failure');
});

test('letters cut in two by the pipe are put together again', async () => {
  const h = boot();
  const { answer, child } = await ask(h, 'text');
  const bytes = Buffer.from(says('Die Prüfung läuft – 完了') + DONE);
  for (const byte of bytes) child.out(Buffer.from([byte]));
  assert.equal((await answer).summary, 'Die Prüfung läuft – 完了');
});

test('an error message of the program is not a summary', async () => {
  const h = boot();
  const { answer, child } = await ask(h, 'text');
  child.out(says('Not logged in · Please run /login') + json({ type: 'result', subtype: 'success', is_error: true }));
  const res = await answer;
  assert.equal(res.summary, undefined);
  assert.equal(res.error, 'refused');
});

test('after it has given up it is tried again later', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const h = boot();
  for (let i = 0; i < h.mod.MAX_CONSECUTIVE_FAILURES; i++) {
    const { answer, child } = await ask(h, 'text');
    child.emit('exit', 1);
    await answer;
  }
  assert.equal((await h.mod.summarize('text', 40)).error, 'giving-up');
  t.mock.timers.tick(h.mod.RETRY_AFTER_MS ?? 86400000);
  const { answer, child } = await ask(h, 'text');
  child.out?.(says('back again') + DONE);
  assert.equal((await answer).summary, 'back again');
});
