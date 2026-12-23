'use strict';
// How a task ends (task-manager.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { createTaskManager } = require('../task-manager');
const { QUIT_WAIT_MS } = require('../pty-quit');

const PROJECT = 'C:\\repo\\ends';
const LOG = { info() {}, warn() {}, error() {}, debug() {} };
const task = (label, more) => ({ label, type: 'shell', supported: true, dependsOn: [], dependsOrder: 'parallel', isBackground: false, executable: label, args: [], cwd: os.tmpdir(), env: {}, commandLine: label, ...more });
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

async function boot(...tasks) {
  const procs = [];
  const pty = { spawn() { const proc = { kills: 0, kill() { proc.kills++; }, write() {}, resize() {}, onData() {}, onExit(fn) { proc.exit = fn; } }; procs.push(proc); return proc; } };
  const manager = createTaskManager({ pty, loadProjectTasks: () => tasks, baseEnv: {}, log: LOG, getShellProfile: () => ({ path: '/bin/sh', args: [] }) });
  const h = { procs, manager, run: (label) => manager.getRun(PROJECT, label) };
  h.start = async (label) => { manager.startTask(PROJECT, label, { confirmed: true }); await settle(); };
  return h;
}

test('a task ended by a signal has failed, and what depends on it does not start', async () => {
  const h = await boot(task('build'), task('deploy', { dependsOn: ['build'] }));
  await h.start('deploy');
  h.procs[0].exit({ exitCode: 0, signal: 11 }); // what node-pty reports for a crash
  await settle();
  const build = h.run('build');
  assert.deepEqual([build.state, build.exitCode, build.signal], ['failed', null, 11]);
  assert.match(build.error, /signal 11/);
  assert.match(build.output, /\[Task ended by signal 11\]/);
  assert.equal(h.procs.length, 1);
  assert.equal(h.run('deploy').state, 'failed');
});

test('a task that does not follow Stop is asked again by a later Stop, not by one that comes at once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const h = await boot(task('deaf'));
  await h.start('deaf');
  for (const stop of [() => h.manager.stopTask(PROJECT, 'deaf'), () => h.manager.stopAllTasks(PROJECT)]) {
    const before = h.procs[0].kills;
    stop();
    stop();
    assert.equal(h.procs[0].kills, before + 1);
    // pty-quit.js ends a program that is still there at a second kill after this time.
    t.mock.timers.tick(QUIT_WAIT_MS);
  }
  assert.equal(h.run('deaf').stopRequested, true);
});

test('Stop after Restart wins: the task does not come back', async () => {
  for (const stop of [(m) => m.stopTask(PROJECT, 'server'), (m) => m.stopAllTasks(PROJECT), (m) => m.shutdown()]) {
    const h = await boot(task('server'));
    await h.start('server');
    h.manager.restartTask(PROJECT, 'server');
    stop(h.manager);
    h.procs[0].exit({ exitCode: 0 });
    await settle();
    assert.equal(h.procs.length, 1);
    assert.equal(h.run('server').state, 'stopped');
  }
});

test('Restart after a Stop, and Restart twice, start it once', async () => {
  const h = await boot(task('server'));
  await h.start('server');
  h.manager.stopTask(PROJECT, 'server');
  h.manager.restartTask(PROJECT, 'server');
  h.manager.restartTask(PROJECT, 'server');
  h.procs[0].exit({ exitCode: 0 });
  await settle();
  assert.equal(h.procs.length, 2);
  assert.equal(h.run('server').state, 'running');
});

test('a task that runs stays in the list when the file no longer has it, or cannot be read', async () => {
  const tasks = [task('server'), task('build')];
  const h = await boot();
  h.manager = createTaskManager({
    pty: { spawn: () => ({ kill() {}, write() {}, resize() {}, onData() {}, onExit(fn) { h.exit = fn; } }) },
    loadProjectTasks: () => { if (h.broken) throw new Error('tasks.json: Unexpected token'); return tasks; },
    baseEnv: {}, log: LOG, getShellProfile: () => ({ path: '/bin/sh', args: [] }),
  });
  const rows = () => h.manager.listTasks(PROJECT).tasks.map((row) => [row.label, row.supported, !!row.run?.running]);
  await (h.manager.startTask(PROJECT, 'server', { confirmed: true }), settle());
  tasks.shift();
  assert.deepEqual(rows(), [['build', true, false], ['server', false, true]]);
  assert.match(h.manager.listTasks(PROJECT).tasks[1].error, /no longer in tasks\.json/);
  h.broken = true;
  assert.deepEqual(rows(), [['server', false, true]]);
  assert.match(h.manager.listTasks(PROJECT).error, /Unexpected token/);
  h.manager.stopTask(PROJECT, 'server');
  h.exit({ exitCode: 0 });
  assert.deepEqual(rows(), []);
});

test('Restart leaves the task running when tasks.json cannot be read', async () => {
  let broken = false;
  const procs = [];
  const manager = createTaskManager({
    pty: { spawn() { const proc = { kills: 0, kill() { proc.kills++; }, write() {}, resize() {}, onData() {}, onExit() {} }; procs.push(proc); return proc; } },
    loadProjectTasks: () => { if (broken) throw new Error('tasks.json: Unexpected token'); return [task('server')]; },
    baseEnv: {}, log: LOG, getShellProfile: () => ({ path: '/bin/sh', args: [] }),
  });
  manager.startTask(PROJECT, 'server', { confirmed: true });
  await settle();
  broken = true;
  const answer = manager.restartTask(PROJECT, 'server');
  assert.equal(procs[0].kills, 0);
  assert.equal(answer.running, true);
  assert.match(answer.notRestarted, /server.*goes on.*Unexpected token/);
});
