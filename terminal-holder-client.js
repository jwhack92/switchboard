'use strict';
// terminal-holder-client.js: the app's side of terminal-holder.js. It finds or
// starts the process that keeps the terminals and gives terminals that look like
// node-pty's to main.js.
//
// createHolderClient({ dir, place, log }) returns
//   find()     looks for a holder that is there, never starts one
//   ready()    the same, and starts one when there is none
//     both: { state, terminals, count, reason }, never a throw. state is
//       'ready'          spawn and attach work. terminals: those of an earlier app
//       'none'           (find) there is none
//       'in-use'         another app has it: work with terminals of your own
//       'other-version'  it speaks another protocol; count: its running terminals
//       'no-answer'      one may be there, but it does not answer or its file cannot be
//                        read. No other one is started: sessions could run in both
//       'failed'         it could not be started
//     reason says why, of the last two
//     terminals: [{ key, pid, cols, rows, note, startedAt, from, next, screenAt,
//       started, reason, exit: null | { exitCode, signal, endedAt } }], also those
//       that ended with no app there, and in the state 'none' only those
//   spawn(file, args, options, { note })  as node-pty's, gives a terminal at once
//   attach(key, from)  takes over one of `terminals`: a promise of { terminal, screen:
//              { at, data } | null, from, gap }, or null when it is gone. With `from` its
//              output from that number on; without, from the stored screen on, or all
//              there is. gap: something before `from` is lost. Nothing is told before
//              somebody listens, so add the listeners when you have the answer
//              terminal.keepEnd(): its end stays for the next app too, until terminal.endSeen()
//   forget(key)  drops one that has ended, unseen
//   clear()    deletes the output of terminals that ended with no app there
//   onStarted(terminal, tell)  as pty-spawn.js: tell(true) or tell(false, reason)
//   endAll()   ends every terminal, also those of a holder of another version
//   leave()    for a quit: the terminals go on, nothing is told any more. A
//              promise, resolved when everything has been handed over
//
// When the holder dies, each of its terminals ends with { exitCode: 1, lost: true }.
// When only the connection breaks, it is made again and the output goes on without
// a gap; what was typed in that moment can be lost.

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn: spawnChild } = require('./spawn-off-main');
const talk = require('./terminal-holder-talk');

const START_MS = 60 * 1000;
/** A connection that has just broken can still be the one in use, and a busy holder can be slow. */
const RETRY_AFTER_MS = [100, 400, 1500];
/** For a holder to read what is on its way to it, when the app leaves. */
const LEAVE_MS = 2000;
/** Typed text goes in pieces far below the size of a frame. */
const TYPED_CHARS = 256 * 1024;
const LOST = "Switchboard's terminal helper has ended unexpectedly.";

/**
 * Leaves a holder. It closes the connection when it has read all there is: true then,
 * false when it has not within ms. Never socket.end(): on Windows a thread waits then
 * until the other side has read, and the process of the app does not end before that.
 */
function part(socket, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { resolve(false); socket.destroy(); }, ms);
    socket.once('close', () => { clearTimeout(timer); resolve(true); });
    socket.write(talk.jsonFrame({ type: 'leave' }));
  });
}

/** An error of a listener is the app's, as with node-pty. It must not end the connection. */
function call(listener, value) {
  try { listener(value); } catch (error) { setImmediate(() => { throw error; }); }
}

/** A terminal with the interface of node-pty that main.js uses. `ask` sends a request, `ended` is called when its end was told. */
class HeldTerminal {
  constructor({ key, pid = 0, cols, rows }, { ask, askScreen, ended, seen }) {
    Object.assign(this, { key, pid, cols, rows });
    this._to = { ask, askScreen, ended, seen };
    this._listeners = { data: new Set(), exit: new Set(), error: new Set(), gap: new Set() };
    this._waiting = []; // output that nobody has been told yet: { text, end }
    this._listening = false;
    this._paused = false;
    this._exit = null;
    this._over = false;
    this._next = 0; // the number of the next byte from the holder
    this.position = 0; // and of the next one for the listeners: `at` for setScreen
    this.note = null;
  }

  _listen(name, listener) {
    this._listeners[name].add(listener);
    // Later, so that what is added in the same breath hears it as well.
    if (!this._listening && (name === 'data' || name === 'exit')) setImmediate(() => { this._listening = true; this._deliver(); });
    return { dispose: () => this._listeners[name].delete(listener) };
  }

  onData(listener) { return this._listen('data', listener); }
  onExit(listener) { return this._listen('exit', listener); }
  /** 'error' as node-pty; 'gap' when output was dropped before this app could read it. */
  on(name, listener) { if (this._listeners[name]) this._listen(name, listener); }
  _tell(name, value) { for (const listener of [...this._listeners[name]]) call(listener, value); }

  write(data) {
    const text = String(data);
    for (let start = 0; start < text.length;) {
      let end = Math.min(text.length, start + TYPED_CHARS);
      if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end++;
      this._ask({ type: 'write', data: text.slice(start, end) });
      start = end;
    }
  }

  resize(cols, rows) {
    Object.assign(this, { cols, rows });
    this._ask({ type: 'resize', cols, rows });
  }

  kill() {
    this._killed = true;
    this._ask({ type: 'kill' });
  }

  clear() { this._ask({ type: 'clear' }); }

  pause() {
    this._paused = true;
    this._ask({ type: 'pause' });
  }

  resume() {
    this._paused = false;
    this._ask({ type: 'resume' });
    this._deliver();
  }

  /** Any JSON object, kept with the terminal for the next app. false: it is too long, the last one stays. */
  setNote(note) {
    if (Buffer.byteLength(JSON.stringify(note)) > talk.MAX_NOTE) return false;
    this.note = note;
    this._ask({ type: 'note', note });
    return true;
  }

  /** The screen as the app has drawn it, with everything up to the number `at`. false: too long, the last one stays. */
  setScreen(data, at) {
    const bytes = Buffer.from(data);
    if (this._over || bytes.length > talk.MAX_SCREEN) return false;
    this._to.askScreen(this, at, bytes);
    return true;
  }

  /** This app may be gone before anybody has seen how it ended. To be called before the first listener. */
  keepEnd() { this._keepsEnd = true; }
  endSeen() { if (this._keepsEnd) this._to.seen(this); this._keepsEnd = false; }

  _ask(message) { if (!this._over) this._to.ask(this, message); }

  _output(at, bytes) {
    const text = bytes.toString('utf8', Math.max(0, this._next - at)); // nothing twice, whatever comes
    this._next = Math.max(this._next, at + bytes.length);
    this._waiting.push({ text, end: this._next });
    this._deliver();
  }

  _end(exit) {
    if (this._exit) return;
    this._exit = exit;
    this._deliver();
  }

  _deliver() {
    if (!this._listening || this._over) return;
    while (this._waiting.length && !this._paused) {
      const { text, end } = this._waiting.shift();
      this.position = end;
      if (text) this._tell('data', text);
    }
    if (!this._exit || (this._paused && !this._exit.lost)) return;
    this._over = true;
    this._to.ended(this);
    const { exitCode, signal, lost } = this._exit;
    this._tell('exit', { exitCode: exitCode ?? undefined, signal: signal ?? undefined, ...(lost && { lost }) });
  }
}

/** node-pty looks for a bare name in the PATH of its own process, and that of the holder can be days old. */
function programPath(file, env, platform = process.platform) {
  if (platform !== 'win32' || /[\\/:]/.test(file)) return file;
  const folder = String(env.PATH ?? env.Path ?? '').split(';').filter(path.win32.isAbsolute).find((dir) => fs.existsSync(path.join(dir, file)));
  return folder ? path.join(folder, file) : file;
}

/** What the holder is started with. Its terminals get the environment that spawn is given, not this one. */
function holderEnv(env) {
  const kept = Object.entries(env).filter(([name]) => !/^(NODE|ELECTRON)_/i.test(name));
  return { ...Object.fromEntries(kept), ELECTRON_RUN_AS_NODE: '1' };
}

/**
 *   dir     the folder of the state file, <userData>/terminals
 *   place   { prepare() }: a promise of { file, script, version }, see terminal-holder-place.js
 *   log     { info, warn, error }
 *   onHolder(pid)   there is a connection to the process with this pid, a new one or one of before
 * The others are for the tests.
 */
function createHolderClient({
  dir, place, log, onHolder = () => {}, env = process.env, spawnProcess = spawnChild, connect = net.connect, startMs = START_MS, greetMs = talk.GREET_MS, retryAfterMs = RETRY_AFTER_MS,
  platform = process.platform,
}) {
  const terminals = new Map(); // key -> HeldTerminal, until its end was told
  const starts = new Map();    // key -> what it is started with, until the holder has said how that went
  const startedOf = new WeakMap(); // terminal -> { started, reason, tell: [] }
  const taken = new Set();     // keys whose end was told; the holder may not have heard that yet
  const attaching = new Map(); // key -> { from, resolve, screen }
  let found = new Map();       // key -> what the holder has that this app has not taken over
  const onDisk = new Map();    // key -> one that ended before its holder did
  const unseen = new Set();    // keys whose end was told here, and is to be told to the next app as well
  const told = new Set();      // keys of those whose end was told; their file goes a moment later
  let waiting = [];            // frames for the holder, while there is no connection
  let link = null;
  let asking = null; // the connection to a holder that has not answered yet
  let trying = null;
  let left = false;
  let toEnd = false; // the last thing it was told is to end all

  // --- The connection ---

  function sendFrame(frame) {
    if (link) link.socket.write(frame); else if (!left) waiting.push(frame);
  }
  const send = (message) => sendFrame(talk.jsonFrame(message));

  /** One try with the holder of a state file. */
  async function open(state, { endOnly = false } = {}) {
    const connection = !endOnly && asking?.pipe === state.pipe ? asking : greetHolder(state, endOnly);
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, greetMs, null); });
    const got = await Promise.race([connection.answer, late]);
    clearTimeout(timer);
    if (got) return got;
    const isThere = talk.isAlive(state.pid);
    // Else it stays, for whenever the answer comes. A holder that hangs takes only a few
    // connections, and with one more on the way the process of the app would not end for 30 s.
    if (endOnly || !isThere) connection.socket.destroy();
    return isThere ? { state: 'no-answer', reason: 'It does not answer.', isMute: true } : { state: 'none' };
  }

  /**
   * A connection and the promise of what the holder says. Nothing but the greeting is
   * sent before it has proven that it knows the secret. endOnly: ends all its terminals
   * and goes; that works with every version.
   */
  function greetHolder(state, endOnly) {
    const socket = connect(state.pipe);
    const made = { socket, pipe: state.pipe, answer: null };
    if (!endOnly) asking = made;
    made.answer = new Promise((resolve) => {
      const mine = talk.newNonce();
      let settled = false;
      let proven = false;
      const reader = talk.createFrameReader((type, payload) => {
        if (settled) onFrame(type, payload); else greet(type === talk.JSON_FRAME ? talk.readJson(payload) : {});
      }, talk.MAX_GREETING);
      const settle = (answer) => {
        if (settled) return;
        settled = true;
        if (asking === made) asking = null;
        resolve(answer);
        if (answer.state === 'ready') return;
        reader.stop();
        if (answer.state !== 'ended') socket.destroy();
      };
      // Who has the name but not the secret has it because its holder has ended.
      const gone = (reason) => settle(talk.isAlive(state.pid) ? { state: 'no-answer', reason } : { state: 'none' });

      function greet(message) {
        if (!proven && message.type === 'holder' && talk.isNonce(message.nonce)) {
          if (!talk.isProof(message.proof, talk.proofOf(state.secret, 'holder', mine, message.nonce))) { gone('Something else answers.'); return; }
          proven = true;
          reader.limit = talk.MAX_FRAME;
          socket.write(talk.jsonFrame({ type: 'app', proof: talk.proofOf(state.secret, 'app', mine, message.nonce) }));
        } else if (proven && message.type === 'in use') settle({ state: 'in-use' });
        else if (proven && message.type === 'hello') {
          const list = (Array.isArray(message.terminals) ? message.terminals : []).filter((t) => typeof t?.key === 'string');
          const count = list.filter((t) => !t.exit).length;
          if (endOnly) {
            socket.write(talk.jsonFrame({ type: 'endAll' }));
            settle({ state: 'ended', count, isHeard: part(socket, LEAVE_MS) });
          } else if (message.protocol !== talk.PROTOCOL) settle({ state: 'other-version', count });
          else {
            // Now and not after the promise: the next frame can be in the same piece.
            link = made;
            settle({ state: 'ready' });
            onHolder(state.pid);
            onHello(list);
          }
        } else throw new Error('the greeting is wrong');
      }

      socket.on('connect', () => socket.write(talk.jsonFrame({ type: 'who', nonce: mine })));
      socket.on('data', (chunk) => {
        try { reader.push(chunk); } catch (error) {
          log.warn(`[terminals] the connection was ended: ${error.message}`);
          socket.destroy();
        }
      });
      socket.on('error', (error) => {
        // The name of a pipe goes only with its process. The file of a socket can be cleared away under one that
        // runs. But a restart of the computer clears it too, and another program may have the holder's number then.
        const isGone = error.code === 'ENOENT' && (platform === 'win32' || talk.isBeforeBoot(state.startedAt));
        if (error.code === 'ECONNREFUSED' || isGone) settle({ state: 'none' });
        else gone(`No connection (${error.code}).`);
      });
      socket.on('close', () => {
        gone('The connection was closed.');
        reader.stop();
        if (link === made) onLost();
      });
    });
    return made;
  }

  const pause = (tries) => new Promise((resolve) => { setTimeout(resolve, retryAfterMs[tries]); });

  async function openPatiently(state, options) {
    for (let tries = 0; ; tries++) {
      const got = await open(state, options);
      if (!['in-use', 'no-answer'].includes(got.state) || got.isMute || tries === retryAfterMs.length || left) return got;
      await pause(tries);
    }
  }

  /** talk.readState. A scanner or a backup can have the file open for a moment. */
  async function readState() {
    for (let tries = 0; ; tries++) {
      try { return talk.readState(dir); } catch (error) {
        if (tries === retryAfterMs.length || left) throw error;
      }
      await pause(tries);
    }
  }

  /** Resolves when a new holder has written its state file. */
  async function startOne() {
    talk.makeFolder(dir);
    const { file, script, version } = await place.prepare();
    await new Promise((resolve, reject) => {
      const child = spawnProcess(file, [script, '--start', dir, version], {
        cwd: dir, env: holderEnv(env), detached: true, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
      });
      let said = '';
      const timer = setTimeout(() => reject(new Error('It did not start in time.')), startMs);
      child.stderr.on('data', (text) => { said = (said + text).slice(-2000); });
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(); else reject(new Error(said.trim() || `It ended with the code ${code}.`));
      });
    });
    log.info(`[terminals] started, version ${version}`);
  }

  async function reach(mayStart) {
    let state;
    try { state = await readState(); } catch (error) { return { state: 'no-answer', reason: error.message }; }
    try {
      const got = state ? await openPatiently(state) : { state: 'none' };
      if (got.state !== 'none' || !mayStart || left) return got;
      await startOne();
      const own = await readState();
      return own ? await openPatiently(own) : { state: 'failed', reason: 'It has ended again.' };
    } catch (error) {
      return { state: 'failed', reason: error.message };
    }
  }

  async function answer(got) {
    const known = new Set([...onDisk.keys(), ...terminals.keys(), ...told, ...unseen]);
    for (const ended of await talk.readEnded(dir, known)) if (![told, terminals, unseen].some((keys) => keys.has(ended.key))) onDisk.set(ended.key, ended);
    const theirs = [...onDisk.values()].map(({ output: _output, screen: _screen, ...info }) => info);
    return { ...got, terminals: [...(got.state === 'ready' ? found.values() : []), ...theirs] };
  }

  /** One try at a time. Who wants more than the one under way waits for it and then asks again. */
  function look(mayStart) {
    if (link) return answer({ state: 'ready' });
    if (trying) {
      const more = mayStart && !trying.mayStart;
      return trying.promise.then((got) => (got.state === 'none' && more ? look(true) : answer(got)));
    }
    const promise = reach(mayStart).then((got) => {
      trying = null;
      if (got.reason) log.warn(`[terminals] not to be had: ${got.reason}`);
      return got;
    });
    trying = { mayStart, promise };
    return promise.then(answer);
  }

  const find = () => look(false);
  const ready = () => look(true);

  // --- What the holder says ---

  /** A connection, the first one or a new one after it broke: both sides have to know the same terminals. */
  function onHello(list) {
    found = new Map(list.map((info) => [info.key, info]));
    for (const key of [...taken]) {
      if (found.delete(key)) send({ type: 'taken', key }); else taken.delete(key);
    }
    for (const key of unseen) found.delete(key);
    for (const term of [...terminals.values()]) {
      const info = found.get(term.key);
      const start = starts.get(term.key);
      if (term.fromDisk) continue;
      if (info) takeUp(term, info);
      else if (start && !term._killed) send(start);
      else lose(term);
      found.delete(term.key);
    }
    for (const frame of waiting.splice(0)) link.socket.write(frame);
    if (left) part(link.socket, LEAVE_MS);
  }

  function takeUp(term, info) {
    if (info.started !== null) noteStarted(term, info);
    const asked = attaching.get(term.key);
    send({ type: 'attach', key: term.key, from: asked ? asked.from : term._next });
    if (asked) return;
    if (info.cols !== term.cols || info.rows !== term.rows) term.resize(term.cols, term.rows);
    if (term.note) term.setNote(term.note);
    if (term._paused) term.pause();
    if (term._killed) term.kill();
  }

  function noteStarted(term, { started, reason, pid }) {
    starts.delete(term.key);
    if (pid) term.pid = pid;
    const known = startedOf.get(term);
    if (known.started !== null) return;
    Object.assign(known, { started, reason });
    for (const tell of known.tell.splice(0)) tell(started, reason);
  }

  function onFrame(type, payload) {
    if (type === talk.OUTPUT_FRAME || type === talk.SCREEN_FRAME) {
      const { key, at, bytes } = talk.readBytes(payload);
      if (type === talk.OUTPUT_FRAME) terminals.get(key)?._output(at, bytes);
      else if (attaching.has(key)) attaching.get(key).screen = { at, data: bytes.toString() };
      return;
    }
    if (type !== talk.JSON_FRAME) return;
    const message = talk.readJson(payload);
    const term = terminals.get(message.key);
    if (!term) return;
    if (message.type === 'started') noteStarted(term, message);
    else if (message.type === 'attached') onAttached(term, message);
    else if (message.type === 'exit') term._end(message);
    else if (message.type === 'gone') lose(term);
    else if (message.type === 'fault') term._tell('error', Object.assign(new Error(message.message), { code: message.code }));
  }

  function onAttached(term, { from, gap }) {
    const asked = attaching.get(term.key);
    term._next = from;
    if (asked) {
      attaching.delete(term.key);
      term.position = from;
      asked.resolve({ terminal: term, screen: asked.screen, from, gap });
    } else if (gap) term._tell('gap', { from });
  }

  /** The holder does not have it any more. */
  function lose(term) {
    if (term.fromDisk) return;
    noteStarted(term, { started: false, reason: LOST });
    const asked = attaching.get(term.key);
    attaching.delete(term.key);
    if (asked) asked.resolve({ terminal: term, screen: asked.screen, from: 0, gap: !asked.screen }); // nothing comes after the screen
    term._end({ exitCode: 1, lost: true });
  }

  function onLost() {
    link = null;
    found.clear();
    if (left) return;
    log.warn('[terminals] the connection has ended');
    // Those that no holder has heard of yet begin in the next one.
    const theirs = [...terminals.values()].filter((term) => !term.fromDisk);
    if (!theirs.length) return;
    look(false).then(({ state }) => {
      if (state === 'ready') return;
      for (const term of theirs) lose(term);
      dropWaiting();
    });
  }

  /** What was meant for terminals that are lost. */
  function dropWaiting() { if (!starts.size) waiting = []; }

  // --- What the app wants ---

  const wires = {
    ask: (term, message) => { if (!term.fromDisk) send({ ...message, key: term.key }); },
    askScreen: (term, at, bytes) => { if (!term.fromDisk) sendFrame(talk.bytesFrame(talk.SCREEN_FRAME, term.key, at, bytes)); },
    ended: (term) => {
      terminals.delete(term.key);
      starts.delete(term.key);
      // A lost one may go on in a holder that did not answer. Then it is found again.
      if (term._exit.lost) return;
      if (term._keepsEnd) unseen.add(term.key); else take(term.key, term.fromDisk);
    },
    seen: (term) => { if (unseen.delete(term.key)) take(term.key, term.fromDisk); },
  };

  function take(key, fromDisk) {
    if (fromDisk) {
      told.add(key);
      return talk.dropEnded(dir, key).catch((error) => log.warn(`[terminals] an ended terminal stays on the list: ${error.message}`));
    }
    taken.add(key);
    if (link) send({ type: 'taken', key });
  }

  function addTerminal(info, started) {
    const term = new HeldTerminal(info, wires);
    terminals.set(term.key, term);
    startedOf.set(term, { started, reason: info.reason, tell: [] });
    term.note = info.note ?? null;
    return term;
  }

  function spawn(file, args = [], options = {}, { note } = {}) {
    const { name, cols = 80, rows = 24, cwd = process.cwd(), env: given = env } = options;
    const term = addTerminal({ key: crypto.randomUUID(), cols, rows, note }, null);
    const start = {
      type: 'spawn', key: term.key, file: programPath(file, env), args, options: { name, cols, rows, cwd: path.resolve(cwd), env: given }, note,
    };
    const fail = (reason) => {
      noteStarted(term, { started: false, reason });
      term._end({ exitCode: 1 });
    };
    if (left) { fail('Switchboard is closing.'); return term; }
    if (Buffer.byteLength(JSON.stringify(start)) > talk.MAX_FRAME) { fail('The command is too long.'); return term; }
    starts.set(term.key, start);
    toEnd = false;
    if (link) send(start);
    else begin(term, fail);
    return term;
  }

  /** onHello sends every start the holder does not know. */
  function begin(term, fail) {
    ready().then(({ state, reason }) => {
      if (link || !starts.has(term.key)) return;
      if (state === 'ready') { begin(term, fail); return; } // and lost again
      fail({ 'in-use': 'Another Switchboard uses the terminal helper.', 'other-version': 'The terminal helper is of another version.' }[state] || reason || LOST);
      dropWaiting();
    });
  }

  function attach(key, from) {
    const info = found.get(key);
    if (info) {
      found.delete(key);
      const term = addTerminal(info, info.started);
      return new Promise((resolve) => {
        attaching.set(key, { from, resolve, screen: null });
        send({ type: 'attach', key, from });
      });
    }
    const old = onDisk.get(key);
    if (!old) return Promise.resolve(null);
    onDisk.delete(key);
    const term = addTerminal(old, old.started);
    term.fromDisk = true;
    const bytes = Buffer.from(old.output || '');
    const screen = from === undefined && old.screen ? old.screen : null;
    const wanted = from ?? (screen ? screen.at : 0);
    const start = Math.min(Math.max(wanted, old.from), old.next);
    term._next = start;
    term.position = start;
    term._output(old.from, bytes);
    term._end(old.exit);
    return Promise.resolve({ terminal: term, screen, from: start, gap: start !== wanted });
  }

  async function forget(key) {
    if (found.get(key)?.exit) { found.delete(key); take(key, false); }
    else if (onDisk.delete(key)) await take(key, true);
  }

  /** Nobody wants sessions to go on any more: the output of those that ended goes too, but for what is being shown. */
  async function clear() {
    if (trying) await trying.promise;
    await talk.clearEnded(dir, { all: true });
  }

  function onStarted(term, tell) {
    const known = startedOf.get(term);
    if (known && known.started === null) known.tell.push(tell);
    else tell(!known || known.started, known?.reason);
  }

  async function endAll() {
    for (const term of terminals.values()) term._killed = true;
    found.clear();
    if (link) {
      send({ type: 'endAll' });
      toEnd = true;
      return;
    }
    const state = await readState();
    if (!state) return;
    const got = asking ? { state: 'no-answer' } : await openPatiently(state, { endOnly: true });
    if (got.state === 'no-answer' || (got.state === 'ended' && !await got.isHeard)) askToEnd(state.pipe);
  }

  function askToEnd(pipe) {
    log.warn('[terminals] the sessions end when the process that keeps them answers again');
    try { talk.askToEnd(dir, pipe); } catch (error) { log.warn(`[terminals] and it cannot be told so: ${error.message}`); }
  }

  async function leave(ms = LEAVE_MS) {
    left = true;
    asking?.socket.destroy();
    if (!link) return;
    const { socket, pipe } = link;
    if (await part(socket, ms)) return;
    log.warn('[terminals] the process that keeps them has not read everything');
    if (toEnd) askToEnd(pipe);
  }

  return { find, ready, spawn, attach, forget, clear, onStarted, endAll, leave };
}

module.exports = { createHolderClient, programPath, holderEnv };
