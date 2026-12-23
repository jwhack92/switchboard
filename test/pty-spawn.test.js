'use strict';
// pty-spawn.js: a terminal's program is created on a worker thread. Fakes for
// node-pty, its native part and the worker; the last tests use the real ones.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter, once } = require('events');
const { Worker } = require('worker_threads');

const { closePty } = require('../pty-close');
const { createPtySpawner, SLOW_START_MS, OUTPUT_WAIT_MS } = require('../pty-spawn');
const { newLock, take, release } = require('../native-lock');

const tick = () => new Promise((resolve) => setImmediate(resolve));

function setUp({ connected = true, realConnect, ...options } = {}) {
  const calls = { connect: [], kill: [], spawn: 0, exits: [] };
  const log = [];
  const at = (level) => (text) => log.push(level + ' ' + text);
  const native = {
    connect(...args) {
      calls.connect.push(args);
      return realConnect ? realConnect(...args) : { pid: 900 };
    },
    kill: (...args) => calls.kill.push(args),
  };
  const original = native.connect;
  let ids = 0;
  const pty = {
    fail: null,
    // As node-pty: the agent calls native.connect while the terminal is made.
    spawn(file, args, { cwd = 'C:\\w', env = ['A=1'] } = {}) {
      calls.spawn++;
      if (pty.fail) throw pty.fail;
      const id = ++ids;
      const term = new EventEmitter();
      const socket = () => Object.assign(new EventEmitter(), { destroyed: false, destroy() { this.destroyed = true; } });
      term._agent = {
        _outSocket: Object.assign(socket(), { connecting: !connected, pending: false }), _inSocket: socket(),
        _conoutSocketWorker: { _isDisposed: false, dispose() { this._isDisposed = true; } },
      };
      const { pid } = native.connect(id, `${file} ${args}`, cwd, env, false, (code) => calls.exits.push([id, code]));
      term._agent._innerPid = pid;
      term._pid = pid;
      term.text = '';
      term.on('data', (data) => { term.text += data; });
      return term;
    },
  };
  const workers = [];
  class WorkerClass extends EventEmitter {
    constructor(file, given) { super(); Object.assign(this, { file, given, posted: [], unrefs: 0 }); workers.push(this); }
    postMessage(message) { this.posted.push(message); }
    unref() { this.unrefs++; }
    answer(message) { this.emit('message', { ms: 1, ...message }); }
  }
  const spawner = createPtySpawner({
    pty, native, utilsPath: 'U', WorkerClass, platform: 'win32',
    log: { info: at('info'), debug: at('debug'), warn: at('warn'), error: at('error') }, ...options,
  });
  return { spawner, pty, native, original, calls, workers, log };
}

test('pty-spawn: node-pty\'s own terminal comes back at once with pid 0, and its connect runs on the worker with the same arguments', () => {
  const s = setUp();
  const term = s.spawner.spawn('claude.exe', '--x', { cwd: 'C:\\p', env: ['B=2'] });
  assert.ok(term._agent, 'the terminal pty.spawn made');
  assert.equal(term._pid, 0);
  assert.equal(s.calls.connect.length, 0, 'not on the main thread');
  assert.equal(s.native.connect, s.original);
  assert.equal(s.workers.length, 1);
  assert.equal(path.basename(s.workers[0].file), 'pty-connect.js');
  const { utilsPath, lock } = s.workers[0].given.workerData;
  assert.equal(utilsPath, 'U');
  assert.equal(lock[0], 0, 'free again');
  assert.equal(s.workers[0].unrefs, 1);
  assert.deepEqual(s.workers[0].posted, [{ id: 1, args: [1, 'claude.exe --x', 'C:\\p', ['B=2'], false] }]);
});

test('pty-spawn: a program that is missing throws as before, and nothing is left behind', () => {
  const s = setUp();
  s.pty.fail = new Error('File not found: ');
  assert.throws(() => s.spawner.spawn('nope', ''), (error) => error === s.pty.fail);
  assert.equal(s.native.connect, s.original);
  assert.equal(s.workers.length, 0);
  assert.equal(s.spawner.liveCount(), 0);
});

test('pty-spawn: the answers set the pid and report the end once', () => {
  const s = setUp();
  const term = s.spawner.spawn('a', '');
  const [worker] = s.workers;
  worker.answer({ id: 1, type: 'connected', pid: 4321 });
  assert.equal(term._agent._innerPid, 4321);
  assert.equal(term._pid, 4321);
  worker.answer({ id: 1, type: 'exit', exitCode: 37 });
  worker.answer({ id: 1, type: 'exit', exitCode: 38 });
  worker.answer({ id: 1, type: 'connected', pid: 5 });
  assert.deepEqual(s.calls.exits, [[1, 37]]);
  assert.equal(term._pid, 4321);
});

test('pty-spawn: a console that is gone before the exit code is known: the end is told once, with the code', () => {
  for (const [last, code] of [[{ type: 'exit', exitCode: 5 }, 5], [{ type: 'failed', message: 'x, error code: 267' }, 267]]) {
    const s = setUp();
    const term = s.spawner.spawn('a', '');
    const told = [];
    term.on('exit', (exitCode) => told.push(exitCode));
    // What node-pty does when its output closes.
    term.emit('exit', term._agent._exitCode);
    assert.deepEqual(told, []);
    s.workers[0].answer({ id: 1, ...last });
    assert.deepEqual(told, [code]);
  }
  const s = setUp();
  const term = s.spawner.spawn('a', '');
  const told = [];
  term.on('exit', (exitCode) => told.push(exitCode));
  s.workers[0].answer({ id: 1, type: 'exit', exitCode: 3 });
  assert.deepEqual(told, [], 'node-pty tells it, after the last output');
  term.emit('exit', 3);
  assert.deepEqual(told, [3]);
});

test('pty-spawn: a program that ends before its output is connected: node-pty hears of it after that, and the end is told once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const begin = () => {
    const s = setUp({ connected: false });
    const term = s.spawner.spawn('a', '');
    const told = [];
    term.on('exit', (exitCode) => told.push(exitCode));
    s.workers[0].answer({ id: 1, type: 'exit', exitCode: 3 });
    assert.deepEqual([s.calls.exits, told], [[], []]);
    assert.equal(s.spawner.liveCount(), 0, 'a quit does not wait for it');
    return { s, told, term, out: term._agent._outSocket };
  };
  const late = begin();
  late.out.emit('connect');
  await tick();
  assert.deepEqual(late.s.calls.exits, [[1, 3]]);
  assert.deepEqual(late.told, [], 'node-pty tells it, after the last output');
  late.term.emit('exit', 3);
  t.mock.timers.tick(OUTPUT_WAIT_MS);
  assert.deepEqual([late.s.calls.exits, late.told], [[[1, 3]], [3]]);

  const never = begin();
  t.mock.timers.tick(OUTPUT_WAIT_MS);
  assert.deepEqual([never.s.calls.exits, never.told], [[[1, 3]], [3]]);
  assert.match(never.s.log.join(), /never connected/);
  never.out.emit('error', new Error('EPIPE'));
});

test('pty-spawn: a size that node-pty has put off is dropped when the program ended before its first output', () => {
  const end = (isReady) => {
    const s = setUp({ connected: false });
    const term = s.spawner.spawn('a', '');
    term._isReady = isReady;
    term._agent.resize = () => { throw new Error('Cannot resize a pty that has already exited'); };
    s.workers[0].answer({ id: 1, type: 'exit', exitCode: 0 });
    return () => term._agent.resize(100, 30); // what node-pty does with the first output
  };
  assert.doesNotThrow(end(false));
  assert.throws(end(true), /already exited/, 'a caller hears it, as before (pty-guard.js)');
});

test('pty-spawn: no more than max workers, one start each, in order', () => {
  const s = setUp({ max: 2 });
  for (let i = 0; i < 5; i++) s.spawner.spawn('a', '');
  const taken = () => s.workers.map((w) => w.posted.map((m) => m.id));
  assert.deepEqual(taken(), [[1], [2]]);
  s.workers[1].answer({ id: 2, type: 'connected', pid: 2 });
  assert.deepEqual(taken(), [[1], [2, 3]]);
  s.workers[1].answer({ id: 2, type: 'exit', exitCode: 0 });
  assert.deepEqual(taken(), [[1], [2, 3]], 'an end is no free worker');
  s.workers[0].answer({ id: 1, type: 'failed', message: 'x' });
  s.workers[0].answer({ id: 4, type: 'connected', pid: 4 });
  assert.deepEqual(taken(), [[1, 4, 5], [2, 3]]);
});

test('pty-spawn: a program Windows refuses gives its reason in the terminal and ends with the Windows code', async () => {
  const message = 'Cannot create process, error code: 267';
  const s = setUp();
  const term = s.spawner.spawn('a', '');
  s.workers[0].answer({ id: 1, type: 'failed', message });
  const agent = term._agent;
  assert.match(term.text, /could not be started\. Cannot create process, error code: 267\r\n$/);
  assert.equal(agent._exitCode, 267);
  assert.deepEqual(s.calls.kill, [[1, false]]);
  assert.ok(agent._conoutSocketWorker._isDisposed && agent._inSocket.destroyed && agent._outSocket.destroyed);
  assert.equal(s.spawner.liveCount(), 0);

  const early = setUp({ connected: false });
  const second = early.spawner.spawn('a', '');
  early.workers[0].answer({ id: 1, type: 'failed', message: 'no number' });
  await tick();
  assert.equal(second.text, '', 'node-pty would miss the end of an output that is not connected yet');
  assert.equal(early.spawner.liveCount(), 1);
  second._agent._outSocket.connecting = false;
  second._agent._outSocket.emit('connect');
  await tick();
  assert.match(second.text, /no number/);
  assert.equal(second._agent._exitCode, 1);
  assert.equal(second._agent._outSocket.destroyed, true);
});

test('pty-spawn: a start that fails after a Stop does not close the console a second time', () => {
  const s = setUp();
  const term = s.spawner.spawn('a', '');
  term._agent._conoutSocketWorker.dispose();
  s.workers[0].answer({ id: 1, type: 'failed', message: 'x' });
  assert.deepEqual(s.calls.kill, []);
  assert.equal(term._agent._outSocket.destroyed, true);
});

/** A pool as pty-natives.js makes it, with copies that only take notes. */
function copies() {
  const p = { given: [], did: [], made: 0 };
  p.take = () => {
    const name = 'copy' + (++p.made);
    const note = (what) => (...args) => { p.did.push([name, what, ...args]); return { pid: 700 }; };
    return { file: name, native: { startProcess: note('startProcess'), connect: note('connect'), kill: note('kill'), resize: note('resize'), clear: note('clear') } };
  };
  p.give = (copy) => p.given.push(copy.file);
  return p;
}

test('pty-spawn: a terminal with its own copy of the native part is started with it, closed once on a thread, and gives it back when all is over', () => {
  const pool = copies();
  const s = setUp({ pool });
  const { startProcess } = s.native;
  const term = s.spawner.spawn('a', '');
  assert.equal(s.native.startProcess, startProcess);
  const [connecting] = s.workers;
  assert.equal(connecting.posted[0].file, 'copy1');
  connecting.answer({ id: 1, type: 'connected', pid: 8 });
  const agent = term._agent;
  const reader = agent._conoutSocketWorker;
  agent._ptyNative.resize(1, 80, 25, false);
  // As node-pty's agent does it.
  const kill = () => { agent._ptyNative.kill(1, false); reader.dispose(); };
  kill();
  kill();
  agent._ptyNative.resize(1, 90, 25, false);
  assert.deepEqual(pool.did, [['copy1', 'resize', 1, 80, 25, false]], 'nothing touches a console that is being closed');
  assert.equal(s.workers.length, 2);
  const closing = s.workers[1];
  assert.equal(path.basename(closing.file), 'pty-close.js');
  assert.equal(reader._isDisposed, false, 'the output is read until the close is over');
  connecting.answer({ id: 1, type: 'exit', exitCode: 3 });
  assert.deepEqual([s.calls.exits, s.spawner.liveCount(), pool.given], [[[1, 3]], 1, []]);
  closing.given.workerData.claim[0] = 1; // the thread has made the call
  closing.emit('exit', 0);
  assert.deepEqual([reader._isDisposed, s.spawner.liveCount(), pool.given], [true, 0, ['copy1']]);
  assert.equal(pool.did.length, 1);
  assert.deepEqual(s.calls.kill, []);
});

test('pty-spawn: a terminal whose program ended by itself is not closed any more: its copy may belong to another one', () => {
  const pool = copies();
  const s = setUp({ pool });
  const term = s.spawner.spawn('a', '');
  s.workers[0].answer({ id: 1, type: 'connected', pid: 8 });
  s.workers[0].answer({ id: 1, type: 'exit', exitCode: 0 });
  assert.deepEqual(pool.given, ['copy1']);
  term._agent._ptyNative.kill(1, false);
  assert.equal(s.workers.length, 1);
});

test('pty-spawn: prepare writes the copies ahead, and does nothing where every close is made on the main thread', () => {
  const pool = { ...copies(), writeAhead() { this.written = (this.written || 0) + 1; } };
  setUp({ pool }).spawner.prepare();
  assert.equal(pool.written, 1);
  setUp({ pool, mode: 'main' }).spawner.prepare();
  assert.equal(pool.written, 1);
  setUp().spawner.prepare();
});

test('main.js has the copies written ahead once it has a window, and only in the instance that holds the lock', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const at = src.indexOf('    ptyLaunches.prepare();\n');
  assert.ok(at > src.indexOf('const firstWindow = createWindow(') && at < src.indexOf('// end app.whenReady'));
});

test('pty-spawn: endLeft ends by pid what still runs, not one that has ended and is being closed', () => {
  const killed = [];
  const s = setUp({ pool: copies(), processKill: (pid) => killed.push(pid) });
  const terms = [s.spawner.spawn('a', ''), s.spawner.spawn('b', ''), s.spawner.spawn('c', '')];
  s.workers[0].answer({ id: 1, type: 'connected', pid: 11 });
  s.workers[1].answer({ id: 2, type: 'connected', pid: 12 });
  terms[0]._agent._ptyNative.kill(1, false);
  s.workers[0].answer({ id: 1, type: 'exit', exitCode: 0 });
  s.spawner.endLeft();
  assert.deepEqual(killed, [12]);
  assert.match(s.log.at(-1), /^warn \[quit\] pid 12 /);
  assert.equal(s.spawner.closingCount(), 1);
  s.workers.at(-1).emit('exit', 0);
  assert.equal(s.spawner.closingCount(), 0);
});

for (const [name, breakIt] of [
  ['a worker that cannot load', (worker) => { worker.emit('error', new Error('no such module')); worker.emit('exit', 1); }],
  ['a worker with its own copy of the native part', (worker) => worker.answer({ id: 1, type: 'failed', message: 'Invalid pty handle' })],
]) {
  test(`pty-spawn: ${name}: every terminal still gets its program, from the main thread`, () => {
    const s = setUp({ max: 1 });
    const terms = [s.spawner.spawn('a', ''), s.spawner.spawn('b', '')];
    breakIt(s.workers[0]);
    assert.deepEqual(s.calls.connect.map((args) => args[0]), [1, 2]);
    assert.deepEqual(terms.map((term) => term._pid), [900, 900]);
    assert.equal(s.log.filter((line) => line.startsWith('error')).length, 1);
    s.calls.connect[0][5](9);
    assert.deepEqual(s.calls.exits, [[1, 9]]);
    assert.equal(s.spawner.liveCount(), 1);
    s.spawner.spawn('c', '');
    assert.equal(s.workers.length, 1, 'no other worker is tried');
    assert.equal(s.calls.connect.length, 3);
  });
}

test('pty-spawn: what a failed worker had not begun is started at once, not when its thread ends: that waits for its other programs', () => {
  const s = setUp({ max: 1 });
  const [running, second, third] = ['a', 'b', 'c'].map((file) => s.spawner.spawn(file, ''));
  const [worker] = s.workers;
  worker.answer({ id: 1, type: 'connected', pid: 8 });
  worker.emit('error', new Error('x'));
  assert.deepEqual([running, second, third].map((term) => term._pid), [8, 900, 900]);
  assert.deepEqual(s.calls.exits, []);
  assert.equal(s.spawner.creatingCount(), 0);
  worker.emit('exit', 1);
  assert.deepEqual(s.calls.exits, [[1, 1]], 'only the one it had');
  assert.equal(s.calls.connect.length, 2, 'none is started twice');
});

test('pty-spawn: onStarted says whether the program came, at once when that is known', () => {
  const s = setUp();
  const [good, bad] = [s.spawner.spawn('a', ''), s.spawner.spawn('b', '')];
  const said = [];
  const ask = (name, term) => s.spawner.onStarted(term, (started, reason) => said.push([name, started, ...(reason ? [reason] : [])]));
  ask('good', good);
  ask('bad', bad);
  assert.deepEqual(said, []);
  assert.equal(s.spawner.creatingCount(), 2);
  s.workers[0].answer({ id: 1, type: 'connected', pid: 8 });
  s.workers[1].answer({ id: 2, type: 'failed', message: 'x' });
  assert.deepEqual(said, [['good', true], ['bad', false, 'x']]);
  assert.equal(s.spawner.creatingCount(), 0);
  s.workers[0].answer({ id: 1, type: 'exit', exitCode: 0 });
  ask('good later', good);
  ask('bad later', bad);
  assert.deepEqual(said.slice(2), [['good later', true], ['bad later', false, 'x']]);

  const plain = setUp({ mode: 'main' });
  plain.spawner.onStarted(plain.spawner.spawn('a', ''), (started) => said.push(started));
  assert.equal(said[4], true, 'node-pty alone would have thrown');
});

test('pty-spawn: a terminal is made under the lock, and the lock is free after a throw too', () => {
  const s = setUp();
  s.spawner.spawn('a', '');
  const { lock } = s.workers[0].given.workerData;
  const make = s.pty.spawn;
  let during = null;
  s.pty.spawn = (...args) => { during = lock[0]; return make(...args); };
  s.spawner.spawn('b', '');
  assert.deepEqual([during, lock[0]], [1, 0]);
  s.pty.fail = new Error('x');
  assert.throws(() => s.spawner.spawn('c', ''));
  assert.equal(lock[0], 0);
});

test('pty-spawn: the worker holds the lock while connect looks up the terminal, and not for the rest of the call', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pty-connect-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const stub = path.join(dir, 'utils.js');
  // As conpty.cc: the lookup by id, then the environment, then the slow part.
  fs.writeFileSync(stub, `const { lock } = require('worker_threads').workerData;
    exports.loadNativeModule = () => ({ module: { connect(id, commandLine, cwd, env) {
      const atLookup = lock[0];
      const values = env.map(String);
      return { pid: JSON.stringify([id, commandLine, cwd, Array.isArray(env), values, atLookup, lock[0]]) };
    } } });`);
  const lock = newLock();
  assert.equal(take(lock), true);
  assert.equal(take(lock, 1), false);
  const worker = new Worker(path.join(__dirname, '..', 'workers', 'pty-connect.js'), { workerData: { utilsPath: stub, lock } });
  t.after(() => worker.terminate());
  const answers = [];
  worker.on('message', (message) => answers.push(message));
  const answered = async (count) => { while (answers.length < count) await once(worker, 'message'); };
  worker.postMessage({ id: 1, args: [1, 'a.exe', 'C:\\w', ['A=1', 'B=2'], false] });
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(answers.length, 0, 'it waits for the lock');
  release(lock);
  await answered(1);
  assert.deepEqual(JSON.parse(answers[0].pid), [1, 'a.exe', 'C:\\w', true, ['A=1', 'B=2'], 1, 0]);
  worker.postMessage({ id: 2, args: [2, 'a.exe', 'C:\\w', [], false] });
  await answered(2);
  assert.equal(lock[0], 0, 'free after a connect that read nothing');
});

test('pty-spawn: a worker that ends later reports the end of its terminals, so none stays "running" for good', () => {
  const s = setUp();
  s.spawner.spawn('a', '');
  s.workers[0].answer({ id: 1, type: 'connected', pid: 8 });
  s.workers[0].emit('exit', 1);
  assert.deepEqual(s.calls.exits, [[1, 1]]);
  assert.equal(s.calls.connect.length, 0, 'it had its program');
});

for (const options of [{ platform: 'linux' }, { mode: 'main' }]) {
  test(`pty-spawn: ${JSON.stringify(options)}: node-pty alone`, async () => {
    const s = setUp(options);
    assert.equal(s.spawner.spawn('a', '')._pid, 900);
    assert.equal(s.workers.length, 0);
    assert.equal(s.spawner.liveCount(), 0);
    assert.equal(await s.spawner.whenAllEnded(1), true);
  });
}

test('pty-spawn: whenAllEnded waits for every program, those still waiting for a worker too', async () => {
  const s = setUp({ max: 1 });
  assert.equal(await s.spawner.whenAllEnded(1), true);
  s.spawner.spawn('a', '');
  s.spawner.spawn('b', '');
  assert.equal(await s.spawner.whenAllEnded(5), false);
  let answer = null;
  const all = s.spawner.whenAllEnded(5000).then((value) => { answer = value; });
  s.workers[0].answer({ id: 1, type: 'connected', pid: 1 });
  s.workers[0].answer({ id: 1, type: 'exit', exitCode: 0 });
  await tick();
  assert.equal(answer, null);
  s.workers[0].answer({ id: 2, type: 'connected', pid: 2 });
  s.workers[0].answer({ id: 2, type: 'exit', exitCode: 0 });
  await all;
  assert.equal(answer, true);
});

test('pty-spawn: endStarting drops what no worker has taken, and ends a program that has written nothing: node-pty holds its close back', () => {
  const killed = [];
  const s = setUp({ max: 3, processKill: (pid) => killed.push(pid) });
  const terms = Array.from({ length: 6 }, () => s.spawner.spawn('a', ''));
  s.workers[0].answer({ id: 1, type: 'connected', pid: 11 });
  s.workers[1].answer({ id: 2, type: 'connected', pid: 12 });
  terms[0]._isReady = true; // 1 has written, 2 has not, 3 to 5 are being created, 6 waits
  s.spawner.endStarting();
  assert.deepEqual(killed, [12]);
  assert.deepEqual(terms.map((term) => term._agent._outSocket.destroyed), [false, false, false, false, false, true]);
  s.workers[2].answer({ id: 3, type: 'connected', pid: 13 });
  assert.deepEqual(killed, [12, 13]);
});

test('pty-spawn: a slow start is an info line, a quick one a debug line', () => {
  for (const [ms, level, consoleMs] of [[SLOW_START_MS, 'info', 0], [SLOW_START_MS - 1, 'debug', 0], [1, 'info', SLOW_START_MS]]) {
    const times = [0, consoleMs];
    const s = setUp({ now: () => (times.length > 1 ? times.shift() : times[0]) });
    s.spawner.spawn('a', '');
    s.workers[0].answer({ id: 1, type: 'connected', pid: 12, ms });
    assert.equal(s.log.length, 1);
    assert.match(s.log[0], new RegExp(`^${level} \\[pty-spawn\\] id=1 pid=12 console=${consoleMs}ms queued=0ms create=${ms}ms$`));
  }
});

test('node-pty shape (installed): the private names pty-spawn.js rests on are there', () => {
  const lib = path.join(__dirname, '..', 'node_modules', 'node-pty', 'lib');
  const agent = fs.readFileSync(path.join(lib, 'windowsPtyAgent.js'), 'utf8');
  assert.ok(agent.includes("utils_1.loadNativeModule('conpty').module"));
  assert.ok(agent.includes('this._ptyNative.connect(this._pty, commandLine, cwd, env, this._useConptyDll, function (c) { return _this._$onProcessExit(c); });'));
  for (const name of ['_innerPid', '_exitCode', '_conoutSocketWorker', '_inSocket', '_outSocket']) {
    assert.ok(agent.includes('this.' + name), name);
  }
  // The lock is let go when connect reads the environment, so the lookup has to come first.
  const native = fs.readFileSync(path.join(lib, '..', 'src', 'win', 'conpty.cc'), 'utf8');
  const connect = native.slice(native.indexOf('static Napi::Value PtyConnect('), native.indexOf('static Napi::Value PtyResize('));
  const lookup = connect.indexOf('get_pty_baton(id)');
  const read = connect.indexOf('envValues.Get(i)');
  assert.ok(lookup > 0 && read > lookup && connect.indexOf('CreateProcessW(') > read);
  assert.ok(fs.readFileSync(path.join(lib, 'windowsConoutConnection.js'), 'utf8').includes('this._isDisposed = true'));
  const terminal = fs.readFileSync(path.join(lib, 'windowsTerminal.js'), 'utf8');
  assert.ok(terminal.includes('_this._pid = _this._agent.innerPid;'));
  assert.ok(terminal.includes("_this.emit('exit', _this._agent.exitCode);"));
});

// A start that node-pty itself breaks off leaves a thread nobody can reach, and
// this process would wait for it. The timer alone keeps nothing alive.
test.after(() => { setTimeout(() => process.exit(), 5000).unref(); });

const onWindows = { skip: process.platform !== 'win32' && 'Windows only', timeout: 60000 };

/** The real node-pty and a real worker. What a failed test leaves is ended: this process would wait for it for good. */
function real(t) {
  const terms = [];
  t.after(() => {
    for (const term of terms) {
      if (term.pid > 0) try { process.kill(term.pid); } catch {}
      if (!term._agent._conoutSocketWorker._isDisposed) term._agent._conoutSocketWorker.dispose();
      term._agent._inSocket.destroy();
      term._agent._outSocket.destroy();
    }
  });
  const errors = [];
  const log = { info() {}, debug() {}, warn() {}, error: (text) => errors.push(text) };
  const spawner = createPtySpawner({ pty: require('node-pty'), log });
  const run = (code, options) => new Promise((resolve) => {
    const term = spawner.spawn(process.execPath, ['-e', code], { cols: 120, rows: 30, cwd: os.tmpdir(), ...options });
    terms.push(term);
    let text = '';
    term.onData((data) => { text += data; });
    term.onExit(({ exitCode }) => {
      resolve({ text, exitCode, pid: term.pid });
      // node-pty keeps a thread and a socket of a terminal whose program ended by
      // itself, and this process would wait for them for good.
      if (!term._agent._conoutSocketWorker._isDisposed) closePty(term);
      term._agent._inSocket.destroy();
    });
  });
  return { errors, run, spawner };
}

test('pty-spawn (real): output, exit code and pid of several at once', onWindows, async (t) => {
  const { errors, run, spawner } = real(t);
  const all = await Promise.all([37, 38, 39].map((code) => run(`console.log('hello ' + ${code}); process.exit(${code})`)));
  assert.deepEqual(all.map((r) => r.exitCode), [37, 38, 39]);
  for (const r of all) { assert.match(r.text, new RegExp('hello ' + r.exitCode)); assert.ok(r.pid > 0); }
  assert.equal(await spawner.whenAllEnded(1), true);
  assert.deepEqual(errors, []);
});

test('pty-spawn (real): a program that has long ended when its output is connected: its text and its code', onWindows, async (t) => {
  // The thread that connects it can be that late on a busy computer.
  const { ConoutConnection } = require('node-pty/lib/windowsConoutConnection');
  const { connectSocket } = ConoutConnection.prototype;
  t.mock.method(ConoutConnection.prototype, 'connectSocket', function (socket) { setTimeout(() => connectSocket.call(this, socket), 2500); });
  const { errors, run } = real(t);
  const { text, exitCode } = await run("console.log('no such option'); process.exit(37)");
  assert.equal(exitCode, 37);
  assert.match(text, /no such option/);
  assert.deepEqual(errors, []);
});

test('pty-spawn (real): a folder that is not there is said in the terminal', onWindows, async (t) => {
  const { errors, run } = real(t);
  const r = await run('1', { cwd: path.join(os.tmpdir(), 'no-such-folder-here') });
  assert.equal(r.exitCode, 267);
  assert.match(r.text, /could not be started.*error code: 267/);
  assert.deepEqual(errors, []);
});
