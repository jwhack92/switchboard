'use strict';
// terminal-holder.js: the process that keeps the terminals of the app when the
// app closes, is updated or crashes. It owns terminals and nothing else: it knows
// nothing of Claude, of sessions, settings or the database, so that it hardly
// ever has to change. It runs as plain Node with Electron's program.
//
//   node terminal-holder.js --start <folder> <version>   starts the holder and ends
//   node terminal-holder.js <folder> <version>           is the holder
//
// The first is there because "End process tree" on the app ends every process
// whose line of living parents leads to it. A holder without a living parent goes on.
//
// The app speaks with it through a named pipe (terminal-holder-talk.js). Only one
// app at a time. Without one, each terminal goes on and its last 4 MB are kept.
// An end is kept until an app has taken it.

const fs = require('fs');
const net = require('net');
const path = require('path');
const talk = require('./terminal-holder-talk');
const { createRing } = require('./terminal-holder-ring');

/** So long after its last terminal the holder waits for an app before it ends. */
const END_AFTER_MS = 60 * 1000;
/** What a program gets when all are to end and it goes on. As long as at a quit of the app, for the reason at END_LEFT_MS in quit-wait.js. */
const FORCE_MS = 20000;
/** Output of one frame. */
const PIECE_BYTES = 64 * 1024;
/** So much is given to the connection ahead of the app. The rest waits in the rings. */
const SEND_AHEAD = 512 * 1024;
/** So far an attached app may be behind before its terminal is paused, and so near it has to come. */
const PAUSE_BEHIND = 1024 * 1024;
const RESUME_BEHIND = 256 * 1024;
/** Connections that have not proven themselves yet, at the same time. */
const MAX_STRANGERS = 32;
/** Of a terminal that ended without an app: what goes on disk when the holder ends too. */
const LEFT_BYTES = 256 * 1024;
/** Windows still closes a console, on a thread the exit would wait for: the holder looks again after this. */
const CLOSING_MS = 500;

const isKey = (key) => typeof key === 'string' && /^[\w-]{1,64}$/.test(key);
const isSize = (n) => Number.isInteger(n) && n >= 1 && n <= 32767;

/** For the log: where an error comes from. Not its text, which can quote what was typed or an environment. */
const whereOf = (error) => [error?.name, error?.code, ...String(error?.stack || '').split('\n').filter((line) => /^\s+at /.test(line)).slice(0, 4)]
  .filter(Boolean).map((part) => String(part).trim()).join(' ');

/**
 * createHolder({ spawn, onStarted, secret, version, log, onEnd })
 *   spawn      as node-pty's; onStarted as pty-spawn.js has it
 *   log        (text) => void
 *   isToEnd    () => boolean: an app that has gone wanted all to end (talk.takeEndAsked)
 *   busy       () => boolean: a terminal that has ended is still being closed
 *   onEnd      (left) => void: nothing is left to do. left: the terminals whose
 *              end no app has taken, as terminal-holder-talk.js writeEnded wants them
 * accept(socket) takes a connection. The others are for the tests.
 */
function createHolder({
  spawn, onStarted, secret, version, log, onEnd, isToEnd = () => false, busy = () => false, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, keep,
}) {
  const terminals = new Map(); // key -> terminal
  let app = null;              // the connection of the app
  const strangers = new Set(); // connections that have not proven themselves, oldest first
  let endTimer = null;
  let endSoon = false;         // all were to end: nobody comes back for them

  // The process lives through its server, never through a timer.
  function later(work, ms) {
    const timer = setTimer(work, ms);
    if (typeof timer?.unref === 'function') timer.unref();
    return timer;
  }

  // --- What goes to the app ---

  const send = (peer, bytes) => { if (!peer.closed) peer.socket.write(bytes); };
  const tell = (message) => { if (app) send(app, talk.jsonFrame(message)); };

  /** The next thing of one terminal: a piece of output, or its end after the last one. false: nothing now. */
  function sendNext(term) {
    if (!term.attached || term.pausedByApp || term.exitSent) return false;
    const { ring } = term;
    if (term.sent < ring.from()) {
      term.sent = ring.from();
      tell({ type: 'attached', key: term.key, from: term.sent, gap: true });
    }
    if (term.sent < ring.next()) {
      const bytes = ring.read(term.sent, PIECE_BYTES);
      send(app, talk.bytesFrame(talk.OUTPUT_FRAME, term.key, term.sent, bytes));
      term.sent += bytes.length;
      keepPace(term);
      return true;
    }
    if (!term.exit) return false;
    tell({ type: 'exit', key: term.key, ...term.exit });
    term.exitSent = true;
    if (!term.wanted) terminals.delete(term.key);
    return true;
  }

  /** Everything the app has not got yet, as far as it reads. Each terminal has its turn. */
  function pump() {
    for (let more = true; more && app && app.socket.writableLength < SEND_AHEAD;) {
      more = false;
      for (const term of terminals.values()) if (sendNext(term)) more = true;
    }
  }

  /** An app that does not read holds its terminals up, as a window that does not read would. */
  function keepPace(term) {
    if (!term.pty) return;
    const behind = term.attached ? term.ring.next() - term.sent : 0;
    // A program that has ended writes nothing more, and node-pty drops what it has not read a second later.
    const paused = !term.programEnded && behind > (term.paused ? RESUME_BEHIND : PAUSE_BEHIND);
    if (paused === term.paused) return;
    term.paused = paused;
    if (paused) term.pty.pause(); else term.pty.resume();
  }

  // --- The terminals ---

  const infoOf = (term) => ({
    key: term.key, pid: term.pid, cols: term.cols, rows: term.rows, note: term.note, startedAt: term.startedAt,
    from: term.ring.from(), next: term.ring.next(), screenAt: term.screen ? term.screen.at : null,
    started: term.started, reason: term.reason, exit: term.exit,
  });

  function noteStarted(term, started, reason) {
    term.started = started;
    term.reason = reason;
    if (term.pty) term.pid = term.pty.pid;
    log(started ? `terminal started, pid ${term.pid}` : 'a program could not be started');
    tell({ type: 'started', key: term.key, started, reason, pid: term.pid });
  }

  function output(term, text) {
    term.ring.append(text);
    pump();
    keepPace(term);
  }

  function ended(term, { exitCode, signal }) {
    if (term.exit) return;
    term.exit = { exitCode, signal, endedAt: now() };
    term.pty = null;
    log(`terminal ended, pid ${term.pid}, code ${exitCode}`);
    if (!term.attached && !term.wanted) terminals.delete(term.key);
    pump();
    endIfIdle();
  }

  /** node-pty reports the end of a terminal later than the end of its program. The name is its own; a test checks it. */
  function watchProgram(term) {
    const agent = term.pty._agent;
    const end = agent && agent._$onProcessExit;
    if (!end) return;
    agent._$onProcessExit = function (...args) {
      term.programEnded = true;
      keepPace(term);
      return end.apply(this, args);
    };
  }

  function start({ key, file, args, options, note }) {
    if (!isKey(key) || terminals.has(key)) return;
    const { name, cols, rows, cwd, env } = options || {};
    const term = {
      key, pid: 0, cols, rows, note: noteOf(note), screen: null, startedAt: now(), ring: createRing({ keep }), pty: null,
      started: null, reason: undefined, exit: null, wanted: true, programEnded: false, paused: false,
      attached: true, pausedByApp: false, sent: 0, exitSent: false, closed: false, endTimer: null,
    };
    terminals.set(key, term);
    endSoon = false;
    try {
      term.pty = spawn(file, args, { name, cols, rows, cwd, env });
    } catch (error) {
      noteStarted(term, false, error.message);
      output(term, `\r\x1b[KThe program could not be started. ${error.message}\r\n`);
      ended(term, { exitCode: 1 });
      return;
    }
    term.cols = term.pty.cols;
    term.rows = term.pty.rows;
    watchProgram(term);
    term.pty.onData((text) => output(term, text));
    term.pty.onExit((exit) => ended(term, exit));
    term.pty.on('error', (error) => tell({ type: 'fault', key, code: error.code, message: error.message }));
    onStarted(term.pty, (started, reason) => noteStarted(term, started, reason));
  }

  /** null for a note that is too long: it is the app's own mistake, and it keeps to the limit. */
  const noteOf = (note) => (note !== undefined && Buffer.byteLength(JSON.stringify(note)) <= talk.MAX_NOTE ? note : null);

  function attach(term, wanted) {
    const { ring, screen } = term;
    let from = Number.isSafeInteger(wanted) ? wanted : 0;
    if (wanted === undefined && screen) {
      from = screen.at;
      send(app, talk.bytesFrame(talk.SCREEN_FRAME, term.key, screen.at, screen.bytes));
    }
    term.sent = Math.min(Math.max(from, ring.from()), ring.next());
    term.attached = true;
    term.pausedByApp = false;
    term.exitSent = false;
    tell({ type: 'attached', key: term.key, from: term.sent, gap: term.sent !== from });
    keepPace(term);
  }

  function endAll() {
    endSoon = true;
    for (const term of [...terminals.values()]) {
      term.wanted = false;
      if (!term.exit) endForGood(term);
      else if (!term.attached || term.exitSent) terminals.delete(term.key);
    }
  }

  /** A second kill ends the program itself (pty-quit.js). It may still be on its way, so that is tried again. */
  function endForGood(term) {
    if (!term.pty) return;
    try { term.pty.kill(); } catch (error) { log(`a terminal was not closed: ${whereOf(error)}`); }
    endLater(term);
  }

  function endLater(term) {
    if (term.endTimer !== null) clearTimer(term.endTimer);
    term.endTimer = later(() => { term.endTimer = null; endForGood(term); }, FORCE_MS);
  }

  // --- What the app asks for. Of a type that is not here it is from a newer app. ---

  const requests = {
    write: (term, { data }) => { if (typeof data === 'string') term.pty?.write(data); },
    resize: (term, { cols, rows }) => {
      if (!isSize(cols) || !isSize(rows) || !term.pty) return;
      Object.assign(term, { cols, rows });
      term.pty.resize(cols, rows);
    },
    kill: (term) => { term.closed = true; term.pty?.kill(); },
    clear: (term) => term.pty?.clear(),
    pause: (term) => { term.pausedByApp = true; },
    resume: (term) => { term.pausedByApp = false; },
    note: (term, { note }) => { term.note = noteOf(note); },
    attach: (term, { from }) => attach(term, from),
    taken: (term) => { if (term.exit) terminals.delete(term.key); },
  };

  function onMessage(message) {
    if (message.type === 'spawn') return start(message);
    if (message.type === 'endAll') return endAll();
    // With all before it read. The connection would stay as long as there is output on its way.
    if (message.type === 'leave') return leave(app);
    if (!Object.hasOwn(requests, message.type)) return;
    const term = terminals.get(message.key);
    if (term) {
      // node-pty throws for a terminal that is about to end. That is nobody's fault.
      try { requests[message.type](term, message); } catch (error) { log(`${message.type} failed: ${whereOf(error)}`); }
    } else if (message.type === 'attach') tell({ type: 'gone', key: message.key });
  }

  function onFrame(type, payload) {
    if (type === talk.JSON_FRAME) onMessage(talk.readJson(payload));
    if (type === talk.SCREEN_FRAME) {
      const { key, at, bytes } = talk.readBytes(payload);
      const term = terminals.get(key);
      if (term && bytes.length <= talk.MAX_SCREEN) term.screen = { at, bytes: Buffer.from(bytes) };
    }
    pump();
  }

  // --- Connections ---

  function welcome(peer) {
    if (app) {
      send(peer, talk.jsonFrame({ type: 'in use' }));
      peer.socket.end();
      return; // the timer ends it if it stays
    }
    clearTimer(peer.timer);
    strangers.delete(peer);
    app = peer;
    peer.reader.limit = talk.MAX_FRAME;
    log('the app is here');
    // Those that are to end are not for it: they would end in its hands, and not be there to reopen.
    tell({ type: 'hello', protocol: talk.PROTOCOL, version, terminals: [...terminals.values()].filter((term) => term.wanted).map(infoOf) });
    endIfIdle();
  }

  function greet(peer, type, payload) {
    const message = type === talk.JSON_FRAME ? talk.readJson(payload) : {};
    if (!peer.nonces && message.type === 'who' && talk.isNonce(message.nonce)) {
      const nonce = talk.newNonce();
      peer.nonces = [message.nonce, nonce];
      send(peer, talk.jsonFrame({ type: 'holder', nonce, proof: talk.proofOf(secret, 'holder', ...peer.nonces) }));
    } else if (peer.nonces && message.type === 'app' && talk.isProof(message.proof, talk.proofOf(secret, 'app', ...peer.nonces))) {
      welcome(peer);
    } else throw new Error('a peer does not know the secret');
  }

  function leave(peer) {
    if (peer.closed) return;
    peer.closed = true;
    peer.reader.stop();
    clearTimer(peer.timer);
    peer.socket.destroy();
    if (peer === app) appGone(); else strangers.delete(peer);
    if (isToEnd()) endAll();
  }

  function appGone() {
    app = null;
    log('the app has gone');
    for (const term of [...terminals.values()]) {
      term.attached = false;
      term.pausedByApp = false;
      if (term.exit && !term.wanted) terminals.delete(term.key);
      // One that was stopped and stays: nobody is there now to see that and to stop it again.
      if (term.closed && !term.exit && term.endTimer === null) endLater(term);
      // Its connection is gone, and what it had not read is still in the ring.
      try { keepPace(term); } catch (error) { log(`resume failed: ${whereOf(error)}`); }
    }
    endIfIdle();
  }

  function accept(socket) {
    socket.on('error', () => {});
    // Anybody can connect and say nothing. An app speaks at once, so it is not the one that goes.
    if (strangers.size >= MAX_STRANGERS) leave([...strangers].find((one) => !one.nonces) || [...strangers][0]);
    const peer = { socket, nonces: null, closed: false };
    strangers.add(peer);
    peer.reader = talk.createFrameReader((type, payload) => (peer === app ? onFrame(type, payload) : greet(peer, type, payload)), talk.MAX_GREETING);
    peer.timer = later(() => leave(peer), talk.GREET_MS);
    socket.on('data', (chunk) => {
      // Whatever is wrong with one connection ends that one, and no terminal.
      try { peer.reader.push(chunk); } catch (error) {
        log(`a connection was ended: ${whereOf(error)}`);
        leave(peer);
      }
    });
    socket.on('drain', () => { if (peer === app) pump(); });
    socket.on('close', () => leave(peer));
  }

  // --- The end ---

  function endIfIdle() {
    const idle = !app && ![...terminals.values()].some((term) => !term.exit);
    if (!idle && endTimer !== null) { clearTimer(endTimer); endTimer = null; }
    if (!idle || endTimer !== null) return;
    const end = () => {
      if (busy()) endTimer = later(end, CLOSING_MS);
      else onEnd([...terminals.values()].filter((term) => term.wanted).map(leftOf));
    };
    endTimer = later(end, endSoon ? 0 : END_AFTER_MS);
  }

  /** What the app calls `secret` in its note is for a program that runs, and goes with it: never on the disk. */
  function leftOf(term) {
    const { from, text } = term.ring.tail(LEFT_BYTES);
    const info = infoOf(term);
    if (info.note) { const { secret: _secret, ...note } = info.note; info.note = note; }
    return { ...info, from, output: text, screen: term.screen && { at: term.screen.at, data: term.screen.bytes.toString() } };
  }

  endIfIdle();
  return { accept, terminals };
}

/** A log that never grows over some 200 KB: the older half goes. */
function createLog(file, limit = 200 * 1024) {
  return (text) => {
    try {
      fs.appendFileSync(file, `${new Date().toISOString()} ${process.pid} ${text}\n`, { mode: 0o600 });
      if (fs.statSync(file).size > limit) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-limit / 2).replace(/^.*\n/, ''));
    } catch { /* no log is no reason to end a terminal */ }
  };
}

function runHolder([dir, version]) {
  const say = (message, then) => { if (process.connected) process.send(message, then); else then(); };
  const failed = (error) => say({ failed: String(error?.message || error) }, () => process.exit(1));
  process.once('uncaughtException', failed);

  const { createPtySpawner } = require('./pty-spawn');
  const { createPtyKeeper } = require('./pty-quit');
  const { closePty, releasePty } = require('./pty-close');
  const log = createLog(path.join(dir, 'holder.log'));
  const levels = { debug() {}, info: log, warn: log, error: log };
  // Its own copies of node-pty's native part, as in the app (pty-natives.js): programs that end
  // together end the process otherwise. In the folder of this version, and gone with it.
  const launches = createPtySpawner({ pty: require('node-pty'), log: levels, copiesDir: path.join(dir, version, 'native') });
  const keeper = createPtyKeeper({ pty: launches, closePty, releasePty, log: levels });
  const secret = talk.newSecret();
  const pipe = talk.newAddress();

  const holder = createHolder({
    spawn: keeper.spawn, onStarted: launches.onStarted, isToEnd: () => talk.takeEndAsked(dir, pipe), busy: () => launches.liveCount() > 0, secret, version, log,
    onEnd(left) {
      try { if (left.length) talk.writeEnded(dir, left); } catch (error) { log(`the ended terminals were not written: ${whereOf(error)}`); }
      log('no terminal is left');
      process.exit(0);
    },
  });
  process.on('exit', () => {
    talk.removeState(dir, pipe);
    talk.takeEndAsked(dir, pipe);
    if (process.platform !== 'win32') fs.rmSync(path.dirname(pipe), { recursive: true, force: true });
    keeper.letGo();
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
  process.on('SIGHUP', () => {}); // of the terminal the app was started in

  const server = net.createServer(holder.accept);
  server.listen(pipe, () => {
    talk.writeState(dir, { protocol: talk.PROTOCOL, version, pid: process.pid, startedAt: Date.now(), pipe, secret });
    process.off('uncaughtException', failed);
    process.on('uncaughtException', (error) => log(`fault: ${whereOf(error)}`));
    log(`started, version ${version}`);
    say({ ready: true }, () => { if (process.connected) process.disconnect(); });
  });
}

/** Ends when the holder listens (0) or could not start (1, with the reason on stderr). */
function startHolder(args) {
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, [__filename, ...args], {
    // Not in the data folder: the console processes have the folder of the holder, and one that
    // Windows leaves behind when the holder is killed would keep it from being removed.
    detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, cwd: path.parse(args[0]).root,
  });
  const fail = (reason) => process.stderr.write(reason, () => process.exit(1));
  child.on('error', (error) => fail(error.message));
  child.on('exit', (code) => fail(`It ended with the code ${code}.`));
  child.on('message', ({ failed }) => {
    child.removeAllListeners('exit');
    if (failed) fail(failed); else process.exit(0);
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === '--start') startHolder(args.slice(1)); else runHolder(args);
}

module.exports = { createHolder, createLog, END_AFTER_MS, FORCE_MS, MAX_STRANGERS };
