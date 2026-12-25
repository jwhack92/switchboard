'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');
const { createMainStall, BEAT_MS, SLOT } = require('../main-stall');
const { cut, load } = require('../test-support/source-cut');

/** A stall log on a hand-moved clock. The first beat, which carries the start-up label, is done. */
function make({ first = true } = {}) {
  const h = { now: 0, computed: null, lines: [], beat: null, data: null, power: new EventEmitter(), app: new EventEmitter(), proc: new EventEmitter() };
  const log = {};
  for (const level of ['info', 'warn']) log[level] = (text) => h.lines.push(`${level} ${text}`);
  h.stall = createMainStall({
    log,
    clock: () => h.now, computed: () => h.computed, watchFreed: (heard) => { h.freed = heard; },
    startWorker: (data) => { h.data = data; return { on() {}, unref() {} }; },
    setTimer: (fn, ms) => { assert.equal(ms, BEAT_MS); h.beat = fn; return { unref() {} }; },
  });
  h.stall.watchQuit(h.app, h.proc);
  h.stall.start({ faultFile: 'f.log', powerMonitor: h.power });
  h.slots = new Int32Array(h.data.shared, 0, h.data.SLOTS);
  /** What the worker does when it wakes from a sleep. */
  h.workerStoodStill = (ms) => Atomics.add(h.slots, SLOT.STILL_MS, ms);
  h.pass = (ms = BEAT_MS) => { h.now += ms; h.beat(); };
  h.call = (name, ms, fn = () => {}) => h.stall.named(name, () => { h.now += ms; fn(); })();
  if (first) h.pass();
  return h;
}

test('main stall: the line says how long the thread computed and how much of that was to free memory', () => {
  const h = make();
  h.computed = 1000;
  h.pass();
  h.freed({ startTime: h.now - 100, duration: 60 }); // before the stall
  h.now += 2000;
  h.computed += 700;
  h.freed({ startTime: h.now - 900, duration: 400 });
  h.pass();
  h.pass();
  assert.deepEqual(h.lines, ['warn [stall] main thread blocked 2000 ms: unnamed 2000 ms; it computed for 700 ms, 400 ms of it to free memory']);
  h.pass();
  h.now += 1500;
  h.computed += 20;
  h.pass();
  h.pass();
  assert.match(h.lines[1], /1500 ms; it computed for 20 ms$/);
});

test('main stall: a late beat is logged once with the calls that held it, longest first, and the rest unnamed', () => {
  const h = make();
  h.stall.named('ipc:open', () => { h.now += 100; h.call('pty.spawn', 1500); })();
  h.call('short', 20);
  h.now += 600;
  h.pass();
  assert.deepEqual(h.lines, [], 'judged one beat later');
  h.pass();
  assert.deepEqual(h.lines, ['warn [stall] main thread blocked 2220 ms: ipc:open > pty.spawn 1500 ms, ipc:open 100 ms, unnamed 620 ms']);
  h.call('right after the beat', 900);
  h.pass(0); h.pass();
  assert.match(h.lines[1], /blocked 900 ms: right after the beat 900 ms$/, 'the beat was due 250 ms into it, the length is still the whole');
  h.pass(); h.pass();
  assert.equal(h.lines.length, 2);
});

test('main stall: beats on time and calls under half a second log nothing', () => {
  const h = make();
  for (let i = 0; i < 20; i++) { h.call('ipc:get', 400); h.pass(); }
  assert.deepEqual(h.lines, []);
});

test('main stall: an unnamed stall says which named call came before it', () => {
  const h = make();
  h.call('ipc:get-setting', 3);
  h.pass();
  h.pass(1700);
  h.pass();
  assert.deepEqual(h.lines, ['warn [stall] main thread blocked 1450 ms: unnamed 1450 ms (last named call before it: ipc:get-setting)']);
});

test('main stall: a named call returns what the function returns, passes this and the arguments, and ends when it throws', async () => {
  const h = make();
  const object = { factor: 3, times(n) { return n * this.factor; }, async later() { h.now += 900; await null; h.now += 5000; return 'done'; } };
  h.stall.nameMethods(object, { times: 'times', later: 'later', gone: 'gone' });
  assert.equal(object.times(4), 12);
  assert.equal('gone' in object, false);
  const failing = h.stall.named('failing', () => { h.now += 700; throw new Error('no'); });
  assert.throws(failing, /^Error: no$/);
  h.pass(); h.pass();
  assert.match(h.lines[0], /blocked 700 ms: failing 700 ms$/);
  const answer = object.later();
  h.pass();
  assert.equal(await answer, 'done');
  h.beat(); h.pass();
  assert.match(h.lines[1], /blocked 900 ms: later 900 ms$/, 'only the part up to the first await is the call');
});

test('main stall: IPC handlers are timed by channel, get their arguments, and can still be removed', () => {
  const h = make();
  const ipc = new EventEmitter();
  const handlers = new Map();
  ipc.handle = (channel, fn) => handlers.set(channel, fn);
  h.stall.wrapIpc(ipc);
  ipc.handle('search', (_event, text) => { h.now += 1100; return text.toUpperCase(); });
  assert.equal(handlers.get('search')({}, 'abc'), 'ABC');
  h.pass(); h.pass();
  assert.match(h.lines[0], /: ipc:search 1100 ms$/);
  const got = [];
  const listener = (_event, x) => got.push(x);
  ipc.on('input', listener);
  ipc.once('one', listener);
  ipc.emit('input', {}, 1); ipc.emit('one', {}, 2); ipc.emit('one', {}, 3);
  ipc.removeListener('input', listener);
  ipc.emit('input', {}, 4);
  assert.deepEqual(got, [1, 2]);
});

test('main stall: sleep is not a stall, whether the worker, the resume or only the suspend has told of it', () => {
  const HOUR = 3600000;
  const told = {
    'the worker, one beat after the main thread': (h) => { h.pass(HOUR); h.workerStoodStill(HOUR - 300); },
    'resume before the late beat': (h) => { h.power.emit('suspend'); h.now += HOUR; h.power.emit('resume'); h.pass(); },
    'resume after the late beat': (h) => { h.power.emit('suspend'); h.pass(HOUR); h.power.emit('resume'); },
    'no resume yet': (h) => { h.power.emit('suspend'); h.pass(HOUR); },
  };
  for (const [name, sleep] of Object.entries(told)) {
    const h = make();
    sleep(h);
    h.pass(); h.pass();
    assert.deepEqual(h.lines.filter((l) => l.includes('[stall]')), [], name);
    h.call('real', 1200);
    h.pass(); h.pass();
    assert.match(h.lines[h.lines.length - 1], /^warn \[stall\] main thread blocked 1200 ms: real 1200 ms$/, name + ': the next stall is logged');
  }
  const h = make();
  h.power.emit('suspend'); h.now += 90000; h.power.emit('resume');
  assert.deepEqual(h.lines, ['info [power] suspend', 'info [power] resume after 90 s']);
});

test('main stall: the work of the projects watcher has a name in the line', () => {
  const steps = [];
  const noted = [];
  let watched;
  const ctx = load(cut('main.js', 'function startProjectsWatcher() {', '// --- IPC: app version ---'), {
    file: 'main.js',
    globals: {
      mainStall: { named: (name, fn) => (...args) => { steps.push(name); const answer = fn(...args); steps.push('/' + name); return answer; } },
      watchProjects: (options) => { watched = options; },
      PROJECTS_DIR: '/p', projectsWatcher: null, workflowScanner: { noteChanged: (filename) => noted.push(filename) }, log: {}, activeSessions: new Map(), memoryIndex: {}, notifyRendererProjectsChanged() {},
      tokenUsage: { catchUp() {} }, sessionFiles: { noteTranscript() {}, recheck() {} }, cardTexts: { noteTranscript() {} }, compactPoints: { noteTranscript() {} }, sessionKeep: { noteTranscript() {} }, sessionTasks: { noteTranscript() {}, recheck() {} }, agentsPage: { noteTranscript() {}, recheck() {} }, sessionWork: { noteTranscript() {}, recheck() {} }, searchStore: { changed() {}, check() {} },
      detectSessionTransitions: (folder) => steps.push('detect ' + folder), sessionLinks: { changed() {} }, getCachedSession() {},
      refreshFolder: () => 'refreshed', sessionCache: { recheckInBackground: () => steps.push('look again') },
    },
  });
  ctx.startProjectsWatcher();
  assert.equal(watched.refresh('app', null), 'refreshed');
  watched.recover();
  assert.deepEqual(noted, [null], 'after missed changes the workflow counts look at every session');
  assert.deepEqual(steps, ['watcher flush', 'detect app', '/watcher flush', 'watcher recovery', 'look again', '/watcher recovery']);
});

test('main stall: what of a memory pass holds the thread has a name in the line', () => {
  const h = make();
  let given;
  load(cut('main.js', 'const inMemoryIndex = ', '// --- IPC: read-memory ---'), {
    file: 'main.js',
    globals: {
      mainStall: h.stall, folderAccess: {}, knowledge: {}, createMemoryIndex: (options) => { given = options; return {}; },
      CLAUDE_DIR: '/c', PROJECTS_DIR: '/p', getSetting: () => null, log: {}, ipcMain: { handle() {} }, dbModule: {}, upsertSearchEntries() {},
      getAllFolderMeta: () => { h.now += 300; return 'meta'; },
      deriveProjectPath: (dir) => { h.now += 200; return dir; },
      memoryPaths: { surface: () => { h.now += 100; } },
    },
  });
  assert.equal(given.folderMeta(), 'meta');
  assert.equal(given.deriveProjectPath('x'), 'x');
  given.surface('f');
  given.surface('g');
  h.pass(); h.pass();
  assert.deepEqual(h.lines, ['info [stall] main thread blocked 700 ms: memory index 700 ms']);
});

test('main stall: a stall with a sleep in it is logged with its own time only', () => {
  const h = make();
  h.call('work', 2000);
  h.pass(60000);
  h.workerStoodStill(59750);
  h.pass();
  assert.deepEqual(h.lines, ['warn [stall] main thread blocked 2000 ms: work 2000 ms; the whole app stood still for 59.8 s more']);
});

test('main stall: stalls under a second are logged once a minute for each cause, with a count', () => {
  const h = make();
  const one = (name, ms) => { h.call(name, ms); h.pass(); h.pass(); };
  one('a', 600); one('a', 900); one('b', 600); one('a', 700); one('a', 1000);
  assert.deepEqual(h.lines.map((l) => l.replace('[stall] main thread blocked ', '')),
    ['info 600 ms: a 600 ms', 'info 600 ms: b 600 ms', 'warn 1000 ms: a 1000 ms']);
  for (let i = 0; i < 240; i++) h.pass();
  one('a', 650);
  assert.match(h.lines[3], /^info .*: a 650 ms \(2 more like it since the last such line, longest 900 ms\)$/);
});

test('main stall: time before the first beat is the start-up; from before-quit on it is the quit, judged at exit', () => {
  const h = make({ first: false });
  h.pass(3250);
  h.pass();
  assert.deepEqual(h.lines, ['warn [stall] main thread blocked 3000 ms: start-up 3000 ms']);
  h.app.emit('before-quit');
  h.call('custody.reap', 4000);
  h.now += 3000;
  h.proc.emit('exit');
  assert.equal(h.lines[1], 'warn [stall] main thread blocked 6750 ms: custody.reap 4000 ms, quit 2750 ms');
  assert.equal(h.slots[SLOT.STOP], 1, 'the worker is told to end');
});

test('stall watcher: names the running call in the fault file while the main thread is held, and counts no sleep under load', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-stall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(dir, 'main-faults.log');
  const lines = [];
  let slots;
  let worker;
  const stall = createMainStall({
    log: { info: (x) => lines.push(x), warn: (x) => lines.push(x) },
    startWorker: (data) => {
      slots = new Int32Array(data.shared, 0, data.SLOTS);
      worker = new Worker(path.join(__dirname, '..', 'workers', 'stall-watch.js'), { workerData: { ...data, HELD_AT_MS: [1500, 60000] } });
      return worker;
    },
  });
  // The watcher and the beat keep no process alive, and here nothing else does.
  const alive = setInterval(() => {}, 1000);
  t.after(() => clearInterval(alive));
  stall.start({ faultFile: file });
  await new Promise((resolve) => worker.once('online', resolve));
  while (Atomics.load(slots, SLOT.BEAT) < 3) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(fs.existsSync(file), false, 'nothing while the beat goes on');
  // Held until the worker has written, and not for some seconds in which a busy computer may not let it.
  stall.named('ipc:hold', () => {
    const nap = new Int32Array(new SharedArrayBuffer(4));
    for (const end = performance.now() + 60_000; performance.now() < end && !(fs.existsSync(file) && fs.readFileSync(file, 'utf8').endsWith('\n'));) Atomics.wait(nap, 0, 0, 20);
  })();
  const written = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(written.length, 1);
  assert.deepEqual([written[0].ev, written[0].during, written[0].pid], ['main-thread-held', 'ipc:hold', process.pid]);
  // A slow start of the worker can have a line of its own before.
  const held = () => lines.find((text) => text.includes('ipc:hold'));
  for (let i = 0; i < 600 && !held(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.match(held() || lines.join('\n'), /^\[stall\] main thread blocked \d+ ms: ipc:hold \d+ ms/);
  const ended = new Promise((resolve) => worker.once('exit', resolve));
  Atomics.store(slots, SLOT.STOP, 1);
  Atomics.notify(slots, SLOT.STOP);
  assert.equal(await ended, 0);
});
