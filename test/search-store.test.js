'use strict';
// search-store.js: main's side of the search worker, on a fake worker and fake timers.

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { READING_THREAD } = require('../reading-thread');
const { createSearchStore } = require('../search-store');

function boot(over = {}) {
  const workers = [], timers = new Map(), logged = [], states = [];
  let clock = 0, nextTimer = 1;
  const store = createSearchStore({
    workerPath: '/app/workers/search.js', workerData: { dbPath: 'd' },
    log: { info: (m) => logged.push('info ' + m), warn: (m) => logged.push('warn ' + m), error: (m) => logged.push('error ' + m) },
    onState: (s) => states.push(s),
    spawn(file, options) {
      const worker = Object.assign(new EventEmitter(), { file, options, sent: [], ended: 0, postMessage(m) { this.sent.push(m); }, async terminate() { this.ended++; } });
      workers.push(worker);
      return worker;
    },
    setTimer: (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; },
    clearTimer: (id) => timers.delete(id),
    now: () => clock,
    ...over,
  });
  const run = (ms) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); clock += ms; t.fn(); } };
  return { store, workers, timers, logged, states, run };
}

test('answers go to the search that asked', async () => {
  const { store, workers, timers } = boot();
  const one = store.query({ n: 1 }), two = store.query({ n: 2 });
  const [worker] = workers;
  assert.equal(workers.length, 1);
  assert.deepEqual([worker.file, worker.options], ['/app/workers/search.js', { workerData: { dbPath: 'd' }, ...READING_THREAD }]);
  assert.deepEqual(worker.sent.map((m) => m.request), [{ n: 1 }, { n: 2 }]);
  worker.emit('message', { type: 'answer', id: worker.sent[1].id, places: [2], passages: [] });
  worker.emit('message', { type: 'answer', id: worker.sent[0].id, places: [1], passages: [] });
  assert.deepEqual([await one, await two], [{ places: [1], passages: [] }, { places: [2], passages: [] }]);
  assert.equal(timers.size, 0);
});

test('a search that failed in the worker is null', async () => {
  const { store, workers, logged } = boot();
  const one = store.query({});
  workers[0].emit('message', { type: 'answer', id: 1, error: 'bad' });
  assert.equal(await one, null);
  assert.match(logged[0], /^warn .*bad/);
});

test('a worker that ends answers null and is started again, three times in an hour', async () => {
  const { store, workers, timers, run, logged } = boot();
  const open = store.query({});
  workers[0].emit('exit', 1);
  assert.equal(await open, null);
  for (const [i, ms] of [1000, 10000, 60000].entries()) {
    assert.deepEqual([...timers.values()].map((t) => t.ms), [ms]);
    run(ms);
    assert.equal(workers.length, i + 2);
    workers.at(-1).emit('exit', 1);
  }
  assert.equal(store.state().failed, true);
  assert.equal(timers.size, 0);
  assert.equal(await store.query({}), null);
  assert.equal(workers.length, 4);
  assert.equal(logged.filter((m) => m.startsWith('error')).length, 1);
});

test('error and exit of one worker count once', () => {
  const { workers, timers, store } = boot();
  store.start();
  workers[0].emit('error', new Error('x'));
  workers[0].emit('exit', 1);
  assert.equal(timers.size, 1);
});

test('a thread that cannot be made is tried again', () => {
  let n = 0;
  const { store, timers } = boot({ spawn: () => { n++; throw new Error('no'); } });
  store.start();
  store.start();
  assert.equal(n, 1);
  assert.deepEqual([...timers.values()].map((t) => t.ms), [1000]);
});

test('a Set of ids arrives as an array, null as null; without a worker nothing is sent', () => {
  const { store, workers } = boot();
  store.changed('f', null);
  store.check();
  store.start();
  store.changed('f', new Set(['a', 'b']));
  store.changed('g', null);
  store.check();
  assert.deepEqual(workers[0].sent, [{ type: 'changed', folder: 'f', ids: ['a', 'b'] }, { type: 'changed', folder: 'g', ids: null }, { type: 'check' }]);
});

test('no answer in 10 s is null, the search goes on, and its answer says that a new one is worth it', async () => {
  const { store, workers, run, states } = boot();
  const one = store.query({});
  run(10000);
  assert.equal(await one, null);
  assert.ok(!workers[0].sent.some(({ type }) => type === 'cancel'), 'begun anew it would take as long again');
  assert.equal(store.state().late, true);
  workers[0].emit('message', { type: 'answer', id: 1, places: [], passages: [] });
  assert.deepEqual([store.state().late, states.map(({ late }) => late), workers[0].ended], [false, [true, false], 0]);
  // Only the last one that is late goes on, and one whose words are given up does not.
  const left = new AbortController();
  const two = store.query({ n: 2 }), three = store.query({ n: 3 }, left.signal);
  run(10000);
  assert.deepEqual([await two, await three], [null, null]);
  assert.deepEqual(workers[0].sent.at(-1), { type: 'cancel', id: 2 });
  left.abort();
  assert.deepEqual([workers[0].sent.at(-1), store.state().late], [{ type: 'cancel', id: 3 }, false]);
});

test('a worker that gives up while a search is late: nothing is still being searched then', async () => {
  const { store, workers, run, states } = boot();
  const one = store.query({});
  run(10000);
  await one;
  assert.equal(store.state().late, true);
  workers[0].emit('message', { type: 'failed', error: 'database or disk is full', code: 'SQLITE_FULL' });
  assert.deepEqual([store.state().failed, store.state().late, states.at(-1).late], [true, false, false]);
});

test('a search nobody waits for is null at once, and the worker is told, each once', async () => {
  const { store, workers, timers, logged } = boot();
  const left = new AbortController(), other = new AbortController();
  const one = store.query({}, left.signal), two = store.query({}, other.signal);
  left.abort();
  assert.equal(await one, null);
  assert.deepEqual(workers[0].sent.slice(2), [{ type: 'cancel', id: 1 }]);
  assert.equal(timers.size, 1);
  workers[0].emit('message', { type: 'answer', id: 2, places: [2], passages: [] });
  assert.deepEqual(await two, { places: [2], passages: [] });
  other.abort();
  assert.equal(workers[0].sent.length, 3, 'what has its answer needs no end');
  assert.deepEqual(logged, []);
});

test('a file that another program holds is tried again; one that is broken is not', () => {
  const { store, workers, timers } = boot();
  store.start();
  workers[0].emit('message', { type: 'failed', error: 'unable to open database file', code: 'SQLITE_CANTOPEN' });
  assert.deepEqual([store.state().failed, workers[0].ended, timers.size], [false, 1, 1]);
  [...timers.values()][0].fn?.();
  workers[1]?.emit('message', { type: 'failed', error: 'no such module', code: 'SQLITE_ERROR' });
  if (workers[1]) assert.equal(store.state().failed, true);
});

test('the state is passed on when it is another one', () => {
  const { store, workers, states } = boot();
  store.start();
  const state = { type: 'state', ready: false, behind: true, done: 1, files: 2 };
  workers[0].emit('message', state);
  workers[0].emit('message', { ...state });
  workers[0].emit('message', { ...state, ready: true, behind: false, done: 2 });
  assert.deepEqual(states, [{ ready: false, behind: true, failed: false, done: 1, files: 2 }, { ready: true, behind: false, failed: false, done: 2, files: 2 }]);
  assert.equal(store.state(), states[1]);
  workers[0].emit('message', { type: 'failed', error: 'full' });
  assert.deepEqual([store.state().failed, store.state().ready, workers[0].ended], [true, false, 1]);
});

test('after close nothing starts, also not from a timer that was set', async () => {
  const { store, workers, timers } = boot();
  const open = store.query({});
  workers[0].emit('exit', 1);
  const [restart] = timers.values();
  store.close();
  assert.equal(timers.size, 0);
  restart.fn();
  store.start();
  assert.equal(await store.query({}), null);
  assert.equal(await open, null);
  assert.equal(workers.length, 1);
  const other = boot();
  other.store.start();
  const asked = other.store.query({});
  other.store.close();
  assert.equal(await asked, null);
  assert.equal(other.workers[0].ended, 1);
});

test('an answer that came late is there for the same question again: begun anew it would be late each time, for ever', async () => {
  const { store, workers, run } = boot();
  const request = { words: ['a'], paths: ['f/s1'], points: [1] };
  const one = store.query(request);
  run(10000);
  assert.equal(await one, null);
  const [worker] = workers;
  worker.emit('message', { type: 'answer', id: worker.sent[0].id, places: [0], passages: [] });
  assert.equal(store.state().late, false);
  assert.deepEqual((await store.query({ ...request, points: [2] })).places, [0], 'the points change with the clock');
  assert.equal(worker.sent.filter((m) => m.type === 'query').length, 1);
  store.query({ ...request, words: ['b'] });
  assert.equal(worker.sent.filter((m) => m.type === 'query').length, 2, 'another question is asked');
  run(10000);
  for (let i = 0; i < 6; i++) { store.query({ ...request, words: [`c${i}`] }); run(10000); }
  store.query(request);
  assert.equal(worker.sent.filter((m) => m.type === 'query').at(-1).request, request, 'after a minute it is asked anew');
});
