'use strict';
// Which processes run in a terminal (terminal-pids.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pidsInTerminal } = require('../terminal-pids');

// node-pty holds on to a terminal that has ended, and with it this process (as in pty-close-off-main.test.js).
test.after(() => { setTimeout(() => process.exit(), 1000).unref(); });

const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe';

test('macOS and Linux: the tree under the terminal, and the sampler ends also when it has no answer', async () => {
  const row = (pid, ppid, startMs = 5) => ({ pid, ppid, startMs, memoryBytes: 1, name: 'x' });
  const sample = { atMs: 9, slackMs: 0, rows: [row(1, 0), row(2, 1), row(3, 2), row(4, 0)] };
  let stops = 0;
  const ask = (pid, answer) => pidsInTerminal(pid, { platform: 'linux', createSampler: () => ({ sample: answer, stop: () => { stops++; } }) });
  assert.deepEqual([...await ask(1, async () => sample)], [1, 2, 3]);
  assert.deepEqual([...await ask(77, async () => sample)], []);
  await assert.rejects(ask(1, async () => { throw new Error('none'); }), /none/);
  assert.equal(stops, 3);
});

test('Windows: a program is found that Git Bash started through a script, though its parent is gone', {
  skip: process.platform !== 'win32' ? 'Windows only' : !fs.existsSync(GIT_BASH) && 'no Git Bash here', timeout: 60_000,
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terminal-pids-'));
  const slashes = (file) => file.replace(/\\/g, '/');
  fs.writeFileSync(path.join(dir, 'program.js'), 'require("fs").writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);');
  fs.writeFileSync(path.join(dir, 'script'), `#!/bin/sh\nexec "${slashes(process.execPath)}" "${slashes(path.join(dir, 'program.js'))}" "${slashes(path.join(dir, 'pid'))}"\n`);
  const term = require('node-pty').spawn(GIT_BASH, ['-c', `sh "${slashes(path.join(dir, 'script'))}"; true`], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  let pid = 0;
  t.after(async () => {
    const ended = new Promise((resolve) => term.onExit(resolve));
    if (pid) process.kill(pid);
    else term.kill();
    await ended;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  while (!pid) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    try { pid = Number(fs.readFileSync(path.join(dir, 'pid'), 'utf8')); } catch { /* not yet */ }
  }
  const inside = await pidsInTerminal(term.pid);
  assert.ok(inside.has(pid) && inside.has(term.pid), `${pid} and ${term.pid} in ${[...inside]}`);
  assert.ok(!inside.has(process.pid));
});

test('Windows: the app runs the question as plain Node, not as a second app', async () => {
  const calls = [];
  const exec = async (...args) => { calls.push(args); return Buffer.from('[3,4]'); };
  assert.deepEqual([...await pidsInTerminal(3, { platform: 'win32', exec })], [3, 4]);
  const [[file, args, { env, timeout }]] = calls;
  assert.equal(file, process.execPath);
  assert.deepEqual([path.basename(args[0]), args[1]], ['console-pids.js', '3']);
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.ok(timeout > 0);
});

test('Windows: a terminal that has ended is an error, not an empty one', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  await assert.rejects(pidsInTerminal(4_000_000_000));
});
