const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const git = require('../git');
const { createGitGraphService } = require('../git-graph-service');

// Git for Windows stops at paths of 260 characters unless core.longpaths is on.
// The folder of a project can be shorter than that and what is in it longer.

const noGit = spawnSync('git', ['--version']).status !== 0 && 'git not installed';

function makeRepo(t, length) {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-long-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }));
  let repo = top;
  while (repo.length < length - 60) repo = path.join(repo, 'folder-with-a-name-that-is-forty-long-xx');
  repo = path.join(repo, 'r'.repeat(length - repo.length - 1));
  fs.mkdirSync(repo, { recursive: true });
  const run = (...args) => {
    const r = spawnSync('git', ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const deep = path.join('one-more-folder-below-the-project', 'a-file-with-a-long-name.txt');
  run('init', '-q');
  fs.mkdirSync(path.dirname(path.join(repo, deep)));
  fs.writeFileSync(path.join(repo, deep), 'first\n');
  run('add', '.');
  run('commit', '-q', '-m', 'Start');
  fs.writeFileSync(path.join(repo, deep), 'second\n');
  return { repo, name: deep.split(path.sep).join('/') };
}

test('the Changes view reads a repository whose files are past 260 characters', { skip: noGit }, async (t) => {
  const { repo, name } = makeRepo(t, 230);
  const state = await git.snapshot(repo);
  assert.deepEqual(state.changes.map((c) => [c.path, c.status]), [[name, 'modified']]);
  assert.equal(state.commits[0]?.subject, 'Start');
  assert.match((await git.fileDiff(repo, name)).diff, /^\+second$/m);
});

test('the History view reads it too', { skip: noGit }, async (t) => {
  const { repo, name } = makeRepo(t, 230);
  const service = createGitGraphService();
  const log = await service.log(repo);
  assert.equal(log.commits[0]?.subject, 'Start');
  assert.deepEqual((await service.commit(repo, log.head)).files.map((f) => f.path), [name]);
  assert.match((await service.fileDiff(repo, { from: log.head, path: name })).diff, /^\+second$/m);
});
