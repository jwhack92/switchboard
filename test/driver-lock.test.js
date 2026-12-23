'use strict';
// driver-lock.js: when this app may start the schedules, with the lock file of
// an app that is gone, and with one of an app that runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../driver-store');
const { waitForDriverLock, RETRY_MS } = require('../driver-lock');

const WRITTEN = Date.parse('2026-12-21T08:00:00Z');
const settle = () => new Promise((resolve) => setImmediate(resolve));

function boot(t, rows, { alive = () => true, wanted } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  store.init({ dir, log: { error() {} } });
  fs.writeFileSync(path.join(dir, 'LOCK'), JSON.stringify({ pid: 4242, startedAtMs: WRITTEN }));
  const h = { events: [], timers: [], samples: 0, ended: 0, alive };
  h.lock = waitForDriverLock({
    wanted, store, isPidAlive: (pid) => h.alive(pid), log: { info() {}, warn() {} },
    createSampler: () => ({
      sample: async () => { h.samples++; if (rows instanceof Error) throw rows; return { rows }; },
      stop: () => { h.ended++; },
    }),
    onLocked: () => h.events.push('locked'), onRefused: () => h.events.push('refused'),
    setTimer: (fn, ms) => { h.timers.push({ fn, ms }); return fn; }, clearTimer: (fn) => { h.timers = h.timers.filter((x) => x.fn !== fn); },
  });
  return h;
}

test('after a restart of the computer the pid of the lock is another program: the schedules run', async (t) => {
  for (const row of [
    { pid: 4242, name: 'svchost.exe', startMs: null },
    { pid: 4242, name: 'Switchboard.exe', startMs: WRITTEN + 60 * 60 * 1000 },
    { pid: 4242, name: 'switchboard-terminals.exe', startMs: null }, // keeps sessions running, and never has the lock
    { pid: 4242, name: 'switchboard-ter', startMs: null },
  ]) {
    const h = boot(t, [row]);
    await settle();
    assert.deepEqual(h.events, ['locked'], row.name);
    assert.equal(h.ended, 1, 'the helper that lists the processes is ended');
  }
});

test('the lock of a Switchboard that runs is left alone, and taken when that one has closed', async (t) => {
  const h = boot(t, [{ pid: 4242, name: 'electron', startMs: WRITTEN - 5000 }]);
  await settle();
  assert.deepEqual(h.events, ['refused']);
  assert.equal(h.timers[0].ms, RETRY_MS);
  h.timers.shift().fn();
  await settle();
  assert.deepEqual([h.events, h.samples], [['refused'], 1], 'said once, looked up once');
  h.alive = () => false;
  h.timers.shift().fn();
  await settle();
  assert.deepEqual([h.events, h.timers.length], [['refused', 'locked'], 0]);
});

test('a left lock whose file is held for a moment is tried again soon, and nobody is told of another Switchboard', async (t) => {
  const { unlinkSync } = fs;
  t.after(() => { fs.unlinkSync = unlinkSync; });
  fs.unlinkSync = () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
  const h = boot(t, [], { alive: () => false });
  await settle();
  assert.deepEqual([h.events, h.timers.length], [[], 1]);
  assert.ok(h.timers[0].ms < RETRY_MS);
  fs.unlinkSync = unlinkSync;
  h.timers.shift().fn();
  await settle();
  assert.deepEqual([h.events, h.timers.length], [['locked'], 0]);
});

test('without a process list the lock is respected, and stop ends the waiting', async (t) => {
  const h = boot(t, new Error('no list'));
  await settle();
  assert.deepEqual(h.events, ['refused']);
  h.lock.stop();
  assert.equal(h.timers.length, 0);
});

test('without a schedule that is on the lock is left to another Switchboard; one that is turned on takes it at once', async (t) => {
  let on = false;
  const h = boot(t, [], { alive: () => false, wanted: () => on });
  await settle();
  assert.deepEqual([h.events, h.timers.length], [[], 1]);
  assert.equal(JSON.parse(fs.readFileSync(store.paths().lock, 'utf8')).pid, 4242, 'not touched');
  h.lock.look();
  assert.equal(h.timers.length, 1, 'nothing was turned on');
  on = true;
  h.lock.look();
  await settle();
  assert.deepEqual([h.events, h.timers.length], [['locked'], 0]);
  h.lock.look();
  await settle();
  assert.deepEqual(h.events, ['locked'], 'once');
});
