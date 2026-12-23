'use strict';
// "Commit" in the Git tab (git-commit.js), against throwaway repositories.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { setStaged } = require('../git-stage');
const { commit, lastCommit, stop, asText } = require('../git-commit');
const projects = require('../projects');
const { gitRaw, gitIn, hashOf, repoWith, configure } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const slash = (file) => file.replace(/\\/g, '/');

function makeRepo(t, files = { 'a.txt': 'a\n', 'b.txt': 'b\n' }) {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard gco é ')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return repoWith(files, repo);
}
const write = (repo, name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
const hook = (repo, name, script) => { fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true }); fs.writeFileSync(path.join(repo, '.git', 'hooks', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 }); };
const seenIn = async (repo) => (await git.changedFiles(repo)).changes.filter((change) => change.staged);
const headOf = (repo) => hashOf(repo);
const filesOf = (repo) => gitIn(repo, 'show', '--format=', '--name-only', 'HEAD').split('\n').filter(Boolean);
const noLocks = (repo) => assert.deepEqual(fs.readdirSync(path.join(repo, '.git')).filter((name) => name.endsWith('.lock')), []);
const until = async (check) => { for (let i = 0; i < 600 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 25)); assert.ok(check(), 'in time'); };

test.describe('commits', { concurrency: 4 }, () => {

test('what is staged is committed, with the message as it was typed, and the rest stays', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'staged\n');
  gitIn(repo, 'add', 'a.txt');
  write(repo, 'a.txt', 'later\n');
  write(repo, 'b.txt', 'B\n');
  const message = '#12 größe “x”\n\n# not a comment\n- one';
  const { made, changes, failed } = await commit(repo, { message, seen: await seenIn(repo) });
  assert.equal(failed, undefined);
  assert.equal(made.id, headOf(repo));
  assert.ok(made.id.startsWith(made.short));
  assert.deepEqual([made.subject, made.differs], ['#12 größe “x”', []]);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%B'), message);
  assert.equal(gitIn(repo, 'show', 'HEAD:a.txt'), 'staged');
  assert.deepEqual(changes.map((change) => [change.path, change.code]), [['a.txt', ' M'], ['b.txt', ' M']]);
  noLocks(repo);
});

test('all kinds of staged files, from a folder of the repository, and the first commit', needsGit, async (t) => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const repo = makeRepo(t, { 'gone.txt': 'g\n', 'old name.txt': text, 'sub/x.txt': 'x\n' });
  gitIn(repo, 'mv', 'old name.txt', 'new name.txt');
  write(repo, 'new name.txt', `${text}more\n`);
  fs.rmSync(path.join(repo, 'gone.txt'));
  write(repo, 'sub/größe.txt', 'n\n');
  gitIn(repo, 'add', '-A');
  const { made } = await commit(path.join(repo, 'sub'), { message: 'all', seen: await seenIn(repo) });
  assert.deepEqual(made.differs, []);
  assert.equal(gitRaw(repo, 'status', '--porcelain'), '');
  gitIn(repo, 'update-ref', '-d', 'HEAD');
  assert.equal(await lastCommit(repo), null);
  const first = await commit(repo, { message: 'first', seen: await seenIn(repo) });
  assert.deepEqual([first.made.subject, first.made.differs, gitIn(repo, 'rev-list', '--count', 'HEAD')], ['first', [], '1']);
});

test('another index than the one on screen: nothing is committed, and the list is new', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'one\n');
  gitIn(repo, 'add', 'a.txt');
  const seen = await seenIn(repo);
  const before = headOf(repo);
  // Another text of the same file: its letters in the list are the same.
  write(repo, 'a.txt', 'two\n');
  gitIn(repo, 'add', 'a.txt');
  const other = await commit(repo, { message: 'm', seen });
  assert.deepEqual([other.stale, other.made, other.changes.length], [true, null, 1]);
  write(repo, 'b.txt', 'B\n');
  const now = await seenIn(repo);
  gitIn(repo, 'add', 'b.txt');
  assert.equal((await commit(repo, { message: 'm', seen: now })).stale, true);
  gitIn(repo, 'reset', '-q');
  assert.equal((await commit(repo, { message: 'm', seen: now })).stale, true);
  assert.equal(headOf(repo), before);
  // What is not staged may change: it does not go in.
  gitIn(repo, 'add', 'a.txt');
  const last = await seenIn(repo);
  write(repo, 'b.txt', 'BB\n');
  assert.ok((await commit(repo, { message: 'm', seen: last })).made);
});

test('a git that writes the index between the look and the commit is noticed', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', 'a.txt');
  const seen = await seenIn(repo);
  const before = headOf(repo);
  write(repo, 'b.txt', 'B\n');
  const { changedFiles } = git;
  t.mock.method(git, 'changedFiles', async (...args) => {
    const looked = await changedFiles(...args);
    if (args[0] === repo) gitIn(repo, 'add', 'b.txt');
    return looked;
  });
  assert.equal((await commit(repo, { message: 'm', seen })).stale, true);
  assert.equal(headOf(repo), before);
});

test('nothing staged, no message, a conflict, a merge: said, and nothing done', needsGit, async (t) => {
  const repo = makeRepo(t);
  await assert.rejects(commit(repo, { message: 'm', seen: [] }), /Nothing is staged/);
  for (const message of ['', ' \n', null]) await assert.rejects(commit(repo, { message, seen: [] }), /needs a message/);
  await assert.rejects(commit(repo, { message: 'a\0b', seen: [] }), /not text/);
  await assert.rejects(commit(repo, { message: 'm', seen: ['a.txt'] }), /not a list/);
  fs.writeFileSync(path.join(repo, '.git', 'MERGE_HEAD'), `${headOf(repo)}\n`);
  await assert.rejects(commit(repo, { message: 'm', seen: [] }), /A merge is in progress/);
  noLocks(repo);
});

test('hooks run as in a terminal: with the message, and what one stages goes in and is said', needsGit, async (t) => {
  const repo = makeRepo(t);
  // Without the options of a look: patterns work, hooks are found.
  hook(repo, 'pre-commit', "git diff --cached --name-only -- '*.txt' > .git/listed\necho formatted > a.txt\ngit add a.txt");
  hook(repo, 'commit-msg', 'printf "\\nReviewed: yes\\n" >> "$1"');
  write(repo, 'a.txt', 'A\n');
  write(repo, 'b.txt', 'B\n');
  gitIn(repo, 'add', '-A');
  const { made } = await commit(repo, { message: 'm', seen: await seenIn(repo) });
  assert.equal(fs.readFileSync(path.join(repo, '.git', 'listed'), 'utf8'), 'a.txt\nb.txt\n');
  assert.deepEqual(made.differs, ['a.txt']);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%B'), 'm\n\nReviewed: yes');
});

test('a hook that refuses: its last words are shown, without colors, and nothing is committed', needsGit, async (t) => {
  const repo = makeRepo(t);
  hook(repo, 'pre-commit', 'i=0; while [ $i -lt 3000 ]; do echo "line $i of a long report that nobody needs"; i=$((i+1)); done\nprintf "\\033[31mlamp.js: broken\\033[0m\\n" >&2\nexit 1');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const before = headOf(repo);
  const { made, failed, changes } = await commit(repo, { message: 'm', seen: await seenIn(repo) });
  assert.equal(made, null);
  assert.match(failed.why, /Nothing was committed/);
  assert.ok(failed.output.endsWith('line 2999 of a long report that nobody needs\nlamp.js: broken'), failed.output.slice(-100));
  assert.equal(headOf(repo), before);
  assert.equal(changes[0].code, 'M ');
  noLocks(repo);
});

test('while a hook runs: staging here is refused, elsewhere it goes on, nothing is locked, and it can be stopped', needsGit, async (t) => {
  const [repo, other] = [makeRepo(t), makeRepo(t)];
  hook(repo, 'pre-commit', 'touch .git/started\nsleep 60');
  for (const one of [repo, other]) write(one, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const before = headOf(repo);
  const running = commit(repo, { message: 'm', seen: await seenIn(repo) });
  await until(() => fs.existsSync(path.join(repo, '.git', 'started')));
  noLocks(repo);
  await assert.rejects(setStaged(repo, ['a.txt'], false), /A commit is being made/);
  await assert.rejects(commit(repo, { message: 'm', seen: [] }), /A commit is being made/);
  assert.equal((await setStaged(other, ['a.txt'], true)).changes[0].code, 'M ');
  const started = Date.now();
  assert.deepEqual(await stop(repo), { stopped: true });
  const { made, failed } = await running;
  assert.ok(Date.now() - started < 20_000);
  assert.deepEqual([made, failed.why], [null, 'It was stopped, and nothing was committed.']);
  assert.equal(headOf(repo), before);
  noLocks(repo);
  assert.equal((await setStaged(repo, ['a.txt'], false)).changes[0].code, ' M');
  assert.deepEqual(await stop(repo), { stopped: false });
});

test('stopped: a hook that has put files aside gets to bring them back', { skip: needsGit.skip || (process.platform === 'win32' && 'Windows has no way to ask') }, async (t) => {
  const repo = makeRepo(t);
  // As a tool that checks only what is staged does: what is not staged waits elsewhere, and Ctrl+C brings it back.
  hook(repo, 'pre-commit', "trap 'sleep 0.5; mv .git/aside b.txt; exit 1' INT\nmv b.txt .git/aside\ntouch .git/started\nsleep 60");
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  write(repo, 'b.txt', 'not staged\n');
  const running = commit(repo, { message: 'm', seen: await seenIn(repo) });
  await until(() => fs.existsSync(path.join(repo, '.git', 'started')));
  await stop(repo);
  assert.equal((await running).made, null);
  assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'not staged\n');
});

test('a hook after the commit that hangs, or leaves a program running, does not hide that it is made', needsGit, async (t) => {
  const repo = makeRepo(t);
  hook(repo, 'post-commit', 'sleep 120 &\necho left it');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const started = Date.now();
  assert.equal((await commit(repo, { message: 'one', seen: await seenIn(repo) })).made.subject, 'one');
  assert.ok(Date.now() - started < 90_000, 'it does not wait for the program');
  hook(repo, 'post-commit', 'touch .git/started\nsleep 60');
  write(repo, 'a.txt', 'AA\n');
  gitIn(repo, 'add', '-A');
  const running = commit(repo, { message: 'two', seen: await seenIn(repo) });
  await until(() => fs.existsSync(path.join(repo, '.git', 'started')));
  await stop(repo);
  const { made, failed } = await running;
  assert.equal(made.subject, 'two');
  assert.match(failed.why, /The commit is made, but a hook/);
});

test('stopped before git has started: nothing is committed, and the repository is free', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const seen = await seenIn(repo);
  const before = headOf(repo);
  const lock = path.join(repo, '.git', 'index.lock');
  fs.writeFileSync(lock, 'theirs'); // it waits for this one to go
  const running = commit(repo, { message: 'm', seen }, { waitMs: 60_000, lookMs: 10 });
  assert.deepEqual(await stop(repo), { stopped: true });
  fs.rmSync(lock);
  const { made, failed } = await running;
  assert.deepEqual([made, failed.why, headOf(repo)], [null, 'It was stopped, and nothing was committed.', before]);
  assert.ok((await commit(repo, { message: 'm', seen })).made);
});

test('a session commits while a hook runs: its commit is not taken for this one', needsGit, async (t) => {
  const repo = makeRepo(t);
  // The words of the one are in the other.
  hook(repo, 'pre-commit', '[ -z "$INNER" ] || exit 0\nINNER=1 git commit -q -m "fix the lamp"');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const { made, failed } = await commit(repo, { message: 'fix', seen: await seenIn(repo) });
  assert.equal(gitIn(repo, 'log', '--format=%s'), 'fix the lamp\ninit');
  assert.equal(made, null);
  assert.match(failed.why, /Nothing was committed/);
});

test('a session commits on top while a hook after the commit runs: this one is still found', needsGit, async (t) => {
  const repo = makeRepo(t);
  hook(repo, 'post-commit', '[ -z "$INNER" ] || exit 0\nINNER=1 git commit -q --allow-empty -m theirs\ntouch .git/started\n[ ! -f .git/hangs ] || sleep 60');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const quick = await commit(repo, { message: 'one', seen: await seenIn(repo) });
  assert.deepEqual([quick.made.id, quick.made.subject, quick.failed], [gitIn(repo, 'rev-parse', 'HEAD^'), 'one', undefined]);
  fs.rmSync(path.join(repo, '.git', 'started'));
  write(repo, '.git/hangs', '');
  write(repo, 'a.txt', 'AA\n');
  gitIn(repo, 'add', '-A');
  const running = commit(repo, { message: 'two', seen: await seenIn(repo) });
  await until(() => fs.existsSync(path.join(repo, '.git', 'started')));
  await stop(repo);
  const { made, failed } = await running;
  assert.deepEqual([made?.id, made?.differs], [gitIn(repo, 'rev-parse', 'HEAD^'), []]);
  assert.match(failed.why, /The commit is made, but a hook/);
});

test('what fails after the commit does not hide that it is made', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const seen = await seenIn(repo);
  const before = headOf(repo);
  const { changedFiles, runBounded } = git;
  // A hook has written more new files than can be listed, and the commit is too large to compare in time.
  t.mock.method(git, 'changedFiles', async (dir) => { if (dir === repo && headOf(repo) !== before) throw new Error('Too many files are changed to list them here.'); return changedFiles(dir); });
  t.mock.method(git, 'runBounded', async (args, root, ...rest) => { if (root === repo && args.includes('diff-tree')) throw new Error('git diff-tree timed out'); return runBounded(args, root, ...rest); });
  const { made, changes, failed } = await commit(repo, { message: 'one', seen });
  assert.deepEqual([made.id, made.subject, changes], [headOf(repo), 'one', null]);
  assert.match(failed.why, /The commit is made, but .*not compared/);
  t.mock.restoreAll();
  write(repo, 'a.txt', 'AA\n');
  gitIn(repo, 'add', '-A');
  const again = await seenIn(repo);
  t.mock.method(git, 'runBounded', async (args, root, ...rest) => { if (root === repo && args.includes('rev-list')) throw new Error('git rev-list timed out'); return runBounded(args, root, ...rest); });
  assert.equal((await commit(repo, { message: 'two', seen: again })).made.subject, 'two');
});

test('amend: the last commit with another message, only while no remote branch has it', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'commit', '-q', '-a', '-m', 'wrnog\n\nmore');
  const last = await lastCommit(repo);
  assert.deepEqual([last.id, last.subject, last.message, last.shared], [headOf(repo), 'wrnog', 'wrnog\n\nmore', false]);
  write(repo, 'b.txt', 'B\n');
  gitIn(repo, 'add', 'b.txt');
  const { made } = await commit(repo, { message: 'right', amend: last.id, seen: await seenIn(repo) });
  assert.deepEqual([made.subject, made.differs, filesOf(repo).join(), gitIn(repo, 'rev-list', '--count', 'HEAD')], ['right', [], 'a.txt,b.txt', '2']);
  const words = await commit(repo, { message: 'only words', amend: made.id, seen: [] });
  assert.equal(words.made.subject, 'only words');
  // Another commit than the one the message was written for.
  assert.equal((await commit(repo, { message: 'x', amend: made.id, seen: [] })).stale, true);
  gitIn(repo, 'update-ref', 'refs/remotes/origin/side', 'HEAD');
  assert.equal((await lastCommit(repo)).shared, true);
  await assert.rejects(commit(repo, { message: 'x', amend: headOf(repo), seen: [] }), /remote branch has the last commit/);
  assert.equal((await lastCommit(repo)).subject, 'only words');
});

test('a signature that cannot be made does not hang, and says that a terminal is needed', needsGit, async (t) => {
  const repo = makeRepo(t);
  // As gpg does without a terminal; it would wait if it had been told of one.
  write(repo, '.git/sign', '#!/bin/sh\n[ -z "$GPG_TTY" ] || sleep 60\necho "gpg: signing failed: Inappropriate ioctl for device" >&2\nexit 2\n');
  fs.chmodSync(path.join(repo, '.git', 'sign'), 0o755);
  configure(repo, { 'commit.gpgSign': 'true', 'gpg.format': 'openpgp', 'gpg.program': slash(path.join(repo, '.git', 'sign')) });
  process.env.GPG_TTY = '/dev/pts/0';
  t.after(() => { delete process.env.GPG_TTY; });
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const before = headOf(repo);
  const { made, failed } = await commit(repo, { message: 'm', seen: await seenIn(repo) });
  assert.equal(made, null);
  assert.match(failed.why, /a terminal is needed/);
  assert.match(failed.output, /signing failed/);
  assert.equal(headOf(repo), before);
});

const signsWithSsh = () => { const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout || '') || []; return major > 2 || (major === '2' && minor >= 34); };
test('an SSH key with a passphrase does not hang either', { skip: needsGit.skip || (!signsWithSsh() && 'this git signs with no SSH key: that came with 2.34') || (spawnSync('ssh-keygen', ['-?']).error && 'no ssh-keygen') }, async (t) => {
  const repo = makeRepo(t);
  const key = path.join(repo, '.git', 'key');
  assert.equal(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'secret words', '-f', key]).status, 0);
  configure(repo, { 'commit.gpgSign': 'true', 'gpg.format': 'ssh', 'user.signingKey': slash(key) });
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  assert.match((await commit(repo, { message: 'm', seen: await seenIn(repo) })).failed.why, /a terminal is needed/);
});

test('while another git has the index nothing is committed, and its lock stays', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', '-A');
  const seen = await seenIn(repo);
  const lock = path.join(repo, '.git', 'index.lock');
  fs.writeFileSync(lock, 'theirs');
  await assert.rejects(commit(repo, { message: 'm', seen }, { waitMs: 40, lookMs: 10 }), (err) => /Another Git command.*so nothing was committed/.test(err.message) && err.message.includes(lock));
  assert.equal(fs.readFileSync(lock, 'utf8'), 'theirs');
  fs.rmSync(lock);
  assert.ok((await commit(repo, { message: 'm', seen })).made, 'and the repository is free again');
});

test('a filter that only the repository names does not run; with a hook that could stage it is refused', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.nb': 'a\n', 'b.txt': 'b\n', '.gitattributes': '*.nb filter=own\n' });
  configure(repo, { 'filter.own.clean': `touch '${slash(path.join(repo, '.git', 'ran'))}'; cat` });
  write(repo, 'a.nb', 'A\n');
  write(repo, 'b.txt', 'B\n');
  await setStaged(repo, ['b.txt'], true);
  const seen = await seenIn(repo);
  hook(repo, 'pre-commit', 'git add -A');
  await assert.rejects(commit(repo, { message: 'm', seen }), /filter of its own \(own\).*hook \(pre-commit\)/);
  fs.rmSync(path.join(repo, '.git', 'hooks', 'pre-commit'));
  assert.ok((await commit(repo, { message: 'm', seen })).made);
  assert.deepEqual(filesOf(repo), ['b.txt']);
  assert.equal(fs.existsSync(path.join(repo, '.git', 'ran')), false);
});

test('in a worktree it is the commit of that worktree', needsGit, async (t) => {
  const repo = makeRepo(t);
  const tree = path.join(repo, '.git', 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', tree);
  write(tree, 'a.txt', 'A\n');
  gitIn(tree, 'add', '-A');
  const before = headOf(repo);
  const { made } = await commit(tree, { message: 'side', seen: await seenIn(tree) });
  assert.deepEqual([made.id, headOf(repo)], [headOf(tree), before]);
});

});

test('output becomes text: colors go, and of a line that is written over again the last stays', () => {
  assert.equal(asText('\x1b[1;31mred\x1b[0m\r\n10%\r50%\r100%\n\x1b]0;title\x07end\r\n'), 'red\n100%\nend');
  assert.equal(asText(undefined), '');
});

test('only a folder attached to the project, and both ends offer the calls', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', 'a.txt');
  projects.init({ db: { getProject: (id) => (id === 'p1' ? { id } : null), listProjectFolders: () => [{ path: repo }] }, log: {} });
  const request = { message: 'm', seen: await seenIn(repo) };
  await assert.rejects(projects.projectGitCommit('p2', repo, request), /This project is not there any more/);
  await assert.rejects(projects.projectGitCommit('p1', path.dirname(repo), request), /not attached/);
  await assert.rejects(projects.projectGitCommitStop('p1', path.dirname(repo)), /not attached/);
  await assert.rejects(projects.projectGitLastCommit('p1', path.dirname(repo)), /not attached/);
  await assert.rejects(projects.projectGitDiscard('p1', path.dirname(repo), []), /not attached/);
  await assert.rejects(projects.projectGitCommit('p1', repo), /needs a message/);
  assert.equal((await projects.projectGitCommit('p1', repo, request)).made.subject, 'm');
  assert.equal((await projects.projectGitLastCommit('p1', repo)).commit.subject, 'm');
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const [channel, name] of [['commit', 'Commit'], ['commit-stop', 'CommitStop'], ['last-commit', 'LastCommit'], ['discard', 'Discard']]) {
    assert.match(read('main.js'), new RegExp(`ipcMain\\.handle\\('project-git-${channel}', (?:folderTold\\.after\\()?guarded\\(\\(id, folderPath[^)]*\\) => projects\\.projectGit${name}\\(id, folderPath`));
    assert.match(read('preload.js'), new RegExp(`projectGit${name}: \\(id, folderPath[^)]*\\) => ipcRenderer\\.invoke\\('project-git-${channel}', id, folderPath`));
  }
});

test('the list on screen is from before the branch was changed: nothing is committed on the other one', needsGit, async (t) => {
  const repo = makeRepo(t);
  const { branch } = await git.snapshot(repo);
  write(repo, 'a.txt', 'one\n');
  gitIn(repo, 'add', 'a.txt');
  const seen = await seenIn(repo);
  gitIn(repo, 'checkout', '-q', '-b', 'other');
  const before = headOf(repo);
  assert.equal((await commit(repo, { message: 'm', seen, branch })).stale, true);
  assert.equal(headOf(repo), before);
  assert.ok((await commit(repo, { message: 'm', seen, branch: 'other' })).made);
  write(repo, 'a.txt', 'two\n');
  gitIn(repo, 'checkout', '-q', '--detach');
  gitIn(repo, 'add', 'a.txt');
  assert.ok((await commit(repo, { message: 'm', seen: await seenIn(repo), branch: '' })).made, 'on no branch');
});
