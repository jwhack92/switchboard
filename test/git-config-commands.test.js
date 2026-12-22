// A folder can arrive with a .git folder somebody else wrote: an archive, a
// copy, a shared drive. Its config, hooks and files can name programs. Looking
// at such a folder must not start them (git.js, projects.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const git = require('../git');
const projects = require('../projects');
const { cut } = require('../test-support/source-cut');

projects.init({ db: {}, log: { info() {}, warn() {}, error() {} } });

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

function gitIn(repo, ...args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`);
  return r.stdout.trim();
}

/**
 * A repository with one commit, and a.txt changed since without a new size, so
 * that git has to read it. `ran(name)` says whether the program that writes
 * the marker `name` was started; `command(name)` is that program.
 */
function makeRepo(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-config-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  gitIn(repo, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) {
    gitIn(repo, 'config', key, value);
  }
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.txt filter=z\n*.bin diff=t\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, 'b.bin'), 'one\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(repo, 'b.bin'), 'two\n');
  const marker = (name) => path.join(base, name).split(path.sep).join('/');
  return {
    base, repo, marker,
    command: (name, then) => `echo ran > '${marker(name)}'; ${then}`,
    ran: (name) => fs.existsSync(marker(name)),
  };
}

test('looking at a folder before it is attached starts nothing its config names', needsGit, async (t) => {
  const { repo, command, ran } = makeRepo(t);
  gitIn(repo, 'config', 'core.fsmonitor', command('fsmonitor', 'false'));
  gitIn(repo, 'config', 'filter.z.clean', command('filter', 'cat'));

  assert.deepEqual(await projects.folderGitBranch(repo), { git: true, branch: 'main' });
  gitIn(repo, 'update-ref', '--no-deref', 'HEAD', gitIn(repo, 'rev-parse', 'HEAD'));
  assert.deepEqual(await projects.folderGitBranch(repo), { git: true, branch: 'HEAD' });
  assert.equal(ran('fsmonitor'), false);
  assert.equal(ran('filter'), false);

  // The same repository does start them, so the two lines above say something.
  gitIn(repo, 'status', '--porcelain');
  assert.equal(ran('fsmonitor'), true);
  assert.equal(ran('filter'), true);
});

test('a folder that is no repository, or has no commit yet, answers as before', needsGit, async (t) => {
  const { base } = makeRepo(t);
  const empty = path.join(base, 'empty');
  fs.mkdirSync(empty);
  assert.deepEqual(await projects.folderGitBranch(empty), { git: false });
  assert.deepEqual(await projects.folderGitBranch(path.join(base, 'missing')), { git: false });
  gitIn(empty, 'init', '-q');
  assert.deepEqual(await projects.folderGitBranch(empty), { git: false });
});

test('the question for a picked folder goes through folderGitBranch', () => {
  const block = cut('main.js', "ipcMain.handle('get-folder-git-status'", "ipcMain.handle('list-env-files'");
  assert.match(block, /projects\.folderGitBranch\(/);
});

test('status, snapshot and fileDiff start no monitor, hook, filter, text converter or signature check', needsGit, async (t) => {
  const { repo, command, ran, marker } = makeRepo(t);
  gitIn(repo, 'config', 'core.fsmonitor', command('fsmonitor', 'false'));
  gitIn(repo, 'config', 'filter.z.clean', command('filter', 'cat'));
  gitIn(repo, 'config', 'filter.z.smudge', 'cat');
  gitIn(repo, 'config', 'filter.z.required', 'true');
  gitIn(repo, 'config', 'diff.t.textconv', command('textconv', 'cat'));
  gitIn(repo, 'config', 'diff.external', command('external', 'true'));
  const script = (file, name) => {
    fs.writeFileSync(file, `#!/bin/sh\necho ran > '${marker(name)}'\ncat > /dev/null\nexit 1\n`, { mode: 0o755 });
    return file.split(path.sep).join('/');
  };
  script(path.join(repo, '.git', 'hooks', 'post-index-change'), 'hook');
  // A commit that carries a signature, so that a log that checks them asks the program.
  const signed = gitIn(repo, 'cat-file', 'commit', 'HEAD').replace(/\n\n/, '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n') + '\n';
  const made = spawnSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: repo, input: signed, encoding: 'utf8' });
  gitIn(repo, 'update-ref', 'HEAD', made.stdout.trim());
  gitIn(repo, 'config', 'log.showSignature', 'true');
  gitIn(repo, 'config', 'gpg.program', script(path.join(repo, '..', 'gpg.sh'), 'gpg'));

  const status = await git.status(repo);
  assert.deepEqual({ branch: status.branch, dirty: status.dirty }, { branch: 'main', dirty: true });
  const snapshot = await git.snapshot(repo);
  assert.deepEqual(snapshot.changes.map(change => change.path).sort(), ['a.txt', 'b.bin']);
  assert.deepEqual(snapshot.commits.map(commit => commit.subject), ['init']);
  assert.deepEqual(snapshot.stats, { insertions: 2, deletions: 2 });
  assert.match((await git.fileDiff(repo, 'b.bin')).diff, /^-one\n\+two$/m);

  for (const name of ['fsmonitor', 'filter', 'textconv', 'external', 'hook', 'gpg']) assert.equal(ran(name), false, name);

  // The same repository starts each of them for a plain git.
  gitIn(repo, 'log', '--pretty=format:%s');
  spawnSync('git', ['diff', '--no-ext-diff', 'HEAD'], { cwd: repo });
  spawnSync('git', ['diff', 'HEAD'], { cwd: repo });
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(repo, '.gitattributes'), later, later);
  spawnSync('git', ['status'], { cwd: repo });
  for (const name of ['fsmonitor', 'filter', 'textconv', 'external', 'hook', 'gpg']) assert.equal(ran(name), true, `${name}, plain git`);
});

test('a worktree is still made and removed', needsGit, async (t) => {
  const { base, repo } = makeRepo(t);
  const target = path.join(base, 'tree');
  await git.worktreeAdd(repo, target, 'feature');
  assert.equal(fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'one\n');
  assert.equal((await git.status(target)).branch, 'feature');
  await git.worktreeRemove(repo, target);
  assert.equal(fs.existsSync(target), false);
});

test('a new worktree with a filter is clean from the start', needsGit, async (t) => {
  const { base, repo } = makeRepo(t);
  gitIn(repo, 'config', 'filter.z.clean', 'tr a-z A-Z');
  gitIn(repo, 'config', 'filter.z.smudge', 'tr A-Z a-z');
  for (const name of ['a', 'c', 'd']) fs.writeFileSync(path.join(repo, `${name}.txt`), 'one\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'filtered');
  // More than one: whether the clock moves on in between is chance.
  for (const name of ['first', 'second', 'third']) {
    const target = path.join(base, name);
    await git.worktreeAdd(repo, target, name);
    assert.equal(fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'one\n', 'the filter ran');
    assert.equal((await git.status(target)).dirty, false, name);
    const { changes, stats } = await git.snapshot(target);
    assert.deepEqual({ changes, stats }, { changes: [], stats: { insertions: 0, deletions: 0 } });
  }
});

test('looking leaves the repository as it is, so no lock is in the way of a session', needsGit, async (t) => {
  const { repo } = makeRepo(t);
  gitIn(repo, 'checkout', '-q', '--', '.');
  // The same text under another time: a plain "git status" writes the index anew.
  const past = new Date(Date.now() - 100_000);
  for (const name of ['a.txt', 'b.bin']) fs.utimesSync(path.join(repo, name), past, past);
  const all = () => fs.readdirSync(path.join(repo, '.git'), { recursive: true }).sort().map((name) => {
    const stat = fs.statSync(path.join(repo, '.git', name));
    return stat.isFile() ? `${name}:${stat.size}:${stat.mtimeMs}` : name;
  });
  const before = all();
  assert.equal((await git.status(repo)).dirty, false);
  assert.deepEqual((await git.snapshot(repo)).changes, []);
  assert.deepEqual(all(), before);
  gitIn(repo, 'status');
  assert.notDeepEqual(all(), before, 'the check itself sees a rewritten index');
});

test('the calls that only ask a question answer as before', needsGit, async (t) => {
  const { base, repo } = makeRepo(t);
  assert.match(await git.version(), /^git version /);
  assert.equal(await git.isGitRepo(repo), true);
  assert.equal(await git.isGitRepo(path.join(repo, '.git')), false);
  assert.equal(await git.isGitRepo(base), false);
  assert.equal(path.relative(repo, await git.repoRoot(repo)), '');
  await assert.rejects(git.repoRoot(base), /not a git repository/);
  assert.equal(await git.branchExists(repo, 'main'), true);
  assert.equal(await git.branchExists(repo, 'mai*'), false);
  assert.equal(path.relative(path.join(repo, '.git'), await git.gitCommonDir(repo)), '');
  await assert.rejects(git.status(base), /not a git repository/);
  assert.deepEqual(await git.snapshot(base), { git: false });
});

test('a list that is too long is an error that names the command, not a list cut short', needsGit, async (t) => {
  const { repo } = makeRepo(t);
  // Files the index knows and the disk does not have: 5 MB of names.
  const blob = gitIn(repo, 'rev-parse', 'HEAD:a.txt');
  const names = Array.from({ length: 20_000 }, (_, i) => `100644 ${blob}\t${'n'.repeat(240)}${i}\n`).join('');
  assert.equal(spawnSync('git', ['update-index', '--index-info'], { cwd: repo, input: names }).status, 0);
  await assert.rejects(git.status(repo), /^Error: git status produced more than \d+ bytes of output$/);
  await assert.rejects(git.snapshot(repo), /git status produced more than/);
});

test('a submodule\'s filters do not run either, also in one below another', needsGit, async (t) => {
  const { repo, command, ran } = makeRepo(t);
  gitIn(repo, 'checkout', '-q', '--', '.');
  // Repositories in the repository, which is all a submodule is to git.
  const inner = path.join(repo, 'lib');
  const below = path.join(inner, 'deep er');
  for (const [folder, name] of [[below, 'below'], [inner, 'inner']]) {
    fs.mkdirSync(folder, { recursive: true });
    gitIn(folder, 'init', '-q', '-b', 'main');
    for (const [key, value] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['core.autocrlf', 'false']]) gitIn(folder, 'config', key, value);
    fs.writeFileSync(path.join(folder, '.gitattributes'), `*.txt filter=${name}\n`);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'one\n');
    gitIn(folder, 'add', '-A');
    gitIn(folder, 'commit', '-q', '-m', 'init');
    gitIn(folder, 'config', `filter.${name}.clean`, command(name, 'cat'));
  }
  gitIn(repo, 'add', 'lib');
  gitIn(repo, 'commit', '-q', '-m', 'lib');
  // As long as before, so git has to look inside.
  fs.writeFileSync(path.join(below, 'a.txt'), 'two\n');

  for (const dir of [repo, path.join(inner, '..', 'lib')]) assert.equal((await git.status(dir)).dirty, true);
  const { changes, stats } = await git.snapshot(repo);
  assert.deepEqual(changes.map(change => [change.path, change.status]), [['lib', 'modified']], 'its open changes are still seen');
  assert.deepEqual(stats, { insertions: 0, deletions: 0 });
  assert.match((await git.fileDiff(repo, 'lib')).diff, /^\+Subproject commit [0-9a-f]{40}-dirty$/m);
  fs.writeFileSync(path.join(inner, 'a.txt'), 'two\n');
  assert.equal((await git.status(repo)).dirty, true);
  for (const name of ['inner', 'below']) assert.equal(ran(name), false, name);

  // What cannot be switched off is not looked into; the rest is still shown.
  gitIn(inner, 'config', 'filter.a=b.clean', command('odd', 'cat'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  assert.deepEqual((await git.snapshot(repo)).changes.map(change => change.path), ['a.txt']);
  await git.fileDiff(repo, 'a.txt');
  for (const name of ['inner', 'below', 'odd']) assert.equal(ran(name), false, name);

  gitIn(repo, 'status');
  for (const name of ['inner', 'below']) assert.equal(ran(name), true, `${name}, plain git`);
});
