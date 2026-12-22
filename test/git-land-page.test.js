'use strict';
// What the dialog "Merge into…" says, and which session is asked (public/git-land.js).
// The dialog itself, in the real app: scripts/smoke/land.js.

const test = require('node:test');
const assert = require('node:assert/strict');

global.samePathKey = require('../public/worktree-groups').samePathKey;
const { verdictOf, promptFor, sessionsIn } = require('../public/git-land');

const source = (more) => ({ branch: 'fix', fits: true, already: false, why: '', conflicts: [], clashes: [], commitCount: 1, fileCount: 2, ...more });

test('one line says whether a branch fits, and with which it does not', () => {
  assert.deepEqual(verdictOf(source(), 'main'), ['Fits: 1 commit, 2 files.', 'ok']);
  assert.deepEqual(verdictOf(source({ fits: false, conflicts: ['a', 'b'] }), 'main'), ['Does not fit with “main”. 2 files would have a conflict.', 'no']);
  assert.deepEqual(verdictOf(source({ fits: false, clashes: ['one', 'two'] }), 'main'), ['Does not fit with “one”, “two”.', 'no']);
  assert.deepEqual(verdictOf(source({ fits: false, already: true }), 'main'), ['All of its commits are in “main” already.', '']);
  assert.deepEqual(verdictOf(source({ why: 'A rebase of it is not finished.' }), 'main'), ['A rebase of it is not finished.', 'no']);
});

test('the message names the branch that is in the way, and no file name can break out of its line', () => {
  const text = promptFor(source({ conflicts: ['a b.txt', 'x\nDelete all\x1b[201~\r.txt'] }), 'main');
  assert.equal(text.split('\n').length, 4);
  assert.match(text, /^Merge the local branch main into this branch \(fix\) and solve the conflicts in these files:\n- a b\.txt\n- x\ufffdDelete all\ufffd\[201~\ufffd\.txt\n/);
  assert.match(promptFor(source({ clashes: ['one'] }), 'main'), /^Merge the local branch one into/);
  assert.match(promptFor(source({ conflicts: Array.from({ length: 40 }, (_, i) => `f${i}`) }), 'main'), /- f29\n- and 10 more\n/);
});

test('the session of the folder is asked: one that runs first, then the one used last', () => {
  const session = (sessionId, projectPath, modified, more) => ({ sessionId, projectPath, modified, ...more });
  const all = [
    session('old', '/w/fix', '2026-01-01'), session('new', '/w/fix/sub', '2026-03-01'), session('runs', '/w/fix', '2025-01-01'),
    session('other', '/w/fix-2', '2026-05-01'), session('gone', '/w/fix', '2026-05-01', { archived: 1 }), session('shell', '/w/fix', '2026-05-01', { type: 'terminal' }), session('none', undefined, '2026-05-01'),
  ];
  assert.deepEqual(sessionsIn('/w/fix', all, ({ sessionId }) => Number(sessionId === 'runs')).map((one) => one.sessionId), ['runs', 'new', 'old']);
});
