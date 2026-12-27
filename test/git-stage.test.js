'use strict';
// Stage and unstage in the Git tab (git-stage.js), against throwaway repositories.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const { setStaged } = require('../git-stage');
const { sameFile, writtenAfter } = require('../git-stamps');
const git = require('../git');
const projects = require('../projects');
const { gitRaw, gitIn, repoWith, configure } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const needsAnyName = { skip: needsGit.skip || (process.platform === 'win32' && 'not a file name on Windows') };

function makeRepo(t, files = { 'a.txt': 'a\n', 'b.txt': 'b\n' }) {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-gst-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return repoWith(files, repo);
}
function write(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}
/** What git itself says: { path: code }. */
const codes = (repo) => Object.fromEntries(gitRaw(repo, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames').split('\0').filter(Boolean).map((one) => [one.slice(3), one.slice(0, 2)]));
const codesOf = ({ changes }) => Object.fromEntries(changes.map((change) => [change.path, change.code]));

test.describe('the index', { concurrency: 4 }, () => {

test('one file is staged and taken out again, the others stay, and the answer is the new list', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  write(repo, 'b.txt', 'B\n');
  write(repo, 'new.txt', 'new\n');
  const staged = await setStaged(repo, ['a.txt'], true);
  assert.deepEqual(codesOf(staged), { 'a.txt': 'M ', 'b.txt': ' M', 'new.txt': '??' });
  assert.deepEqual(codesOf(staged), codes(repo));
  assert.ok(staged.changes.every((change) => change.stamp), 'with what tells the page that a file changed');
  assert.deepEqual(codesOf(await setStaged(repo, ['a.txt'], false)), { 'a.txt': ' M', 'b.txt': ' M', 'new.txt': '??' });
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'A\n', 'the file is as it was');
});

test('all kinds go in and out: new, deleted, renamed, half staged', needsGit, async (t) => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const repo = makeRepo(t, { 'gone.txt': 'g\n', 'half.txt': 'h\n', 'old.txt': text });
  fs.rmSync(path.join(repo, 'gone.txt'));
  write(repo, 'half.txt', 'one\n');
  gitIn(repo, 'add', 'half.txt');
  write(repo, 'half.txt', 'one\ntwo\n');
  write(repo, 'new.txt', 'n\n');
  gitIn(repo, 'mv', 'old.txt', 'name.txt');
  write(repo, 'name.txt', text + 'more\n');
  const all = ['gone.txt', 'half.txt', 'new.txt', 'name.txt'];
  assert.deepEqual(codesOf(await setStaged(repo, all, true)), { 'gone.txt': 'D ', 'half.txt': 'M ', 'new.txt': 'A ', 'name.txt': 'R ' });
  await setStaged(repo, all, false);
  assert.deepEqual(codes(repo), { 'gone.txt': ' D', 'half.txt': ' M', 'new.txt': '??', 'name.txt': '??', 'old.txt': ' D' });
});

test('names that look like a pattern or an option, and more than a command line takes', needsAnyName, async (t) => {
  const repo = makeRepo(t);
  const odd = ['[ab].txt', '*.txt', '-A', ':(top)x', 'größe é.txt', 'two\nlines'];
  const many = Array.from({ length: 1500 }, (_, i) => `many/${'x'.repeat(120)}${i}.txt`);
  for (const name of [...odd, ...many]) write(repo, name, 'x\n');
  write(repo, 'a.txt', 'A\n');
  write(repo, 'c.txt', 'c\n');
  await setStaged(repo, odd, true);
  assert.deepEqual(Object.entries(codes(repo)).filter(([, code]) => code === 'A ').map(([name]) => name).sort(), [...odd].sort());
  assert.equal(codes(repo)['a.txt'], ' M', '"*.txt" is one file');
  const all = codesOf(await setStaged(repo, many, true));
  assert.ok(many.every((name) => all[name] === 'A '));
});

test('before the first commit too, and from a folder of the repository', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'update-ref', '-d', 'HEAD');
  assert.deepEqual(codesOf(await setStaged(repo, ['a.txt'], false)), { 'a.txt': '??', 'b.txt': 'A ' });
  write(repo, 'sub/c.txt', 'c\n');
  assert.equal(codesOf(await setStaged(path.join(repo, 'sub'), ['a.txt', 'sub/c.txt'], true))['a.txt'], 'A ');
});

test('what git does not list, a conflict and a repository inside are left alone', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', '.gitignore': 'secret\n' });
  write(repo, 'secret', 's\n');
  gitIn(repo, 'init', '-q', 'inner');
  write(repo, 'inner/x', 'x\n');
  const ids = ['one\n', 'two\n', 'three\n'].map((text) => { write(repo, 'blob', text); return gitIn(repo, 'hash-object', '-w', 'blob'); });
  fs.rmSync(path.join(repo, 'blob'));
  const { gitWith } = require('../test-support/git-repo');
  gitWith(`0 ${'0'.repeat(40)}\ta.txt\n${ids.map((id, i) => `100644 ${id} ${i + 1}\ta.txt`).join('\n')}\n`, repo, 'update-index', '--index-info');
  const before = codes(repo);
  assert.equal(before['a.txt'], 'UU');
  for (const on of [true, false]) await setStaged(repo, ['a.txt', 'secret', 'inner/', '../x', '.git/config', 'nope'], on);
  assert.deepEqual(codes(repo), before);
  await assert.rejects(setStaged(repo, 'a.txt', true), /not a list/);
  await assert.rejects(setStaged(repo, [null], true), /not a list/);
});

test('a folder where a file was: its files are not staged with the file, nor taken out with it', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', 'd/one': '1\n', 'd/two': '2\n' });
  fs.rmSync(path.join(repo, 'a.txt'));
  write(repo, 'a.txt/seen', 's\n');
  write(repo, 'a.txt/unseen', 'u\n');
  assert.deepEqual(codesOf(await setStaged(repo, ['a.txt'], true)), { 'a.txt': 'D ', 'a.txt/seen': '??', 'a.txt/unseen': '??' });
  await setStaged(repo, ['a.txt'], false);
  // The other way round: a file where a folder was.
  fs.rmSync(path.join(repo, 'd'), { recursive: true });
  write(repo, 'd', 'file\n');
  gitIn(repo, 'add', '-A', 'd');
  await setStaged(repo, ['d'], false);
  assert.deepEqual(codes(repo), { 'a.txt': ' D', 'a.txt/seen': '??', 'a.txt/unseen': '??', d: '??', 'd/one': 'D ', 'd/two': 'D ' });
});

test('a file that became a repository is left alone, as any repository inside', needsGit, async (t) => {
  const repo = makeRepo(t);
  const inner = makeRepo(t);
  fs.rmSync(path.join(repo, 'a.txt'));
  fs.cpSync(inner, path.join(repo, 'a.txt'), { recursive: true });
  const before = codes(repo);
  assert.match(leftOf(await setStaged(repo, ['a.txt'], true))['a.txt'], /a repository of its own/);
  assert.deepEqual(codes(repo), before);
});

const leftOf = ({ left }) => Object.fromEntries(left.map(({ path: name, why }) => [name, why.split('.')[0]]));

test('what is another file than the one in the list is not staged, the others are', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n', 'd.txt': 'd\n' });
  for (const name of ['a.txt', 'b.txt', 'c.txt', 'new.txt']) write(repo, name, 'seen\n');
  const { changes } = await setStaged(repo, [], true);
  const late = changes.map((change) => ({ ...change, stamp: null, listedAt: Date.now() }));
  await new Promise((resolve) => setTimeout(resolve, 60));
  write(repo, 'a.txt', 'unseen\n');
  fs.rmSync(path.join(repo, 'c.txt'));
  write(repo, 'new.txt', 'unseen\n');
  const changed = 'was changed after the list was read';
  // Also where the list had too many files for a stamp.
  for (const seen of [late, changes]) {
    const answer = await setStaged(repo, seen, true);
    assert.deepEqual(leftOf(answer), { 'a.txt': changed, 'c.txt': changed, 'new.txt': changed });
    assert.deepEqual(codesOf(answer), { 'a.txt': ' M', 'b.txt': 'M ', 'c.txt': ' D', 'new.txt': '??' });
    await setStaged(repo, ['b.txt'], false);
  }
  // Taking out puts nothing in: a file that is being written can be taken out.
  gitIn(repo, 'add', 'a.txt');
  const staged = (await setStaged(repo, [], true)).changes.filter((change) => change.path === 'a.txt');
  write(repo, 'a.txt', 'more\n');
  const out = await setStaged(repo, staged, false);
  assert.deepEqual([out.left, codesOf(out)['a.txt']], [[], ' M']);
});

test('on Windows a file with another ctime only is the same one', () => {
  const [seen, noted, written] = ['100-100-5-7', '100-900-5-7', '900-900-5-7'];
  assert.deepEqual([noted, written, 'gone', null].map((now) => sameFile(now, seen, 'win32')), [true, false, false, false]);
  assert.deepEqual([seen, noted].map((now) => sameFile(now, seen, 'linux')), [true, false]);
  const at = Date.now() - 1000;
  const times = [[at - 5, at + 5], [at + 5, at + 5], [at + 9e6, at - 5], [at + 9e6, at + 5]].map(([mtimeMs, ctimeMs]) => ({ mtimeMs, ctimeMs }));
  assert.deepEqual(times.map((stat) => writtenAfter(stat, at, 'win32')), [false, true, false, false]);
  assert.deepEqual(times.map((stat) => writtenAfter(stat, at, 'linux')), [true, true, false, true]);
});

test('a file whose time is in the future can be staged, also without a stamp', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  const future = new Date(Date.now() + 86400000);
  fs.utimesSync(path.join(repo, 'a.txt'), future, future);
  await new Promise((resolve) => setTimeout(resolve, 60));
  const seen = (await setStaged(repo, [], true)).changes.map((change) => ({ ...change, stamp: null, listedAt: Date.now() }));
  assert.deepEqual(codesOf(await setStaged(repo, seen, true)), { 'a.txt': 'M ' });
});

test('a name that is not UTF-8 is said, and never taken for the file with the mark in its name', { skip: needsAnyName.skip || (process.platform === 'darwin' && 'not a file name on macOS') }, async (t) => {
  const repo = makeRepo(t);
  fs.writeFileSync(Buffer.concat([Buffer.from(path.join(repo, 'q')), Buffer.from([0xff])]), 'one\n');
  write(repo, 'q\ufffd', 'another\n');
  write(repo, 'a.txt', 'A\n');
  const answer = await setStaged(repo, ['a.txt', 'q\ufffd'], true);
  assert.match(leftOf(answer)['q\ufffd'], /not UTF-8/);
  assert.equal(gitIn(repo, 'diff', '--cached', '--name-only'), 'a.txt');
});

test('a submodule in which nothing is committed: that staging cannot reach it is said', needsGit, async (t) => {
  const repo = makeRepo(t);
  const inner = path.join(repo, 'sub');
  fs.cpSync(makeRepo(t), inner, { recursive: true });
  gitIn(repo, 'add', 'sub');
  gitIn(repo, 'commit', '-q', '-m', 'sub');
  write(inner, 'a.txt', 'A\n');
  assert.match(leftOf(await setStaged(repo, ['sub'], true)).sub, /not committed inside it/);
  gitIn(inner, 'commit', '-q', '-a', '-m', 'next');
  const answer = await setStaged(repo, ['sub'], true);
  assert.deepEqual([answer.left, codesOf(answer)], [[], { sub: 'M ' }]);
});

test('a folder that became a link: its files can be staged as deleted', needsAnyName, async (t) => {
  const repo = makeRepo(t, { 'd/one': '1\n', 'e/one': '1\n' });
  fs.rmSync(path.join(repo, 'd'), { recursive: true });
  fs.symlinkSync('e', path.join(repo, 'd'));
  assert.deepEqual(codesOf(await setStaged(repo, ['d/one', 'd'], true)), { d: 'A ', 'd/one': 'D ' });
});

/** The index, without the times. */
const indexOf = (repo) => gitRaw(repo, 'ls-files', '--stage', '-z');

test('the index is the one that git add and git reset make', needsAnyName, async (t) => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const repo = makeRepo(t, { mode: 'm\n', crlf: 'c\n', type: 't\n', gone: 'g\n', old: text, 'dir/x': 'x\n', half: 'h\n' });
  configure(repo, { 'core.autocrlf': 'true' });
  fs.chmodSync(path.join(repo, 'mode'), 0o755);
  write(repo, 'crlf', 'c\r\nd\r\n');
  fs.rmSync(path.join(repo, 'type'));
  fs.symlinkSync('gone', path.join(repo, 'type'));
  fs.rmSync(path.join(repo, 'gone'));
  gitIn(repo, 'mv', 'old', 'new');
  write(repo, 'new', text + 'more\n');
  write(repo, 'half', 'one\n');
  gitIn(repo, 'add', 'half');
  write(repo, 'half', 'two\n');
  write(repo, 'meant', 'n\n');
  gitIn(repo, 'add', '-N', 'meant');
  write(repo, '-dash *\n[x]', 'odd\n');
  const plain = `${repo}-plain`;
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  fs.cpSync(repo, plain, { recursive: true, verbatimSymlinks: true });
  const names = ['mode', 'crlf', 'type', 'gone', 'old', 'new', 'half', 'meant', '-dash *\n[x]'];
  await setStaged(repo, names, true);
  gitIn(plain, 'add', '-A');
  assert.equal(indexOf(repo), indexOf(plain));
  await setStaged(repo, names, false);
  gitIn(plain, 'reset', '-q');
  assert.equal(indexOf(repo), indexOf(plain));
});

test('while another git has the index nothing is done, the file stays, and the reason is said', needsGit, async (t) => {
  const repo = makeRepo(t);
  const lock = path.join(repo, '.git', 'index.lock');
  write(repo, 'a.txt', 'A\n');
  fs.writeFileSync(lock, 'theirs');
  for (const on of [true, false]) {
    if (!on) { fs.rmSync(lock); gitIn(repo, 'add', 'a.txt'); fs.writeFileSync(lock, 'theirs'); }
    await assert.rejects(setStaged(repo, ['a.txt'], on, { waitMs: 60, lookMs: 20 }), (err) => err.code === 'LOCKED' && err.message.includes(lock) && /Another Git command/.test(err.message));
    assert.equal(fs.readFileSync(lock, 'utf8'), 'theirs');
    assert.equal(codes(repo)['a.txt'], on ? ' M' : 'M ');
  }
  // It ends while this one waits.
  const waiting = setStaged(repo, ['a.txt'], false, { waitMs: 20000, lookMs: 20 });
  setTimeout(() => fs.rmSync(lock), 150);
  assert.equal(codesOf(await waiting)['a.txt'], ' M');
});

test('in a worktree it is the lock of that worktree', needsGit, async (t) => {
  const repo = makeRepo(t);
  const tree = path.join(repo, '.git', 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', tree);
  write(tree, 'a.txt', 'A\n');
  fs.writeFileSync(path.join(repo, '.git', 'index.lock'), '');
  assert.equal(codesOf(await setStaged(tree, ['a.txt'], true, { waitMs: 0 }))['a.txt'], 'M ');
  fs.writeFileSync(path.join(repo, '.git', 'worktrees', 'tree', 'index.lock'), '');
  await assert.rejects(setStaged(tree, ['a.txt'], false, { waitMs: 0 }), { code: 'LOCKED' });
});

test('several at once do not lock each other out', needsGit, async (t) => {
  const names = Array.from({ length: 6 }, (_, i) => `f${i}.txt`);
  const repo = makeRepo(t);
  for (const name of names) write(repo, name, 'x\n');
  await Promise.all(names.map((name) => setStaged(repo, [name], true)));
  assert.ok(names.every((name) => codes(repo)[name] === 'A '));
});

});

test('a lock that cannot be made is not called another Git command', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  const { runBounded } = git;
  const answers = ['Permission denied', 'File exists'].map((why) => `fatal: Unable to create '${repo}/.git/index.lock': ${why}`);
  t.mock.method(git, 'runBounded', async (args, ...rest) => { if (args.includes('update-index')) throw new Error(answers[0]); return runBounded(args, ...rest); });
  await assert.rejects(setStaged(repo, ['a.txt'], true), /Permission denied/);
  answers.shift();
  await assert.rejects(setStaged(repo, ['a.txt'], true), { code: 'LOCKED' });
});

test('a git that comes between the two steps of staging: that a part is staged is said', needsGit, async (t) => {
  const repo = makeRepo(t);
  const lock = path.join(repo, '.git', 'index.lock');
  write(repo, 'a.txt', 'A\n');
  fs.rmSync(path.join(repo, 'b.txt'));
  const { runBounded } = git;
  t.mock.method(git, 'runBounded', async (args, ...rest) => {
    const answer = await runBounded(args, ...rest);
    if (args.includes('--add')) fs.writeFileSync(lock, 'theirs');
    return answer;
  });
  await assert.rejects(setStaged(repo, ['a.txt', 'b.txt'], true, { waitMs: 60, lookMs: 20 }), (err) => err.code === 'LOCKED' && /deleted files were not staged/.test(err.message) && !/nothing was staged/.test(err.message));
  assert.deepEqual(codes(repo), { 'a.txt': 'M ', 'b.txt': ' D' });
});

test('only a folder attached to the project, and both ends offer the call', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  projects.init({ db: { getProject: (id) => (id === 'p1' ? { id } : null), listProjectFolders: () => [{ path: repo }] }, log: {} });
  await assert.rejects(projects.projectGitStage('p2', repo, ['a.txt'], true), /This project is not there any more/);
  await assert.rejects(projects.projectGitStage('p1', path.dirname(repo), ['a.txt'], true), /not attached/);
  assert.equal(codes(repo)['a.txt'], ' M');
  assert.equal((await projects.projectGitStage('p1', repo, ['a.txt'], true)).ok, true);
  assert.equal(codes(repo)['a.txt'], 'M ');
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.match(read('main.js'), /ipcMain\.handle\('project-git-stage', folderTold\.after\(guarded\(\(id, folderPath, files, on\) => projects\.projectGitStage\(id, folderPath, files, on\)\)\)\)/);
  assert.match(read('preload.js'), /projectGitStage: \(id, folderPath, files, on\) => ipcRenderer\.invoke\('project-git-stage', id, folderPath, files, on\)/);
});

test('the page offers what main does', () => {
  const { gitCanStage, gitCanUnstage } = require('../public/git-stage');
  const { parsePorcelain } = require('../git');
  const offered = (code, name = 'a') => {
    const [change] = parsePorcelain(`${code} ${name}\0`);
    return [gitCanStage(change) && 'stage', gitCanUnstage(change) && 'unstage'].filter(Boolean).join();
  };
  assert.deepEqual([' M', 'M ', 'MM', '??', 'A ', 'AD', ' D', 'D ', 'UU', 'AA'].map((code) => offered(code)),
    ['stage', 'unstage', 'stage,unstage', 'stage', 'unstage', 'stage,unstage', 'stage', 'unstage', '', '']);
  assert.equal(offered('??', 'inner/'), '');
});

test('a look at the lock that is older than the wait is not the last one: git has gone meanwhile', async (t) => {
  const fsp = require('fs').promises;
  let looks = 0;
  t.mock.method(fsp, 'lstat', async () => {
    if (++looks > 1) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
    await new Promise((resolve) => setTimeout(resolve, 60)); // a busy computer
    return {};
  });
  await require('../git-stage').indexFree('x.lock', { waitMs: 20, lookMs: 1 });
  assert.equal(looks, 2);
});
