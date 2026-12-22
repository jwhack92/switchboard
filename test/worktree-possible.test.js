'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { canHaveWorktree } = require('../worktree-possible');

function folders(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-worktree-possible-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const make = (...parts) => { const dir = path.join(root, ...parts); fs.mkdirSync(dir, { recursive: true }); return dir; };
  return { root, make, home: make('home', '.claude') };
}

test('a repository, a folder in one, a worktree and a bare repository can have a worktree', (t) => {
  const { make, home } = folders(t);
  make('repo', '.git');
  assert.equal(canHaveWorktree(make('repo'), home), true);
  assert.equal(canHaveWorktree(make('repo', 'src', 'deep'), home), true);
  fs.writeFileSync(path.join(make('linked'), '.git'), 'gitdir: elsewhere\n');
  assert.equal(canHaveWorktree(make('linked'), home), true);
  make('bare.git', 'objects');
  make('bare.git', 'refs');
  fs.writeFileSync(path.join(make('bare.git'), 'HEAD'), 'ref: refs/heads/main\n');
  assert.equal(canHaveWorktree(make('bare.git'), home), true);
});

test('a plain folder cannot, and one that is gone is left to claude', (t) => {
  const { root, make, home } = folders(t);
  assert.equal(canHaveWorktree(make('plain', 'refs'), home), false);
  assert.equal(canHaveWorktree(path.join(root, 'gone'), home), true);
});

test('a link into a repository is in the repository', { skip: process.platform === 'win32' && 'needs the right to make links' }, (t) => {
  const { root, make, home } = folders(t);
  make('repo', '.git');
  fs.symlinkSync(make('repo', 'src'), path.join(root, 'link'));
  assert.equal(canHaveWorktree(path.join(root, 'link'), home), true);
});

test('a hook that makes worktrees needs no repository', (t) => {
  const { make, home } = folders(t);
  const plain = make('plain');
  const settings = (dir, name, value) => fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  const hook = { hooks: { WorktreeCreate: [{ hooks: [{ type: 'command', command: 'x' }] }] } };
  settings(home, 'settings.json', { hooks: { Stop: [{}], WorktreeCreate: [] } });
  assert.equal(canHaveWorktree(plain, home), false);
  settings(make('plain', '.claude'), 'settings.json', '{ broken');
  assert.equal(canHaveWorktree(plain, home), false);
  settings(make('plain', '.claude'), 'settings.local.json', hook);
  assert.equal(canHaveWorktree(plain, home), true);
  settings(home, 'settings.json', hook);
  assert.equal(canHaveWorktree(make('other'), home), true);
});
