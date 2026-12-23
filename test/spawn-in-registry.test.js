'use strict';
// Does a stop still find a program that spawn-off-main.js has started? Real programs, and the real registry.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const childProcess = require('node:child_process');
const { spawn, finishStarts } = require('../spawn-off-main');

const NODE = process.execPath;
const SLOW = path.join(__dirname, '..', 'test-support', 'slow-starts.js');
const MODULE = JSON.stringify(require.resolve('../spawn-off-main'));
const STAYS = ['-e', 'setTimeout(() => {}, 60000)'];
const isThere = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(look, ms = 20000) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) { const got = look(); if (got) return got; }
  return null;
}

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-spawn-in-registry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}
/** Runs a program to its end without holding up this one: the tests here wait side by side. */
async function runNode(args, options) {
  const child = childProcess.spawn(NODE, args, { timeout: 60000, ...options, stdio: ['ignore', 'pipe', 'inherit'] });
  let stdout = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { stdout += text; });
  await once(child, 'close');
  return { stdout };
}
const registry = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'children.json'), 'utf8')); } catch { return []; } };

// Nearly all of the time here is waited for a program, and each has a folder of its own.
test.describe('programs in the registry', { concurrency: 4 }, () => {

test('an app that is killed before its main thread heard of the start leaves the program in the registry', async (t) => {
  const dir = folder(t);
  // The main thread is busy from the start on, and never hears that the program runs.
  const app = childProcess.spawn(NODE, ['-e', `const child = require(${MODULE}).spawn(process.execPath, ${JSON.stringify(STAYS)},
    { stdio: ['ignore', 'pipe', 'pipe'], record: { dir: ${JSON.stringify(dir)}, tag: 'nightly', cmdlineNeedle: 'node' } });
    child.on('spawn', () => console.log('heard'));
    setTimeout(() => { for (;;); }, 0);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let heard = '';
  app.stdout.on('data', (text) => { heard += text; });
  t.after(() => app.kill('SIGKILL'));
  const [run] = await until(() => registry(dir).length && registry(dir)) || [];
  app.kill('SIGKILL');
  await once(app, 'close');
  assert.ok(run, 'nothing is in the registry');
  t.after(() => { try { process.kill(run.pid, 'SIGKILL'); } catch { /* gone */ } });
  assert.deepEqual([run.tag, run.app, heard], ['nightly', app.pid, '']);
  // Windows ends it together with the app, however it was started: Node puts it into a job of its own.
  if (process.platform === 'win32') assert.equal(await until(() => !isThere(run.pid)), true, 'it is left behind');
  else assert.equal(isThere(run.pid), true, 'the next start has something to end');
});

test('a program that cannot be written into the registry is ended, and says so once', async (t) => {
  const dir = folder(t);
  const mark = path.join(dir, 'pid');
  fs.mkdirSync(path.join(dir, 'children.json', 'x'), { recursive: true }); // no file can take its place
  const child = spawn(NODE, ['-e', `require('fs').writeFileSync(${JSON.stringify(mark)}, String(process.pid)); setTimeout(() => {}, 60000)`], { record: { dir, tag: 'x' } });
  const said = [];
  for (const name of ['spawn', 'error', 'exit', 'close']) child.on(name, (what) => said.push(what?.code || name));
  await until(() => said.length);
  await pause(300);
  assert.deepEqual([said, child.pid], [['NOT_RECORDED'], undefined]);
  if (fs.existsSync(mark)) assert.equal(await until(() => !isThere(Number(fs.readFileSync(mark, 'utf8')))), true);
});

test('its time in the registry is that of its own start: with the time of the question a stop takes it for another program', async (t) => {
  const dir = folder(t);
  const run = await runNode(['--require', SLOW, '-e', `const { spawn } = require(${MODULE});
    const asked = Date.now();
    spawn(process.execPath, ['-e', '']); spawn(process.execPath, ['-e', '']);
    spawn(process.execPath, ['-e', ''], { record: { dir: ${JSON.stringify(dir)}, tag: 'x' } }).on('exit', () => console.log(String(asked)));`],
  { env: { ...process.env, SLOW_START_MS: '700' } });
  const late = registry(dir)[0].startedAtMs - Number(run.stdout);
  assert.ok(late >= 1390, `${late} ms after the question, behind two starts of 700 ms`);
});

test('a reader that is slow holds the program back, and not its output in the app', async () => {
  const size = 40 * 1024 * 1024;
  const child = spawn(NODE, ['-e', `const part = Buffer.alloc(65536, 97); let left = ${size};
    (function on() { while (left > 0) { left -= part.length; if (!process.stdout.write(part)) { process.stdout.once('drain', on); return; } } })()`], { stdio: ['ignore', 'pipe', 'ignore'] });
  await once(child, 'spawn');
  await until(() => child.stdout.writableLength > 0);
  await pause(1000);
  const waits = child.stdout.writableLength + child.stdout.readableLength;
  assert.ok(waits > 0 && waits < 3 * 1024 * 1024, `${waits} bytes wait in the app`);
  let got = 0;
  child.stdout.on('data', (chunk) => { got += chunk.length; });
  assert.deepEqual(await once(child, 'close'), [0, null]);
  assert.equal(got, size);
});

test('finishStarts says whether the time was enough', async () => {
  const run = await runNode(['--require', SLOW, '-e', `const { spawn, finishStarts } = require(${MODULE});
    spawn(process.execPath, ['-e', '']); console.log(finishStarts(100), finishStarts());`], { env: { ...process.env, SLOW_START_MS: '1500' } });
  assert.equal(run.stdout, 'false true\n');
  assert.equal(finishStarts(), true);
});

test('a program whose output nobody reads tells its end, also when it is ended in the middle', async () => {
  const child = spawn(NODE, ['-e', `const part = Buffer.alloc(65536, 97); (function on() { while (process.stdout.write(part)); process.stdout.once('drain', on); })()`], { stdio: ['ignore', 'pipe', 'ignore'] });
  await once(child, 'spawn');
  await until(() => child.stdout.writableLength > 0);
  await pause(300);
  const closed = once(child, 'close');
  child.kill('SIGKILL');
  try { assert.deepEqual(await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 5000).unref())]), [null, 'SIGKILL']); } finally { child.stdout.resume(); } // or it would hold this process for good
});

test('the registry is loaded before the program starts: an app that is killed while it loads would leave one that nobody knows', (t) => {
  const dir = folder(t);
  const order = path.join(dir, 'order');
  const look = path.join(dir, 'look.js');
  fs.writeFileSync(look, `const Module = require('module'), cp = require('child_process'), fs = require('fs');
    const say = (text) => fs.appendFileSync(${JSON.stringify(order)}, text + '\\n');
    if (!require('worker_threads').isMainThread) {
      const load = Module._load, spawn = cp.spawn;
      Module._load = function (name, ...rest) { if (name.endsWith('driver-custody')) say('registry'); return load.call(this, name, ...rest); };
      cp.spawn = (...args) => { say('program'); return spawn(...args); };
    }`);
  childProcess.spawnSync(NODE, ['--require', look, '-e', `require(${MODULE}).spawn(process.execPath, ['-e', ''], { record: { dir: ${JSON.stringify(dir)}, tag: 'x' } })`], { timeout: 30000 });
  assert.deepEqual(fs.readFileSync(order, 'utf8').trim().split('\n'), ['registry', 'program']);
});

});
