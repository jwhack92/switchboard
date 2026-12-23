'use strict';
// test-support/holder-parts.js: a holder (terminal-holder.js) in this process, with
// stand-ins for its terminals and a real pipe, and peers that speak its frames.
//
// As source-cut.js this file asserts nothing.

const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { EventEmitter, once } = require('events');
const talk = require('../terminal-holder-talk');
const { createHolder } = require('../terminal-holder');

const quiet = { info() {}, warn() {}, error() {} };

/** A node-pty terminal the test plays the program of: print(text), end(code). */
class StandIn extends EventEmitter {
  constructor(file, args, options) {
    super();
    Object.assign(this, { file, args, options, pid: 4000 + StandIn.made++, cols: options.cols, rows: options.rows, typed: '', sizes: [], paused: false, pauses: 0, kills: 0, clears: 0 });
  }
  onData(listener) { this.on('data', listener); }
  onExit(listener) { this.on('exit', listener); }
  write(text) { this.typed += text; this.emit('typed'); }
  resize(cols, rows) { this.sizes.push([cols, rows]); }
  kill() { this.kills++; this.emit('killed'); }
  clear() { this.clears++; }
  pause() { this.paused = true; this.pauses++; }
  resume() { this.paused = false; this.emit('resumed'); }
  print(text) { this.emit('data', text); }
  end(exitCode, signal) { this.emit('exit', { exitCode, signal }); }
}
StandIn.made = 0;

/** Timers that only run when the test says so. */
function handTimers() {
  const made = [];
  return {
    made,
    setTimer(work, ms) { const timer = { work, ms }; made.push(timer); return timer; },
    clearTimer(timer) { timer.cleared = true; },
    waiting: (ms) => made.filter((timer) => timer.ms === ms && !timer.cleared && !timer.ran),
    run(ms) { for (const timer of this.waiting(ms)) { timer.ran = true; timer.work(); } },
  };
}

/** A holder on a pipe with a state file in a folder of its own. t: the test, which cleans up after itself. */
async function startHolder(t, { spawn, onStarted = (term, tell) => tell(true), dir = tempFolder(t), ...options } = {}) {
  const ptys = [];
  const sockets = [];
  const log = [];
  const secret = talk.newSecret();
  const holder = createHolder({
    spawn: (...args) => {
      const pty = spawn ? spawn(...args) : new StandIn(...args);
      ptys.push(pty);
      return pty;
    },
    onStarted, secret, version: 'test', log: (text) => log.push(text), onEnd() {}, ...options,
  });
  const pipe = talk.newAddress();
  const server = net.createServer((socket) => { sockets.push(socket); holder.accept(socket); });
  server.listen(pipe);
  await once(server, 'listening');
  const state = { protocol: talk.PROTOCOL, version: 'test', pid: process.pid, startedAt: 1, pipe, secret };
  talk.writeState(dir, state);
  const stop = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };
  t.after(stop);
  return { dir, holder, ptys, sockets, log, secret, pipe, state, stop, server };
}

function tempFolder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-terminals-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  return dir;
}

/** A connection that has said nothing yet. next(type) waits for the next message of that type, output is collected in `text`. */
async function connectRaw(t, pipe) {
  const socket = net.connect(pipe);
  t.after(() => socket.destroy());
  const events = new EventEmitter();
  const peer = { socket, messages: [], text: '', at: null, closed: false };
  const reader = talk.createFrameReader((type, payload) => {
    if (type === talk.JSON_FRAME) peer.messages.push(talk.readJson(payload));
    if (type === talk.OUTPUT_FRAME) {
      const { at, bytes } = talk.readBytes(payload);
      peer.at = at;
      peer.text += bytes.toString();
    }
    events.emit('news');
  }, talk.MAX_FRAME);
  socket.on('data', (chunk) => reader.push(chunk));
  socket.on('error', () => {});
  socket.on('close', () => { peer.closed = true; events.emit('news'); });
  const until = async (test) => {
    for (let got = test(); ; got = test()) {
      if (got) return got;
      if (peer.closed) throw new Error('the connection was closed');
      await once(events, 'news');
    }
  };
  peer.until = until;
  peer.send = (message) => socket.write(talk.jsonFrame(message));
  peer.next = (type) => until(() => {
    const at = peer.messages.findIndex((message) => message.type === type);
    return at >= 0 && peer.messages.splice(at, 1)[0];
  });
  peer.gone = async () => { while (!peer.closed) await once(events, 'news'); };
  await once(socket, 'connect');
  return peer;
}

/** The same after the greeting: as an app. `hello` is the holder's answer. */
async function connectApp(t, { pipe, secret }, answer = 'hello') {
  const peer = await connectRaw(t, pipe);
  const mine = talk.newNonce();
  peer.send({ type: 'who', nonce: mine });
  const { nonce } = await peer.next('holder');
  peer.send({ type: 'app', proof: talk.proofOf(secret, 'app', mine, nonce) });
  peer.hello = await peer.next(answer);
  return peer;
}

const GIVE_UP_MS = 50000;

/** Waits for something that has no event of its own. It gives up, or a failed test would keep its process for good. */
async function until(test) {
  for (const began = Date.now(); Date.now() - began < GIVE_UP_MS;) {
    const got = test();
    if (got) return got;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error(`did not come: ${test}`);
}

module.exports = { StandIn, handTimers, startHolder, tempFolder, connectRaw, connectApp, until, quiet };
