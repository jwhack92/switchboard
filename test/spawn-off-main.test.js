'use strict';
// spawn-off-main.js with real programs: this node.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn, fork, execFile, finishStarts, theHost } = require('../spawn-off-main');

const NODE = process.execPath;
const MODULE = JSON.stringify(require.resolve('../spawn-off-main'));
const SLOW = path.join(__dirname, '..', 'test-support', 'slow-starts.js');

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-spawn-off-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}
const scriptIn = (t, text) => { const file = path.join(folder(t), 'script.js'); fs.writeFileSync(file, text); return file; };
const isThere = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Runs a program to its end without holding up this one. */
async function runNode(args, options) {
  const child = require('node:child_process').spawn(NODE, args, { timeout: 60000, ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  const said = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (text) => { said[name] += text; });
  const [status] = await once(child, 'close');
  return { status, ...said };
}
async function gone(pid) {
  for (const until = Date.now() + 10000; Date.now() < until;) {
    if (!isThere(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

test('spawn: input, output and the end come through, all output before "close"', async () => {
  const child = spawn(NODE, ['-e', `process.stdin.on('data', (d) => process.stdout.write(d)).on('end', () => { console.error('no more'); process.exitCode = 3; })`], { env: { ...process.env } });
  assert.equal(child.pid, undefined, 'nothing waited for the start');
  const seen = [];
  child.stdout.setEncoding('utf8').on('data', (text) => seen.push(text));
  child.stderr.on('data', (data) => seen.push(String(data)));
  child.stdin.write('ä and ');
  child.stdin.end('more');
  child.on('spawn', () => seen.push(typeof child.pid));
  const [code, signal] = await once(child, 'close');
  assert.deepEqual([code, signal, child.exitCode], [3, null, 3]);
  assert.equal(seen[0], 'number');
  assert.match(seen.join(''), /ä and more/);
  assert.match(seen.join(''), /no more/);
  assert.equal(child.kill(), false, 'its number can be of another program by now');
});

test('what cannot start says so, with the words and the code of child_process', async () => {
  const [error] = await once(spawn('no-such-program-here', []), 'error');
  assert.deepEqual([error.code, error.message], ['ENOENT', 'spawn no-such-program-here ENOENT']);
  const [bad] = await once(spawn(NODE, ['a\0b']), 'error');
  assert.equal(bad.code, 'ERR_INVALID_ARG_VALUE');
  const failed = await new Promise((resolve) => execFile('no-such-program-here', [], {}, resolve));
  assert.equal(failed.code, 'ENOENT');
});

test('execFile: output as text, an exit code, a time limit', async () => {
  const run = (code, options = {}) => new Promise((resolve) => execFile(NODE, ['-e', code], options, (error, stdout, stderr) => resolve({ error, stdout, stderr })));
  assert.deepEqual(await run('console.log(process.env.ONE)', { env: { ...process.env, ONE: 'ü' } }), { error: null, stdout: 'ü\n', stderr: '' });
  const failed = await run('console.error("why"); process.exit(4)');
  assert.deepEqual([failed.error.code, failed.stderr], [4, 'why\n']);
  assert.equal((await run('setInterval(() => {}, 1000)', { timeout: 300 })).error.killed, true);
});

test('fork: messages both ways, and a message to one that has gone is refused', async (t) => {
  const child = fork(scriptIn(t, `process.on('message', (m) => { if (m === 'end') process.exit(0); process.send({ got: m, arg: process.argv[2] }); })`), ['x']);
  child.send({ a: 1 });
  assert.deepEqual((await once(child, 'message'))[0], { got: { a: 1 }, arg: 'x' });
  child.send('end');
  await once(child, 'exit');
  const error = await new Promise((resolve) => child.send('late', resolve));
  assert.equal(error.code, 'ERR_IPC_CHANNEL_CLOSED');
});

test('kill: also one that is asked for before the program has started', async () => {
  const early = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)']);
  assert.equal(early.kill(), true);
  await once(early, 'exit');
  assert.equal(isThere(early.pid), false);
  const later = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)']);
  await once(later, 'spawn');
  later.kill('SIGKILL');
  await once(later, 'exit');
});

test('finishStarts: afterwards the number of a program that was being started is known', async () => {
  const child = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)']);
  const failing = spawn('no-such-program-here', []);
  let seen = null;
  child.on('spawn', () => { seen = child.pid; });
  failing.on('error', () => {});
  finishStarts();
  assert.ok(seen > 0);
  child.kill();
  await once(child, 'exit');
});

// The first one is about the worker of this process, the others run in processes of their own: side by side.
test.describe('ends', { concurrency: 3 }, () => {

test('a worker that dies: its programs are ended and say so, one that goes on by itself does, and the next start has a new worker', async (t) => {
  const child = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)']);
  const own = spawn(NODE, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  t.after(() => { try { process.kill(own.pid, 'SIGKILL'); } catch { /* gone */ } });
  await Promise.all([once(child, 'spawn'), once(own, 'spawn')]);
  const asked = new Promise((resolve) => execFile(NODE, ['-e', 'setTimeout(() => {}, 500)'], {}, resolve));
  const ends = once(child, 'exit');
  const before = theHost();
  before.worker.terminate();
  await ends;
  assert.match((await asked).message, /the thread that starts programs ended/);
  assert.equal(isThere(own.pid), true);
  assert.notEqual(theHost(), before);
  const next = spawn(NODE, ['-e', '']);
  assert.equal((await once(next, 'close'))[0], 0);
});

test('the start does not hold the thread that asks, and an app that ends meanwhile leaves no process with a channel behind', async (t) => {
  const file = path.join(folder(t), 'pid');
  const script = scriptIn(t, `require('fs').writeFileSync(${JSON.stringify(file)}, String(process.pid)); process.on('disconnect', () => process.exit(0)); setInterval(() => {}, 1000)`);
  const run = (code) => runNode(['--require', SLOW, '-e', code], { env: { ...process.env, SLOW_START_MS: '700' } });
  const held = Number((await run(`const { spawn } = require(${MODULE});
    let last = performance.now(), most = 0;
    const beat = setInterval(() => { const now = performance.now(); most = Math.max(most, now - last); last = now; }, 5);
    spawn(process.execPath, ['-e', '']).on('close', () => { clearInterval(beat); console.log(String(most)); });`)).stdout);
  assert.ok(held > 0 && held < 500, `held for ${held} ms`);

  const cut = await run(`const child = require(${MODULE}).fork(${JSON.stringify(script)}); setTimeout(() => process.exit(0), 300)`);
  assert.equal(cut.status, 0, cut.stderr);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if (fs.existsSync(file)) assert.ok(await gone(Number(fs.readFileSync(file, 'utf8'))), 'it is still there');
});

test('a program that nobody waits for keeps no process alive; one that somebody waits for does', async () => {
  const run = (more) => runNode(['-e', `const child = require(${MODULE}).spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' }); child.on('exit', () => console.log('ended')); ${more}`]);
  const [waited, left] = await Promise.all([run(''), run('child.unref()')]);
  assert.equal(waited.stdout, 'ended\n');
  assert.deepEqual([left.status, left.stdout], [0, '']);
});

});
