'use strict';
// Which programs "Stage" in the Git tab starts (git-stage.js): the filters the
// user has set up, and none that only the repository names.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { users, makeRepo, marker, ran, leaves, STRIP, cleanUp } = require('../test-support/filter-repo');
const { setStaged } = require('../git-stage');
const { gitIn, configure } = require('../test-support/git-repo');

test.after(cleanUp);
const write = (repo, name, text) => fs.writeFileSync(path.join(repo, name), text);
const codes = ({ changes }) => Object.fromEntries(changes.map((change) => [change.path, change.code]));

test('the filter of the user runs, and what is staged went through it', async () => {
  users([['filter.z.clean', STRIP]]);
  const repo = makeRepo();
  write(repo, 'a.nb', 'new code\nout 2\n');
  assert.equal(codes(await setStaged(repo, ['a.nb'], true))['a.nb'], 'M ');
  assert.equal(gitIn(repo, 'show', ':a.nb'), 'new code');
});

test('a filter that only the repository names does not run: its files are refused, others are staged', async () => {
  users([]);
  const repo = makeRepo({ 'a.nb': 'a\n', 'b.txt': 'b\n' });
  configure(repo, { 'filter.z.clean': leaves('own-filter') });
  write(repo, 'a.nb', 'A\n');
  write(repo, 'b.txt', 'B\n');
  for (const paths of [['a.nb'], ['b.txt', 'a.nb']]) await assert.rejects(setStaged(repo, paths, true), /Nothing was staged: .*filter that only this repository sets up \(z\)/);
  assert.equal(gitIn(repo, 'diff', '--cached', '--name-only'), '');
  assert.equal(codes(await setStaged(repo, ['b.txt'], true))['b.txt'], 'M ');
  assert.equal(codes(await setStaged(repo, ['b.txt'], false))['b.txt'], ' M');
  assert.equal(ran('own-filter'), false);
});

test('no hook and no watcher of the repository is started either', async () => {
  users([]);
  const repo = makeRepo({ 'a.txt': 'a\n' });
  configure(repo, { 'core.fsmonitor': leaves('monitor'), 'core.hooksPath': path.join(repo, 'hooks') });
  fs.mkdirSync(path.join(repo, 'hooks'));
  for (const folder of [path.join(repo, 'hooks'), path.join(repo, '.git', 'hooks')]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'post-index-change'), `#!/bin/sh\necho ran > '${marker('hook')}'\n`, { mode: 0o755 });
  }
  write(repo, 'a.txt', 'A\n');
  assert.equal(codes(await setStaged(repo, ['a.txt'], true))['a.txt'], 'M ');
  assert.equal(codes(await setStaged(repo, ['a.txt'], false))['a.txt'], ' M');
  assert.deepEqual([ran('hook'), ran('monitor')], [false, false]);
});
