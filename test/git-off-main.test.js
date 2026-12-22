'use strict';
// git-off-main.js: git runs on a worker thread, with the answers and the errors git-child.js gives.

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { runGit } = require('../git-off-main');

// Any program does: these tests are about the way there and back.
const node = (code, options, more) => new Promise((resolve) => {
  runGit(process.execPath, ['-e', code], { cwd: process.cwd(), timeout: 20_000, maxBuffer: 1 << 20, ...options },
    (err, stdout, stderr) => resolve({ err, stdout, stderr }), more);
});

test('the main thread starts no process', async (t) => {
  const spawn = t.mock.method(childProcess, 'spawn');
  assert.deepEqual(await node('process.stdout.write("out"); process.stderr.write("said")'), { err: null, stdout: 'out', stderr: 'said' });
  assert.equal(spawn.mock.callCount(), 0);
});

test('several at once: each gets its own answer', async () => {
  const answers = await Promise.all([30, 0, 10].map((ms, i) => node(`setTimeout(() => console.log("${i}"), ${ms})`)));
  assert.deepEqual(answers.map((a) => a.stdout), ['0\n', '1\n', '2\n']);
});

test('the environment is that of the app now, with what the call adds; the input arrives', async (t) => {
  process.env.SB_TEST_LATE = 'late'; // after the worker has started
  t.after(() => { delete process.env.SB_TEST_LATE; });
  const code = 'process.stdin.on("data", (d) => console.log(process.env.SB_TEST_LATE, process.env.SB_TEST_MORE, String(d)))';
  assert.equal((await node(code, { vars: { SB_TEST_MORE: 'more' }, input: 'typed' })).stdout, 'late more typed\n');
});

test('an exit code, too much output, the time limit and a program that is not there are errors as before', async () => {
  const failed = await node('console.log("some"); process.exitCode = 3');
  assert.ok(failed.err instanceof Error);
  assert.deepEqual([failed.err.code, failed.stdout], [3, 'some\n']);

  const long = await node('process.stdout.write("x".repeat(5000))', { maxBuffer: 1000 });
  assert.deepEqual([long.err.code, long.stdout.length], ['ERR_CHILD_PROCESS_STDIO_MAXBUFFER', 1000]);

  assert.equal((await node('setInterval(() => {}, 1000)', { timeout: 300 })).err.killed, true);

  const none = await new Promise((resolve) => runGit('/no/such/program', [], { timeout: 5000, maxBuffer: 10 }, resolve));
  assert.equal(none.code, 'ENOENT');
  assert.match((await node('0', { cwd: 'a\0b' })).err.message, /null byte/i, 'what spawn refuses is an answer too');
});

/** The worker, taken from the next message it gets. */
function catchWorker(t) {
  const real = Worker.prototype.postMessage;
  const caught = {};
  t.mock.method(Worker.prototype, 'postMessage', function (...args) { caught.worker = this; return real.apply(this, args); });
  return caught;
}

test('a worker that ends leaves nobody waiting, and the next git gets a new one', async (t) => {
  const caught = catchWorker(t);
  const waiting = node('setTimeout(() => {}, 3000)');
  await caught.worker.terminate();
  assert.match((await waiting).err.message, /thread that runs git ended/);
  assert.equal((await node('console.log("again")')).stdout, 'again\n');
});

test('some time after the last git the worker goes', async (t) => {
  const caught = catchWorker(t);
  node('0');
  await caught.worker.terminate(); // the one of the tests before
  await node('0', {}, { keepMs: 50 });
  const { worker } = caught;
  worker.ref(); // it would not keep this process waiting
  await new Promise((resolve) => worker.once('exit', resolve));
  assert.equal((await node('console.log("again")')).stdout, 'again\n');
});
