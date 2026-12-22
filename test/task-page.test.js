'use strict';
// public/task-runner.js: what a row of the task menu and a task's log say.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');

const FILE = 'public/task-runner.js';

test('a task that has not followed Stop yet says Stopping, not Running', () => {
  const page = load(cut(FILE, 'function taskStateText(run) {', '// -- (a) showing what actually runs'), { file: FILE });
  assert.equal(page.taskStateText({ state: 'running' }), 'Running');
  assert.equal(page.taskStateText({ state: 'running', stopRequested: true }), 'Stopping');
  assert.equal(page.taskStateText({ state: 'stopped', stopRequested: true }), 'Stopped');
});

test('a task that prints without end does not fill the memory of the page', () => {
  const listeners = {};
  const written = [];
  const entry = { loading: false, outputMirror: '', queued: [], terminal: { write: (data) => written.push(data.length) } };
  load(cut(FILE, "registerTaskListener('onTaskOutput', (projectPath, label, data) => {", "registerTaskListener('onTaskStateChanged'"), {
    file: FILE,
    globals: {
      registerTaskListener: (name, fn) => { listeners[name] = fn; },
      taskLogViews: new Map([['k', entry]]), taskViewKey: () => 'k', repaintTaskLogWhenSettled() {},
      TASK_OUTPUT_KEPT: peek(load(cut(FILE, 'const TASK_OUTPUT_KEPT = ', 'const taskLogViews'), { file: FILE }), 'TASK_OUTPUT_KEPT'),
    },
  });
  const line = 'x'.repeat(1000);
  for (let i = 0; i < 5000; i++) listeners.onTaskOutput('p', 'l', line);
  assert.equal(written.length, 5000, 'the terminal gets all of it');
  assert.ok(entry.outputMirror.length <= 1024 * 1024, `kept ${entry.outputMirror.length}`);
  assert.ok(entry.outputMirror.length >= 256 * 1024, 'as much as the main process keeps');
});

test('Restart that is not confirmed brings the log on screen back', async () => {
  const shown = [];
  const entry = { terminal: { reset() {} }, outputMirror: 'old', loading: false, queued: [] };
  const page = load(cut(FILE, 'async function restartProjectTask(', 'function applyTaskRun(run) {'), {
    file: FILE,
    globals: {
      taskLogViews: new Map([['a', entry]]), taskViewKey: (_p, label) => label, activeTaskView: { projectPath: 'p', label: 'a' },
      withTaskConfirmation: async () => null, applyTaskRun() {}, showTaskLog: async (...args) => shown.push(args), window: { api: {} },
    },
  });
  await page.restartProjectTask('p', 'a', { showLog: false });
  assert.deepEqual(shown, [['p', 'a']]);
  await page.restartProjectTask('p', 'b', { showLog: false });
  assert.equal(shown.length, 1, 'a log that is not on screen is not opened');
});
