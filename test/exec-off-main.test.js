'use strict';
// exec-off-main.js with real programs: this node.

const test = require('node:test');
const assert = require('node:assert/strict');

const { spawnSync } = require('child_process');
const { execOffMain } = require('../exec-off-main');

test('exec-off-main: gives the output as a Buffer, arguments unchanged', async () => {
  const out = await execOffMain(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'a "b" …\\']);
  assert.ok(Buffer.isBuffer(out));
  assert.equal(out.toString('utf8'), 'a "b" …\\');
});

test('exec-off-main: rejects for a program that is not there, one that fails, and one that runs out of time', async () => {
  await assert.rejects(execOffMain('no-such-program-here'), /ENOENT/);
  await assert.rejects(execOffMain(process.execPath, ['-e', 'process.exit(3)']), /Command failed/);
  await assert.rejects(execOffMain(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 1500 }), /ended after 1500 ms/);
});

test('exec-off-main: an exit does not wait for a program that is still running', () => {
  const file = JSON.stringify(require.resolve('../exec-off-main'));
  const program = "console.log('up'); setTimeout(() => {}, 15000)";
  const started = Date.now();
  // The exit is asked for once the program is surely running.
  const run = spawnSync(process.execPath, ['-e', `require(${file}).execOffMain(process.execPath, ['-e', ${JSON.stringify(program)}]).catch(() => {});
    setTimeout(() => process.exit(0), 3000)`], { timeout: 30000 });
  assert.equal(run.status, 0, String(run.stderr));
  assert.ok(Date.now() - started < 12000, `${Date.now() - started} ms`);
});
