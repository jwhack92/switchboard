// A folder can arrive with a .git folder somebody else wrote: an archive, a
// copy, a shared drive. Its config, hooks and files can name programs. Looking
// at such a folder must not start them (git.js, projects.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const projects = require('../projects');
const { cut } = require('../test-support/source-cut');
const { gitIn, gitWith, initRepo, configure, commitAll, repoWith } = require('../test-support/git-repo');

projects.init({ db: {}, log: { info() {}, warn() {}, error() {} } });

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

/**
 * A repository with one commit, and a.txt changed since without a new size, so
 * that git has to read it. `ran(name)` says whether the program that writes
 * the marker `name` was started; `command(name)` is that program.
 */
function makeRepo(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-config-')));
  // Of several commands at once the first to fail is told; another can be in the folder a moment longer.
  t.after(async () => {
    for (let left = 50; ; left--) {
      try { return fs.rmSync(base, { recursive: true, force: true }); } catch (err) { if (!left) throw err; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  });
  const repo = repoWith({ '.gitattributes': '*.txt filter=z\n*.bin diff=t\n', 'a.txt': 'one\n', 'b.bin': 'one\n' }, path.join(base, 'repo'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(repo, 'b.bin'), 'two\n');
  const marker = (name) => path.join(base, name).split(path.sep).join('/');
  return {
    base, repo, marker,
    command: (name, then) => `echo ran > '${marker(name)}'; ${then}`,
    ran: (name) => fs.existsSync(marker(name)),
  };
}

// Each test has a repository of its own, so some run at the same time. (The body is not indented: it is the rest of the file.)
test.describe('git-config-commands', { concurrency: 4 }, () => {

test('looking at a folder before it is attached starts nothing its config names', needsGit, async (t) => {
  const { repo, command, ran } = makeRepo(t);
  configure(repo, { 'core.fsmonitor': command('fsmonitor', 'false'), 'filter.z.clean': command('filter', 'cat') });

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
  configure(repo, {
    'core.fsmonitor': command('fsmonitor', 'false'),
    'filter.z.clean': command('filter', 'cat'), 'filter.z.smudge': 'cat', 'filter.z.required': 'true',
    'diff.t.textconv': command('textconv', 'cat'), 'diff.external': command('external', 'true'),
  });
  const script = (file, name) => {
    fs.writeFileSync(file, `#!/bin/sh\necho ran > '${marker(name)}'\ncat > /dev/null\nexit 1\n`, { mode: 0o755 });
    return file.split(path.sep).join('/');
  };
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  script(path.join(repo, '.git', 'hooks', 'post-index-change'), 'hook');
  // A commit that carries a signature, so that a log that checks them asks the program.
  const signed = gitIn(repo, 'cat-file', 'commit', 'HEAD').replace(/\n\n/, '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n') + '\n';
  gitIn(repo, 'update-ref', 'HEAD', gitWith(signed, repo, 'hash-object', '-t', 'commit', '-w', '--stdin'));
  configure(repo, { 'log.showSignature': 'true', 'gpg.program': script(path.join(repo, '..', 'gpg.sh'), 'gpg') });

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
  // More than one, begun at different parts of a second: whether the clock moves on in between is chance.
  await Promise.all([0, 300, 600].map(async (wait) => {
    await new Promise(resolve => setTimeout(resolve, wait));
    const { base, repo } = makeRepo(t);
    configure(repo, { 'filter.z.clean': 'tr a-z A-Z', 'filter.z.smudge': 'tr A-Z a-z' });
    for (const name of ['a', 'c', 'd']) fs.writeFileSync(path.join(repo, `${name}.txt`), 'one\n');
    commitAll(repo, 'filtered');
    const target = path.join(base, 'tree');
    await git.worktreeAdd(repo, target, 'tree');
    assert.equal(fs.readFileSync(path.join(target, 'a.txt'), 'utf8'), 'one\n', 'the filter ran');
    assert.equal((await git.status(target)).dirty, false, `after ${wait} ms`);
    const { changes, stats } = await git.snapshot(target);
    assert.deepEqual({ changes, stats }, { changes: [], stats: { insertions: 0, deletions: 0 } });
  }));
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
  gitWith(names, repo, 'update-index', '--index-info');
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
    initRepo(folder);
    fs.writeFileSync(path.join(folder, '.gitattributes'), `*.txt filter=${name}\n`);
    fs.writeFileSync(path.join(folder, 'a.txt'), 'one\n');
    commitAll(folder, 'init');
    configure(folder, { [`filter.${name}.clean`]: command(name, 'cat') });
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
  configure(inner, { 'filter.a=b.clean': command('odd', 'cat') });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  assert.deepEqual((await git.snapshot(repo)).changes.map(change => change.path), ['a.txt']);
  await git.fileDiff(repo, 'a.txt');
  for (const name of ['inner', 'below', 'odd']) assert.equal(ran(name), false, name);

  gitIn(repo, 'status');
  for (const name of ['inner', 'below']) assert.equal(ran(name), true, `${name}, plain git`);
});

});
