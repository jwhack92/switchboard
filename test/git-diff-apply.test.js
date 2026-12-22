'use strict';
// public/git-diff-apply.js: a diff put onto the text of its file. The diffs are
// git's own, of throwaway repositories.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { repoWith } = require('../test-support/git-repo');
const { plainText } = require('../public/text-base');
const { parseGitDiff, gitDiffRows } = require('../public/git-diff-model');
const apply = require('../public/git-diff-apply');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const TEXT = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join('');
const MODIFIED = { status: 'modified', worktreeStatus: 'M', path: 'a.txt' };

/** The diff of a.txt that was `before` in the commit and is `now` on disk. */
async function diffOf(t, before, now) {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-ga-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  repoWith({ 'a.txt': before }, repo);
  fs.writeFileSync(path.join(repo, 'a.txt'), now);
  const model = parseGitDiff((await git.fileDiff(repo, 'a.txt')).diff);
  const blocks = [false, true].map((split) => {
    const { rows, changes } = gitDiffRows(model, split);
    return changes.map((change) => apply.gitBlockOf(rows, change));
  });
  return { model, blocks: blocks[0], inSplit: blocks[1] };
}

const CASES = {
  'a changed line': [TEXT, TEXT.replace('line 3\n', 'three\n')],
  'several places, and other counts': [TEXT, TEXT.replace('line 1\n', '').replace('line 9\n', '9\n9b\n9c\n').replace('line 20\nline 21\n', '').replace('line 30\n', 'line 30\nmore\n')],
  'new lines at the start': [TEXT, `new\n\n${TEXT}`],
  'the end of the last line goes': [TEXT, TEXT.slice(0, -1)],
  'the end of the last line comes': [TEXT.slice(0, -1), TEXT],
  'lines after one that had no end': ['a\nb', 'a\nb\nc\nd'],
  'everything goes': [TEXT, ''],
  'an empty file gets text': ['', 'one\ntwo'],
  'empty lines, and lines like those of a diff': ['\n\n-- a\n\n', '\n++ b\n\n\\ No newline at end of file\n'],
  'one empty line is left': ['a\n', '\n'],
};

for (const [name, [before, now]] of Object.entries(CASES)) {
  test(`the text before is made from the diff, and each change goes and comes back: ${name}`, needsGit, async (t) => {
    const { model, blocks, inSplit } = await diffOf(t, before, now);
    assert.ok(apply.gitTextPossible(MODIFIED, model));
    assert.equal(apply.gitOldText(model, now), before);
    assert.ok(blocks.length > 0);
    for (const [i, block] of blocks.entries()) {
      const { text, back } = apply.gitTakeBlock(block, now);
      assert.deepEqual(apply.gitTakeBlock(inSplit[i], now), { text, back }, 'the same in both layouts');
      assert.equal(apply.gitPutBlock(back, text), now);
      if (blocks.length === 1) assert.equal(text, before);
    }
    // All of them, from the last: the places of the others stay.
    let text = now;
    for (const block of [...blocks].reverse()) text = text === now ? apply.gitTakeBlock(block, text).text : takeAlone(block, text);
    assert.equal(text, before);
  });
}

/** A block whose hunk has lost a later block already: only its own lines are looked at. */
function takeAlone(block, text) {
  const own = { ...block.hunk, lines: [...block.dels, ...block.adds] };
  own.newNext = block.adds.length ? block.adds.at(-1).new + 1 : block.dels[0].at - 1;
  return apply.gitTakeBlock({ ...block, hunk: own }, text).text;
}

test('a file that was written since is left alone', needsGit, async (t) => {
  const now = TEXT.replace('line 3\n', 'three\n').replace('line 25\n', '25\n');
  const { model, blocks } = await diffOf(t, TEXT, now);
  for (const other of [now.replace('three', 'drei'), now.replace('line 5\n', 'five\n'), `first\n${now}`, '', now.replace('three\n', '')]) {
    assert.equal(apply.gitOldText(model, other), null);
    assert.equal(apply.gitTakeBlock(blocks[0], other), null, other.slice(0, 40));
  }
  // Somewhere else in the file: the block is still what the diff shows, and what was written stays.
  const elsewhere = now.replace('line 15\n', 'fifteen\n');
  assert.equal(apply.gitTakeBlock(blocks[0], elsewhere).text, elsewhere.replace('three\n', 'line 3\n'));
});

test('undo finds the place again when lines came above it, and guesses nothing', needsGit, async (t) => {
  const now = TEXT.replace('line 10\n', 'ten\n');
  const { blocks } = await diffOf(t, TEXT, now);
  const { text, back } = apply.gitTakeBlock(blocks[0], now);
  assert.equal(apply.gitPutBlock(back, `new\nnew\n${text}`), `new\nnew\n${now}`);
  assert.equal(apply.gitPutBlock(back, text.replace('line 10\n', 'other\n')), null);
  assert.equal(apply.gitPutBlock(back, `new\n${text}${text}`), null, 'two places');
  assert.equal(apply.gitPutBlock({ at: 0, old: [], taken: ['x\n'], before: [], after: [] }, 'not empty\n'), null);
});

test('two lines never become one: a last line without an end, and lines somebody has put after it', needsGit, async (t) => {
  // The commit had no line end there, the file has one, and a session has gone on writing below it.
  const { model, blocks } = await diffOf(t, 'a\nb', 'a\nb\n');
  assert.equal(apply.gitTakeBlock(blocks[0], 'a\nb\n').text, 'a\nb');
  assert.equal(apply.gitTakeBlock(blocks[0], 'a\nb\nc\n'), null);
  assert.equal(apply.gitOldText(model, 'a\nb\nc\n'), null);
  // The other way round, for Undo.
  const other = await diffOf(t, 'a\nb\n', 'a\nb');
  const { text, back } = apply.gitTakeBlock(other.blocks[0], 'a\nb');
  assert.equal(text, 'a\nb\n');
  assert.equal(apply.gitPutBlock(back, 'a\nb\nc\n'), null);
});

test('line ends: a CRLF file has the same places; a change of the ends is not one to take back', needsGit, async (t) => {
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  const now = crlf(TEXT.replace('line 3\n', 'three\n'));
  const whole = await diffOf(t, crlf(TEXT), now);
  assert.equal(apply.gitOldText(whole.model, plainText(now)), TEXT);
  assert.ok(apply.gitBlockPossible(MODIFIED, whole.model, whole.blocks[0]));
  const { model, blocks } = await diffOf(t, TEXT, TEXT.replace('line 3\n', 'line 3\r\n'));
  assert.equal(apply.gitBlockPossible(MODIFIED, model, blocks[0]), false);
  // A save writes the line ends the file has, and here it has none left to go by.
  for (const now of ['', 'one']) {
    const emptied = await diffOf(t, 'a\r\nb\r\n', now);
    assert.equal(apply.gitBlockPossible(MODIFIED, emptied.model, emptied.blocks[0]), false, JSON.stringify(now));
    const plain = await diffOf(t, 'a\nb\n', now);
    assert.ok(apply.gitBlockPossible(MODIFIED, plain.model, plain.blocks[0]), `with "\\n": ${JSON.stringify(now)}`);
  }
  const last = await diffOf(t, 'a\r\nb', 'a\r\nc');
  assert.ok(apply.gitBlockPossible(MODIFIED, last.model, last.blocks[0]), 'a last line without an end has none to compare');
});

test('a byte order mark: not a part of the text, and not to be taken back', needsGit, async (t) => {
  const marked = `\uFEFF${TEXT}`;
  const same = await diffOf(t, marked, marked.replace('line 1\n', 'one\n'));
  assert.equal(apply.gitOldText(same.model, TEXT.replace('line 1\n', 'one\n')), TEXT);
  assert.ok(apply.gitBlockPossible(MODIFIED, same.model, same.blocks[0]));
  const { model, blocks } = await diffOf(t, TEXT, marked);
  assert.equal(apply.gitBlockPossible(MODIFIED, model, blocks[0]), false);
});

test('where a diff cannot be put onto a text there is no button', () => {
  const head = 'diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt\n';
  const hunk = '@@ -1 +1 @@\n-a\n+b\n';
  const good = parseGitDiff(head + hunk);
  const possible = (change, model = good) => apply.gitTextPossible({ ...MODIFIED, ...change }, model);
  assert.equal(possible({}), true);
  assert.equal(possible({ status: 'renamed' }), true, 'the text is there under its new name');
  assert.equal(possible({ status: 'deleted' }), false);
  assert.equal(possible({ worktreeStatus: 'D' }), false, 'staged, and gone from the disk');
  assert.equal(possible({ path: 'inside/' }), false);
  assert.equal(possible({}, null), false, 'not read yet');
  const others = {
    'a link': (head + hunk).replace('100644', '120000'),
    'a new link': `diff --git a/a b/a\nnew file mode 120000\nindex 0000000..1111111\n--- /dev/null\n+++ b/a\n@@ -0,0 +1 @@\n+x\n`,
    'a file that became a link': `diff --git a/a b/a\ndeleted file mode 100644\n@@ -1 +0,0 @@\n-a\ndiff --git a/a b/a\nnew file mode 120000\n@@ -0,0 +1 @@\n+x\n`,
    'staged and not staged, before the first commit': head + hunk + head + hunk,
    'a submodule': (head + hunk).replace('100644', '160000'),
    'a binary file': `${head}Binary files a/a.txt and b/a.txt differ\n`,
    'only a new name': 'diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n',
    'a part of a diff': `${head}${hunk}\n\n… diff truncated by Switchboard …\n`,
    'letters that could not be read': (head + hunk).replace('+b', '+\ufffd'),
  };
  for (const [name, diff] of Object.entries(others)) assert.equal(possible({}, parseGitDiff(diff)), false, name);
  const { rows, changes } = gitDiffRows(good, false);
  const block = apply.gitBlockOf(rows, changes[0]);
  for (const status of ['untracked', 'added']) assert.equal(apply.gitBlockPossible({ ...MODIFIED, status }, good, block), false);
  assert.equal(apply.gitBlockPossible(MODIFIED, good, block), true);
});

test('a hunk of many changes is looked through once, not once for each of them', () => {
  const pairs = 400;
  const body = Array.from({ length: pairs }, (_, i) => ` same ${i}\n-old ${i}\n+new ${i}\n`).join('');
  const model = parseGitDiff(`diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt\n@@ -1,${2 * pairs} +1,${2 * pairs} @@\n${body}`);
  const { rows, changes } = gitDiffRows(model, false);
  assert.equal(changes.length, pairs);
  let reads = 0;
  for (const line of model.hunks[0].lines) {
    const { cr } = line;
    Object.defineProperty(line, 'cr', { get() { reads += 1; return cr; } });
  }
  for (const change of changes) assert.ok(apply.gitBlockPossible(MODIFIED, model, apply.gitBlockOf(rows, change)));
  assert.ok(reads < 10 * model.lines, `${reads} looks at ${model.lines} lines`);
});
