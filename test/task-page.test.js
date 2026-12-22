'use strict';
// public/task-runner.js: what a row of the task menu and a task's log say.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const FILE = 'public/task-runner.js';

test('a task that has not followed Stop yet says Stopping, not Running', () => {
  const page = load(cut(FILE, 'function taskStateText(run) {', '// -- (a) showing what actually runs'), { file: FILE });
  assert.equal(page.taskStateText({ state: 'running' }), 'Running');
  assert.equal(page.taskStateText({ state: 'running', stopRequested: true }), 'Stopping');
  assert.equal(page.taskStateText({ state: 'stopped', stopRequested: true }), 'Stopped');
});
