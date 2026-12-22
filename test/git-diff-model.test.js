'use strict';
// public/git-diff-model.js: what the Git tab reads out of a diff.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseGitDiff, gitDiffRows, gitHunkText, gitDiffHash } = require('../public/git-diff-model');

const HEAD = 'diff --git a/x.sql b/x.sql\nindex 1111111..2222222 100644\n--- a/x.sql\n+++ b/x.sql\n';
const DIFF = `${HEAD}@@ -5,4 +5,5 @@ begin\n one\n--- a comment\n-two\n+++ plus\n+2\n+3\n four\n`;

test('the numbers of a hunk say what is in it: a removed "-- x" is no header', () => {
  const model = parseGitDiff(DIFF);
  assert.deepEqual([model.added, model.removed, model.notes, model.clipped], [3, 2, [], false]);
  assert.deepEqual(model.hunks[0].lines.map(l => [l.kind, l.text, l.old, l.new, l.at]), [
    ['ctx', 'one', 5, 5, 5],
    ['del', '-- a comment', 6, null, 6],
    ['del', 'two', 7, null, 6],
    ['add', '++ plus', null, 6, 6],
    ['add', '2', null, 7, 7],
    ['add', '3', null, 8, 8],
    ['ctx', 'four', 8, 9, 9],
  ]);
});

test('the place of each line in the text of its side is where it says', () => {
  const [hunk] = parseGitDiff(DIFF.replace('-two', '-t\rwo')).hunks;
  const texts = { old: gitHunkText(hunk, 'old'), new: gitHunkText(hunk, 'new') };
  for (const line of hunk.lines) {
    const text = texts[line.kind === 'del' ? 'old' : 'new'];
    assert.equal(text.slice(line.from, line.from + line.text.length), line.text.replace('\r', ' '));
  }
});

test('both layouts have every line once, and the same changes', () => {
  const model = parseGitDiff(DIFF);
  const unified = gitDiffRows(model, false);
  assert.deepEqual(unified.rows.map(r => r.kind), ['hunk', 'ctx', 'del', 'del', 'add', 'add', 'add', 'ctx']);
  assert.deepEqual(unified.changes, [{ from: 2, to: 7, line: 6 }]);
  const split = gitDiffRows(model, true);
  assert.deepEqual(split.rows.filter(r => r.kind === 'pair').map(r => [r.left?.text, r.right?.text]),
    [['-- a comment', '++ plus'], ['two', '2'], [undefined, '3']]);
  assert.deepEqual(split.changes, [{ from: 2, to: 5, line: 6 }]);
});

test('a removal at the start of a file opens it at line 1', () => {
  const model = parseGitDiff(`${HEAD}@@ -1,2 +0,0 @@\n-a\n-b\n`);
  assert.equal(gitDiffRows(model, false).changes[0].line, 1);
});

test('line ends: a \\r is not text, and a file without an end says so', () => {
  const [hunk] = parseGitDiff(`${HEAD}@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\r\n`).hunks;
  assert.deepEqual(hunk.lines.map(l => [l.text, l.cr, l.noEnd]), [['a', false, true], ['a', true, false]]);
});

test('a diff that was cut: neither the notice of git.js nor half a line is taken for text', () => {
  const model = parseGitDiff(`${HEAD}@@ -1,3 +1,3 @@\n-a\n-b\n-hal\n\n… diff truncated by Switchboard …\n`);
  assert.equal(model.clipped, true);
  assert.deepEqual(model.hunks[0].lines.map(l => l.text), ['a', 'b']);
});

test('what has no lines to compare is said in words', () => {
  const notes = (text) => parseGitDiff(`diff --git a/x b/y\n${text}`).notes;
  assert.deepEqual(notes('similarity index 100%\nrename from x\nrename to y\n'), ['Renamed from x']);
  assert.deepEqual(notes('old mode 100644\nnew mode 100755\n'), ['File mode 100644 → 100755']);
  assert.deepEqual(notes('index 1..2 100644\nBinary files a/x and b/x differ\n'), ['Binary file: there is no text to compare.']);
  assert.equal(parseGitDiff('diff --git a/s b/s\nindex 1..2 160000\n').submodule, true);
  assert.deepEqual(notes('@@@ -1,1 -1,1 +1,2 @@@\n++both\n'), ['@@@ -1,1 -1,1 +1,2 @@@', '++both'], 'two parents: shown as it came');
});

test('another diff has another hash', () => {
  assert.equal(gitDiffHash(DIFF), gitDiffHash(DIFF));
  assert.notEqual(gitDiffHash(DIFF), gitDiffHash(DIFF.replace('+3', '+4')));
});
