'use strict';
// Closing terminals on Windows with the installed node-pty, real programs and
// real worker threads, put together as main.js does it: the main thread goes on,
// every program gets its notice and its time, and nothing is left.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');

const { createPtySpawner } = require('../pty-spawn');
const { createPtyKeeper } = require('../pty-quit');
const { closePty, releasePty } = require('../pty-close');
const { holdQuitForTerminals } = require('../quit-wait');
const { createLateStart } = require('../late-start');
const { shellArgs, findGitBash } = require('../shell-profiles');

const onWindows = { skip: process.platform !== 'win32' && 'Windows only', timeout: 90000 };
// Windows tells the programs of one console one after the other. In build 26300 the one next to a deaf
// program gets no notice at all, with and without this file's subject. In 19045 it does. Others: not known.
const build = Number(require('os').release().split('.')[2]);
const tellsAll = process.platform === 'win32' && build >= 26300
  ? { ...onWindows, skip: `Windows build ${build} does not tell the program next to a deaf one` } : onWindows;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A terminal that a failed test leaves would hold this process for good.
test.after(() => { setTimeout(() => process.exit(), 5000).unref(); });

// Windows deletes the copies only when this process has let go of them, so another one does it.
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pty-close-'));
process.on('exit', () => {
  const code = "const [, dir] = process.argv; let n = 0; setInterval(() => { try { require('fs').rmSync(dir, { recursive: true, force: true }); process.exit(); } catch {} if (++n > 60) process.exit(); }, 500)";
  spawn(process.execPath, ['-e', code, base], { detached: true, stdio: 'ignore', windowsHide: true, cwd: os.tmpdir() }).unref();
});

const STAY = 'setInterval(() => {}, 1000); console.log("ready");';
// node tells the close of the console as SIGHUP. With a listener that does
// nothing the program goes on until Windows ends it, 5 s later.
const DEAF = `process.on('SIGHUP', () => {}); ${STAY}`;

function setUp(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(base, 'one-'));
  const s = { dir, copies: path.join(dir, 'copies'), warnings: [], errors: [], threads: [], terms: [] };
  class CountedWorker extends Worker {
    constructor(file, given) {
      if (options.refuse && options.refuse(file)) throw new Error('no thread');
      super(options.swap ? options.swap(file) : file, given);
      s.threads.push(path.basename(file));
    }
  }
  const log = { info() {}, debug() {}, warn: (text) => s.warnings.push(text), error: (text) => s.errors.push(text) };
  s.spawner = createPtySpawner({ pty: require('node-pty'), log, copiesDir: options.copiesDir || s.copies, WorkerClass: CountedWorker });
  s.keeper = createPtyKeeper({ pty: s.spawner, closePty, releasePty, log });
  s.start = async (code) => {
    const term = s.keeper.spawn(process.execPath, ['-e', code], { cols: 120, rows: 30, cwd: dir });
    const run = { term, text: '', exits: [] };
    s.terms.push(run);
    term.onData((data) => { run.text += data; });
    run.over = new Promise((resolve) => term.onExit(({ exitCode }) => {
      run.exits.push(exitCode);
      term._agent._inSocket.destroy();
      resolve();
    }));
    while (!run.text.includes('ready') && !run.exits.length) await sleep(10);
    return run;
  };
  t.after(async () => {
    for (const { term, exits } of s.terms) if (!exits.length && term.pid > 0) try { process.kill(term.pid); } catch {}
    await s.spawner.whenAllEnded(5000);
  });
  return s;
}

/** The longest time the main thread stood still while `work` ran. */
async function standstill(work) {
  let last = performance.now();
  let longest = 0;
  const look = () => { const now = performance.now(); longest = Math.max(longest, now - last - 5); last = now; };
  const timer = setInterval(look, 5);
  await work();
  look();
  clearInterval(timer);
  return longest;
}

const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('a program that does not react: the app goes on, and Windows ends the program after its 5 s', onWindows, async (t) => {
  const s = setUp(t);
  const run = await s.start(DEAF);
  const started = Date.now();
  const still = await standstill(async () => {
    run.term.kill();
    run.term.kill();
    run.term.resize(100, 20); // the console may be gone at any moment
    assert.equal(s.spawner.liveCount(), 1);
    await run.over;
  });
  assert.ok(still < 500, `stood still for ${Math.round(still)} ms`);
  const took = Date.now() - started;
  assert.ok(took > 4000 && took < 9000, `ended after ${took} ms`);
  assert.equal(await s.spawner.whenAllEnded(3000), true);
  assert.equal(run.exits.length, 1);
  assert.equal(isAlive(run.term.pid), false);
  assert.deepEqual([s.warnings, s.errors], [[], []]);
});

test('a program has its notice, its time and its own exit code, and what it still prints is read', onWindows, async (t) => {
  const s = setUp(t);
  const told = path.join(s.dir, 'told.txt');
  const start = () => s.start(`process.on('SIGHUP', () => {
    require('fs').appendFileSync(${JSON.stringify(told)}, 'told ');
    for (let i = 0; i < 1100; i++) process.stdout.write('x'.repeat(100) + '\\r\\n');
    setTimeout(() => { require('fs').appendFileSync(${JSON.stringify(told)}, 'done'); console.log('last words'); setTimeout(() => process.exit(7), 100); }, 400);
  }); ${STAY}`);
  let run;
  // node-pty stops reading a second after the close. A busy computer is not through by then: tried again.
  for (let tries = 3; tries > 0 && !run?.text.includes('last words'); tries--) {
    fs.rmSync(told, { force: true });
    run = await start();
    run.term.kill();
    await run.over;
    for (const until = Date.now() + 2000; !run.text.includes('last words') && Date.now() < until;) await sleep(20);
  }
  assert.equal(fs.readFileSync(told, 'utf8'), 'told done');
  assert.deepEqual(run.exits, [7]);
  assert.ok(run.text.length > 10000, String(run.text.length)); // how much of it depends on the load of the computer
  if (!run.text.includes('last words')) t.diagnostic('this computer is too busy to read all in that second');
  // The threads are let go of: the one that closed, and node-pty's reader.
  assert.equal(await s.spawner.whenAllEnded(3000), true);
  await sleep(1500);
  assert.equal(run.term._agent._conoutSocketWorker._worker.threadId, -1);
  assert.deepEqual([...new Set(s.threads)].sort(), ['pty-close.js', 'pty-connect.js']);
  assert.equal(s.threads.at(-1), 'pty-close.js');
});

test('a deaf program next to it in the console does not cost a program its notice', tellsAll, async (t) => {
  // Windows tells the programs of one console one after the other, the newest first.
  const s = setUp(t);
  const told = path.join(s.dir, 'told.txt');
  const run = await s.start(`process.on('SIGHUP', () => { require('fs').writeFileSync(${JSON.stringify(told)}, 'told'); process.exit(5); });
    require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(DEAF)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);`);
  run.term.kill();
  await run.over;
  assert.equal(fs.existsSync(told), true);
  assert.deepEqual(run.exits, [5]);
});

test('a quit: a program that has its notice only after two deaf ones in its console is not cut short', tellsAll, async (t) => {
  const s = setUp(t);
  const file = path.join(s.dir, 'told.txt');
  const deaf = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(DEAF)}], { stdio: 'inherit' });`;
  const run = await s.start(`process.on('SIGHUP', () => { const note = (text) => require('fs').appendFileSync(${JSON.stringify(file)}, text);
    note('told '); setTimeout(() => { note('done'); process.exit(5); }, 1500); });
    ${deaf} ${deaf} setInterval(() => {}, 1000);`);
  while (run.text.split('ready').length < 3) await sleep(10);
  let willQuit;
  const over = new Promise((resolve) => {
    const log = { info() {}, warn: (text) => s.warnings.push(text), error: (text) => s.errors.push(text) };
    holdQuitForTerminals({ app: { on: (_name, fn) => { willQuit = fn; }, quit: resolve }, launches: s.spawner, log });
  });
  s.keeper.closeAll();
  willQuit({ preventDefault() {} });
  await over;
  await run.over;
  assert.equal(fs.readFileSync(file, 'utf8'), 'told done');
  assert.deepEqual([run.exits, s.warnings, s.errors, s.spawner.liveCount()], [[5], [], [], 0]);
});

test('fourteen at once: each is told at the same time, and the app survives that they end at the same time', onWindows, async (t) => {
  const s = setUp(t);
  for (const code of [STAY, STAY, STAY, DEAF]) {
    const runs = await Promise.all(Array.from({ length: 14 }, () => s.start(code)));
    const started = Date.now();
    const still = await standstill(async () => {
      for (const run of runs) run.term.kill();
      await Promise.all(runs.map((run) => run.over));
    });
    const took = Date.now() - started;
    assert.ok(took < (code === DEAF ? 12000 : 5000), `${took} ms`);
    assert.ok(still < 1000, `stood still for ${Math.round(still)} ms`);
    assert.equal(await s.spawner.whenAllEnded(3000), true);
    assert.ok(runs.every((run) => run.exits.length === 1 && !isAlive(run.term.pid)));
  }
  assert.equal(fs.readdirSync(s.copies).length, 14, 'the copies are used again');
  assert.deepEqual([s.warnings, s.errors], [[], []]);
});

for (const [name, options] of [
  ['no thread can be made', { refuse: (file) => file.endsWith('pty-close.js') }],
  ['the thread fails before the close', { swap: (file) => (file.endsWith('pty-close.js') ? path.join(__dirname, 'no-such-worker.js') : file) }],
]) {
  test(`${name}: the terminal is closed all the same`, onWindows, async (t) => {
    const s = setUp(t, options);
    const run = await s.start(STAY);
    run.term.kill();
    await run.over;
    assert.equal(await s.spawner.whenAllEnded(3000), true);
    assert.equal(run.exits.length, 1);
    assert.equal(s.errors.length, 1);
    assert.match(s.errors[0], /closed on the main thread/);
  });
}

test('no place for the copies: terminals work as before, closed on the main thread', onWindows, async (t) => {
  const s = setUp(t, { copiesDir: path.join(__filename, 'no-folder') });
  const runs = [await s.start(STAY), await s.start(STAY)];
  for (const run of runs) { run.term.kill(); await run.over; }
  assert.deepEqual(runs.map((run) => run.exits.length), [1, 1]);
  assert.equal(await s.spawner.whenAllEnded(3000), true);
  assert.deepEqual(s.threads, ['pty-connect.js']);
  assert.equal(s.warnings.length, 1, 'said once');
});

test('a folder that is not there: the console of the failed start is closed too, and its copy is free again', onWindows, async (t) => {
  const s = setUp(t);
  const term = s.keeper.spawn(process.execPath, ['-e', '1'], { cwd: path.join(s.dir, 'no-such-folder') });
  const exitCode = await new Promise((resolve) => term.onExit((e) => resolve(e.exitCode)));
  term._agent._inSocket.destroy();
  assert.equal(exitCode, 267);
  assert.equal(await s.spawner.whenAllEnded(3000), true);
  const run = await s.start(STAY);
  run.term.kill();
  await run.over;
  assert.deepEqual(fs.readdirSync(s.copies), ['conpty-1.node']);
});

const git = process.platform === 'win32' && findGitBash();

test('a Git Bash that is stopped while it reads a slow profile does not run its command any more', { ...onWindows, skip: !git && 'needs Git Bash on Windows' }, async (t) => {
  const s = setUp(t);
  const late = createLateStart({ pty: s.spawner, closePty, dir: path.join(s.dir, 'notes'), log: { warn: (text) => s.warnings.push(text) } });
  const keeper = createPtyKeeper({ pty: late, closePty: late.closePty, releasePty, log: { warn: (text) => s.warnings.push(text) } });
  const run = async (name, close, after) => {
    const home = path.join(s.dir, name);
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, '.bash_profile'), 'sleep 3\necho read > ~/profile\n');
    const term = keeper.spawn(git.bash, shellArgs(git.bash, 'echo started > ~/started', []), { cwd: home, env: { ...process.env, HOME: home }, cols: 80, rows: 24 });
    const exits = [];
    s.terms.push({ term, exits });
    term.onData(() => {});
    const over = new Promise((resolve) => term.onExit(({ exitCode }) => { exits.push(exitCode); resolve(); }));
    if (close) setTimeout(() => close(term), after);
    const there = (file) => fs.existsSync(path.join(home, file));
    for (const until = Date.now() + 40000; !there('profile') && !(close && exits.length) && Date.now() < until;) await sleep(100);
    // On a busy computer Windows ends the shell, 5 s after the close, before the profile is through.
    if (close && exits.length && !there('profile')) t.diagnostic(`${name}: Windows ended the shell in its profile`);
    else assert.ok(there('profile'), `${name}: the profile runs to its end, else this tests nothing`);
    await (close ? sleep(1500) : over);
    return there('started');
  };
  const stop = (term) => term.kill();
  assert.deepEqual(await Promise.all([run('left alone', null), run('stopped at once', stop, 100), run('stopped later', stop, 2000)]), [true, false, false]);
  assert.equal(await run('quit', () => keeper.closeAll(), 1000), false);
  assert.deepEqual(s.warnings, []);
});
