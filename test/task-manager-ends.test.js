'use strict';
// How a task ends (task-manager.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { createTaskManager } = require('../task-manager');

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
