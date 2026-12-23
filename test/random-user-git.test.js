'use strict';
// What the random user holds true of the repository and of open files (scripts/random-user/repo.js,
// git-hands.js, desk-hands.js). The pure rules, and the look at a real repository. The run itself
// needs a screen: `npm run random-user`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepo, judgeRepo, judgeOrigin } = require('../scripts/random-user/repo');
const { statusOf, judgeChanges } = require('../scripts/random-user/git-hands');
const { judgeEditors, judgeMarks } = require('../scripts/random-user/desk-hands');

const rules = (found) => found.map(({ rule }) => rule);
const none = () => ({ commits: new Set(), branches: new Set(), anyBranch: false });
const state = (branches, commits, stashes = []) => ({ branches: new Map(Object.entries(branches)), commits: new Set(commits), stashes });

test('a commit, a branch or a stash that nobody gave up is not to go', () => {
  const known = state({ 'refs/heads/master': 'b', 'refs/heads/topic': 'c' }, ['a', 'b', 'c'], ['s']);
  assert.deepEqual(rules(judgeRepo(known, known, none())), []);
  assert.deepEqual(rules(judgeRepo(known, state({ 'refs/heads/master': 'b', 'refs/heads/topic': 'c' }, ['a', 'b', 'c']), none())), ['a stash is lost']);
  assert.deepEqual(rules(judgeRepo(known, state({ 'refs/heads/master': 'c' }, ['a', 'b', 'c'], ['s']), none())), ['a branch is lost']);
  assert.deepEqual(rules(judgeRepo(known, state({ 'refs/heads/master': 'b' }, ['a', 'b'], ['s']), { ...none(), anyBranch: true })), ['a commit is lost'], 'a branch may go with its worktree, what is only on it not');
  assert.deepEqual(rules(judgeRepo(known, state({ 'refs/heads/master': 'd', 'refs/heads/topic': 'c' }, ['a', 'c', 'd'], ['s']), { ...none(), commits: new Set(['b']) })), [], 'the user made it anew');
});

test('at origin is what the user pushed, and each pull request was asked for', () => {
  const at = (all) => new Map(Object.entries(all));
  const pushed = new Map([['refs/heads/topic', new Set(['c'])]]);
  assert.deepEqual(judgeOrigin(at({ 'refs/heads/master': 'x', 'refs/heads/topic': 'c' }), pushed, ['topic'], new Map([['topic', 1]])), []);
  assert.deepEqual(rules(judgeOrigin(at({ 'refs/heads/topic': 'd' }), pushed, [], new Map())), ['pushed unasked']);
  assert.deepEqual(rules(judgeOrigin(at({}), pushed, ['topic', 'topic'], new Map([['topic', 1]]))), ['pull request unasked']);
});

test('a real repository: what goes is seen, and what a commit has is not lost', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'random-repo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = createRepo({ dir, env: { ...process.env, GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  repo.git('init', '-q', '-b', 'master');
  write('a.txt', 'one\n');
  repo.git('add', '.');
  repo.git('commit', '-q', '-m', 'One');
  assert.deepEqual(repo.look(), []);

  write('a.txt', 'two\n');
  write('new file.txt', 'new\n');
  assert.deepEqual(statusOf(repo), { 'a.txt': ' M', 'new file.txt': '??' });
  assert.ok(repo.has('one\n'));
  assert.ok(!repo.has('two\n'), 'it is only on the disk');

  repo.git('commit', '-q', '-am', 'Two');
  assert.deepEqual(repo.look(), []);
  assert.ok(repo.has('two\n'));
  repo.git('reset', '-q', '--hard', 'HEAD~1');
  assert.deepEqual(rules(repo.look()), ['a commit is lost']);
  repo.git('reset', '-q', '--hard', 'ORIG_HEAD');

  repo.amends();
  repo.git('commit', '-q', '--amend', '-m', 'Two anew');
  assert.deepEqual(repo.look(), []);
  write(path.join('.git', 'index.lock'), '');
  assert.deepEqual(rules(repo.look()), ['a lock is left']);
});

test('the list of changes is what git says, and one that is not on screen says nothing', () => {
  assert.deepEqual(judgeChanges(1, { 'a.txt': ' M' }, { 'a.txt': ' M' }), []);
  assert.deepEqual(judgeChanges(1, null, { 'a.txt': ' M' }), []);
  assert.deepEqual(rules(judgeChanges(1, { 'a.txt': ' M' }, { 'a.txt': 'M ' })), ['the changes are others']);
});

test('an open file shows the disk, or says that it is another one', () => {
  const found = (editor, disk) => rules(judgeEditors(1, [{ path: '/work/a.md', notice: null, ...editor }], () => disk));
  assert.deepEqual(found({ text: 'one\ntwo', base: 'one\ntwo' }, 'one\r\ntwo'), [], 'line ends are the disk\'s business');
  assert.deepEqual(found({ text: 'one', base: 'one' }, 'two'), ['a file shows an old text']);
  assert.deepEqual(found({ text: 'one!', base: 'one' }, 'one'), []);
  assert.deepEqual(found({ text: 'one!', base: 'one' }, 'two'), ['a change on disk is not said']);
  assert.deepEqual(found({ text: 'one!', base: 'one', notice: 'changed' }, 'two'), []);
  assert.deepEqual(found({ text: 'one', base: 'one' }, null), [], 'deleted: what it held stays');
});

test('what was typed into a file is on the disk, or in a window', () => {
  const marks = new Map([['markax', '/work/a.md'], ['markbx', '/work/a.md'], ['markcx', '/work/b.md']]);
  assert.deepEqual(rules(judgeMarks(marks, ['saved markax'], ['still markbx here'])), ['what was typed is gone']);
  assert.deepEqual([...marks.keys()], ['markbx', 'markcx'], 'a saved one is not looked for again: others write that file too');
  assert.deepEqual(judgeMarks(marks, [], ['still markbx here'], (file) => file === '/work/b.md'), [], 'it went to the bin with its file, as the question said');
});
