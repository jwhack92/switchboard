'use strict';
// workers/search.js: what the search worker does when. On a fake index, and once as the real thread
// with the real file and search-store.js in front of it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSearchWorker } = require('../workers/search');
const { inSearchIndex } = require('../test-support/in-search-index');

const damage = () => Object.assign(new Error('malformed'), { code: 'SQLITE_CORRUPT' });

const NONE = { places: [], passages: [] };
/** What search() of the fake index returns: it gives way so many times, then answers. */
function* inSlices(slices, answer = NONE) { for (let i = 0; i < slices; i++) yield; return answer; }

/** A worker on a fake index. over: functions that replace the fake's. pause(n) runs in the n-th pause. */
function boot(over = {}, pause = () => {}) {
  const calls = [], posted = [];
  let complete = false, pauses = 0, clock = 0;
  const index = {
    changed: () => ({ files: 0, changed: [] }), changedIn: () => [], readSome: () => true, search: () => inSlices(0),
    open() {}, close() {}, remove() { complete = false; }, finish() { complete = true; }, counts: () => ({ files: 1, messages: 2, bytes: 3e6 }), complete: () => complete,
    ...over,
  };
  for (const name of Object.keys(index)) {
    const real = index[name];
    index[name] = (...args) => {
      if (name !== 'complete') calls.push([name, ...args]);
      if (calls.length > 200) throw new Error('it goes round for ever');
      return real(...args);
    };
  }
  const worker = createSearchWorker({
    index, now: () => (clock += 1000),
    post: (msg) => { posted.push(msg); calls.push(['post', msg.type]); },
    pause: async () => { await pause(++pauses, worker); },
  });
  const names = () => calls.map((c) => c[0]);
  const read = () => calls.filter((c) => c[0] === 'readSome').map((c) => c[1]);
  return { worker, calls, posted, names, read, states: () => posted.filter((m) => m.type === 'state') };
}
const files = (...paths) => ({ files: paths.length, changed: paths.map((path) => ({ path })) });

test('a search is answered between two steps', async () => {
  let reads = 0;
  const request = { words: ['x'] };
  const { worker, calls, names, posted } = boot(
    { changed: () => files('f/a'), readSome: () => ++reads === 5 }, (n, w) => { if (n === 2) w.handle({ type: 'query', id: 7, request }); });
  await worker.start();
  assert.equal(reads, 5);
  const answered = calls.findIndex((c) => c[0] === 'post' && c[1] === 'answer');
  assert.ok(answered > 0 && answered < names().lastIndexOf('readSome'));
  assert.deepEqual(posted.find((m) => m.type === 'answer'), { type: 'answer', id: 7, places: [], passages: [] });
  assert.equal(calls.find((c) => c[0] === 'search')[1], request);
});

test('the newest first, and a reported change before the rest, each once', async () => {
  const { worker, read } = boot(
    { changed: () => files('f/a', 'f/b', 'f/c'), changedIn: () => [{ path: 'f/x' }, { path: 'f/c' }] },
    (n, w) => { if (n === 2) w.handle({ type: 'changed', folder: 'f', ids: ['x', 'c'] }); });
  await worker.start();
  assert.deepEqual(read(), ['f/a', 'f/x', 'f/c', 'f/b']);
});

test('finish only after a look at every folder that was read to the end', async () => {
  const { worker, names, states } = boot({ changed: () => files('f/a'), changedIn: () => [{ path: 'f/a' }] });
  const finished = () => names().filter((n) => n === 'finish').length;
  await worker.start();
  assert.equal(finished(), 1);
  assert.deepEqual([states()[0].ready, states()[0].behind], [false, true]);
  assert.deepEqual([states().at(-1).ready, states().at(-1).behind], [true, false]);
  await worker.handle({ type: 'changed', folder: 'f', ids: ['a'] });
  assert.equal(finished(), 1);
  await worker.handle({ type: 'check' });
  assert.equal(finished(), 2);
  assert.ok(states().some((s) => s.ready && s.behind), 'what was missed is not read yet');
});

test('a session that is written to all the time is read once for each report', async () => {
  let reads = 0;
  const { worker } = boot({ changedIn: () => [{ path: 'f/busy' }], readSome: () => { reads++; return true; } });
  await worker.start();
  for (let i = 0; i < 5; i++) await worker.handle({ type: 'changed', folder: 'f', ids: ['busy'] });
  assert.equal(reads, 5);
});

test('a damaged index is made anew once', async () => {
  let bad = 1;
  const { worker, names, posted } = boot({ changed: () => files('f/a'), readSome: () => { if (bad-- > 0) throw damage(); return true; } });
  await worker.start();
  assert.deepEqual(names().filter((n) => !['post', 'readSome', 'counts'].includes(n)), ['open', 'changed', 'remove', 'open', 'changed', 'finish']);
  assert.deepEqual(posted.filter((m) => m.type === 'log').map((m) => m.level), ['warn', 'info']);
  assert.ok(!posted.some((m) => m.type === 'failed'));
  bad = 1;
  await worker.handle({ type: 'check' });
  assert.equal(names().at(-2), 'close');
  assert.equal(posted.at(-1).type, 'failed');
  const n = names().length;
  await worker.handle({ type: 'query', id: 1, request: {} });
  assert.equal(names().length, n);
});

test('a file that cannot be opened is made anew too', async () => {
  let bad = 1;
  const { worker, posted, names } = boot({ open() { if (bad-- > 0) throw damage(); } });
  await worker.start();
  assert.ok(names().includes('remove') && names().includes('finish'));
  assert.ok(!posted.some((m) => m.type === 'failed'));
});

test('a wrong request ends nothing', async () => {
  let bad = 1;
  const { worker, posted } = boot({ search: function* () { if (bad-- > 0) throw new Error('no such thing'); return { places: [1], passages: [] }; } });
  await worker.start();
  await worker.handle({ type: 'query', id: 1, request: {} });
  await worker.handle({ type: 'query', id: 2, request: {} });
  assert.deepEqual(posted.slice(-2), [{ type: 'answer', id: 1, error: 'no such thing' }, { type: 'answer', id: 2, places: [1], passages: [] }]);
});

test('a damage found by a search is repaired too', async () => {
  let bad = 1;
  const { worker, posted, names } = boot({ search: function* () { if (bad-- > 0) throw damage(); return NONE; } });
  await worker.start();
  await worker.handle({ type: 'query', id: 1, request: {} });
  assert.equal(posted.find((m) => m.type === 'answer').error, 'malformed');
  assert.equal(names().filter((n) => n === 'remove').length, 1);
  assert.equal(names().filter((n) => n === 'changed').length, 2);
  assert.ok(!posted.some((m) => m.type === 'failed'));
});

test('a long search gives way: to one that asks for little, to a change, and to reading', async () => {
  const { worker, calls } = boot({
    changed: () => files('f/a', 'f/b'), changedIn: () => [{ path: 'f/new' }],
    search: function* ({ slices }) { yield* inSlices(slices); return NONE; },
  }, (n, w) => {
    if (n === 1) w.handle({ type: 'query', id: 1, request: { slices: 6 } });
    if (n === 3) { w.handle({ type: 'query', id: 2, request: { slices: 0 } }); w.handle({ type: 'changed', folder: 'f', ids: ['new'] }); }
  });
  const answered = [];
  await worker.start();
  for (const [name, what] of calls) if (name === 'readSome' || (name === 'post' && what === 'answer')) answered.push(name === 'post' ? 'answer' : what);
  assert.deepEqual(answered, ['f/a', 'f/b', 'answer', 'f/new', 'answer']);
});

test('while a search is on, a step of reading is short', async () => {
  const lengths = [];
  let clock = 0;
  const index = { open() {}, complete: () => false, changed: () => files('f/a', 'f/b', 'f/c', 'f/d'), finish() {}, counts: () => ({}), search: () => inSlices(1),
    readSome: (name, until) => { lengths.push(until - clock); return true; } };
  let pauses = 0;
  const worker = createSearchWorker({ index, now: () => clock, post() {}, pause: async () => { if (++pauses === 2) worker.handle({ type: 'query', id: 1, request: {} }); } });
  await worker.start();
  assert.deepEqual(lengths, [100, 20, 100, 100]);
});

test('a search nobody waits for ends where it is, without an answer', async () => {
  let left = 0, slices = 0;
  const { worker, posted } = boot({ search: function* ({ n }) { try { for (;;) { slices++; yield; if (n === 2) return NONE; } } finally { if (n === 1) left++; } } }, (n, w) => {
    if (n === 3) { w.handle({ type: 'cancel', id: 1 }); w.handle({ type: 'cancel', id: 99 }); }
  });
  await worker.start();
  worker.handle({ type: 'query', id: 3, request: {} });
  worker.handle({ type: 'cancel', id: 3 });
  worker.handle({ type: 'query', id: 1, request: { n: 1 } });
  await worker.handle({ type: 'query', id: 2, request: { n: 2 } });
  await new Promise(setImmediate);
  assert.equal(left, 1);
  assert.ok(slices < 10, slices + ' slices');
  assert.deepEqual(posted.filter((m) => m.type === 'answer').map((m) => m.id), [2]);
});

test('a search with the number of one that is on takes its place, and that one is left', async () => {
  let left = 0;
  const { worker, posted } = boot({ search: function* ({ n }) { try { yield; yield; return { places: [n], passages: [] }; } finally { left++; } } }, (n, w) => {
    if (n === 1) w.handle({ type: 'query', id: 1, request: { n: 1 } });
    if (n === 3) w.handle({ type: 'query', id: 1, request: { n: 2 } });
  });
  await worker.start();
  await worker.handle({ type: 'check' });
  await new Promise(setImmediate);
  assert.equal(left, 2, 'both have let go of the file');
  assert.deepEqual(posted.filter((m) => m.type === 'answer'), [{ type: 'answer', id: 1, places: [2], passages: [] }]);
});

test('a search that is on while the index is made anew begins again', async () => {
  let bad = 1, begun = 0, ended = 0;
  const order = [];
  const { worker, posted } = boot({
    changedIn: () => { if (bad-- > 0) throw damage(); return []; },
    remove() { order.push('remove'); },
    search: function* () { begun++; try { yield; yield; yield; return NONE; } finally { ended++; order.push('left'); } },
  }, (n, w) => { if (n === 2) w.handle({ type: 'changed', folder: 'f', ids: ['a'] }); });
  await worker.start();
  await worker.handle({ type: 'query', id: 5, request: {} });
  await new Promise(setImmediate);
  assert.deepEqual([begun, ended, order], [2, 2, ['left', 'remove', 'left']]);
  assert.deepEqual(posted.filter((m) => m.type === 'answer'), [{ type: 'answer', id: 5, ...NONE }]);
});

test('when nothing works any more, no other search is begun', async () => {
  let begun = 0;
  const { worker, posted } = boot({ search: function* () { begun++; yield; throw damage(); }, remove() { throw new Error('locked'); } });
  await worker.start();
  worker.handle({ type: 'query', id: 1, request: {} });
  await worker.handle({ type: 'query', id: 2, request: {} });
  await new Promise(setImmediate);
  assert.equal(begun, 1);
  assert.deepEqual(posted.slice(-3).map((m) => m.type), ['answer', 'log', 'failed']);
});

test('the thread, the file and the store together', async () => {
  const out = await inSearchIndex(`
    index.close();
    put('f/a', say('user', 'red apple')); put('f/b', say('user', 'yellow banana'));
    const { createSearchStore } = require('./search-store');
    const said = [];
    const log = { info() {}, warn: (text) => said.push(text), error: (text) => said.push('error ' + text) };
    let ended;   // the end of the newest thread, which has closed its files by then
    const spawn = (file, options) => {
      const thread = new (require('worker_threads').Worker)(file, options);
      ended = new Promise((resolve) => thread.once('exit', resolve));
      return thread;
    };
    const open = () => {
      const store = createSearchStore({ spawn, workerPath: path.resolve('workers/search.js'), workerData: { dbPath, projectsDir: projects }, log });
      store.start();
      return store;
    };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const until = async (is) => { for (const end = Date.now() + 10_000; Date.now() < end;) { if (await is()) return true; await wait(50); } return false; };
    const places = async (store, word) => (await store.query({ words: [word], paths: ['f/a', 'f/b'], inTitle: [[]] }))?.places.join('') ?? null;
    let store = open();
    const ready = await until(() => store.state().ready);
    const first = [await places(store, 'apple'), await places(store, 'banana')];
    put('f/a', say('assistant', 'a cherry'));
    store.changed('f', new Set(['a']));
    const later = await until(async () => await places(store, 'cherry') === '0');
    fs.rmSync(fileOf('f/b'));
    store.changed('f', new Set(['b']));
    const gone = await until(async () => await places(store, 'banana') === '');
    store.close();
    await ended;
    // Only with recursive is it tried again: on Windows a virus scanner can still hold them.
    for (const end of ['-wal', '-shm']) fs.rmSync(dbPath + end, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
    const fd = fs.openSync(dbPath, 'r+');
    fs.writeSync(fd, Buffer.alloc(4096, 'x'), 0, 4096, 0);
    fs.closeSync(fd);
    store = open();
    const again = await until(() => store.state().ready);
    const second = [await places(store, 'apple'), await places(store, 'cherry')];
    store.close();
    await ended;
    return { ready, first, later, gone, again, second, said };`);
  assert.equal(out.said.length, 1, out.said.join('\n'));
  assert.match(out.said[0], /damaged/);
  delete out.said;
  assert.deepEqual(out, { ready: true, first: ['0', '1'], later: true, gone: true, again: true, second: ['0', '0'] });
});
