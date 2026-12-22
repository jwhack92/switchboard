'use strict';
// A task whose log is open in two windows gets one answer to what it asks the terminal (task-replies.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createTaskReplies, HOLD_MS } = require('../task-replies');

test('one window answers for all, and the next one when that is quiet', () => {
  let at = 1e6;
  const passes = createTaskReplies({ now: () => at });
  const send = (win, data, label = 'dev') => passes(win, '/w/a', label, data);
  assert.deepEqual([send(1, '\x1b[12;1R'), send(2, '\x1b[12;1R'), send(1, '\x1b[?1;2c'), send(2, '\x1b[?1;2c')], [true, false, true, false]);
  assert.equal(send(2, '\x1b]11;rgb:0000/0000/0000\x1b\\'), false);
  assert.equal(send(2, '\x1b[1;1R', 'test'), true, 'another task');
  at += HOLD_MS;
  assert.deepEqual([send(2, '\x1b[1;1R'), send(1, '\x1b[1;1R')], [true, false], 'the first window was closed');
});

test('what the user does goes in from every window', () => {
  const passes = createTaskReplies();
  passes(1, '/w/a', 'dev', '\x1b[1;1R');
  for (const data of ['q', '\r', '\x1b', '\x03', '\x1b[A', '\x1bOP', '\x1b[200~text\x1b[201~', '\x1b[I', '\x1b[O', '\x1b[<0;3;4M']) assert.equal(passes(2, '/w/a', 'dev', data), true, JSON.stringify(data));
  assert.match(fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8'), /ipcMain\.on\('task-input', \(event, projectPath, label, data\) => \{ if \(taskReplies\(registry\.windowIdOf\(event\), projectPath, label, data\)\) taskManager\.sendInput/);
});
