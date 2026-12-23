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

test('exec-off-main: the program gets the environment it is given, or else the one of the app', async () => {
  const show = ['-e', 'process.stdout.write(String(process.env.SMALL_THING))'];
  assert.equal(String(await execOffMain(process.execPath, show, { env: { ...process.env, SMALL_THING: 'here' } })), 'here');
  assert.equal(String(await execOffMain(process.execPath, show)), 'undefined');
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
  // Under its name only once the number is in it: read too early it is 0, and to end 0 is to end the whole test run.
  const program = `const fs = require('fs'); fs.writeFileSync(${up} + '.new', String(process.pid)); fs.renameSync(${up} + '.new', ${up}); setTimeout(() => {}, 300000)`;
  // The exit is asked for once the program is running.
  const run = spawnSync(process.execPath, ['-e', `require(${file}).execOffMain(process.execPath, ['-e', ${JSON.stringify(program)}]).catch(() => {});
    setInterval(() => { if (require('fs').existsSync(${up})) process.exit(0); }, 20)`], { timeout: 120000 });
  // The program runs for five minutes, and after two of them this would be no exit but a kill.
  assert.equal(run.status, 0, String(run.stderr));
  try { process.kill(Number(fs.readFileSync(path.join(dir, 'up'), 'utf8'))); } catch { /* on Windows it has ended with the one that started it */ }
});
