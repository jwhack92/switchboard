'use strict';
// The branch of a session's folder (session-branch.js, git.js folderBranch).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionBranch } = require('../session-branch');
const { folderBranch } = require('../git');
const { gitIn, initRepo, repoWith } = require('../test-support/git-repo');

test('the folder is main\'s to find, a question that waits is not asked twice, and a failure is no answer', async () => {
  const asked = [];
  let answer;
  const root = path.resolve('/work');
  const of = createSessionBranch({
    branchOf: (folder) => { asked.push(folder); return new Promise((resolve, reject) => { answer = { resolve, reject }; }); },
    cachedFolder: (id) => ({ a: path.join(root, 'a'), b: path.join(root, 'a'), rel: 'x', share: '//evil/x', own: '//files/x' }[id]),
    liveFolder: (id) => ({ rel: path.join(root, 'live'), own: '//files/x' }[id]), log: { info() {} },
  });
  const both = [of('a'), of('b')];
  answer.resolve({ branch: 'main' });
  assert.deepEqual(await Promise.all(both), [{ branch: 'main' }, { branch: 'main' }]);
  const again = of('a');
  answer.reject(new Error('gone'));
  assert.equal(await again, null);
  assert.deepEqual([await of('share'), await of('nobody'), await of({}), await of(null)], [null, null, null, null]);
  of('rel');
  assert.deepEqual(asked, [path.join(root, 'a'), path.join(root, 'a'), path.join(root, 'live')]);
  if (path.isAbsolute('//files/x')) { of('own'); assert.equal(asked.at(-1), '//files/x'); }
});

test('a branch, a subfolder, a worktree, no branch, no commit, no repository', async (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-branch-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith({ 'sub/a.txt': 'one\n' }, path.join(base, 'repo'));
  gitIn(repo, 'checkout', '-q', '-b', 'fix/größe');
  const is = (branch, more) => ({ branch, detached: false, worktree: false, ...more });
  assert.deepEqual(await folderBranch(repo), is('fix/größe'));
  assert.deepEqual(await folderBranch(path.join(repo, 'sub')), is('fix/größe'));
  const tree = path.join(base, 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', tree);
  assert.deepEqual(await folderBranch(path.join(tree, 'sub')), is('side', { worktree: true }));
  gitIn(tree, 'checkout', '-q', '--detach');
  assert.deepEqual(await folderBranch(tree), is('', { detached: true, worktree: true }));
  const link = path.join(base, 'link');
  try { fs.symlinkSync(repo, link, 'junction'); } catch {}
  if (fs.existsSync(link)) assert.deepEqual(await folderBranch(path.join(link, 'sub')), is('fix/größe'));
  const empty = path.join(base, 'empty');
  initRepo(empty);
  assert.deepEqual(await folderBranch(empty), is(''));
  fs.mkdirSync(path.join(base, 'plain'));
  assert.equal(await folderBranch(path.join(base, 'plain')), null);
  await assert.rejects(folderBranch(path.join(base, 'gone')));
});
