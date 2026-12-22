// Which repository's filters are read (git-filters.js, git.js): those of the
// config the command itself runs with, also where the files of a repository are
// not in the folder around its git folder. And names that are not UTF-8 text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const { base, service, users, makeRepo, slashes, ran, leaves, cleanUp } = require('../test-support/filter-repo');
const git = require('../git');
const { gitIn, configure, commitAll } = require('../test-support/git-repo');

test.after(cleanUp);
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };
const needsAnyName = { skip: needsGit.skip || (process.platform === 'darwin' && 'a file name is always UTF-8 there') };

// The folder "inner" is laid out as a git folder and names the folder above it as its files.
test('a folder that is itself the git folder of another repository is not read: its config is not the one of the files', needsGit, async () => {
  users([]);
  const source = makeRepo();
  const inner = path.join(source, 'inner');
  fs.cpSync(path.join(makeRepo(), '.git'), inner, { recursive: true });
  // git keeps no empty folder.
  for (const folder of ['objects', 'refs/heads', 'refs/tags']) fs.writeFileSync(path.join(inner, folder, '.keep'), '');
  configure(null, { 'core.worktree': '..', 'filter.z.clean': leaves('inner') }, path.join(inner, 'config'), fs.readFileSync(path.join(inner, 'config'), 'utf8'));
  gitIn(source, 'add', '-f', 'inner');
  gitIn(source, 'commit', '-q', '-m', 'inner');
  const copy = path.join(base, 'copy');
  gitIn(base, 'clone', '-q', source, copy);

  const folder = path.join(copy, 'inner');
  fs.writeFileSync(path.join(copy, 'a.nb'), 'code\nout 2\n');
  for (const dir of [folder, path.join(folder, 'refs')]) {
    const answers = [git.status(dir), git.snapshot(dir), git.fileDiff(dir, 'a.nb'), git.addToGitignore(dir, 'new.nb')];
    await Promise.all([...answers.map(asked => assert.rejects(asked, /another repository/)), service.log(dir)]);
  }
  assert.equal(ran('inner'), false);
  assert.deepEqual((await git.snapshot(copy)).changes.map(change => change.path), ['a.nb'], 'the repository around it');
  assert.equal(ran('inner'), false);
  gitIn(folder, 'status');
  assert.equal(ran('inner'), true, 'plain git');
});

test('a submodule whose files are said to be elsewhere is not looked into for open changes', needsGit, async () => {
  users([]);
  const repo = makeRepo();
  const lib = makeRepo(undefined, path.join(repo, 'lib'));
  commitAll(repo, 'sub');
  const other = makeRepo(undefined, path.join(repo, 'other'));
  gitIn(lib, 'update-index', '--add', '--cacheinfo', `160000,${gitIn(other, 'rev-parse', 'HEAD')},other`);
  configure(lib, { 'core.worktree': slashes(repo) });
  configure(other, { 'filter.z.clean': leaves('other') });
  fs.writeFileSync(path.join(other, 'a.nb'), 'code\nout 2\n');
  await git.snapshot(repo);
  await git.status(repo);
  assert.equal(ran('other'), false);
  gitIn(repo, 'status');
  assert.equal(ran('other'), true, 'plain git');
});

test('folders in linked worktrees and in submodules made by git are read as before', needsGit, async () => {
  users([]);
  const repo = makeRepo();
  gitIn(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', slashes(makeRepo()), 'lib');
  commitAll(repo, 'sub');
  const lib = path.join(repo, 'lib');
  const tree = path.join(base, 'linked');
  gitIn(repo, 'worktree', 'add', '-q', tree);
  assert.ok(fs.statSync(path.join(lib, '.git')).isFile());
  const paths = async (dir) => (await git.snapshot(dir)).changes.map(change => change.path);

  fs.writeFileSync(path.join(lib, 'a.nb'), 'changed\n');
  assert.deepEqual(await paths(repo), ['lib'], 'a change inside the submodule');
  for (const top of [repo, lib, tree]) {
    fs.writeFileSync(path.join(top, 'a.nb'), 'changed\n');
    const below = path.join(top, 'sub');
    fs.mkdirSync(below);
    assert.deepEqual(await paths(below), top === repo ? ['a.nb', 'lib'] : ['a.nb']);
    assert.equal((await git.status(below)).dirty, true);
  }
});

test('a filter whose name is not UTF-8 text cannot be switched off, so the files are not read', needsGit, async () => {
  users([]);
  const repo = makeRepo();
  const named = (before, after) => Buffer.concat([Buffer.from(before), Buffer.from([0xff, 0x41]), Buffer.from(after)]);
  fs.appendFileSync(path.join(repo, '.git', 'config'), named('[filter "', `"]\n\tclean = "${leaves('bytes')}"\n`));
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), named('*.nb filter=', '\n'));
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  const head = gitIn(repo, 'rev-parse', 'HEAD');
  const answers = [git.status(repo), git.snapshot(repo), git.fileDiff(repo, 'a.nb'), service.compare(repo, head, null)];
  await Promise.all(answers.map(asked => assert.rejects(asked, /cannot be switched off/)));
  assert.equal((await service.log(repo)).statusUnknown, true);
  assert.equal(ran('bytes'), false);
  gitIn(repo, 'status');
  assert.equal(ran('bytes'), true, 'plain git');
});

test('a submodule in a folder whose name is not UTF-8 text is not looked into for open changes', needsAnyName, async () => {
  users([]);
  const repo = makeRepo();
  const lib = makeRepo(undefined, path.join(repo, 'lib'));
  const entry = Buffer.concat([Buffer.from(`160000 ${gitIn(lib, 'rev-parse', 'HEAD')} 0\t`), Buffer.from([0xff, 0x41, 0])]);
  execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: repo, input: entry });
  gitIn(repo, 'commit', '-q', '-m', 'sub');
  // git itself makes the folder, under the name this system has for it.
  const before = fs.readdirSync(repo);
  gitIn(repo, 'reset', '-q', '--hard');
  const [name] = fs.readdirSync(repo, { encoding: 'buffer' }).filter(found => !before.includes(found.toString()));
  const folder = Buffer.concat([Buffer.from(repo + path.sep), name]);
  fs.rmdirSync(folder);
  configure(lib, { 'filter.z.clean': leaves('named') });
  fs.writeFileSync(path.join(lib, 'a.nb'), 'code\nout 2\n');
  fs.renameSync(lib, folder);
  await git.snapshot(repo);
  await git.status(repo);
  assert.equal(ran('named'), false);
  gitIn(repo, 'diff', '--shortstat', 'HEAD');
  assert.equal(ran('named'), true, 'plain git');
});
