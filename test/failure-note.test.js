'use strict';
// What is said when a stop, a delete, a move or an attach did not work
// (public/failure-note.js): the reason and what to do next, until it is closed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load, ROOT } = require('../test-support/source-cut');
const { failureReason, attachNext } = require('../public/failure-note');

const source = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('the reason is a sentence without what Electron puts before it', () => {
  assert.equal(failureReason(new Error("Error invoking remote method 'move-session': Error: could not create a window")), 'could not create a window.');
  assert.equal(failureReason('It is in use.'), 'It is in use.');
  assert.equal(failureReason(undefined), '');
});

test('the box has what failed, why, and what to do next', async () => {
  const said = [];
  const page = load(source('public/failure-note.js'), { file: 'public/failure-note.js', globals: { alertDialog: async (...args) => said.push(args) } });
  await page.sayFailure('“api” is still attached', 'the disk is full', 'Try it again.');
  await page.sayFailure('It was not archived', '', 'Press Stop.');
  assert.deepEqual(JSON.parse(JSON.stringify(said)), [
    ['“api” is still attached. The disk is full.\n\nTry it again.', { title: 'This did not work' }],
    ['It was not archived.\n\nPress Stop.', { title: 'This did not work' }]]);
});

test('the box of a failure has the raw reason behind Details, once', async () => {
  const said = [];
  const page = load(source('public/failure-note.js'), { file: 'public/failure-note.js', globals: { alertDialog: async (...args) => said.push(args), plainWords: require('../public/plain-words').plainWords } });
  await page.sayFailure('“api” was not pinned', new Error("Error invoking remote method 'toggle-star': SqliteError: database is locked"), '');
  assert.match(said[0][0], /^“api” was not pinned\. The data of Switchboard is in use by another program[^\n]+\.$/);
  assert.equal(said[0][1].raw, 'SqliteError: database is locked.');
});

test('each reason why projects.js attaches no folder has its own way on', () => {
  const said = ['Git could not make the worktree. x', 'This repository is attached already.', '/w/x already exists', '“a b” cannot be the name of a branch. Use letters.', '/w/x/y is not the root of a git repository (/w/x is)'].map(attachNext);
  assert.equal(new Set(said).size, said.length);
  assert.ok(!said.includes(attachNext('anything else')));
  for (const words of ['Git could not make the worktree. ', 'attached already', 'already exists', 'cannot be the name of a branch', 'is not the root of a git repository']) assert.ok(source('projects.js').includes(words), words);
});

test('a session that main did not move is said, one that is there already is not', async () => {
  for (const [answer, times] of [[{ ok: false, error: 'could not create a window' }, 1], [{ ok: false, error: 'already in that window', noop: true }, 0], [{ ok: true }, 0]]) {
    const said = [];
    const page = load(cut('public/session-snapshot.js', 'const movingSessions = new Set();', null), { file: 'public/session-snapshot.js', globals: {
      window: { api: { holdOutput: async () => {}, moveSession: async () => answer } }, snapshotSession: async () => null, toHandOver() {}, console: { error() {} }, sayFailure: (...args) => said.push(args) } });
    await page.moveSessionTo('s', null);
    assert.equal(said.length, times, JSON.stringify(answer));
    if (times) assert.match(said[0][0], /still in this window/);
  }
});

test('tasks that did not stop are named in one message', async () => {
  const said = [];
  const page = load(cut('public/projects-view.js', 'async function stopRunningWork(running) {', '/**\n * Warn before stopping a project'), { file: 'public/projects-view.js', globals: {
    window: { api: { stopTask: async (_path, label) => { if (label === 'dev') return { ok: false, error: 'Task is not running' }; throw new Error('access denied'); } } },
    activePtyIds: new Set(), pollActiveSessions() {}, sayFailure: (...args) => said.push(args) } });
  await page.stopRunningWork({ sessions: [], tasks: [{ label: 'dev' }, { label: 'test' }, { label: 'lint' }] });
  assert.equal(said.length, 1);
  assert.equal(said[0][0], 'Not stopped: test, lint');
});
