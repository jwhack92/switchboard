'use strict';
// terminal-holder.js, its frames and its ring: terminals that go on without the
// app. The terminals are stand-ins, the pipe is a real one. The app's side has its
// own test, and terminal-holder-real.test.js runs both with real programs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const talk = require('../terminal-holder-talk');
const { createRing } = require('../terminal-holder-ring');
const { createLog, END_AFTER_MS, FORCE_MS, MAX_STRANGERS } = require('../terminal-holder');
const { StandIn, handTimers, startHolder, tempFolder, connectRaw, connectApp, until } = require('../test-support/holder-parts');

const LIMIT = { timeout: 60000 };
const MB = 1024 * 1024;
const spawnMessage = (key, more) => ({ type: 'spawn', key, file: 'a.exe', args: ['b'], options: { cols: 100, rows: 30, cwd: 'C:\\w', env: { A: '1' } }, ...more });

/** An app with one terminal: { peer, pty }. */
async function withTerminal(t, s, key = 'one', more) {
  const peer = await connectApp(t, s);
  peer.send(spawnMessage(key, more));
  await peer.next('started');
  return { peer, pty: s.ptys.at(-1) };
}

/** Prints until the terminal is paused, and gives the number of bytes that took. */
async function printUntilPaused(pty, text = 'o'.repeat(1000)) {
  let printed = 0;
  while (!pty.paused) {
    assert.ok(printed < 8 * MB, 'never paused');
    pty.print(text);
    printed += Buffer.byteLength(text);
    await new Promise(setImmediate);
  }
  return printed;
}

// --- Ring ---

test('ring: every byte has its number, whole characters come out, the oldest go', () => {
  const ring = createRing({ keep: 100, block: 32 });
  let all = '';
  for (let i = 0; i < 60; i++) {
    const text = ['a', '\u00e9\u00e9', '\u4e16\u754c', '\u{1f6a2}'][i % 4] + i;
    ring.append(text);
    all += text;
  }
  const bytes = Buffer.from(all);
  assert.equal(ring.next(), bytes.length);
  assert.ok(ring.from() > 0 && ring.next() - ring.from() >= 100 && ring.next() - ring.from() <= 100 + 32);
  let text = '';
  for (let at = ring.from(); at < ring.next();) {
    const part = ring.read(at, 5);
    assert.ok(part.length > 0 && part.length <= 5);
    assert.ok(!part.toString().includes('\ufffd'), 'a character was cut');
    text += part;
    at += part.length;
  }
  assert.equal(text, bytes.toString('utf8', ring.from()));
  assert.equal(ring.read(ring.next(), 5).length, 0);
  const { from, text: end } = ring.tail(20);
  assert.equal(end, bytes.toString('utf8', from));
  assert.ok(end.length > 0 && !end.includes('\ufffd') && ring.next() - from <= 20);
});

test('ring: keystrokes share blocks, one piece larger than the ring is kept whole', () => {
  const ring = createRing({ keep: 1000, block: 100 });
  ring.append('');
  for (let i = 0; i < 500; i++) ring.append('x');
  assert.equal(ring.read(0, 1000).length, 100);
  ring.append('y'.repeat(5000));
  assert.deepEqual([ring.from(), ring.next()], [500, 5500]);
  assert.equal(ring.read(500, 9999).length, 5000);
});

// --- Frames ---

test('frames: read whole however they are cut, and an unknown one is passed on', () => {
  const frames = [
    talk.jsonFrame({ type: 'a', text: '\u4e16' }), talk.bytesFrame(talk.OUTPUT_FRAME, 'key', 2 ** 40, Buffer.from('out')),
    Buffer.from([0, 0, 0, 0, 77]), talk.jsonFrame({ type: 'b' }),
  ];
  const all = Buffer.concat(frames);
  for (const size of [1, 3, 7, all.length]) {
    const got = [];
    const reader = talk.createFrameReader((type, payload) => got.push(type === talk.JSON_FRAME ? talk.readJson(payload) : type === talk.OUTPUT_FRAME ? talk.readBytes(payload) : type), 1000);
    for (let i = 0; i < all.length; i += size) reader.push(all.subarray(i, i + size));
    assert.deepEqual(got.map((g) => (g.bytes ? { ...g, bytes: String(g.bytes) } : g)), [{ type: 'a', text: '\u4e16' }, { key: 'key', at: 2 ** 40, bytes: 'out' }, 77, { type: 'b' }]);
  }
});

test('frames: what is wrong is an error that does not quote it', () => {
  for (const text of ['typed words', '[]', 'null', '{"type":5}']) {
    assert.throws(() => talk.readJson(Buffer.from(text)), (error) => !error.message.includes('typed'));
  }
  for (const bytes of [[], [9], [1, 65, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0xf0, 0xff]]) assert.throws(() => talk.readBytes(Buffer.from(bytes)), /a frame/);
  assert.throws(() => talk.createFrameReader(() => {}, 10).push(Buffer.from([11, 0, 0, 0, 1])), /too long/, 'before it has arrived');
});

// --- The greeting ---

test('greeting: the holder proves itself, and only then the app', LIMIT, async (t) => {
  const s = await startHolder(t);
  const peer = await connectRaw(t, s.pipe);
  const mine = talk.newNonce();
  peer.send({ type: 'who', nonce: mine });
  const { nonce, proof } = await peer.next('holder');
  assert.ok(talk.isProof(proof, talk.proofOf(s.secret, 'holder', mine, nonce)));
  assert.notEqual(proof, talk.proofOf(s.secret, 'app', mine, nonce), 'its own proof is no use to a peer');
  peer.send({ type: 'app', proof: talk.proofOf(s.secret, 'app', mine, nonce) });
  const hello = await peer.next('hello');
  assert.deepEqual(hello, { type: 'hello', protocol: talk.PROTOCOL, version: 'test', terminals: [] });
});

for (const [name, say] of [
  ['a wrong secret', async (peer) => {
    const mine = talk.newNonce();
    peer.send({ type: 'who', nonce: mine });
    const { nonce } = await peer.next('holder');
    peer.send({ type: 'app', proof: talk.proofOf(talk.newSecret(), 'app', mine, nonce) });
  }],
  ['the proof of the holder sent back', async (peer) => {
    peer.send({ type: 'who', nonce: talk.newNonce() });
    const { proof } = await peer.next('holder');
    peer.send({ type: 'app', proof });
  }],
  ['no greeting', (peer) => peer.send(spawnMessage('one'))],
  ['a proof before the nonce', (peer) => peer.send({ type: 'app', proof: talk.newNonce() })],
  ['no message', (peer) => peer.socket.write(Buffer.from([4, 0, 0, 0, 1, 1, 2, 3, 4]))],
  ['a long greeting', (peer) => peer.socket.write(Buffer.from([0, 0, 1, 0, 1]))],
]) {
  test(`greeting: ${name} ends the connection, and the terminals go on`, LIMIT, async (t) => {
    const s = await startHolder(t);
    const { peer, pty } = await withTerminal(t, s);
    const stranger = await connectRaw(t, s.pipe);
    await say(stranger);
    await stranger.gone();
    assert.deepEqual(stranger.messages, [], 'not even that an app is there');
    assert.equal(s.ptys.length, 1);
    pty.print('still here');
    await peer.until(() => peer.text === 'still here');
  });
}

test('greeting: who does not finish it is dropped after 5 s, and those who say nothing keep no app out', LIMIT, async (t) => {
  const timers = handTimers();
  const s = await startHolder(t, timers);
  const slow = await connectRaw(t, s.pipe);
  slow.send({ type: 'who', nonce: talk.newNonce() });
  await slow.next('holder');
  const others = [];
  for (let i = 1; i < MAX_STRANGERS; i++) others.push(await connectRaw(t, s.pipe));
  await until(() => timers.waiting(talk.GREET_MS).length === MAX_STRANGERS);
  const app = await connectApp(t, s);
  await others[0].gone();
  assert.equal(slow.closed, false, 'it has said something, and one that was silent for longer went');
  assert.equal(timers.waiting(talk.GREET_MS).length, MAX_STRANGERS - 1);
  timers.run(talk.GREET_MS);
  await Promise.all([slow, ...others].map((peer) => peer.gone()));
  assert.equal(timers.waiting(talk.GREET_MS).length, 0, 'an app that has greeted may stay');
  assert.equal(app.closed, false);
});

test('a second app is told that it is in use; when the first has gone it is let in', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer } = await withTerminal(t, s);
  const second = await connectApp(t, s, 'in use');
  await second.gone();
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  const third = await connectApp(t, s);
  assert.deepEqual(third.hello.terminals.map((term) => term.key), ['one']);
});

// --- Terminals ---

test('a terminal: started, typed, sized, cleared, closed, and its end after its last output', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s, 'one', { note: { id: 'x' } });
  assert.deepEqual([pty.file, pty.args, pty.options], ['a.exe', ['b'], { name: undefined, cols: 100, rows: 30, cwd: 'C:\\w', env: { A: '1' } }]);
  for (const message of [
    { type: 'write', data: 'h\u00e9\ud83d\udea2' }, { type: 'write', data: 7 }, { type: 'resize', cols: 80, rows: 20 }, { type: 'resize', cols: 0, rows: 20 },
    { type: 'clear' }, { type: 'of a newer app', key: {} }, { type: 'toString' }, { type: 'kill' },
  ]) peer.send({ key: 'one', ...message });
  await until(() => pty.kills);
  assert.equal(pty.typed, 'h\u00e9\ud83d\udea2');
  assert.deepEqual(pty.sizes, [[80, 20]]);
  assert.equal(pty.clears, 1);
  pty.print('last words');
  pty.end(3);
  const exit = await peer.next('exit');
  assert.equal(peer.text, 'last words');
  assert.equal(exit.exitCode, 3);
  peer.send({ type: 'attach', key: 'none' });
  assert.equal((await peer.next('gone')).key, 'none');
});

test('a program that cannot be started says why, whether node-pty throws or tells it later', LIMIT, async (t) => {
  const s = await startHolder(t, {
    spawn: (file) => { throw new Error(`File not found: ${file}`); },
  });
  const peer = await connectApp(t, s);
  peer.send(spawnMessage('one'));
  const { started, reason } = await peer.next('started');
  assert.deepEqual([started, reason], [false, 'File not found: a.exe']);
  assert.equal((await peer.next('exit')).exitCode, 1);
  assert.match(peer.text, /could not be started\. File not found: a\.exe\r\n$/);
  assert.ok(!s.log.join('\n').includes('a.exe'));

  const late = await startHolder(t, { onStarted: (term, tell) => setImmediate(tell, false, 'Windows says no') });
  const other = await connectApp(t, late);
  other.send(spawnMessage('one'));
  assert.equal((await other.next('started')).reason, 'Windows says no');
});

test('without an app the output is kept, with its numbers, the note and the end, until an app takes it', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s);
  pty.print('one ');
  await peer.until(() => peer.text === 'one ');
  peer.send({ type: 'note', key: 'one', note: { session: 'abc' } });
  peer.send({ type: 'note', key: 'one', note: { session: 'def' } });
  peer.socket.write(talk.bytesFrame(talk.SCREEN_FRAME, 'one', 2, Buffer.from('screen \u4e16')));
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  pty.print('two ');
  pty.end(5);
  for (const take of [false, true]) {
    const next = await connectApp(t, s);
    const [info] = next.hello.terminals;
    assert.deepEqual([info.key, info.pid, info.cols, info.rows, info.note, info.from, info.next, info.screenAt, info.started, info.exit.exitCode],
      ['one', pty.pid, 100, 30, { session: 'def' }, 0, 8, 2, true, 5]);
    next.send({ type: 'attach', key: 'one', from: take ? undefined : 4 });
    const attached = await next.next('attached');
    assert.deepEqual([attached.from, attached.gap], [take ? 2 : 4, false]);
    await next.next('exit');
    assert.equal(next.text, take ? 'e two ' : 'two ');
    if (take) next.send({ type: 'taken', key: 'one' });
    next.socket.end();
    await next.gone();
  }
  await until(() => s.holder.terminals.size === 0);
});

test('a number that is not kept any more is a gap, and so is one that never was', LIMIT, async (t) => {
  const s = await startHolder(t, { keep: 1000 });
  const { peer, pty } = await withTerminal(t, s);
  peer.socket.end();
  await peer.gone();
  await until(() => s.log.includes('the app has gone'));
  for (let i = 0; i < 300; i++) pty.print('y'.repeat(1000));
  const next = await connectApp(t, s);
  const [{ from, next: end }] = next.hello.terminals;
  assert.ok(from > 0);
  for (const [asked, got, gap] of [[5, from, true], [from, from, false], [end, end, false], [end + 9, end, true]]) {
    next.send({ type: 'attach', key: 'one', from: asked });
    const attached = await next.next('attached');
    assert.deepEqual([attached.from, attached.gap], [got, gap]);
  }
});

test('a note or a screen over the limit is not kept, a frame over it ends the connection only', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s);
  peer.send({ type: 'note', key: 'one', note: 'x'.repeat(talk.MAX_NOTE) });
  peer.socket.write(talk.bytesFrame(talk.SCREEN_FRAME, 'one', 0, Buffer.alloc(talk.MAX_SCREEN + 1, 65)));
  peer.send({ type: 'write', key: 'one', data: 'z' });
  await until(() => pty.typed === 'z');
  const { note, screen } = s.holder.terminals.get('one');
  assert.deepEqual([note, screen], [null, null]);
  peer.socket.write(Buffer.from([1, 0, 0x80, 0, 1]));
  await peer.gone();
  assert.equal(s.holder.terminals.size, 1);
  assert.equal((await connectApp(t, s)).hello.terminals.length, 1);
});

test('an error in one connection ends that one, and the log does not quote it', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s);
  const { ring } = s.holder.terminals.get('one');
  const { read } = ring;
  ring.read = () => { ring.read = read; throw new Error('typed words'); };
  peer.send({ type: 'pause', key: 'one' });
  peer.send({ type: 'write', key: 'one', data: 'x' });
  await until(() => pty.typed === 'x');
  pty.print('abc');
  peer.send({ type: 'resume', key: 'one' });
  await peer.gone();
  assert.ok(!s.log.join('\n').includes('typed words') && s.log.some((line) => line.includes('terminal-holder.test.js')), s.log.join('\n'));
  const next = await connectApp(t, s);
  next.send({ type: 'attach', key: 'one', from: 0 });
  await next.until(() => next.text === 'abc');
});

// --- An app that does not read ---

test('an app that stops reading: its terminal is paused, the memory has a limit, and it goes on when the connection closes', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s);
  peer.socket.pause();
  const piece = '\u4e16'.repeat(10000);
  await printUntilPaused(pty, piece);
  // Even a terminal that is not held up by a pause takes no more.
  for (let i = 0; i < 1000; i++) pty.print(piece);
  const term = s.holder.terminals.get('one');
  assert.ok(term.ring.next() - term.ring.from() <= 4 * MB + 128 * 1024);
  assert.ok(s.sockets[0].writableLength <= MB, `${s.sockets[0].writableLength} bytes wait in the connection`);
  assert.equal(pty.pauses, 1);
  peer.socket.destroy();
  await until(() => !pty.paused);
  const before = term.ring.next();
  pty.print('goes on');
  assert.equal(term.ring.next(), before + 7);
});

test('an app that reads again gets everything, and the terminal goes on; a terminal it has paused holds up no other', LIMIT, async (t) => {
  const s = await startHolder(t);
  const { peer, pty } = await withTerminal(t, s);
  peer.send(spawnMessage('two'));
  await peer.next('started');
  const other = s.ptys[1];
  peer.send({ type: 'pause', key: 'two' });
  await until(() => s.holder.terminals.get('two').pausedByApp);
  const printed = await printUntilPaused(other);
  pty.print('the other one');
  await peer.until(() => peer.text === 'the other one');
  peer.text = '';
  peer.send({ type: 'resume', key: 'two' });
  await peer.until(() => peer.text.length === printed);
  assert.equal(other.paused, false);
  peer.send({ type: 'pause', key: 'two' });
  await until(() => s.holder.terminals.get('two').pausedByApp);
  await printUntilPaused(other);
  peer.socket.end();
  await until(() => !other.paused);
});

test('a program that ends while its terminal is paused: the terminal is read to its end', LIMIT, async (t) => {
  let programEnds = 0;
  const s = await startHolder(t, {
    spawn: (...args) => Object.assign(new StandIn(...args), { _agent: { _$onProcessExit() { programEnds++; } } }),
  });
  const { peer, pty } = await withTerminal(t, s);
  peer.send({ type: 'pause', key: 'one' });
  await until(() => s.holder.terminals.get('one').pausedByApp);
  await printUntilPaused(pty);
  pty._agent._$onProcessExit(0);
  assert.deepEqual([pty.paused, programEnds], [false, 1]);
  pty.print('x'.repeat(100000));
  assert.equal(pty.paused, false);
});

// --- The end ---

test('it ends 60 s after its last terminal when no app is there, and not before', LIMIT, async (t) => {
  const timers = handTimers();
  let left = null;
  const s = await startHolder(t, { ...timers, onEnd: (list) => { left = list; } });
  assert.equal(END_AFTER_MS, 60000);
  assert.equal(timers.waiting(END_AFTER_MS).length, 1, 'nobody came');
  const { peer, pty } = await withTerminal(t, s, 'one', { note: { a: 1, secret: { word: 'x' } } });
  assert.equal(timers.waiting(END_AFTER_MS).length, 0);
  peer.send(spawnMessage('two'));
  await peer.next('started');
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  assert.equal(timers.waiting(END_AFTER_MS).length, 0, 'terminals are running');
  pty.print('bye \u4e16');
  pty.end(0);
  assert.equal(timers.waiting(END_AFTER_MS).length, 0, 'one is running');
  s.ptys[1].end(4);
  assert.equal(timers.waiting(END_AFTER_MS).length, 1);
  assert.equal(left, null);
  timers.run(END_AFTER_MS);
  assert.deepEqual(left.map(({ key, note, output, from, next, exit }) => [key, note, output, from, next, exit.exitCode]), [['one', { a: 1 }, 'bye \u4e16', 0, 7, 0], ['two', null, '', 0, 0, 4]]);
  assert.doesNotMatch(JSON.stringify(left), /secret/, 'that is for no disk');
});

test('it does not end while Windows still closes a console, and an app that comes in that time has it', LIMIT, async (t) => {
  const timers = handTimers();
  let ends = 0;
  let closing = true;
  const s = await startHolder(t, { ...timers, busy: () => closing, onEnd: () => { ends++; } });
  timers.run(END_AFTER_MS);
  timers.run(500);
  assert.equal(ends, 0);
  const peer = await connectApp(t, s);
  assert.equal(timers.waiting(500).length, 0);
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  closing = false;
  timers.run(END_AFTER_MS);
  assert.equal(ends, 1);
});

test('to end all: each terminal is closed, one that stays is ended, none is kept for an app, and the holder ends at once', LIMIT, async (t) => {
  const timers = handTimers();
  let left = null;
  const s = await startHolder(t, { ...timers, onEnd: (list) => { left = list; } });
  const { peer, pty } = await withTerminal(t, s);
  peer.send(spawnMessage('two'));
  await peer.next('started');
  s.ptys[1].end(0);
  await peer.next('exit');
  peer.send({ type: 'endAll' });
  await until(() => pty.kills === 1);
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  timers.run(FORCE_MS);
  assert.equal(pty.kills, 2);
  pty.end(1);
  assert.equal(s.holder.terminals.size, 0);
  timers.run(FORCE_MS);
  assert.equal(pty.kills, 2);
  timers.run(0);
  assert.deepEqual(left, []);
});

test('an app that comes back while they are being ended gets none of them, and they end all the same', LIMIT, async (t) => {
  const timers = handTimers();
  const s = await startHolder(t, timers);
  const { peer, pty } = await withTerminal(t, s);
  peer.send({ type: 'endAll' });
  await until(() => pty.kills === 1);
  peer.socket.end();
  await until(() => s.log.includes('the app has gone'));
  const again = await connectApp(t, s);
  assert.deepEqual(again.hello.terminals, []);
  timers.run(FORCE_MS);
  assert.equal(pty.kills, 2);
  pty.end(1);
  assert.equal(s.holder.terminals.size, 0);
  again.send(spawnMessage('new'));
  await again.next('started');
});

test('a terminal that was closed and stays is ended once the app has gone, and an app that comes back before that still has it', LIMIT, async (t) => {
  const timers = handTimers();
  const s = await startHolder(t, timers);
  const { peer, pty } = await withTerminal(t, s);
  peer.send(spawnMessage('two'));
  await peer.next('started');
  peer.send({ type: 'kill', key: 'one' });
  await until(() => pty.kills === 1);
  assert.equal(timers.waiting(FORCE_MS).length, 0, 'while the app is there the user says when');
  peer.socket.destroy();
  await until(() => timers.waiting(FORCE_MS).length === 1);
  const next = await connectApp(t, s);
  assert.deepEqual(next.hello.terminals.map(({ key }) => key), ['one', 'two']);
  next.socket.destroy();
  await until(() => s.log.filter((line) => line === 'the app has gone').length === 2);
  assert.equal(timers.waiting(FORCE_MS).length, 1, 'one wait and not one for each app');
  timers.run(FORCE_MS);
  assert.equal(pty.kills, 2);
  pty.end(0, 9);
  timers.run(FORCE_MS);
  assert.deepEqual(s.ptys.map(({ kills }) => kills), [2, 0]);
});

test('the app left the wish to end all as a file: it is looked for when a connection ends', LIMIT, async (t) => {
  let wanted = false;
  const s = await startHolder(t, { isToEnd: () => wanted });
  const { peer, pty } = await withTerminal(t, s);
  peer.socket.destroy();
  await until(() => s.log.includes('the app has gone'));
  assert.equal(pty.kills, 0);
  wanted = true;
  (await connectRaw(t, s.pipe)).socket.destroy();
  await until(() => pty.kills === 1);
});

// --- Files ---

test('files: the state file is for this user alone, and only its own holder removes it', (t) => {
  const dir = path.join(tempFolder(t), 'terminals');
  talk.makeFolder(dir);
  const state = { protocol: 1, pid: 1, pipe: 'p', secret: talk.newSecret() };
  talk.writeState(dir, state);
  assert.deepEqual(talk.readState(dir), state);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, 'holder.json')).mode & 0o777, 0o600);
  }
  assert.equal(talk.readState(path.join(dir, 'none')), null);
  talk.removeState(dir, 'another');
  assert.ok(talk.readState(dir));
  talk.removeState(dir, 'p');
  assert.deepEqual(fs.readdirSync(dir), []);
  for (const text of ['', '{', '{"pipe":"x"}', 'null']) {
    fs.writeFileSync(path.join(dir, 'holder.json'), text);
    assert.throws(() => talk.readState(dir), /damaged/, text);
    talk.removeState(dir, 'p');
    assert.deepEqual(fs.readdirSync(dir), ['holder.json'], 'nobody knows whose it is');
  }
});

test('files: the log keeps its newer half when it gets long', (t) => {
  const file = path.join(tempFolder(t), 'holder.log');
  const log = createLog(file, 1000);
  for (let i = 0; i < 200; i++) log(`line ${i}`);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.length <= 1000);
  assert.match(text, /^\d{4}-\S+ \d+ line \d+\n/);
  assert.match(text, /line 199\n$/);
});

test('node-pty shape (installed): the private name terminal-holder.js rests on is there', () => {
  const agent = fs.readFileSync(path.join(__dirname, '..', 'node_modules', 'node-pty', 'lib', 'windowsPtyAgent.js'), 'utf8');
  assert.ok(agent.includes('function (c) { return _this._$onProcessExit(c); }'));
  assert.ok(agent.includes('_this._cleanUpProcess(); }, FLUSH_DATA_INTERVAL)'));
});
