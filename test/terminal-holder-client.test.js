'use strict';
// terminal-holder-client.js: terminals that look like node-pty's, over a real pipe
// to a holder in this process whose terminals are stand-ins.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { EventEmitter, once } = require('events');

const talk = require('../terminal-holder-talk');
const { closePty, releasePty } = require('../pty-close');
const { createHolderClient, programPath, holderEnv } = require('../terminal-holder-client');
const { startHolder, tempFolder, connectApp, until, quiet } = require('../test-support/holder-parts');
const { heldTimers } = require('../test-support/git-repo');

const LIMIT = { timeout: 120000 };
const noPlace = { prepare() { throw new Error('nothing is to be started here'); } };

function client(t, dir, options) {
  const made = createHolderClient({ dir, place: noPlace, log: quiet, retryAfterMs: [20, 50, 100], ...options });
  t.after(() => made.leave(1));
  return made;
}

/** What a terminal tells: { text, exits, gaps, ended }. */
function listen(term) {
  const heard = { text: '', exits: [], gaps: [] };
  term.onData((text) => { heard.text += text; });
  term.on('gap', (gap) => heard.gaps.push(gap));
  heard.ended = new Promise((resolve) => { term.onExit((exit) => { heard.exits.push(exit); resolve(exit); }); });
  return heard;
}

/** Stands between the app and the holder and breaks each connection after so many bytes for the app: limits[0], which is gone then. */
async function startCutter(t, pipe, limits) {
  const server = net.createServer((socket) => {
    const behind = net.connect(pipe);
    let left = limits.length ? limits[0] : Infinity;
    const end = () => { socket.destroy(); behind.destroy(); };
    for (const side of [socket, behind]) { side.on('error', () => {}); side.on('close', end); }
    socket.pipe(behind);
    behind.on('data', (chunk) => {
      if (left <= 0) return;
      if (chunk.length < left) { left -= chunk.length; if (!socket.write(chunk)) { behind.pause(); socket.once('drain', () => behind.resume()); } return; }
      socket.end(chunk.subarray(0, left), end);
      left = 0;
      limits.shift();
    });
    t.after(end);
  });
  const name = talk.newAddress();
  server.listen(name);
  await once(server, 'listening');
  t.after(() => server.close());
  return name;
}

/** Repeats itself nowhere, and has characters of one to four bytes. */
function* output(total, random) {
  for (let made = 0, line = 0; made < total;) {
    let text = '';
    for (const end = random(40000); text.length <= end;) text += `${line++} \u00e9\u4e16\u{1f6a2}\u001b[3${line % 8}m`;
    made += Buffer.byteLength(text);
    yield text;
  }
}

function randomFrom(seed) {
  let state = seed;
  return (below) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((state / 2 ** 32) * below); };
}

const TOTAL = 10 * 1024 * 1024;
const CUTS = 20;
for (const newApp of [false, true]) {
  test(`10 MB over 20 broken connections, ${newApp ? 'each time with a new app' : 'by the same app'}: no gap and no double byte`, LIMIT, async (t) => {
    const seed = crypto.randomInt(1, 2 ** 31);
    t.diagnostic(`seed ${seed}`);
    const random = randomFrom(seed);
    const s = await startHolder(t);
    const limits = Array.from({ length: CUTS }, () => 2000 + random(450000));
    talk.writeState(s.dir, { ...s.state, pipe: await startCutter(t, s.pipe, limits) });

    const right = crypto.createHash('sha256');
    const got = crypto.createHash('sha256');
    let printed = 0;
    let received = 0;
    let gaps = 0;
    let exit = null;
    let app = null;
    let apps = 0;
    let key = null;

    /** For newApp one that breaks down with its connection, and says nothing any more. */
    function newClient() {
      const mine = ++apps;
      let ready = false;
      app = client(t, s.dir, {
        connect(pipe) {
          const socket = net.connect(pipe);
          socket.on('close', () => { if (newApp && ready && mine === apps) { apps++; app.leave(1); } });
          return socket;
        },
      });
      return {
        begin: () => { ready = true; },
        gone: () => mine !== apps,
        hear(term) {
          key = term.key;
          term.onData((text) => {
            if (mine !== apps) return;
            got.update(text);
            received += Buffer.byteLength(text);
            assert.equal(term.position, received);
          });
          term.on('gap', () => gaps++);
          term.onExit((e) => { if (mine === apps) exit = e; });
        },
      };
    }

    let current = newClient();
    assert.equal((await app.ready()).state, 'ready');
    current.begin();
    current.hear(app.spawn('a', []));
    await until(() => s.ptys.length);
    const [pty] = s.ptys;

    const program = (async () => {
      for (const text of output(TOTAL, random)) {
        // The ring keeps 4 MB: a slow computer must not run out of it while a connection is made.
        await until(() => !pty.paused && printed - received < 2 * 1024 * 1024);
        right.update(text);
        printed += Buffer.byteLength(text);
        pty.print(text);
        await new Promise(setImmediate);
      }
      pty.end(0);
    })();

    for (;;) {
      await until(() => exit || current.gone());
      if (exit) break;
      const next = newClient();
      const { state } = await app.ready();
      assert.equal(state, 'ready');
      next.begin();
      const taken = await app.attach(key, received);
      assert.deepEqual([taken.from, taken.gap], [received, false]);
      next.hear(taken.terminal);
      current = next;
    }
    await program;
    assert.equal(received, printed);
    assert.ok(printed >= TOTAL);
    assert.equal(got.digest('hex'), right.digest('hex'));
    assert.deepEqual([gaps, exit.exitCode, exit.lost], [0, 0, undefined]);
    assert.equal(limits.length, 0, 'every cut was made');
    assert.equal(s.log.filter((line) => line === 'the app is here').length, CUTS + 1);
    if (newApp) assert.ok(apps > CUTS);
    await until(() => s.holder.terminals.size === 0);
  });
}

test('a terminal has what main.js uses of node-pty, and pty-close.js closes it', LIMIT, async (t) => {
  const s = await startHolder(t, { onStarted: (pty, tell) => { s.startNow = () => tell(true); } });
  const app = client(t, s.dir);
  const term = app.spawn('claude.exe', ['--x', 'a b'], { name: 'xterm', cols: 120, rows: 30, cwd: s.dir, env: { A: '1' } }, { note: { id: 1 } });
  assert.deepEqual([term.pid, term.cols, term.rows], [0, 120, 30]);
  const told = [];
  app.onStarted(term, (...given) => told.push(given));
  term.write('typed at once');
  term.resize(90, 40);
  await until(() => s.startNow);
  const [pty] = s.ptys;
  assert.deepEqual([pty.args, pty.options], [['--x', 'a b'], { name: 'xterm', cols: 120, rows: 30, cwd: s.dir, env: { A: '1' } }]);
  await until(() => pty.typed);
  assert.equal(pty.typed, 'typed at once');
  assert.equal(told.length, 0);
  assert.equal(term.pid, 0);
  s.startNow();
  await until(() => told.length);
  assert.deepEqual(told, [[true, undefined]]);
  assert.equal(term.pid, pty.pid);
  app.onStarted(term, (started) => told.push(started));
  assert.equal(told[1], true, 'at once when it is known');

  const heard = listen(term);
  const second = [];
  const listener = term.onData((text) => second.push(text));
  pty.print('a');
  await until(() => heard.text === 'a');
  listener.dispose();
  const errors = [];
  term.on('error', (error) => errors.push(error));
  pty.emit('error', Object.assign(new Error('broken'), { code: 'EIO' }));
  term.clear();
  assert.equal(term.setNote({ id: 2 }), true);
  assert.equal(term.setNote('x'.repeat(70000)), false);
  assert.equal(term.setScreen('drawn', term.position), true);
  const long = 'x\u{1f6a2}'.repeat(200000);
  term.write(long);
  await until(() => pty.typed.length === 13 + long.length);
  assert.equal(pty.typed.slice(13), long);
  const kept = s.holder.terminals.get(term.key);
  assert.deepEqual([kept.note, kept.screen.at, String(kept.screen.bytes), pty.clears, pty.sizes, second], [{ id: 2 }, 1, 'drawn', 1, [[90, 40]], ['a']]);
  assert.deepEqual([errors[0].message, errors[0].code], ['broken', 'EIO']);

  term.pause();
  await until(() => kept.pausedByApp);
  pty.print('b');
  term.resume();
  await until(() => heard.text === 'ab');
  closePty(term);
  await until(() => pty.kills === 1);
  pty.end(1, 9);
  assert.deepEqual(await heard.ended, { exitCode: 1, signal: 9 });
  releasePty(term);
  term.write('nobody is there');
  term.kill();
  await until(() => s.holder.terminals.size === 0);
});

test('leaving: the holder lets go at once, with all it was told, also while a terminal prints without a pause', LIMIT, async (t) => {
  const s = await startHolder(t);
  const app = client(t, s.dir);
  const term = app.spawn('a', []);
  await until(() => s.ptys.length);
  const [pty] = s.ptys;
  const printing = setInterval(() => { if (!pty.paused) pty.print('x'.repeat(1000)); }, 1);
  t.after(() => clearInterval(printing));
  await until(() => s.holder.terminals.get(term.key).sent > 5000);
  const screen = 'S'.repeat(3 * 1024 * 1024);
  term.setScreen(screen, 7);
  term.setNote({ last: true });
  const began = Date.now();
  await app.leave(20000);
  assert.ok(Date.now() - began < 5000, `it took ${Date.now() - began} ms`);
  const kept = s.holder.terminals.get(term.key);
  assert.deepEqual([kept.note, kept.screen.bytes.length, kept.attached], [{ last: true }, screen.length, false], 'it has got everything');
});

test('leaving a holder that does not read: the socket is destroyed and never ended, and the wish to end all is left as a file', LIMIT, async (t) => {
  const s = await startHolder(t);
  const sockets = [];
  const connect = (pipe) => {
    const socket = net.connect(pipe);
    socket.ends = 0;
    const { end } = socket;
    socket.end = (...args) => { socket.ends++; return end.apply(socket, args); };
    sockets.push(socket);
    return socket;
  };
  for (const ends of [false, true]) {
    const app = client(t, s.dir, { connect });
    assert.equal((await app.find()).state, 'ready');
    const term = app.spawn('a', []);
    await until(() => s.ptys.length === (ends ? 2 : 1));
    s.sockets.at(-1).pause();
    term.setScreen('S'.repeat(1024 * 1024), 0);
    if (ends) await app.endAll();
    await app.leave(50);
    const mine = sockets.at(-1);
    // Windows waits in a thread for an ended pipe to be read, and Electron waits for its threads.
    assert.deepEqual([mine.destroyed, mine.ends], [true, 0]);
    assert.equal(talk.takeEndAsked(s.dir, 'another'), false);
    assert.equal(talk.takeEndAsked(s.dir, s.pipe), ends);
    assert.equal(talk.takeEndAsked(s.dir, s.pipe), false, 'once');
    s.sockets.at(-1).destroy();
    await until(() => s.log.filter((line) => line === 'the app has gone').length === (ends ? 2 : 1));
  }
});

test('all to end at a quit, and the holder does not answer: one try, and the wish is left as a file', LIMIT, async (t) => {
  const s = await startHolder(t);
  s.stop();
  const pipe = talk.newAddress();
  const server = net.createServer((socket) => socket.on('error', () => {}));
  server.listen(pipe);
  await once(server, 'listening');
  t.after(() => server.close());
  talk.writeState(s.dir, { ...s.state, pipe });
  let tries = 0;
  const app = client(t, s.dir, { greetMs: 50, connect: (name) => { tries++; return net.connect(name); } });
  const over = app.endAll();
  app.leave();
  await over;
  assert.equal(tries, 1);
  assert.equal(talk.takeEndAsked(s.dir, pipe), true);
});

test('a program that cannot be started: onStarted has the reason, and the terminal ends', LIMIT, async (t) => {
  const s = await startHolder(t, { spawn() { throw new Error('File not found: '); } });
  const app = client(t, s.dir);
  const term = app.spawn('none', []);
  const heard = listen(term);
  const told = await new Promise((resolve) => { app.onStarted(term, (...given) => resolve(given)); });
  assert.deepEqual(told, [false, 'File not found: ']);
  assert.equal((await heard.ended).exitCode, 1);
  assert.match(heard.text, /could not be started/);
});

test('a listener that throws is an error of the app, not of the connection', LIMIT, async (t) => {
  const s = await startHolder(t);
  const app = client(t, s.dir);
  const term = app.spawn('a', []);
  await until(() => s.ptys.length);
  const thrown = [];
  const others = process.listeners('uncaughtException');
  process.removeAllListeners('uncaughtException');
  process.on('uncaughtException', (error) => thrown.push(error.message));
  t.after(() => { process.removeAllListeners('uncaughtException'); for (const other of others) process.on('uncaughtException', other); });
  let text = '';
  term.onData(() => { throw new Error('mine'); });
  term.onData((data) => { text += data; });
  s.ptys[0].print('a');
  await until(() => text === 'a' && thrown.length);
  s.ptys[0].print('b');
  await until(() => text === 'ab' && thrown.length === 2);
  assert.equal(s.sockets.length, 1);
});

test('the next app: finds the terminals, their notes and screens; what ended meanwhile says so once', LIMIT, async (t) => {
  const s = await startHolder(t);
  const first = client(t, s.dir);
  const terms = [first.spawn('a', [], {}, { note: { id: 'a' } }), first.spawn('b', [], {}, { note: { id: 'b' } })];
  const heard = terms.map(listen);
  await until(() => s.ptys.length === 2);
  const [a, b] = s.ptys;
  a.print('before ');
  await until(() => heard[0].text);
  terms[0].setScreen('SCREEN', terms[0].position);
  terms[1].setNote({ id: 'b2' });
  await first.leave();
  a.print('after');
  b.print('last');
  b.end(3);
  assert.deepEqual([heard[0].text, heard[0].exits, heard[1].exits], ['before ', [], []], 'the app that left is told nothing');

  const second = client(t, s.dir);
  const { state, terminals } = await second.find();
  assert.equal(state, 'ready');
  assert.deepEqual(terminals.map(({ note, pid, exit }) => [note.id, pid, exit?.exitCode ?? null]), [['a', a.pid, null], ['b2', b.pid, 3]]);
  const one = await second.attach(terms[0].key);
  assert.deepEqual([one.screen, one.from, one.gap, one.terminal.pid, one.terminal.note], [{ at: 7, data: 'SCREEN' }, 7, false, a.pid, { id: 'a' }]);
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  const again = listen(one.terminal);
  await until(() => again.text === 'after');
  one.terminal.write('typed');
  await until(() => a.typed === 'typed');
  const two = await second.attach(terms[1].key);
  const last = listen(two.terminal);
  assert.equal((await last.ended).exitCode, 3);
  assert.equal(last.text, 'last');
  assert.equal(await second.attach(terms[1].key), null);
  assert.equal(await second.attach('none'), null);
  await until(() => s.holder.terminals.size === 1);
  assert.deepEqual((await second.ready()).terminals, []);
});

test('terminals that ended before their holder did come from the disk, once', LIMIT, async (t) => {
  const dir = tempFolder(t);
  const entry = (key, more) => ({ key, pid: 5, cols: 80, rows: 24, note: { key }, from: 10, next: 17, output: 'bye \u4e16', screen: null, started: true, exit: { exitCode: 4 }, ...more });
  talk.writeEnded(dir, [entry('one'), entry('two', { screen: { at: 14, data: 'SCREEN' } }), entry('three')]);
  const app = client(t, dir);
  const { state, terminals } = await app.find();
  assert.equal(state, 'none');
  assert.deepEqual(terminals.map((term) => term.key).sort(), ['one', 'three', 'two']);
  const one = await app.attach('one');
  assert.deepEqual([one.from, one.gap, one.screen], [10, true, null]);
  const heard = listen(one.terminal);
  one.terminal.write('x');
  assert.equal((await heard.ended).exitCode, 4);
  assert.equal(heard.text, 'bye \u4e16');
  const two = await app.attach('two');
  assert.deepEqual([two.from, two.gap, two.screen.data], [14, false, 'SCREEN']);
  const rest = listen(two.terminal);
  await rest.ended;
  assert.equal(rest.text, '\u4e16');
  assert.deepEqual((await app.find()).terminals.map((term) => term.key), ['three'], 'also while their files are still there');
  await app.forget('three');
  await until(() => !fs.existsSync(path.join(dir, 'ended')));
  assert.deepEqual((await app.find()).terminals, []);
});

test('an end the app has not shown yet stays for the next app, from the holder and from the disk, and is told to this one once', LIMIT, async (t) => {
  const s = await startHolder(t);
  const first = client(t, s.dir);
  const { key } = first.spawn('a', []);
  await until(() => s.ptys.length === 1);
  await first.leave();
  s.ptys[0].print('last words');
  s.ptys[0].end(3);
  talk.writeEnded(s.dir, [{ key: 'filed', pid: 5, cols: 80, rows: 24, note: {}, from: 0, next: 3, output: 'bye', screen: null, started: true, exit: { exitCode: 4, endedAt: 1 } }]);
  const texts = { [key]: 'last words', filed: 'bye' };
  async function readBoth(app) {
    const { terminals } = await app.find();
    assert.deepEqual(terminals.map((term) => term.key).sort(), [key, 'filed'].sort());
    const taken = await Promise.all(terminals.map(async (info) => (await app.attach(info.key)).terminal));
    for (const terminal of taken) {
      terminal.keepEnd();
      const heard = listen(terminal);
      await heard.ended;
      assert.equal(heard.text, texts[terminal.key]);
    }
    assert.deepEqual((await app.find()).terminals, [], 'not told to the same app again');
    return taken;
  }
  const second = client(t, s.dir);
  await readBoth(second); // and it is gone before anybody has seen them
  await second.leave();
  const third = client(t, s.dir);
  for (const terminal of await readBoth(third)) terminal.endSeen();
  await until(() => s.holder.terminals.size === 0 && !fs.existsSync(path.join(s.dir, 'ended')));
});

test('many of them: each file is read once and none is written again', LIMIT, async (t) => {
  const dir = tempFolder(t);
  const COUNT = 60;
  const text = 'S'.repeat(1024 * 1024);
  talk.writeEnded(dir, Array.from({ length: COUNT }, (_, i) => ({ key: `k${i}`, cols: 80, rows: 24, note: null, from: 0, next: 1, output: 'o', screen: { at: 1, data: text }, started: true, exit: { exitCode: 0, endedAt: i } })));
  const fsp = require('fs/promises');
  const reads = t.mock.method(fsp, 'readFile');
  const writes = t.mock.method(fs, 'writeFileSync');
  const app = client(t, dir);
  const { terminals } = await app.find();
  assert.equal(terminals.length, COUNT);
  const got = await Promise.all(terminals.map(async ({ key }) => {
    const { terminal, screen } = await app.attach(key);
    await listen(terminal).ended;
    return [Number(key.slice(1)), !!screen];
  }));
  await until(() => !fs.existsSync(path.join(dir, 'ended')));
  assert.deepEqual([reads.mock.callCount(), writes.mock.callCount()], [COUNT, 0]);
  const limit = COUNT - talk.MAX_ENDED_SCREENS / text.length;
  assert.ok(got.every(([i, hasScreen]) => hasScreen === (i >= limit)), 'the screens of the last ones, up to a limit');
});

test('the output of ended terminals does not stay on the disk: not for long, and not when nobody wants it', LIMIT, async (t) => {
  const dir = tempFolder(t);
  const folder = path.join(dir, 'ended');
  const write = (...keys) => talk.writeEnded(dir, keys.map((key) => ({ key, from: 0, next: 1, output: 'o', screen: null, exit: { endedAt: 1 } })));
  const age = (name, ms) => fs.utimesSync(path.join(folder, name), new Date(), new Date(Date.now() - ms));
  write('old', 'young');
  fs.writeFileSync(path.join(folder, 'half.json'), '{"key":"half",');
  fs.writeFileSync(path.join(folder, 'x.json.77.tmp'), 'broken off');
  age('old.json', talk.ENDED_KEPT_MS + 60000);
  age('young.json', talk.ENDED_KEPT_MS - 60000);
  const app = client(t, dir);
  assert.deepEqual((await app.find()).terminals.map((term) => term.key), ['young']);
  assert.deepEqual(fs.readdirSync(folder), ['young.json']);
  if (process.platform !== 'win32') assert.deepEqual([fs.statSync(folder).mode & 0o777, fs.statSync(path.join(folder, 'young.json')).mode & 0o777], [0o700, 0o600]);
  await app.clear();
  assert.ok(!fs.existsSync(folder));
});

// --- Who is on the other side ---

test('a false holder on the pipe name gets a random number and nothing else, and a new holder is started', LIMIT, async (t) => {
  const s = await startHolder(t);
  s.stop();
  const heard = [];
  const answers = [
    (socket) => { socket.write(talk.jsonFrame({ type: 'holder', nonce: talk.newNonce(), proof: talk.newNonce() })); },
    (socket) => { socket.write(talk.jsonFrame({ type: 'hello', protocol: 1, terminals: [] })); },
    (socket) => { socket.write(Buffer.from('4242424242424242')); },
    () => {},
  ];
  const pipe = talk.newAddress();
  const server = net.createServer((socket) => {
    let bytes = Buffer.alloc(0);
    heard.push(() => bytes);
    socket.on('error', () => {});
    socket.once('data', () => answers.shift()(socket));
    socket.on('data', (chunk) => { bytes = Buffer.concat([bytes, chunk]); });
  });
  server.listen(pipe);
  await once(server, 'listening');
  t.after(() => server.close());
  for (let i = 0; answers.length; i++) {
    // Its own process has ended, or somebody else would have no chance.
    talk.writeState(s.dir, { ...s.state, pipe, pid: 0 });
    const place = { prepare: async () => { throw new Error('would start one'); } };
    const app = client(t, s.dir, { place, greetMs: 300 });
    const term = app.spawn('a', ['secret argument'], { env: { KEY: 'secret value' } });
    term.write('typed secret');
    term.setNote({ secret: 1 });
    const [started, reason] = await new Promise((resolve) => { app.onStarted(term, (...given) => resolve(given)); });
    assert.deepEqual([started, reason], [false, 'would start one']);
    const text = heard[i]().toString('latin1').slice(5);
    assert.deepEqual(Object.keys(JSON.parse(text)), ['type', 'nonce']);
  }
  assert.equal(heard.length, 4);
});

test('a second app: in use, its spawn says so; it is let in when the first one has gone', LIMIT, async (t) => {
  const s = await startHolder(t);
  const first = await connectApp(t, s);
  const holders = [];
  const second = client(t, s.dir, { onHolder: (pid) => holders.push(pid) });
  const { state, terminals } = await second.ready();
  assert.deepEqual([state, terminals], ['in-use', []]);
  const term = second.spawn('a', []);
  const heard = listen(term);
  second.onStarted(term, (started, reason) => { heard.reason = reason; });
  assert.equal((await heard.ended).exitCode, 1);
  assert.match(heard.reason, /Another Switchboard/);
  assert.deepEqual(holders, [], 'it is the other one that has it');
  const wait = second.ready();
  first.socket.destroy();
  assert.equal((await wait).state, 'ready');
  assert.deepEqual(holders, [talk.readState(s.dir).pid]);
});

test('a holder of another protocol: its terminals are counted, not touched, and can be ended', LIMIT, async (t) => {
  const dir = tempFolder(t);
  const secret = talk.newSecret();
  const heard = [];
  const server = net.createServer((socket) => {
    let mine; let theirs;
    socket.on('error', () => {});
    const reader = talk.createFrameReader((type, payload) => {
      const message = talk.readJson(payload);
      heard.push(message.type);
      if (message.type === 'who') {
        [theirs, mine] = [message.nonce, talk.newNonce()];
        socket.write(talk.jsonFrame({ type: 'holder', nonce: mine, proof: talk.proofOf(secret, 'holder', theirs, mine) }));
      } else if (message.type === 'app') socket.write(talk.jsonFrame({ type: 'hello', protocol: 2, terminals: [{ key: 'a' }, { key: 'b', exit: {} }, { key: 'c', new: 1 }] }));
    }, 1000);
    socket.on('data', (chunk) => reader.push(chunk));
  });
  const pipe = talk.newAddress();
  server.listen(pipe);
  await once(server, 'listening');
  t.after(() => server.close());
  talk.writeState(dir, { pipe, secret, pid: process.pid });
  const app = client(t, dir, { onHolder: () => assert.fail('nothing of this app goes through it') });
  assert.deepEqual(await app.ready(), { state: 'other-version', count: 2, terminals: [] });
  assert.deepEqual(heard, ['who', 'app']);
  // This one never closes the connection. It is left after two seconds, and here as soon as it has heard all.
  const timeIsUp = heldTimers(t, 2000);
  const ending = app.endAll();
  await until(() => heard.at(-1) === 'leave');
  assert.equal(timeIsUp(), 1);
  await ending;
  assert.deepEqual(heard.slice(2), ['who', 'app', 'endAll', 'leave']);
});

test('a holder that runs but does not answer is left alone, and no second one is started', LIMIT, async (t) => {
  const s = await startHolder(t);
  s.stop();
  const pipe = talk.newAddress();
  const server = net.createServer((socket) => socket.on('error', () => {}));
  server.listen(pipe);
  await once(server, 'listening');
  t.after(() => server.close());
  talk.writeState(s.dir, { ...s.state, pipe });
  const app = client(t, s.dir, { greetMs: 50 });
  for (let i = 0; i < 2; i++) {
    const { state, reason } = await app.ready();
    assert.deepEqual([state, reason], ['no-answer', 'It does not answer.']);
  }
});

test('a holder that is slow is asked once, however often it is looked for, and found when it answers', LIMIT, async (t) => {
  const s = await startHolder(t);
  s.stop();
  const pipe = talk.newAddress();
  const waiting = [];
  const server = net.createServer({ pauseOnConnect: true }, (socket) => waiting.push(socket));
  server.listen(pipe);
  await once(server, 'listening');
  t.after(() => server.close());
  talk.writeState(s.dir, { ...s.state, pipe });
  const app = client(t, s.dir, { greetMs: 50 });
  for (let i = 0; i < 3; i++) assert.equal((await app.find()).state, 'no-answer');
  assert.equal(waiting.length, 1);
  s.holder.accept(waiting[0]);
  waiting[0].resume();
  await until(() => s.log.includes('the app is here'));
  assert.equal((await app.find()).state, 'ready');
  const late = client(t, s.dir, { greetMs: 50 });
  const looking = late.find();
  await until(() => waiting.length === 2);
  await late.leave();
  await once(waiting[1].resume(), 'close');
  await looking;
});

/** readFileSync says this for the state file, `times` times. */
function stateFileFails(t, code, times = Infinity) {
  const { readFileSync } = fs;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (String(file).endsWith('holder.json') && times-- > 0) throw Object.assign(new Error('held'), { code });
    return readFileSync(file, ...rest);
  });
}

test('a state file that cannot be read for a moment: the holder is found, and its terminals are', LIMIT, async (t) => {
  const s = await startHolder(t);
  const first = client(t, s.dir);
  first.spawn('a', []);
  await until(() => s.ptys.length);
  await first.leave();
  stateFileFails(t, 'EBUSY', 2);
  const { state, terminals } = await client(t, s.dir).ready();
  assert.deepEqual([state, terminals.length], ['ready', 1]);
});

test('a state file that stays unreadable, or makes no sense: a holder may run, so no second one is started', LIMIT, async (t) => {
  const s = await startHolder(t);
  stateFileFails(t, 'EBUSY');
  const app = client(t, s.dir);
  assert.deepEqual(await app.ready(), { state: 'no-answer', reason: 'holder.json cannot be read (EBUSY).', terminals: [] });
  t.mock.restoreAll();
  assert.equal((await app.ready()).state, 'ready', 'and it is there once the file can be read');

  const dir = tempFolder(t);
  const file = path.join(dir, 'holder.json');
  for (const text of ['', '\0\0\0', '{"pipe":', '{}']) {
    fs.writeFileSync(file, text);
    assert.deepEqual(await client(t, dir).ready(), { state: 'no-answer', reason: 'holder.json is damaged.', terminals: [] });
  }
  // From before the computer was started: no holder has outlived that.
  fs.utimesSync(file, 1, 1);
  assert.equal((await client(t, dir).find()).state, 'none');
});

test('a socket file that was cleared away under a holder that runs is no sign that it has ended', LIMIT, async (t) => {
  const dir = tempFolder(t);
  talk.writeState(dir, { pipe: talk.newAddress(), secret: talk.newSecret(), pid: process.pid });
  assert.equal((await client(t, dir, { platform: 'linux' }).ready()).state, 'no-answer');
  // On Windows the name is there as long as the process is. Its number can be somebody else's by now.
  assert.equal((await client(t, dir, { platform: 'win32' }).find()).state, 'none');
});

test('a state file from before the computer was started: its holder has ended, whoever has its number and its socket gone', LIMIT, async (t) => {
  const dir = tempFolder(t);
  const booted = Date.now() - os.uptime() * 1000;
  const state = { pipe: talk.newAddress(), secret: talk.newSecret(), pid: process.pid };
  talk.writeState(dir, { ...state, startedAt: booted - 60000 });
  assert.equal((await client(t, dir, { platform: 'linux' }).find()).state, 'none');
  talk.writeState(dir, { ...state, startedAt: Date.now() });
  assert.equal((await client(t, dir, { platform: 'linux' }).find()).state, 'no-answer');
});

// --- A holder that dies ---

test('a holder that dies: every terminal ends, a paused one too, nothing throws, and the next spawn starts a new one', LIMIT, async (t) => {
  const s = await startHolder(t);
  let next = null;
  let starts = 0;
  const spawnProcess = () => {
    starts++;
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
    startHolder(t, { dir: s.dir }).then((made) => { next = made; child.emit('close', 0); });
    return child;
  };
  const app = client(t, s.dir, { spawnProcess, place: { prepare: async () => ({ file: 'f', script: 's', version: 'v' }) } });
  const terms = Array.from({ length: 5 }, () => app.spawn('a', []));
  const heard = terms.map(listen);
  await until(() => s.ptys.length === 5);
  s.ptys[0].print('some');
  await until(() => heard[0].text === 'some');
  terms[1].pause();
  s.stop();
  assert.deepEqual(await Promise.all(heard.map((h) => h.ended)), Array(5).fill({ exitCode: 1, signal: undefined, lost: true }));
  for (const term of terms) { term.write('x'); term.resize(10, 10); term.kill(); term.pause(); term.resume(); term.clear(); term.setNote({}); term.setScreen('x', 0); }
  assert.equal(starts, 0);
  const after = app.spawn('b', []);
  const also = app.spawn('c', []);
  after.write('hello');
  const newer = listen(after);
  await until(() => next?.ptys.length === 2 && next.ptys[0].typed === 'hello');
  assert.deepEqual([starts, next.ptys.map((pty) => pty.file)], [1, ['b', 'c']]);
  next.ptys[0].print('there');
  await until(() => newer.text === 'there');
  assert.ok(also.key !== after.key);
  assert.deepEqual(heard.map((h) => h.exits.length), [1, 1, 1, 1, 1]);
});

test('a start that fails: the terminal says why, and the next one tries again', LIMIT, async (t) => {
  const dir = path.join(tempFolder(t), 'new');
  const ways = [
    (child) => child.emit('error', new Error('spawn EPERM')),
    (child) => { child.stderr.emit('data', 'no module\n'); child.emit('close', 1); },
    (child) => child.emit('close', 0),
    () => {},
  ];
  const spawnProcess = (file, args, options) => {
    assert.deepEqual([file, args], ['f', ['s', '--start', dir, 'v']]);
    assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter() });
    const way = ways.shift();
    setImmediate(() => way(child));
    return child;
  };
  const app = client(t, dir, { spawnProcess, startMs: 50, place: { prepare: async () => ({ file: 'f', script: 's', version: 'v' }) } });
  for (const right of ['spawn EPERM', 'no module', 'It has ended again.', 'It did not start in time.']) {
    const term = app.spawn('a', []);
    const [started, reason] = await new Promise((resolve) => { app.onStarted(term, (...given) => resolve(given)); });
    assert.deepEqual([started, reason], [false, right]);
  }
});

test('all to end, also when the connection breaks in that moment: none is started a second time', LIMIT, async (t) => {
  const s = await startHolder(t, { onStarted() {} }); // still being started
  const app = client(t, s.dir);
  const heard = [listen(app.spawn('a', [])), listen(app.spawn('b', []))];
  await until(() => s.ptys.length === 2);
  await app.endAll();
  await until(() => s.ptys.every((pty) => pty.kills === 1));
  s.sockets[0].destroy();
  for (const pty of s.ptys) pty.end(1);
  await Promise.all(heard.map((h) => h.ended));
  assert.equal(s.ptys.length, 2);
  assert.equal(s.holder.terminals.size, 0);
});

test('an end that was told is not told again when the holder did not hear so', LIMIT, async (t) => {
  const s = await startHolder(t);
  const app = client(t, s.dir);
  const term = app.spawn('a', []);
  await until(() => s.ptys.length);
  const gone = new Promise((resolve) => {
    term.onExit(() => { s.sockets[0].destroy(); resolve(); });
  });
  s.ptys[0].end(0);
  await gone;
  await until(() => s.log.includes('the app has gone'));
  assert.equal(s.holder.terminals.size, 1);
  assert.deepEqual(await app.ready(), { state: 'ready', terminals: [] });
  await until(() => s.holder.terminals.size === 0);
});

// --- Small parts ---

test('a program without a folder is looked for in the PATH of the app', (t) => {
  const dir = tempFolder(t);
  fs.writeFileSync(path.join(dir, 'tool.exe'), '');
  const env = { Path: `.;${dir}` };
  assert.equal(programPath('tool.exe', env, 'win32'), process.platform === 'win32' ? path.join(dir, 'tool.exe') : programPath('tool.exe', env, 'win32'));
  assert.equal(programPath('none.exe', env, 'win32'), 'none.exe');
  assert.equal(programPath('C:\\a\\tool.exe', env, 'win32'), 'C:\\a\\tool.exe');
  assert.equal(programPath('tool.exe', env, 'linux'), 'tool.exe');
});

test('the holder is started without the switches that NODE_ and ELECTRON_ variables are', () => {
  assert.deepEqual(holderEnv({ PATH: 'p', NODE_OPTIONS: '--inspect', Electron_No_Asar: '1' }), { PATH: 'p', ELECTRON_RUN_AS_NODE: '1' });
});
