'use strict';
// test-support/git-repo.js builds repositories partly without git. Git itself
// says here that they are what it would have made.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gitIn, commitAll, commitSame, hashOf, repoWith, worktreeWith } = require('../test-support/git-repo');

// The config of whoever runs this could hide what a copy lacks: with
// core.checkStat=minimal there git would take any copy for the original.
process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';

const FILES = { 'a.txt': 'one\n', 'größe/b c.txt': 'two\n' };

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb repo é ')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}
/** What git would have to read again: with this it does not look into the files. */
const stale = (repo) => gitIn(repo, 'diff-files', '--name-only');

test('git knows the files of a copy without reading them, and sees a change of the same length', (t) => {
  const root = folder(t);
  for (const past of [false, true]) {
    for (const name of ['first', 'second']) {
      const repo = repoWith(FILES, path.join(root, name + past), { past });
      assert.equal(stale(repo), '');
      assert.equal(gitIn(repo, 'status', '--porcelain'), '');
      fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
      assert.equal(gitIn(repo, 'status', '--porcelain'), 'M a.txt');
    }
  }
});

test('a commit without git is the one git makes, on a branch, on none and in a worktree', (t) => {
  const root = folder(t);
  const repo = repoWith(FILES, path.join(root, 'repo'));
  const ms = Date.parse('2026-05-01T10:00:00Z');
  const before = hashOf(repo);
  const at = `${ms / 1000} +0000`;
  const theirs = gitIn(repo, '-c', 'user.name=Ä', '-c', 'user.email=a@example.com', 'commit-tree', `${before}^{tree}`, '-p', before, '-m', 'Größe\n\nmore');
  const made = commitSame(repo, 'Größe\n\nmore', { ms, name: 'Ä', email: 'a@example.com' });
  const text = (hash) => gitIn(repo, 'cat-file', 'commit', hash).replace(/> \d+ [+-]\d{4}/g, `> ${at}`);
  assert.equal(gitIn(repo, 'cat-file', 'commit', made), text(theirs));
  assert.deepEqual([gitIn(repo, 'rev-parse', 'HEAD', 'main'), gitIn(repo, 'log', '-g', '-1', '--format=%H %gs')], [`${made}\n${made}`, `${made} commit: Größe`]);

  const side = commitSame(repo, 'Side', { branch: 'feat/side', from: 'refs/heads/main' });
  const next = commitSame(repo, 'Next', { branch: 'feat/side' });
  assert.equal(gitIn(repo, 'rev-parse', 'feat/side', 'feat/side~1', 'feat/side~2', 'HEAD'), [next, side, made, made].join('\n'));

  const tree = worktreeWith(repo, path.join(root, 'tree'), 'tree');
  const inTree = commitSame(tree, 'In the tree');
  assert.equal(gitIn(repo, 'rev-parse', 'tree', 'tree~1', 'main'), [inTree, made, made].join('\n'));
  gitIn(repo, 'checkout', '-q', '--detach');
  const loose = commitSame(repo, 'Loose');
  assert.deepEqual([gitIn(repo, 'rev-parse', 'HEAD', 'main'), hashOf(repo)], [`${loose}\n${made}`, loose]);

  gitIn(repo, 'pack-refs', '--all');
  gitIn(repo, 'repack', '-q', '-a', '-d');
  assert.equal(hashOf(repo, 'refs/heads/main'), made, 'also when git has packed it');
  commitSame(repo, 'On a packed one');
  assert.equal(gitIn(repo, 'fsck', '--strict', '--no-dangling'), '');
});

test('a copied worktree is one that git made: its files, its commits, and it can be worked in', (t) => {
  const root = folder(t);
  for (const name of ['first', 'second']) {
    const repo = repoWith(FILES, path.join(root, name, 'repo'));
    const place = worktreeWith(repo, path.join(root, name, 'größe-fix'), 'größe/fix', [{ 'new.txt': 'new\n' }, { 'a.txt': null }]);
    worktreeWith(repo, path.join(root, name, 'other'), 'other');
    const slashed = (file) => file.split(path.sep).join('/');
    assert.deepEqual(gitIn(repo, '-c', 'core.quotepath=false', 'worktree', 'list', '--porcelain').split('\n').filter((line) => /^(worktree|branch|prunable)/.test(line)), [
      `worktree ${slashed(repo)}`, 'branch refs/heads/main', `worktree ${slashed(place)}`, 'branch refs/heads/größe/fix',
      `worktree ${slashed(path.join(root, name, 'other'))}`, 'branch refs/heads/other',
    ]);
    assert.deepEqual([stale(place), gitIn(place, 'status', '--porcelain')], ['', '']);
    assert.equal(gitIn(repo, 'log', '--format=%s', 'größe/fix'), 'größe/fix 2\ngröße/fix 1\ninit');
    assert.deepEqual([fs.existsSync(path.join(place, 'new.txt')), fs.existsSync(path.join(place, 'a.txt')), fs.existsSync(path.join(repo, 'new.txt'))], [true, false, false]);
    fs.writeFileSync(path.join(place, 'new.txt'), 'now\n');
    assert.equal(commitAll(place, 'more'), gitIn(repo, 'rev-parse', 'größe/fix'));
    assert.equal(gitIn(repo, 'fsck', '--strict'), '');
    gitIn(repo, 'worktree', 'remove', place);
    assert.throws(() => worktreeWith(repo, path.join(root, name, 'other'), 'other'), /there already/);
  }
});
