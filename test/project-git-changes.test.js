const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const projects = require('../projects');
const { gitRaw: gitIn, configure, repoWith } = require('../test-support/git-repo');

// The Changes view of a project's Git tab: the diff of a renamed file, and "Add
// to .gitignore", against throwaway repositories. The page's part runs
// public/project-git-view.js in a vm context with a small fake page; how it
// looks is for the app to show.

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };
// Windows has no file names with these in them.
const needsAnyName = { skip: needsGit.skip || (process.platform === 'win32' && 'not a file name on Windows') };

function write(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}

const TEXT = Array.from({ length: 20 }, (_, i) => `line ${i + 1}\n`).join('');

/** A throwaway repository with the given files in one commit, removed when the test ends. */
function makeRepo(t, files = { 'old.txt': TEXT }) {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-gc-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return repoWith(files, repo);
}

/** The lines a diff adds and removes, without its headers. */
const changed = (diff) => diff.split('\n').filter(line => /^[+-](?!\+\+ |-- )/.test(line));
const untracked = (repo) => gitIn(repo, 'ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean);
const ignoreFile = (repo) => fs.readFileSync(path.join(repo, '.gitignore'), 'utf8');

// Each test has a repository of its own, so some run at the same time. (The body is not indented: it is the larger part of the file.)
test.describe('the repositories', { concurrency: 4 }, () => {

// --- The diff of a renamed file ---

test('a renamed file without edits shows the rename and no changed line', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'mv', 'old.txt', 'new.txt');
  const { diff, path: shown } = await git.fileDiff(repo, 'new.txt');
  assert.equal(shown, 'new.txt');
  assert.match(diff, /^rename from old\.txt$/m);
  assert.match(diff, /^rename to new\.txt$/m);
  assert.deepEqual(changed(diff), []);
});

test('a renamed file with edits shows only the edits, those in the index and later ones', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'mv', 'old.txt', 'new.txt');
  write(repo, 'new.txt', TEXT.replace('line 3\n', 'staged\n'));
  gitIn(repo, 'add', '-A');
  assert.deepEqual(changed((await git.fileDiff(repo, 'new.txt')).diff), ['-line 3', '+staged']);
  write(repo, 'new.txt', TEXT.replace('line 3\n', 'staged\n').replace('line 18\n', 'later\n'));
  const { diff } = await git.fileDiff(repo, 'new.txt');
  assert.match(diff, /^rename from old\.txt$/m);
  assert.deepEqual(changed(diff), ['-line 3', '+staged', '-line 18', '+later']);
});

test('a rename in the index stays one after a large rewrite in the working tree', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'mv', 'old.txt', 'new.txt');
  write(repo, 'new.txt', 'line 1\nline 2\nline 3\n' + 'something else\n'.repeat(20));
  const { diff } = await git.fileDiff(repo, 'new.txt');
  assert.match(diff, /^rename from old\.txt$/m);
  assert.ok(!changed(diff).includes('+line 1'), diff);
});

test('a rename git was only told of with "add -N" is shown as one', needsGit, async (t) => {
  const repo = makeRepo(t);
  fs.renameSync(path.join(repo, 'old.txt'), path.join(repo, 'new.txt'));
  gitIn(repo, 'add', '-N', 'new.txt');
  const { diff } = await git.fileDiff(repo, 'new.txt');
  assert.match(diff, /^rename from old\.txt$/m);
  assert.deepEqual(changed(diff), []);
});

test('renames with spaces, non-ASCII letters and pattern characters', needsGit, async (t) => {
  for (const [from, to] of [['a b/old name.txt', 'a b/new name.txt'], ['größe.txt', 'dir/Ελλάδα é.txt'], ['[o]ld.txt', '[n]ew.txt']]) {
    const repo = makeRepo(t, { [from]: TEXT, 'n.txt': 'n\n', 'new.txt': 'new\n' });
    fs.mkdirSync(path.dirname(path.join(repo, to)), { recursive: true });
    gitIn(repo, 'mv', from, to);
    write(repo, to, TEXT.replace('line 3\n', 'edited\n'));
    write(repo, 'new.txt', 'another file, which "[n]ew.txt" matches as a pattern\n');
    const { diff } = await git.fileDiff(repo, to);
    assert.ok(diff.includes(`rename from ${from}\nrename to ${to}\n`), diff);
    assert.deepEqual(changed(diff), ['-line 3', '+edited']);
  }
});

test('renames with a tab or a line break in the name', needsAnyName, async (t) => {
  const repo = makeRepo(t, { 'a\tb.txt': TEXT });
  gitIn(repo, 'mv', 'a\tb.txt', 'c\td\ne.txt');
  write(repo, 'c\td\ne.txt', TEXT.replace('line 3\n', 'edited\n'));
  const { diff } = await git.fileDiff(repo, 'c\td\ne.txt');
  assert.ok(diff.includes('rename from "a\\tb.txt"\nrename to "c\\td\\ne.txt"\n'), diff);
  assert.deepEqual(changed(diff), ['-line 3', '+edited']);
});

test('the other kinds of change keep their diff, also in an attached subfolder', needsGit, async (t) => {
  const repo = makeRepo(t, { 'old.txt': TEXT, 'gone.txt': 'gone\n', 'sub/in.txt': 'in\n' });
  write(repo, 'old.txt', TEXT.replace('line 3\n', 'edited\n'));
  fs.rmSync(path.join(repo, 'gone.txt'));
  write(repo, 'sub/in.txt', 'inside\n');
  write(repo, 'sub/new.txt', 'new\n');
  // git names a file from the top of the repository, wherever it is asked.
  for (const dir of [repo, path.join(repo, 'sub')]) {
    assert.deepEqual(changed((await git.fileDiff(dir, 'old.txt')).diff), ['-line 3', '+edited']);
    assert.deepEqual(changed((await git.fileDiff(dir, 'gone.txt')).diff), ['-gone']);
    assert.deepEqual(changed((await git.fileDiff(dir, 'sub/in.txt')).diff), ['-in', '+inside']);
    assert.deepEqual(changed((await git.fileDiff(dir, 'sub/new.txt')).diff), ['+new']);
  }
});

test('a rename in a repository without commits', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'update-ref', '-d', 'HEAD');
  assert.equal(changed((await git.fileDiff(repo, 'old.txt')).diff).length, 20);
  fs.renameSync(path.join(repo, 'old.txt'), path.join(repo, 'new.txt'));
  gitIn(repo, 'add', '-N', 'new.txt');
  assert.match((await git.fileDiff(repo, 'new.txt')).diff, /^rename from old\.txt$/m);
});

test('fileDiff refuses what git does not list and what is outside', needsGit, async (t) => {
  const repo = makeRepo(t, { 'old.txt': TEXT, '.gitignore': 'secret.txt\n' });
  write(repo, 'secret.txt', 'secret\n');
  for (const name of ['secret.txt', 'old.txt', '.git/config', 'nope.txt']) {
    await assert.rejects(git.fileDiff(repo, name), /no changes any more/, name);
  }
  for (const name of ['..', '../x', path.join(os.tmpdir(), 'x'), '', null, 5, ['old.txt'], 'a\0b']) {
    await assert.rejects(git.fileDiff(repo, name), /path/, String(name));
  }
});

test('fileDiff runs no program the repository\'s config names', needsGit, async (t) => {
  const repo = makeRepo(t, { 'old.txt': TEXT, '.gitattributes': '*.txt diff=own filter=own\n' });
  const ran = path.join(repo, '.git', 'ran');
  const program = `touch '${ran.replace(/\\/g, '/')}'; cat`;
  gitIn(repo, 'mv', 'old.txt', 'new.txt');
  write(repo, 'new.txt', TEXT.replace('line 3\n', 'edited\n'));
  configure(repo, { 'core.fsmonitor': program, 'diff.external': program, 'diff.own.textconv': program, 'diff.own.command': program, 'filter.own.clean': program, 'color.ui': 'always' });
  assert.deepEqual(changed((await git.fileDiff(repo, 'new.txt')).diff), ['-line 3', '+edited']);
  assert.equal(fs.existsSync(ran), false);
});

// --- Add to .gitignore ---

test('a file added to .gitignore leaves the list, and nothing else does', needsGit, async (t) => {
  const names = ['plain.log', 'a b/deep file.txt', 'größe Ελλάδα.txt', '#hash', '!bang', '[ab].txt', '-dash', '-'];
  if (process.platform !== 'win32') names.push('star*.txt', 'what?.txt', 'back\\slash', 'end\\', 'space ', 'two  ', 'tab\t', 'in\tside', '\\ ', ' ');
  // Each is what one of the names above would match as a pattern, or without its folder.
  const others = ['a.txt', 'sub/plain.log', 'starry.txt', 'whats.txt', 'hash', 'bang', 'space', 'two', 'tab', 'backslash', 'end', 'x/a b/deep file.txt'];
  const repo = makeRepo(t);
  for (const each of others) write(repo, each, 'x\n');
  for (const name of names) {
    fs.rmSync(path.join(repo, '.gitignore'), { force: true });
    write(repo, name, 'x\n');
    const before = untracked(repo);
    assert.ok(before.includes(name), name);
    assert.deepEqual(await git.addToGitignore(repo, name), { added: true });
    assert.deepEqual(untracked(repo).sort(), [...before.filter(each => each !== name), '.gitignore'].sort(), JSON.stringify(name));
    assert.equal(ignoreFile(repo).split('\n').length, 2, 'one line');
    if (!others.includes(name)) fs.rmSync(path.join(repo, name));
  }
});

test('the line endings and the end of .gitignore stay as they are', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'x.log', 'x\n');
  for (const [before, after] of [
    [null, '/x.log\n'],
    ['', '/x.log\n'],
    ['a\nb\n', 'a\nb\n/x.log\n'],
    ['a\r\nb\r\n', 'a\r\nb\r\n/x.log\r\n'],
    ['a\nb', 'a\nb\n/x.log'],
    ['a\r\nb', 'a\r\nb\r\n/x.log'],
    ['b', 'b\n/x.log'],
  ]) {
    if (before === null) fs.rmSync(path.join(repo, '.gitignore'), { force: true });
    else write(repo, '.gitignore', before);
    await git.addToGitignore(repo, 'x.log');
    assert.equal(ignoreFile(repo), after, JSON.stringify(before));
    assert.ok(!untracked(repo).includes('x.log'), JSON.stringify(before));
  }
});

test('a .gitignore that is not UTF-8 text is refused and stays as it is', needsGit, async (t) => {
  const utf16 = (text) => Buffer.from(text, 'utf16le');
  for (const [kind, before] of Object.entries({
    'UTF-16 with its mark': Buffer.concat([Buffer.from([0xff, 0xfe]), utf16('*.tmp\r\n')]),
    'UTF-16 without': utf16('*.tmp\r\n'),
    'an older 8-bit one': Buffer.from([0x67, 0xf6, 0xdf, 0x0a]),
  })) {
    const repo = makeRepo(t);
    write(repo, '.gitignore', before);
    write(repo, 'x.log', 'x\n');
    await assert.rejects(git.addToGitignore(repo, 'x.log'), /\.gitignore is not UTF-8 text/, kind);
    assert.deepEqual(fs.readFileSync(path.join(repo, '.gitignore')), before, kind);
  }
  // A byte order mark is no reason: git reads such a file.
  const repo = makeRepo(t);
  write(repo, '.gitignore', '\ufeffgröße\r\n');
  write(repo, 'x.log', 'x\n');
  assert.deepEqual(await git.addToGitignore(repo, 'x.log'), { added: true });
  assert.equal(ignoreFile(repo), '\ufeffgröße\r\n/x.log\r\n');
});

test('a .gitignore of the repository that is not on disk is not replaced by one line', needsGit, async (t) => {
  const repo = makeRepo(t, { 'old.txt': TEXT, '.gitignore': '*.tmp\n' });
  write(repo, 'x.log', 'x\n');
  fs.rmSync(path.join(repo, '.gitignore'));
  await assert.rejects(git.addToGitignore(repo, 'x.log'), /\.gitignore .*not on disk/);
  gitIn(repo, 'update-index', '--skip-worktree', '.gitignore'); // as a sparse checkout leaves it
  await assert.rejects(git.addToGitignore(repo, 'x.log'), /\.gitignore .*not on disk/);
  assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false);
  gitIn(repo, 'update-index', '--no-skip-worktree', '.gitignore');
  gitIn(repo, 'rm', '-q', '--cached', '.gitignore');
  assert.deepEqual(await git.addToGitignore(repo, 'x.log'), { added: true }, 'the user has taken it out of the repository');
});

test('a file that stays in the list is not called ignored: the rule that keeps it is named', needsGit, async (t) => {
  const repo = makeRepo(t, { 'sub/.gitignore': 'a\n!*.log\n' });
  write(repo, 'sub/x.log', 'x\n');
  await assert.rejects(git.addToGitignore(repo, 'sub/x.log'), {
    message: 'The line /sub/x.log is in .gitignore now, but the file is still listed because of the rule "!*.log" in sub/.gitignore, line 2',
  });
  assert.equal(ignoreFile(repo), '/sub/x.log\n');
  await assert.rejects(git.addToGitignore(repo, 'sub/x.log'), /^Error: \.gitignore already has the line \/sub\/x\.log, but the file is still listed because of the rule "!\*\.log" in sub\/\.gitignore, line 2/);
  assert.equal(ignoreFile(repo), '/sub/x.log\n');
  // A later rule in the same file, and a name that git would take for a pattern with a meaning.
  write(repo, '.gitignore', '/a\n![[]y].log\n');
  write(repo, '[y].log', 'x\n');
  assert.deepEqual(await git.addToGitignore(repo, '[y].log'), { added: true }, 'the new line is the last one');
  fs.appendFileSync(path.join(repo, '.gitignore'), '![[]y].log\n');
  await assert.rejects(git.addToGitignore(repo, '[y].log'), /already has the line .*because of the rule "!\[\[\]y\]\.log" in \.gitignore, line 4/);
});

test('a line is never added twice, not even by two clicks at once', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'x.log', 'x\n');
  write(repo, 'y.log', 'y\n');
  const answers = await Promise.all(['x.log', 'x.log', 'y.log', 'x.log'].map(name => git.addToGitignore(repo, name)));
  assert.deepEqual(answers.map(a => a.added), [true, false, true, false]);
  assert.equal(ignoreFile(repo), '/x.log\n/y.log\n');
  // The line is there and a later one undoes it: said, not added again.
  write(repo, '.gitignore', '/x.log\r\n!x.log\r\n');
  await assert.rejects(git.addToGitignore(repo, 'x.log'), /already has the line/);
  assert.equal(ignoreFile(repo), '/x.log\r\n!x.log\r\n');
});

test('from an attached subfolder the line goes to the top of the repository', needsGit, async (t) => {
  const repo = makeRepo(t, { 'sub/in.txt': 'in\n' });
  write(repo, 'sub/x.log', 'x\n');
  await git.addToGitignore(path.join(repo, 'sub'), 'sub/x.log');
  assert.equal(ignoreFile(repo), '/sub/x.log\n');
  assert.equal(fs.existsSync(path.join(repo, 'sub', '.gitignore')), false);
});

test('a repository inside the repository is one row, and can be ignored', needsGit, async (t) => {
  const repo = makeRepo(t);
  fs.mkdirSync(path.join(repo, 'nested'));
  gitIn(path.join(repo, 'nested'), 'init', '-q');
  const { changes } = await git.snapshot(repo);
  assert.deepEqual(changes.map(change => change.path), ['nested/']);
  await git.addToGitignore(repo, 'nested/');
  assert.deepEqual((await git.snapshot(repo)).changes.map(change => change.path), ['.gitignore']);
});

test('addToGitignore takes only a file git lists as untracked', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'old.txt', 'changed\n');
  write(repo, 'staged.txt', 'staged\n');
  gitIn(repo, 'add', 'staged.txt');
  write(repo, 'dir/x.log', 'x\n');
  for (const name of ['old.txt', 'staged.txt', 'nope', 'dir', 'dir/', 'dir/../dir/x.log', '*.log', '.git/config', path.join(repo, 'dir', 'x.log')]) {
    await assert.rejects(git.addToGitignore(repo, name), /not an untracked file/, name);
  }
  for (const name of ['..', '../x', path.join(os.tmpdir(), 'x'), '', null, 5, 'a\0b']) {
    await assert.rejects(git.addToGitignore(repo, name), /path/, String(name));
  }
  assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false);
});

test('a name with a line break has no line in .gitignore', needsAnyName, async (t) => {
  const repo = makeRepo(t);
  for (const name of ['a\n*', 'a\r']) {
    write(repo, name, 'x\n');
    await assert.rejects(git.addToGitignore(repo, name), /line break/);
  }
  assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false);
});

test('a .gitignore that is a link is not written through', needsAnyName, async (t) => {
  const repo = makeRepo(t);
  const target = path.join(repo, '.git', 'target');
  fs.writeFileSync(target, 'a\n');
  fs.symlinkSync(target, path.join(repo, '.gitignore'));
  write(repo, 'x.log', 'x\n');
  await assert.rejects(git.addToGitignore(repo, 'x.log'), /not a regular file/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'a\n');
});

});

// projects.js has one database for the whole process: these run one after the other.

test('only a folder attached to the project is written to', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'x.log', 'x\n');
  projects.init({ db: { getProject: (id) => (id === 'p1' ? { id } : null), listProjectFolders: () => [{ path: repo }] }, log: {} });
  await assert.rejects(projects.projectGitIgnore('p2', repo, 'x.log'), /This project is not there any more/);
  await assert.rejects(projects.projectGitIgnore('p1', path.dirname(repo), 'x.log'), /not attached/);
  assert.equal(fs.existsSync(path.join(repo, '.gitignore')), false);
  assert.deepEqual(await projects.projectGitIgnore('p1', repo, 'x.log'), { ok: true, added: true });
});

test('a folder that is not there is a problem, not "no repository"; one on a silent share starts no git', async (t) => {
  const gone = path.join(os.tmpdir(), 'switchboard-gone');
  let folder = gone;
  projects.init({ db: { getProject: (id) => ({ id }), listProjectFolders: () => [{ path: folder }] }, log: {} });
  const info = async () => (await projects.projectGitInfo('p1')).repositories[0];
  assert.deepEqual([(await info()).git, (await info()).problem], [false, `This folder no longer exists: ${gone}`]);

  folder = '\\\\server\\share\\work';
  t.mock.method(require('../folder-access'), 'mustAnswer', async () => { throw new Error('cannot be reached'); });
  const asked = t.mock.method(git, 'snapshot');
  assert.equal((await info()).problem, 'cannot be reached');
  assert.equal(asked.mock.callCount(), 0);
  await assert.rejects(projects.projectGitDiff('p1', folder, 'a.txt'), /cannot be reached/);
});

test('a folder "app." does not show the repository of "app" beside it', { skip: needsGit.skip || process.platform !== 'win32' }, async (t) => {
  const repo = makeRepo(t);
  const odd = repo + '.';
  fs.mkdirSync('\\\\?\\' + odd);
  t.after(() => fs.rmSync('\\\\?\\' + odd, { recursive: true, force: true }));
  projects.init({ db: { getProject: (id) => ({ id }), listProjectFolders: () => [{ path: odd }] }, log: {} });
  const [info] = (await projects.projectGitInfo('p1')).repositories;
  assert.equal(info.git, false);
  assert.match(info.problem, /ends with a dot or a space/);
  assert.deepEqual((await projects.folderGitStatus('p1')).byPath, { [odd]: { git: false } });
  const history = await require('../git-graph-service').createGitGraphService().log(odd);
  assert.match(history.problem, /ends with a dot or a space/);
});

test('an attached folder that is gone is told apart from one that is no repository', async (t) => {
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-plain-'));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  t.mock.method(git, 'isGitRepo', async () => false);
  const lost = path.join(plain, 'lost');
  projects.init({ db: { getProject: (id) => ({ id }), listProjectFolders: () => [{ path: plain }, { path: lost }] }, log: {} });
  assert.deepEqual((await projects.folderGitStatus('p1')).byPath, { [plain]: { git: false }, [lost]: { git: false, gone: true } });
});

test('a repository that cannot be read says so, and the others are still shown', needsGit, async (t) => {
  const good = makeRepo(t);
  const bad = makeRepo(t);
  fs.writeFileSync(path.join(bad, '.git', 'index'), 'not an index\n');
  projects.init({ db: { getProject: (id) => ({ id }), listProjectFolders: () => [{ path: bad, mode: 'worktree', sourcePath: good }, { path: good }] }, log: {} });
  const { ok, repositories } = await projects.projectGitInfo('p1');
  assert.equal(ok, true);
  const { error, ...rest } = repositories[0];
  assert.deepEqual(rest, { path: bad, mode: 'worktree', sourcePath: good, git: false });
  assert.match(error, /index/);
  assert.deepEqual([repositories[1].path, repositories[1].git, repositories[1].branch, repositories[1].error], [good, true, 'main', undefined]);
});

test('a repository that git refuses to open says why; a folder that is none does not', needsGit, async (t) => {
  const damaged = makeRepo(t);
  fs.appendFileSync(path.join(damaged, '.git', 'config'), '[broken\n');
  const unknown = makeRepo(t);
  gitIn(unknown, 'config', 'core.repositoryformatversion', '99');
  const plain = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-no-repo-')));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const folders = [damaged, unknown, plain, path.join(plain, 'gone')];
  projects.init({ db: { getProject: (id) => ({ id }), listProjectFolders: () => folders.map(folder => ({ path: folder })) }, log: {} });
  const { repositories } = await projects.projectGitInfo('p1');
  assert.deepEqual(repositories.map(repo => repo.git), [false, false, false, false]);
  assert.match(String(repositories[0].error), /bad config/);
  assert.match(String(repositories[1].error), /version/);
  assert.deepEqual(repositories.slice(2).map(repo => repo.error), [undefined, undefined]);
  assert.ok(!repositories[2].problem);
  assert.match(repositories[3].problem, /no longer exists/);
  assert.equal(await git.isGitRepo(damaged), false);
});

test('main.js and preload.js offer the call', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.match(read('main.js'), /ipcMain\.handle\('project-git-ignore', folderTold\.after\(guarded\(\(id, folderPath, filePath\) => projects\.projectGitIgnore\(id, folderPath, filePath\)\)\)\)/);
  assert.match(read('preload.js'), /projectGitIgnore: \(id, folderPath, filePath\) => ipcRenderer\.invoke\('project-git-ignore', id, folderPath, filePath\)/);
});

// --- The page ---

/** The Changes view with these files in it. `ignore` answers the click. */
function page(changes, ignore) {
  const calls = [];
  class El {
    constructor(tag) { Object.assign(this, { tag, className: '', textContent: '', innerHTML: '', dataset: {}, children: [], isConnected: true }); }
    setAttribute() {}
    addEventListener() {}
    get classList() { return { toggle() {} }; }
    appendChild(el) { this.children.push(el); return el; }
    append(...els) { this.children.push(...els.filter((el) => typeof el !== 'string')); }
    replaceChildren(...els) { this.children = els; }
    querySelector(selector) { return (this.found ||= {})[selector] ||= new El('div'); }
    querySelectorAll() { return []; }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
  }
  const body = new El('div');
  const ctx = {
    document: { createElement: (tag) => new El(tag), getElementById: (id) => (id === 'git-workspace-view' ? ctx.live : null) },
    live: body,
    rememberFocus: () => () => {}, // public/press-keys.js, tested in press-keys.test.js
    escapeHtml: String, formatDate: String, pathBasename: String, PICONS: { branch: () => '' },
    gitMarksSet: 0, attachGitFile() {}, mountGitChanges() {}, gitCommit: { place() {} }, // git-commit.js, git-changes-view.js, git-file-viewer.js
    selectedProject: () => ({ id: 'p1' }), projectTab: () => 'git',
    alertDialog: async (text) => { calls.push(['alert', text]); },
    api: {
      getProjectGitDiff: async () => ({ ok: true, diff: '' }),
      getProjectGitInfo: async (id) => { calls.push(['info', id]); return { ok: true, repositories: [] }; },
      projectGitIgnore: async (...args) => { calls.push(['ignore', ...args]); return ignore(); },
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['plain-words.js', 'project-git-view.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), ctx);
  const repo = { path: '/work/repo', git: true, changes };
  Object.assign(ctx.gitTabState('p1'), { selectedRepo: repo.path });
  const ignoreIt = () => ctx.addGitIgnore({ id: 'p1' }, repo, changes[0]); // "Add to .gitignore" in the menu of the file
  return { ctx, calls, ignoreIt, body, El };
}

test('the page shows the message of the one that cannot be read, and opens with one that can', () => {
  const { ctx, body } = page([], () => ({}));
  const repositories = [
    { path: '/work/bad', git: false, error: 'fatal: index file corrupt' },
    { path: '/work/plain', git: false },
    { path: '/work/good', git: true, changes: [], commits: [], stats: {}, ahead: null, behind: null, branch: 'main' },
  ];
  const shell = body.querySelector('.git-tab-shell');
  const paint = (selectedRepo) => {
    shell.children = [];
    ctx.paintGitRepository({ id: 'p1' }, { repositories, selectedRepo }, body);
    return body.innerHTML + shell.all().map((el) => el.textContent).join(' | ');
  };
  assert.match(paint(null), /Nothing has changed since the last commit/);
  assert.match(paint('/work/bad'), /Git cannot read this folder[^]*Git says: index file corrupt[^]*Details/);
  assert.match(paint('/work/plain'), /not a Git repository[^]*Open a terminal here/);
  repositories[1].missing = 'no-git';
  assert.match(paint('/work/plain'), /Git was not found on this computer[^]*Get Git/);
  repositories[1].missing = 'no-folder';
  assert.match(paint('/work/plain'), /does not exist any more[^]*\/work\/plain/);
});

test('the page says in one line which filter was left off', () => {
  const { ctx, body } = page([], () => ({}));
  ctx.escapeHtml = (text) => String(text).replace(/</g, '&lt;');
  const paint = (filtersOff) => {
    body.found = {}; // each time a new page
    ctx.paintGitRepository({ id: 'p1' }, { repositories: [{ path: '/r', git: true, changes: [], commits: [], stats: {}, ahead: null, behind: null, branch: 'main', filtersOff }] }, body);
    return (/<div class="git-alert">(.*)<\/div>/.exec(body.innerHTML) || [])[1];
  };
  assert.equal(paint(['lfs']), "This repository has its own filter (lfs), which is not run here: a file may show changes that are only the filter's.");
  assert.match(paint(['a', '<b>']), /own filters \(a, &lt;b>\), which are not run here/);
  assert.match(paint(['a', 'b', 'c', 'd']), /\(a, b, c, …\)/);
  assert.match(paint(['x'.repeat(500)]), /\(x{40}…\)/);
  assert.deepEqual([paint([]), paint(undefined)], [undefined, undefined]);
});

const change = (name, status) => ({ path: name, oldPath: null, status, indexStatus: ' ', worktreeStatus: 'M' });

test('a row and the line of the branch say only what is not so of most', () => {
  const { ctx } = page([], () => ({}));
  const said = (indexStatus, worktreeStatus, status = 'modified') => ctx.gitChangeSaid({ status, indexStatus, worktreeStatus });
  assert.deepEqual([said(' ', 'M'), said('?', '?', 'untracked'), said('M', ' '), said('M', 'M'), said('U', 'U', 'conflicted')], ['', '', 'Staged', 'Staged + unstaged', 'Conflicted']);
  const sync = (ahead, behind) => ctx.gitSyncText({ ahead, behind });
  assert.deepEqual([sync(null, null), sync(0, 0), sync(1, 0), sync(2, 3)], ['', '', '1 commit not pushed', '2 commits not pushed · 3 commits behind its remote branch']);
  const html = (changes) => ctx.gitOverviewHtml({ path: '/r', stats: {}, commits: [{ subject: 'Paint it', shortHash: 'abc', author: 'A', date: '2026-01-01' }], changes, branch: 'main', ahead: 0, behind: 0 });
  assert.match(html([]), /Last commit: .*Paint it/);
  assert.doesNotMatch(html([change('m.txt', 'modified')]), /Paint it/, 'with changes they are what one looks for');
});

test('a file is added to .gitignore by main, and the list is read again', async () => {
  const { calls, ignoreIt } = page([change('x.log', 'untracked')], () => ({ ok: true, added: true }));
  await ignoreIt();
  assert.deepEqual(calls, [['ignore', 'p1', '/work/repo', 'x.log'], ['info', 'p1']]);
});

test('a refusal is shown in the page, and the list is read again', async () => {
  for (const ignore of [() => ({ error: 'no' }), () => { throw new Error('no'); }]) {
    const { calls, ignoreIt } = page([change('x.log', 'untracked')], ignore);
    await ignoreIt();
    assert.deepEqual(calls.slice(1), [['alert', 'no'], ['info', 'p1']]);
  }
});

test('the page may be built again, or gone, before main answers', async () => {
  const again = page([change('x.log', 'untracked')], () => { again.body.isConnected = false; again.ctx.live = new again.El('div'); return { ok: true }; });
  await again.ignoreIt();
  assert.deepEqual(again.calls.at(-1), ['info', 'p1'], 'the list now on the page is read again');
  const left = page([change('x.log', 'untracked')], () => { left.ctx.selectedProject = () => ({ id: 'p2' }); return { ok: true }; });
  await left.ignoreIt();
  assert.equal(left.calls.at(-1)[0], 'ignore', 'another project\'s page is left alone');
});

test('what came with an answer is drawn, and nothing is read again but while an older question is open', async () => {
  const { ctx, calls } = page([change('m.txt', 'modified')], () => ({}));
  const state = ctx.gitTabState('p1');
  const other = { path: '/work/other', git: false };
  const repo = () => ({ path: '/work/repo', mode: 'in-place', git: true, head: '1', branch: 'main', ahead: 0, behind: 0, stats: {}, commits: [], changes: [change('m.txt', 'modified')] });
  const now = { git: true, head: '2', branch: 'main', ahead: 1, behind: 0, stats: {}, commits: [], reviewed: [] };
  const drawn = [];
  ctx.gitCommit.place = (host, project, { head, changes }) => drawn.push([head, changes.length]);
  Object.assign(state, { repositories: [other, repo()], request: 4 });
  ctx.showGitChanges({ id: 'p1' }, '/work/repo', [], now);
  assert.deepEqual([calls, drawn], [[], [['2', 0]]]);
  assert.deepEqual([state.repositories[0], state.repositories[1].mode, state.repositories[1].ahead], [other, 'in-place', 1]);
  // Without the rest of it, as when nothing was done.
  ctx.showGitChanges({ id: 'p1' }, '/work/repo', []);
  assert.deepEqual([calls, state.reading], [[['info', 'p1']], true]);
  // Its answer is of before this, so there is one more question, and only that one counts.
  ctx.showGitChanges({ id: 'p1' }, '/work/repo', [], now);
  assert.equal(calls.length, 2);
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.reading, false);
  // Another project is on screen by now: known, and not drawn.
  Object.assign(state, { repositories: [repo()] });
  drawn.length = 0;
  ctx.selectedProject = () => ({ id: 'p2' });
  ctx.showGitChanges({ id: 'p1' }, '/work/repo', [], now);
  assert.deepEqual([drawn, state.repositories[0].head, calls.length], [[], '2', 2]);
});

test('a refresh hands the new list to the diffs on screen, and leaves them and the place where they are', async () => {
  const files = [change('m.txt', 'modified')];
  const { ctx, body, El } = page(files, () => ({}));
  const info = () => ({ path: '/work/repo', git: true, branch: 'main', ahead: null, behind: null, stats: {}, commits: [], changes: files.map((f) => ({ ...f })) });
  ctx.api.getProjectGitInfo = async () => ({ ok: true, repositories: [info()] });
  const mounted = [];
  ctx.mountGitChanges = (project, repo, host) => mounted.push([repo.changes.length, host]);
  body.classList.toggle = () => {};
  body.querySelector = (selector) => (selector === '#git-changes' && !body.innerHTML.includes('id="git-changes"') ? null : (body.found ||= {})[selector] ||= new El('div'));
  const refresh = async () => { ctx.renderProjectGitTab({ id: 'p1' }, body); for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
  await refresh();
  const host = mounted[0][1];
  const html = body.innerHTML;
  body.innerHTML = html + '<!-- the same page -->';
  files.push(change('n.txt', 'modified'));
  body.scrollTop = 700;
  await refresh();
  assert.ok(body.innerHTML.endsWith('<!-- the same page -->'), 'it was not built again');
  assert.deepEqual([mounted.at(-1)[0], mounted.at(-1)[1] === host, body.scrollTop], [2, true, 700]);
});
