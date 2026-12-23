'use strict';
// terminal-holder.js with everything real: Electron as node in its own folder, the
// go-between, node-pty, programs that run. On Windows, for which it was made first.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { once } = require('events');

const talk = require('../terminal-holder-talk');
const { createHolderClient } = require('../terminal-holder-client');
const { createHolderPlace } = require('../terminal-holder-place');
const { tempFolder, until, quiet } = require('../test-support/holder-parts');

const ROOT = path.join(__dirname, '..');
const ELECTRON = path.join(fs.realpathSync(path.join(ROOT, 'node_modules')), 'electron', 'dist', 'electron.exe');
const onWindows = { skip: (process.platform !== 'win32' && 'Windows only') || (!fs.existsSync(ELECTRON) && 'no Electron here'), timeout: 120000 + 10000 * (Number(process.env.SWITCHBOARD_TEST_ROUNDS) || 0) };
const electronVersion = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version;

/** Plain node with the files where they are: what the runtime is makes no difference to these tests. */
const fromHere = { prepare: async () => ({ file: process.execPath, script: path.join(ROOT, 'terminal-holder.js'), version: 'here' }) };

/** Answers each line it gets, and "end" with an end. */
const ECHO = `console.log('ready'); let n = 0;
  require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
    if (line === 'end') { console.log('good', 'bye'); process.exit(7); }
    console.log('heard ' + line.length + ' ' + ++n);
  });`;

/** A folder for the state file. Whatever holder is named there in the end is ended with its terminals, and only then the folder goes. */
function dataFolder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-terminals-'));
  const dir = path.join(root, 'terminals');
  t.after(async () => {
    const pid = talk.readState(dir)?.pid;
    if (talk.isAlive(pid)) {
      try { execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' }); } catch {}
      await until(() => !talk.isAlive(pid));
    }
    for (let left = 25; ; left--) {
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); return; } catch (error) {
        if (!left) throw error;
        await new Promise((go) => { setTimeout(go, 200); });
      }
    }
  });
  return dir;
}

function client(t, dir, place = fromHere) {
  const made = createHolderClient({ dir, place, log: quiet });
  t.after(() => made.leave(50));
  return made;
}

function listen(term) {
  const heard = { text: '' };
  term.onData((text) => { heard.text += text; });
  heard.ended = new Promise((resolve) => { term.onExit(resolve); });
  return heard;
}

test('real: "End process tree" on the app, and the terminal goes on; the next app has it whole', onWindows, async (t) => {
  const dir = dataFolder(t);
  const place = createHolderPlace({ dir, log: quiet, execPath: ELECTRON, electron: electronVersion() });
  const from = await place.prepare();
  const app = spawn(process.execPath, [path.join(ROOT, 'test-support', 'holder-app.js'), dir, JSON.stringify(from), process.execPath, '-e', ECHO], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => app.kill());
  const { key, pid } = JSON.parse(await new Promise((resolve) => { app.stdout.once('data', (line) => resolve(String(line))); }));
  const holder = talk.readState(dir);

  // A name of its own, and no parent that is still there.
  const [parent, file] = execFileSync('powershell', ['-NoProfile', '-Command', `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${holder.pid}'; $p.ParentProcessId; $p.ExecutablePath`], { encoding: 'utf8' }).trim().split(/\r?\n/);
  assert.equal(talk.isAlive(Number(parent)), false);
  assert.equal(fs.realpathSync.native(file), fs.realpathSync.native(from.file));

  const ended = once(app, 'exit');
  execFileSync('taskkill', ['/F', '/T', '/PID', String(app.pid)], { stdio: 'ignore' });
  await ended;
  assert.ok(talk.isAlive(holder.pid) && talk.isAlive(pid));

  const next = client(t, dir);
  const { state, terminals } = await next.find();
  assert.equal(state, 'ready');
  assert.deepEqual(terminals.map((term) => [term.key, term.pid, term.note, term.exit]), [[key, pid, { of: app.pid }, null]]);
  const { terminal, gap } = await next.attach(key);
  assert.equal(gap, false);
  const heard = listen(terminal);
  await until(() => heard.text.includes('ready'));
  terminal.resize(90, 20);
  terminal.write('four\r');
  await until(() => heard.text.includes('heard 4 1'));
  assert.deepEqual(await place.clean({ all: true }), [], 'it is in use');
  terminal.write('end\r');
  assert.equal((await heard.ended).exitCode, 7);
  assert.ok(heard.text.includes('good bye'));
});

test('real: a program Windows refuses to start gives its reason through onStarted', onWindows, async (t) => {
  const app = client(t, dataFolder(t));
  const file = path.join(tempFolder(t), 'no-program.exe');
  fs.writeFileSync(file, 'this is text');
  for (const [term, right] of [
    [app.spawn(process.execPath, ['-e', '1'], { cwd: path.join(__dirname, 'no such folder') }), /error code: 267/],
    [app.spawn(file, []), /error code: (193|216)/],
    [app.spawn(path.join(__dirname, 'none.exe'), []), /File not found/],
  ]) {
    const heard = listen(term);
    const [started, reason] = await new Promise((resolve) => { app.onStarted(term, (...given) => resolve(given)); });
    assert.equal(started, false);
    assert.match(reason, right);
    assert.notEqual((await heard.ended).exitCode, 0);
    assert.match(heard.text, /could not be started/);
    assert.match(heard.text, right);
    assert.equal(term.pid, 0);
  }
});

test('real: a holder that is ended takes its terminals along, each says so, and the next spawn has a new one', onWindows, async (t) => {
  const dir = dataFolder(t);
  const app = client(t, dir);
  const terms = [0, 1, 2].map(() => app.spawn(process.execPath, ['-e', ECHO], { cwd: dir.replace(/terminals$/, '') }));
  const heard = terms.map(listen);
  await until(() => heard.every((h) => h.text.includes('ready')));
  const first = talk.readState(dir);
  process.kill(first.pid);
  for (const exit of await Promise.all(heard.map((h) => h.ended))) assert.deepEqual(exit, { exitCode: 1, signal: undefined, lost: true });
  await until(() => terms.every((term) => !talk.isAlive(term.pid)));
  const after = listen(app.spawn(process.execPath, ['-e', ECHO]));
  await until(() => after.text.includes('ready'));
  assert.notEqual(talk.readState(dir).pid, first.pid);
});

test('real: the last output of a program that ends while the app does not read is not lost', onWindows, async (t) => {
  const app = client(t, dataFolder(t));
  // The terminal is paused about 1 MB behind. Of some of these the rest fits into what lies between
  // the program and the holder, so the program can end then; node-pty would drop that rest after a second.
  const all = Array.from({ length: 8 }, (_, i) => {
    const lines = Math.round((1 + i * 0.05) * 2 ** 20 / 64);
    const term = app.spawn(process.execPath, ['-e', `const line = 'x'.repeat(55); let i = 0; console.log('ready');
      (function more() { while (i < ${lines}) if (!process.stdout.write(String(++i).padStart(6) + line + '\\n')) { process.stdout.once('drain', more); return; } process.stdout.write('the very ' + 'end\\n'); })();`]);
    const heard = listen(term);
    term.pause();
    return { term, heard };
  });
  await until(() => all.every(({ term }) => term.pid));
  // A slow computer only makes this prove less.
  await new Promise((resolve) => { setTimeout(resolve, 6000); });
  t.diagnostic(`${all.filter(({ term }) => !talk.isAlive(term.pid)).length} of 8 programs ended while nobody read`);
  for (const { term, heard } of all) { assert.equal(heard.text, ''); term.resume(); }
  for (const { heard } of all) {
    assert.equal((await heard.ended).exitCode, 0);
    assert.ok(heard.text.includes('the very end'), heard.text.slice(-200));
  }
});

test('real: an error that nobody catches in the holder ends no terminal, and its text is not in the log', onWindows, async (t) => {
  const dir = dataFolder(t);
  talk.makeFolder(dir);
  const fault = path.join(path.dirname(dir), 'fault.js');
  const sign = path.join(path.dirname(dir), 'now');
  // Not in the workers of node-pty, which load this file too.
  fs.writeFileSync(fault, `if (require('worker_threads').isMainThread) setInterval(() => { if (require('fs').existsSync(${JSON.stringify(sign)})) { require('fs').rmSync(${JSON.stringify(sign)}); throw new Error('typed words'); } }, 20);`);
  const holder = spawn(process.execPath, ['--require', fault, path.join(ROOT, 'terminal-holder.js'), dir, 'x'], { stdio: 'ignore', windowsHide: true });
  t.after(() => holder.kill());
  await until(() => talk.readState(dir));
  const app = client(t, dir);
  assert.equal((await app.find()).state, 'ready');
  const term = app.spawn(process.execPath, ['-e', ECHO]);
  const heard = listen(term);
  await until(() => heard.text.includes('ready'));
  fs.writeFileSync(sign, '');
  const log = () => fs.readFileSync(path.join(dir, 'holder.log'), 'utf8');
  await until(() => log().includes('fault:'));
  term.write('abc\r');
  await until(() => heard.text.includes('heard 3 1'));
  assert.ok(!/typed words|abc|heard/.test(log()));
  assert.equal(holder.exitCode, null);
});

test('real: to end all ends the programs and the holder, and leaves no file but the log', onWindows, async (t) => {
  const dir = dataFolder(t);
  const app = client(t, dir);
  const terms = [0, 1].map(() => app.spawn(process.execPath, ['-e', ECHO]));
  const heard = terms.map(listen);
  await until(() => heard.every((h) => h.text.includes('ready')));
  const { pid } = talk.readState(dir);
  await app.endAll();
  await app.leave();
  await until(() => !talk.isAlive(pid) && terms.every((term) => !talk.isAlive(term.pid)));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['here', 'holder.log'], 'and the folder of its version, which the next holder uses');
});

// node-pty ends its process now and then when several of its programs end together (pty-natives.js).
test('real: ten programs that end at the same moment, again and again, and the holder goes on', onWindows, async (t) => {
  const dir = dataFolder(t);
  const app = client(t, dir);
  const rounds = Number(process.env.SWITCHBOARD_TEST_ROUNDS) || 3;
  let pid = null;
  for (let round = 0; round < rounds; round++) {
    const sign = path.join(path.dirname(dir), `now-${round}`);
    const terms = Array.from({ length: 10 }, () => app.spawn(process.execPath, ['-e', `console.log('ready');
      setInterval(() => { if (require('fs').existsSync(${JSON.stringify(sign)})) process.exit(3); }, 2);`]));
    const heard = terms.map(listen);
    await until(() => heard.every((h) => h.text.includes('ready')));
    fs.writeFileSync(sign, '');
    for (const exit of await Promise.all(heard.map((h) => h.ended))) assert.deepEqual(exit, { exitCode: 3, signal: undefined }, `round ${round}`);
    pid ??= talk.readState(dir).pid;
    assert.equal(talk.readState(dir).pid, pid, 'the same holder');
  }
});

test('real: a holder that cannot start says why', onWindows, async (t) => {
  const dir = dataFolder(t);
  const root = tempFolder(t);
  for (const name of ['terminal-holder.js', 'terminal-holder-ring.js', 'terminal-holder-talk.js', 'write-whole.js', 'unfinished.js']) fs.copyFileSync(path.join(ROOT, name), path.join(root, name));
  const { state, reason } = await client(t, dir, { prepare: async () => ({ file: process.execPath, script: path.join(root, 'terminal-holder.js'), version: 'x' }) }).ready();
  assert.equal(state, 'failed');
  assert.match(reason, /Cannot find module '\.\/pty-spawn'/);
});
