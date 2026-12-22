'use strict';
// exec-off-main.js with real programs: this node.

const test = require('node:test');
const assert = require('node:assert/strict');

const fs = require('fs');
const os = require('os');
const path = require('path');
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
  await assert.rejects(execOffMain(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeout: 300 }), /ended after 300 ms/);
});

test('exec-off-main: an exit does not wait for a program that is still running', (t) => {
  const file = JSON.stringify(require.resolve('../exec-off-main'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-exec-off-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const up = JSON.stringify(path.join(dir, 'up'));
  const program = `require('fs').writeFileSync(${up}, String(process.pid)); setTimeout(() => {}, 15000)`;
  const started = Date.now();
  // The exit is asked for once the program is running.
  const run = spawnSync(process.execPath, ['-e', `require(${file}).execOffMain(process.execPath, ['-e', ${JSON.stringify(program)}]).catch(() => {});
    setInterval(() => { if (require('fs').existsSync(${up})) process.exit(0); }, 20)`], { timeout: 30000 });
  const took = Date.now() - started;
  assert.equal(run.status, 0, String(run.stderr));
  // It is this test's program, and nobody waits for it.
  try { process.kill(Number(fs.readFileSync(path.join(dir, 'up'), 'utf8'))); } catch { /* it has ended */ }
  assert.ok(took < 12000, `${took} ms`);
});
