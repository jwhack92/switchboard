'use strict';
// Stop on a task that has not written anything yet (task-manager.js, end-tree.js).
// node-pty on Windows keeps a kill() back until the first output.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { createTaskManager } = require('../task-manager');
const { endTree } = require('../end-tree');

const PROJECT = 'C:\\repo\\quiet';
const LOG = { info() {}, warn() {}, error() {}, debug() {} };
const task = (more) => ({ label: 'a', type: 'shell', supported: true, dependsOn: [], dependsOrder: 'parallel', isBackground: false, executable: 'x', args: [], cwd: os.tmpdir(), env: {}, commandLine: 'x', ...more });
const SHELL = { path: '/bin/sh', args: [] };

async function boot(endQuiet) {
  const proc = { pid: 77, kills: 0, kill() { proc.kills++; }, write() {}, resize() {}, onData(fn) { proc.say = fn; }, onExit(fn) { proc.exit = fn; } };
  const manager = createTaskManager({ pty: { spawn: () => proc }, endQuiet, loadProjectTasks: () => [task()], baseEnv: {}, log: LOG, getShellProfile: () => SHELL });
  manager.startTask(PROJECT, 'a', { confirmed: true });
  await new Promise((resolve) => setImmediate(resolve));
  return { proc, stop: () => manager.stopTask(PROJECT, 'a'), state: () => manager.getRun(PROJECT, 'a').state };
}

test('a silent task is ended by its process id, once, and not by kill()', async () => {
  const ended = [];
  const h = await boot((pid) => ended.push(pid));
  h.stop();
  h.stop();
  assert.deepEqual([ended, h.proc.kills], [[77], 0]);
  h.proc.exit({ exitCode: 1 });
  assert.equal(h.state(), 'stopped');
});

test('one that has written something, or on another system, gets kill()', async () => {
  const ended = [];
  const spoke = await boot((pid) => ended.push(pid));
  spoke.proc.say('ready');
  spoke.stop();
  const unix = await boot(null);
  unix.stop();
  assert.deepEqual([ended, spoke.proc.kills, unix.proc.kills], [[], 1, 1]);
});

test('a task whose program is still being created (pid 0) is ended when it is there; taskkill never gets pid 0', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ended = [];
  const h = await boot((pid) => ended.push(pid));
  h.proc.pid = 0;
  h.stop();
  t.mock.timers.tick(100);
  assert.deepEqual([ended, h.proc.kills], [[], 0]);
  h.proc.pid = 78;
  t.mock.timers.tick(100);
  t.mock.timers.tick(60000);
  assert.deepEqual([ended, h.proc.kills], [[78], 0]);
});

test('when that fails, a second Stop tries again', async () => {
  const answers = [];
  const h = await boot((_pid, done) => answers.push(done));
  h.stop();
  answers[0](new Error('access denied'));
  assert.equal(h.state(), 'running');
  h.stop();
  assert.equal(answers.length, 2);
});

test('taskkill is named by its full path', () => {
  const calls = [];
  endTree(5, () => {}, { env: { SystemRoot: 'D:\\Win' }, execFile: (...args) => calls.push(args.slice(0, 2)) });
  assert.deepEqual(calls, [['D:\\Win\\System32\\taskkill.exe', ['/pid', '5', '/t', '/f']]]);
});

// In a process of its own: node-pty keeps node alive after its terminal has ended.
const REAL = `
  const { createTaskManager } = require('./task-manager');
  const quiet = () => {};
  const manager = createTaskManager({
    pty: require('node-pty'), endQuiet: require('./end-tree').endTree, baseEnv: process.env, log: { info: quiet, warn: quiet, error: quiet, debug: quiet },
    getShellProfile: () => ({ path: process.env.SystemRoot + '\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe', args: [] }),
    loadProjectTasks: () => [{ label: 'a', type: 'process', supported: true, dependsOn: [], executable: process.execPath, args: ['-e', 'setTimeout(() => {}, 300000)'], cwd: process.cwd(), env: {}, commandLine: 'x' }],
  });
  const state = () => manager.getRun('p', 'a').state;
  manager.startTask('p', 'a', { confirmed: true });
  setTimeout(() => {
    const before = state();
    manager.stopTask('p', 'a');
    const end = Date.now() + 60000;
    setInterval(() => { if (state() !== 'running' || Date.now() > end) { console.log(before, state()); process.exit(); } }, 50);
  }, 700);
`;

test('the real thing: a program that says nothing ends at Stop', { skip: process.platform !== 'win32' && 'Windows only' }, () => {
  const { spawnSync } = require('node:child_process');
  const run = spawnSync(process.execPath, ['-e', REAL], { cwd: require('node:path').join(__dirname, '..'), encoding: 'utf8', timeout: 90000 });
  assert.equal(run.stdout.trim(), 'running stopped', run.stderr);
});
