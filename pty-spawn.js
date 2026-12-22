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

const WORKER_FILE = path.join(__dirname, 'workers', 'pty-connect.js');
/** From here on a start is an info line in the log, below it a debug line. */
const SLOW_START_MS = 500;
/** A worker holds the lock for microseconds. Should one ever keep it, the main thread goes on without. */
const LOCK_WAIT_MS = 1000;

/**
 * createPtySpawner({ pty, log, mode, max })
 *   pty    node-pty
 *   mode   'main': plain pty.spawn, as off Windows
 *   max    how many programs are created at the same time; the rest wait in order
 * The others are for the tests.
 */
function createPtySpawner({
  pty, log, mode, max = 4, platform = process.platform,
  native = null, utilsPath = null, WorkerClass = Worker, now = () => performance.now(),
  processKill = (pid) => process.kill(pid),
}) {
  let onMain = platform !== 'win32' || mode === 'main';
  const jobs = new Map(); // terminal id → job, from the spawn until its program has ended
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

  function forget(job) {
    jobs.delete(job.id);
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
    forget(job);
    job.onExit(exitCode);
  }

  /** No program came. The terminal says why and ends the way it would have with one. */
  function failed(job, message) {
    const { term } = job;
    const agent = term._agent;
    const out = agent._outSocket;
    log.warn(`[pty-spawn] id=${job.id} not started: ${message}`);
    settle(job, false, message);
    const end = () => {
      forget(job);
      term.emit('data', `\r\x1b[KThe program could not be started. ${message}\r\n`);
      agent._exitCode = Number((/error code: (\d+)/.exec(message) || [])[1] || 1);
      // A Stop has closed the console already, and closing it twice is not safe.
      if (!agent._conoutSocketWorker._isDisposed) {
        native.kill(job.id, job.args[4]);
        agent._conoutSocketWorker.dispose();
      }
      agent._inSocket.destroy();
      out.destroy();
    };
    // node-pty listens for the end of its output only once that is connected.
    if (!out.destroyed && (out.connecting || out.pending)) out.once('connect', () => setImmediate(end));
    else end();
  }

  function connectOnMain(job) {
    const started = now();
    if (job.takenAt === null) job.takenAt = started;
    let pid;
    try {
      ({ pid } = native.connect(...job.args, (exitCode) => ended(job, exitCode)));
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
      slot.worker.postMessage({ id: job.id, args: job.args });
    }
  }

  function loadNative() {
    if (native) return;
    try {
      utilsPath = require.resolve('node-pty/lib/utils');
      native = require(utilsPath).loadNativeModule('conpty').module;
    } catch (error) {
      giveUp(error.message);
    }
  }

  function spawn(file, args, options) {
    if (!onMain) loadNative();
    if (onMain) return pty.spawn(file, args, options);
    const connect = native.connect;
    let kept = null;
    let term;
    native.connect = (...given) => { kept = given; return { pid: 0 }; };
    const began = now();
    const locked = take(lock, LOCK_WAIT_MS);
    try {
      term = pty.spawn(file, args, options);
    } finally {
      if (locked) release(lock);
      native.connect = connect;
    }
    if (!kept) return term; // Windows before ConPTY: nothing was put off
    const onExit = kept.pop();
    const queuedAt = now();
    const job = {
      id: kept[0], args: kept, term, onExit, consoleMs: queuedAt - began, queuedAt, takenAt: null, slot: null,
      started: null, onStarted: [],
    };
    jobs.set(job.id, job);
    jobOf.set(term, job);
    queue.push(job);
    pump();
    return term;
  }

  /** How many terminals have a program, or will have one. Counts nothing in the mode 'main'. */
  const liveCount = () => jobs.size;

  /** How many programs Windows is creating at this moment. Nothing can break that off, not even the exit of the app. */
  const creatingCount = () => workers.filter((w) => w.job).length;

  /** Calls tell(true) once the terminal has its program, tell(false, reason) when it gets none: at once when that is known. */
  function onStarted(term, tell) {
    const job = jobOf.get(term);
    if (job && job.started === null) job.onStarted.push(tell);
    else tell(!job || job.started, job?.reason);
  }

  /** node-pty holds a close back until the first output, which may never come. */
  function endSilent(job) {
    const { _isReady: ready, _pid: pid } = job.term;
    if (ready || !(pid > 0)) return;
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

  /** true as soon as every program has ended, false after ms. */
  function whenAllEnded(ms) {
    if (!jobs.size) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiters = waiters.filter((w) => w !== done); resolve(false); }, ms);
      const done = (answer) => { clearTimeout(timer); resolve(answer); };
      waiters.push(done);
    });
  }

  return { spawn, onStarted, liveCount, creatingCount, endStarting, whenAllEnded };
}

module.exports = { createPtySpawner, SLOW_START_MS };
