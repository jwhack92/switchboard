'use strict';
// pty-spawn.js: starts terminals on Windows without holding the main thread.
//
// node-pty 1.1.0 starts a terminal in two native calls. startProcess makes the
// console (about 20 ms). connect creates the program in it, and that call holds
// its thread for as long as Windows takes: 2-3 s for claude.exe where a security
// product inspects each new process, 15 s and more at times. On the main thread
// every window of the app stands still for that time.
//
// spawn() here has node-pty's signature and gives node-pty's own terminal at
// once. For the length of that one call node-pty's connect is replaced by a
// function that keeps its arguments, and the real one then runs on a worker
// thread (workers/pty-connect.js). Until it has answered, the terminal's pid is
// 0; node-pty itself holds typing, sizes and a kill back until the first output.
// A close holds its thread too: until the program has ended, 0.3 s for claude and
// 5 s for one that does not react. So each close has a worker thread of its own
// (workers/pty-close.js) and all of a quit run side by side. That is safe only
// with a copy of node-pty's native part per terminal (pty-natives.js); a terminal
// without one is closed on the main thread, as node-pty does it.
//
// The one visible difference: a program Windows refuses to start (a bad folder,
// not a program) is no throw any more, but a reason in the terminal and an exit.
// Who has to know which of the two it became asks onStarted().
//
// This rests on private names of node-pty; test/pty-spawn.test.js checks them in
// the installed version, which package.json pins. SWITCHBOARD_PTY_CONNECT=main
// in the environment turns it off.

const path = require('path');
const { Worker } = require('worker_threads');
const { newLock, take, release } = require('./native-lock');
const { createNativePool } = require('./pty-natives');

const WORKER_FILE = path.join(__dirname, 'workers', 'pty-connect.js');
const CLOSE_FILE = path.join(__dirname, 'workers', 'pty-close.js');
/** From here on a start is an info line in the log, below it a debug line. */
const SLOW_START_MS = 500;
/** A worker holds the lock for microseconds. Should one ever keep it, the main thread goes on without. */
const LOCK_WAIT_MS = 1000;
/** The output of a terminal is connected within a tenth of a second, on a busy computer within a few. After this it never is. */
const OUTPUT_WAIT_MS = 15000;

/**
 * createPtySpawner({ pty, log, mode, copiesDir, max })
 *   pty    node-pty
 *   mode   'main': plain pty.spawn, as off Windows
 *   copiesDir  a folder for the copies of pty-natives.js; without one every close
 *          is made on the main thread
 *   max    how many programs are created at the same time; the rest wait in order
 * The others are for the tests.
 */
function createPtySpawner({
  pty, log, mode, copiesDir = null, max = 4, platform = process.platform,
  native = null, utilsPath = null, pool = null, WorkerClass = Worker, now = () => performance.now(),
  processKill = (pid) => process.kill(pid),
}) {
  let onMain = platform !== 'win32' || mode === 'main';
  const jobs = new Map(); // id → job, from the spawn until its program has ended and no close is under way
  let lastId = 0;
  const jobOf = new WeakMap(); // terminal → its job, also after the end
  const queue = [];       // jobs no worker has taken yet
  const workers = [];     // { worker, job }: job is the one it creates now
  const lock = newLock();
  let waiters = [];
  let quitting = false;

  /** From now on the main thread does it, as node-pty does. Slow, but a terminal gets its program. */
  function giveUp(reason) {
    if (onMain) return;
    onMain = true;
    log.error('[pty-spawn] programs are started on the main thread from now on: ' + reason);
  }

  function forgetIfOver(job) {
    if (!job.ended || job.close === 'under way') return;
    jobs.delete(job.id);
    if (job.copy) pool.give(job.copy);
    job.copy = null;
    if (jobs.size) return;
    for (const done of waiters.splice(0)) done(true);
  }

  /** The program is there (true), or none will come (false, and Windows' reason). */
  function settle(job, started, reason) {
    job.started = started;
    job.reason = reason;
    for (const tell of job.onStarted.splice(0)) tell(started, reason);
  }

  function connected(job, pid, ms) {
    job.term._agent._innerPid = pid;
    job.term._pid = pid;
    const line = `[pty-spawn] id=${job.id} pid=${pid} console=${Math.round(job.consoleMs)}ms queued=${Math.round(job.takenAt - job.queuedAt)}ms create=${Math.round(ms)}ms`;
    if (Math.max(ms, job.consoleMs) >= SLOW_START_MS) log.info(line); else log.debug(line);
    if (quitting) endSilent(job);
    settle(job, true);
  }

  function ended(job, exitCode) {
    if (job.ended) return;
    job.ended = true;
    // node-pty puts a size off until the first output, and throws at it then, where nobody can catch it.
    if (!job.term._isReady) job.term._agent.resize = () => {};
    forgetIfOver(job);
    onceConnected(job, (isConnected) => {
      job.told = true;
      job.onExit(exitCode);
      if (job.exitHeld || !isConnected) job.term.emit('exit', exitCode);
    });
  }

  const isWaiting = (out) => !out.destroyed && (out.connecting || out.pending);

  /**
   * A second after the end node-pty closes the output, and it tells the end when that
   * is closed. It listens for that only from the moment the output is connected: a
   * program that ended before, on a busy computer, seemed to run for good, or what it
   * printed was lost and an error thrown. So node-pty hears of the end after that.
   */
  function onceConnected({ id, term }, act) {
    const { _outSocket: out, _conoutSocketWorker: reader } = term._agent;
    if (!isWaiting(out)) { act(true); return; }
    const onConnect = () => { clearTimeout(limit); setImmediate(act, true); };
    const limit = setTimeout(() => {
      log.warn(`[pty-spawn] id=${id} ended, and its output was never connected`);
      out.off('connect', onConnect);
      out.on('error', () => {});
      reader.connectSocket = () => {};
      act(false);
    }, OUTPUT_WAIT_MS);
    limit.unref?.();
    out.once('connect', onConnect);
  }

  /**
   * node-pty tells the end of a terminal when its output closes, with the exit
   * code it has by then. In a close that can be before the worker has reported the
   * code, so it is told after that.
   */
  function holdExitForCode(job) {
    const { emit } = job.term;
    job.term.emit = (name, ...args) => {
      if (name !== 'exit' || job.told) return emit.call(job.term, name, ...args);
      job.exitHeld = true;
      return true;
    };
  }

  /**
   * node-pty's kill of a console, for a terminal with its own copy: at most once,
   * and on a thread of its own. There are never more of these threads than
   * terminals, and node-pty has a thread for each terminal anyway.
   */
  function closeOffMain(job) {
    if (job.ended || job.close !== 'none') return;
    job.close = 'under way';
    const agent = job.term._agent;
    agent._closing = true;
    // node-pty lets its reader go as soon as kill() is back. The console waits
    // for ever when nobody reads what is still printed, so it goes after the close.
    const reader = agent._conoutSocketWorker;
    const { dispose } = reader;
    reader.dispose = () => {};
    const { file, native: own } = job.copy;
    const id = job.args[0];
    const claim = new Int32Array(new SharedArrayBuffer(4));
    let reason = 'its worker has ended';
    const done = () => {
      if (Atomics.compareExchange(claim, 0, 0, 1) === 0) {
        log.error(`[pty-spawn] id=${job.id} closed on the main thread: ${reason}`);
        try { own.kill(id, false); } catch (error) { log.error(`[pty-spawn] id=${job.id} not closed: ${error.message}`); }
      }
      job.close = 'done';
      agent._closing = false;
      reader.dispose = dispose;
      reader.dispose();
      forgetIfOver(job);
    };
    try {
      const worker = new WorkerClass(CLOSE_FILE, { workerData: { file, id, claim } });
      worker.on('error', (error) => { reason = String((error && error.message) || error); });
      worker.once('exit', done);
      worker.unref();
    } catch (error) {
      reason = error.message;
      done();
    }
  }

  /** What the terminal's agent calls from now on. Once the close was asked for, the console may be gone at any moment. */
  function useCopy(job) {
    const { native: own } = job.copy;
    const whileOpen = (name) => (...args) => { if (job.close === 'none') own[name](...args); };
    job.term._agent._ptyNative = { resize: whileOpen('resize'), clear: whileOpen('clear'), kill: () => closeOffMain(job) };
  }

  /** No program came. The terminal says why and ends the way it would have with one. */
  function failed(job, message) {
    const { term } = job;
    const agent = term._agent;
    const out = agent._outSocket;
    log.warn(`[pty-spawn] id=${job.id} not started: ${message}`);
    settle(job, false, message);
    const end = () => {
      if (job.copy) closeOffMain(job);
      // A Stop has closed the console already, and closing it twice is not safe.
      else if (!agent._conoutSocketWorker._isDisposed) {
        native.kill(job.args[0], job.args[4]);
        agent._conoutSocketWorker.dispose();
      }
      job.ended = job.told = true;
      forgetIfOver(job);
      term.emit('data', `\r\x1b[KThe program could not be started. ${message}\r\n`);
      agent._exitCode = Number((/error code: (\d+)/.exec(message) || [])[1] || 1);
      if (job.exitHeld) term.emit('exit', agent._exitCode);
      agent._inSocket.destroy();
      out.destroy();
    };
    // node-pty listens for the end of its output only once that is connected.
    if (isWaiting(out)) out.once('connect', () => setImmediate(end));
    else end();
  }

  function connectOnMain(job) {
    const started = now();
    if (job.takenAt === null) job.takenAt = started;
    let pid;
    try {
      ({ pid } = (job.copy ? job.copy.native : native).connect(...job.args, (exitCode) => ended(job, exitCode)));
    } catch (error) {
      failed(job, String((error && error.message) || error));
      return;
    }
    connected(job, pid, now() - started);
  }

  function onMessage(slot, message) {
    const job = jobs.get(message.id);
    if (message.type !== 'exit') slot.job = null;
    if (job) {
      if (message.type === 'connected') connected(job, message.pid, message.ms);
      else if (message.type === 'exit') ended(job, message.exitCode);
      else if (message.message.includes('Invalid pty handle')) {
        // The worker has its own copy of node-pty's native part.
        giveUp(message.message);
        connectOnMain(job);
      } else failed(job, message.message);
    }
    pump();
  }

  /** Workers are never ended here, so one that is gone has failed. What it had not begun is done here. */
  function dropWorker(slot, reason) {
    giveUp(reason);
    if (workers.includes(slot)) workers.splice(workers.indexOf(slot), 1);
    const unfinished = slot.job;
    slot.job = null;
    if (unfinished) {
      unfinished.slot = null;
      connectOnMain(unfinished);
    }
    pump();
  }

  /**
   * The thread has ended. node-pty makes it wait for every program it started
   * (measured: the event came 6 s after the error, with the program's end), but
   * reports none of those ends any more.
   */
  function onWorkerExit(slot) {
    dropWorker(slot, 'a worker has ended');
    for (const job of [...jobs.values()]) if (job.slot === slot) ended(job, 1);
  }

  function addWorker() {
    const slot = { worker: new WorkerClass(WORKER_FILE, { workerData: { utilsPath, lock } }), job: null };
    slot.worker.on('message', (message) => onMessage(slot, message));
    slot.worker.on('error', (error) => dropWorker(slot, String((error && error.message) || error)));
    slot.worker.on('exit', () => onWorkerExit(slot));
    slot.worker.unref();
    workers.push(slot);
    return slot;
  }

  function pump() {
    while (queue.length) {
      let slot = null;
      if (!onMain) {
        slot = workers.find((w) => !w.job);
        if (!slot && workers.length >= max) return;
        try { slot = slot || addWorker(); } catch (error) { giveUp(error.message); }
      }
      const job = queue.shift();
      if (!slot) { connectOnMain(job); continue; }
      job.takenAt = now();
      job.slot = slot;
      slot.job = job;
      slot.worker.postMessage({ id: job.id, args: job.args, ...(job.copy && { file: job.copy.file }) });
    }
  }

  function loadNative() {
    if (native) return;
    try {
      utilsPath = require.resolve('node-pty/lib/utils');
      const loaded = require(utilsPath).loadNativeModule('conpty');
      native = loaded.module;
      if (copiesDir) pool = createNativePool({ source: path.join(path.dirname(utilsPath), loaded.dir, 'conpty.node'), dir: copiesDir, log });
    } catch (error) {
      giveUp(error.message);
    }
  }

  /** Once, at the start of the app: the first terminals then find their copies on disk. */
  function prepare() {
    if (!onMain) loadNative();
    if (!onMain && pool) pool.writeAhead();
  }

  function spawn(file, args, options) {
    if (!onMain) loadNative();
    if (onMain) return pty.spawn(file, args, options);
    const { connect, startProcess } = native;
    const copy = pool && pool.take();
    let kept = null;
    let term;
    native.connect = (...given) => { kept = given; return { pid: 0 }; };
    if (copy) native.startProcess = copy.native.startProcess;
    const began = now();
    const locked = take(lock, LOCK_WAIT_MS);
    try {
      term = pty.spawn(file, args, options);
    } finally {
      if (locked) release(lock);
      native.connect = connect;
      if (copy) native.startProcess = startProcess;
      if (copy && !kept) pool.give(copy);
    }
    if (!kept) return term; // Windows before ConPTY: nothing was put off
    const onExit = kept.pop();
    const queuedAt = now();
    const job = {
      id: ++lastId, args: kept, copy, term, onExit, consoleMs: queuedAt - began, queuedAt, takenAt: null, slot: null,
      started: null, onStarted: [], ended: false, told: false, exitHeld: false, close: 'none', // 'none' | 'under way' | 'done'
    };
    if (copy) useCopy(job);
    holdExitForCode(job);
    jobs.set(job.id, job);
    jobOf.set(term, job);
    queue.push(job);
    pump();
    return term;
  }

  /** How many terminals have a program, will have one, or are being closed. Counts nothing in the mode 'main'. */
  const liveCount = () => jobs.size;

  /** How many programs Windows is creating at this moment. Nothing can break that off, not even the exit of the app. */
  const creatingCount = () => workers.filter((w) => w.job).length;

  /** How many consoles Windows is closing at this moment, on threads the exit of the app waits for. */
  const closingCount = () => [...jobs.values()].filter((job) => job.close === 'under way').length;

  /** Calls tell(true) once the terminal has its program, tell(false, reason) when it gets none: at once when that is known. */
  function onStarted(term, tell) {
    const job = jobOf.get(term);
    if (job && job.started === null) job.onStarted.push(tell);
    else tell(!job || job.started, job?.reason);
  }

  /** node-pty holds a close back until the first output, which may never come. */
  function endSilent(job) {
    const { _isReady: ready, _pid: pid } = job.term;
    if (job.ended || ready || !(pid > 0)) return;
    try { processKill(pid); } catch {}
  }

  /**
   * For a quit, after every terminal was closed: what has not begun is not begun
   * any more, and a program that has written nothing yet is ended, now or as soon
   * as it is there.
   */
  function endStarting() {
    quitting = true;
    for (const job of queue.splice(0)) failed(job, 'The app is closing.');
    for (const job of jobs.values()) endSilent(job);
  }

  /** For a quit: ends the programs that are still there, by their pid. */
  function endLeft() {
    for (const { ended: over, term: { _pid: pid } } of jobs.values()) {
      if (over || !(pid > 0)) continue;
      log.warn(`[quit] pid ${pid} has not ended since its terminal was closed, so it was ended.`);
      try { processKill(pid); } catch {}
    }
  }

  /** true as soon as every program has ended and every close is over, false after ms. */
  function whenAllEnded(ms) {
    if (!jobs.size) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiters = waiters.filter((w) => w !== done); resolve(false); }, ms);
      const done = (answer) => { clearTimeout(timer); resolve(answer); };
      waiters.push(done);
    });
  }

  return { spawn, prepare, onStarted, liveCount, creatingCount, closingCount, endStarting, endLeft, whenAllEnded };
}

module.exports = { createPtySpawner, SLOW_START_MS, OUTPUT_WAIT_MS };
