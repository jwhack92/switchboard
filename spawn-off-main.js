'use strict';
// spawn-off-main.js: starts programs on a worker thread, and stays in touch with them.
//
// To start a process is a synchronous call. On Windows, where a security product looks at each
// new one, it holds its thread 0.6 to 0.9 s for an electron.exe and 0.1 to 0.3 s for a small
// program. On the main thread every window and every terminal waits for that.
//
//   spawn(file, args, options)      as those of child_process, for the main process. Nothing
//   fork(script, args, options)     has started yet when they are back: `pid` is there from the
//   execFile(file, args, options, done)   event 'spawn' on, and what cannot start says 'error'.
//   finishStarts()                  waits here for the starts that are under way (before a quit)
//
// options.record, for a program that a stop must find: { dir, cwd, tag, cmdlineNeedle }, dir being the
// folder of driver-store.js. It is in the registry (driver-custody.js) before 'spawn', and one that cannot
// be written there is ended and says 'error' with the code NOT_RECORDED.
//
// Which programs may still be started elsewhere: test/starts-off-main.test.js. For one answer
// of one program exec-off-main.js is enough, and git has git-off-main.js.
//
// One worker for all. It is made with the first program and goes a minute after the last one.
// With the app every pipe and channel to a program closes, as it did when the main thread had them.

const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough, Writable } = require('stream');
const { Worker, MessageChannel, SHARE_ENV, receiveMessageOnPort } = require('worker_threads');

const WORKER_FILE = path.join(__dirname, 'workers', 'spawn.js');
const KEEP_MS = 60_000;
// Right after a cold boot one start took over 8 s.
const FINISH_MS = 15_000;
// After the worker has died: how long the end of its programs is waited for before it is told.
const GONE_MS = 2_000;
const GONE_LOOK_MS = 50;

let host = null; // { port, worker, children: id → Child, asked: id → done, starts, returned, idle }
let lastId = 0;

const asError = (from) => Object.assign(new Error(from.message), from);
const isThere = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

/** What an app needs of a ChildProcess. */
class Child extends EventEmitter {
  constructor(owner, id, options, isFork) {
    super();
    Object.assign(this, { pid: undefined, exitCode: null, signalCode: null, killed: false });
    this._owner = owner;
    this._id = id;
    this._over = false;       // it has ended, or never began
    this._toEnd = null;       // the signal of a kill() that came before there was anything to end
    this._holds = true;       // keeps this process alive, until unref()
    this._isDetached = options.detached === true;
    this._sent = new Map();   // number of a message → done
    const { stdio = 'pipe' } = options;
    const isPipe = (at) => !isFork && ((Array.isArray(stdio) ? stdio[at] : stdio) ?? 'pipe') === 'pipe';
    this.stdin = isPipe(0) ? new Writable({
      decodeStrings: true,
      write: (chunk, _encoding, done) => { this._tell({ input: chunk }); done(); },
      final: (done) => { this._tell({ input: null }); done(); },
    }) : null;
    this.stdin?.on('error', () => {}); // one that ends before it has read all is no fault of the app
    this.stdout = isPipe(1) ? new PassThrough() : null;
    this.stderr = isPipe(2) ? new PassThrough() : null;
  }

  _tell(message) { if (!this._over) this._owner.port.postMessage({ id: this._id, ...message }); }

  /** Ends it from here and not by the worker, which can be in the middle of another start, or gone a moment later in a quit. */
  kill(signal = 'SIGTERM') {
    if (this._over) return false;
    this.killed = true;
    if (this.pid === undefined) { this._toEnd = signal; return true; }
    try { process.kill(this.pid, signal); } catch { return false; }
    this._endedBy = signal;
    return true;
  }

  send(message, done = () => {}) {
    if (this._over) { setImmediate(done, Object.assign(new Error('Channel closed'), { code: 'ERR_IPC_CHANNEL_CLOSED' })); return false; }
    const number = ++lastId;
    this._sent.set(number, done);
    this._tell({ send: message, number });
    return true;
  }

  ref() { this._holds = true; holdOrRest(this._owner); }
  unref() { this._holds = false; holdOrRest(this._owner); }

  _started(pid) {
    this.pid = pid;
    if (this._toEnd) this.kill(this._toEnd);
    this.emit('spawn');
  }

  /** Windows only says 1 for a program that was ended. As in child_process: by which signal, when it was kill(). */
  _told(code, signal) { return process.platform === 'win32' && this._endedBy && code === 1 && !signal ? [null, this._endedBy] : [code, signal]; }

  _ended(...told) {
    if (this._over) return;
    const [code, signal] = this._told(...told);
    Object.assign(this, { _over: true, exitCode: code, signalCode: signal });
    this._unheard();
    this.emit('exit', code, signal);
    // As in child_process: what nobody reads is let go now, or the worker would hold it, and 'close' never come.
    for (const stream of [this.stdout, this.stderr]) if (stream && !stream.listenerCount('data') && !stream.listenerCount('readable')) stream.resume();
  }

  /** It never began. */
  _failed(error) {
    if (this._over) return;
    this._over = true;
    this._unheard();
    this.emit('error', error);
  }

  _unheard() {
    const left = [...this._sent.values()];
    this._sent.clear();
    for (const done of left) done(Object.assign(new Error('Channel closed'), { code: 'ERR_IPC_CHANNEL_CLOSED' }));
  }

  /** After the last of its output has been given to whoever listens. */
  _closed(...told) {
    const [code, signal] = this._told(...told);
    let open = 1;
    const one = () => { if (--open === 0) this.emit('close', code, signal); };
    for (const stream of [this.stdout, this.stderr]) {
      if (!stream || stream.destroyed) continue;
      open += 1;
      stream.once('close', one);
      stream.end();
      if (!stream.listenerCount('data') && !stream.listenerCount('readable')) stream.resume();
    }
    this.stdin?.destroy();
    one();
  }
}

/** Whether the worker keeps this process alive, and when it goes. */
function holdOrRest(owner) {
  if (owner !== host) return;
  const children = [...owner.children.values()];
  if (owner.asked.size || children.some((child) => child._holds)) owner.port.ref(); else owner.port.unref();
  // One that is detached and nobody waits for, as an editor, goes on without the worker.
  const needed = owner.asked.size || children.some((child) => child._holds || !child._isDetached || child.pid === undefined);
  clearTimeout(owner.idle);
  owner.idle = null;
  if (needed) return;
  owner.idle = setTimeout(() => {
    host = null;
    owner.port.removeAllListeners('message');
    owner.worker.removeAllListeners('exit');
    owner.worker.terminate();
  }, owner.keepMs);
  owner.idle.unref();
}

function hear(owner, message) {
  const { id } = message;
  if (message.answer) {
    const done = owner.asked.get(id);
    owner.asked.delete(id);
    holdOrRest(owner);
    const { error, stdout, stderr } = message.answer;
    done?.(error && asError(error), stdout, stderr);
    return;
  }
  const child = owner.children.get(id);
  if (!child) return;
  if (message.pid !== undefined) child._started(message.pid);
  else if (message.failed) { owner.children.delete(id); child._failed(asError(message.failed)); }
  else if (message.out) {
    // Said when it has gone on to who reads it, also after the program's end: the worker holds the rest back.
    child[message.out].write(message.chunk, () => { if (!owner.isLost) owner.port.postMessage({ id, out: message.out, taken: message.chunk.length }); });
  }
  else if (message.inputError) child.stdin?.emit('error', asError(message.inputError));
  else if ('said' in message) child.emit('message', message.said);
  else if (message.number) {
    const done = child._sent.get(message.number);
    child._sent.delete(message.number);
    done?.(message.error ? asError(message.error) : null);
  } else if (message.exit) child._ended(...message.exit);
  else if (message.close) { owner.children.delete(id); child._closed(...message.close); }
  holdOrRest(owner);
}

/** The worker has died, which no program is told. One that was to go on without the app does; the others are ended here. */
function lost(owner, why) {
  if (owner.isLost) return;
  owner.isLost = true;
  if (host === owner) host = null;
  clearTimeout(owner.idle);
  // Told before that: started, a word, an end.
  for (let got; (got = receiveMessageOnPort(owner.port));) hear(owner, got.message);
  owner.port.close();
  const error = () => new Error(`the thread that starts programs ended: ${why}`);
  for (const done of owner.asked.values()) done(error(), '', '');
  for (const child of owner.children.values()) {
    if (child._over) { child._closed(child.exitCode, child.signalCode); continue; }
    if (child.pid === undefined) { child._failed(error()); continue; }
    if (!child._isDetached) child.kill('SIGKILL');
    const until = Date.now() + GONE_MS;
    const look = () => {
      if (!child._isDetached && isThere(child.pid) && Date.now() < until) { setTimeout(look, GONE_LOOK_MS); return; }
      child._ended(null, 'SIGKILL');
      child._closed(null, 'SIGKILL');
    };
    look();
  }
}

function theHost() {
  if (host) return host;
  const { port1, port2 } = new MessageChannel();
  const returned = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(WORKER_FILE, { env: SHARE_ENV, workerData: { port: port2, returned }, transferList: [port2] });
  const made = { port: port1, worker, children: new Map(), asked: new Map(), starts: 0, returned, idle: null, isLost: false, keepMs: KEEP_MS };
  port1.on('message', (message) => hear(made, message));
  worker.on('error', (err) => lost(made, err.message));
  worker.on('exit', (code) => lost(made, `exit code ${code}`));
  worker.unref(); // the port says whether somebody waits
  host = made;
  return made;
}

// process.env is no plain object, and no other gets across.
const plain = (options) => ({ ...options, ...(options.env && { env: { ...options.env } }) });

function start(kind, file, args, options) {
  const owner = theHost();
  const id = ++lastId;
  const child = new Child(owner, id, options, kind === 'fork');
  owner.port.postMessage({ id, start: kind, file, args: [...args], options: plain(options) });
  owner.starts += 1;
  owner.children.set(id, child);
  holdOrRest(owner);
  return child;
}

const spawn = (file, args = [], options = {}) => start('spawn', file, args, options);

/** A script in a process of its own, with messages both ways. Its input and output are not to be had here. */
const fork = (script, args = [], options = {}) => start('fork', script, args, options);

/** Nothing can be written to the program: its input is closed. */
function execFile(file, args, options, done) {
  const owner = theHost();
  const id = ++lastId;
  owner.port.postMessage({ id, start: 'execFile', file, args: [...args], options: plain(options) });
  owner.starts += 1;
  owner.asked.set(id, done);
  holdOrRest(owner);
}

/**
 * Stands still until every start that was asked for is over, and tells what became of them ('spawn'
 * or 'error') before it is back. For the quit: a program that is just being started has no number
 * yet by which it could be ended, and would be left behind. False: the time was over before that.
 */
function finishStarts(ms = FINISH_MS) {
  const owner = host;
  if (!owner) return true;
  const until = Date.now() + ms;
  for (;;) {
    const now = Atomics.load(owner.returned, 0);
    if (now >= owner.starts || Date.now() >= until) break;
    Atomics.wait(owner.returned, 0, now, until - Date.now());
  }
  for (let got; (got = receiveMessageOnPort(owner.port));) hear(owner, got.message);
  return Atomics.load(owner.returned, 0) >= owner.starts;
}

module.exports = { spawn, fork, execFile, finishStarts, theHost };
