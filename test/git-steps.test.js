// How many gits each thing the Git tab does starts (scripts/bench/git-steps.js counts
// them in the real app), and that what is kept of a folder is not believed for too long.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/git-here'); // the gits are started on this thread, where they can be counted
require('../test-support/patient-git');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // for the last words of a git that has ended
const starter = require('../git-off-main');
const started = [];
const { runGit } = starter;
starter.runGit = (file, args, options, ...rest) => { started.push({ args, cwd: options.cwd }); return runGit(file, args, options, ...rest); };

const git = require('../git');
const { setStaged } = require('../git-stage');
const { commit, lastCommit } = require('../git-commit');
const { discard } = require('../git-discard');
const { createGitGraphService } = require('../git-graph-service');
const { createGitWorktrees } = require('../git-worktrees');
const { gitIn, commitAll, configure, repoWith, initRepo } = require('../test-support/git-repo');
const { readTrace, inARow, shortArgs } = require('../scripts/bench/git-steps');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

function folder(t) {
  const made = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-steps-')));
  // Not rmSync: a git that was asked beside the one that failed ends only while this process is not held up.
  t.after(() => fs.promises.rm(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return made;
}
const write = (repo, name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
/** Its config is a minute old, and nothing of it was made this moment: that is not relied on (git-place.js). */
function makeRepo(t, files = { 'a.txt': 'a\n', 'b.txt': 'b\n' }) {
  const repo = repoWith(files, folder(t));
  const then = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(repo, '.git', 'config'), then, then);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // twice what the clock of the files can be behind
  return repo;
}

const VERBS = ['rev-parse', 'config', 'ls-files', 'status', 'log', 'diff', 'commit', 'update-index', 'checkout-index', 'diff-index', 'diff-tree', 'rev-list', 'worktree', 'for-each-ref', 'symbolic-ref', 'check-attr', 'cat-file', 'ls-tree'];
/** The gits that act() starts, by their command: "config, status". */
async function gitsOf(act) {
  started.length = 0;
  const answer = await act();
  return { answer, gits: started.map(({ args }) => args.find((arg) => VERBS.includes(arg)) || args.at(-1)).sort().join(', ') };
}

test('a look at the changes: three gits, and one more after somebody wrote the index', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  assert.equal((await git.snapshot(repo)).changes.length, 1);
  assert.equal((await gitsOf(() => git.snapshot(repo))).gits, 'diff, log, status');
  gitIn(repo, 'add', 'a.txt');
  const { answer, gits } = await gitsOf(() => git.snapshot(repo));
  assert.deepEqual([gits, answer.changes[0].code], ['diff, log, ls-files, status', 'M ']);
  assert.equal((await gitsOf(() => git.status(repo))).gits, 'status');
});

test('the diff of a file from the list: one git, and the whole way again when anything is another', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  write(repo, 'new.txt', 'new\n');
  await git.snapshot(repo);
  // The config is read once more when it was written only just before: on a busy Windows computer that is any time here.
  const read = async (name = 'a.txt') => { const { answer, gits } = await gitsOf(() => git.fileDiff(repo, name)); return [process.platform === 'win32' ? gits.replace('config, ', '') : gits, answer.diff.split('\n').filter((line) => /^[+-]\w/.test(line)).join()]; };
  // On Windows a virus scanner writes a note on a new file: then it is asked for once more after the next look.
  const readAtRest = async (name) => {
    for (let tries = 5; ; tries--) {
      const answer = await read(name);
      if (answer[0] === 'diff' || tries <= 1 || process.platform !== 'win32') return answer;
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await git.snapshot(repo);
    }
  };
  assert.deepEqual(await readAtRest('a.txt'), ['diff', '-a,+A']);
  assert.deepEqual(await readAtRest('new.txt'), ['diff', '+new']);
  write(repo, 'a.txt', 'AA\n');
  assert.deepEqual(await read(), ['diff, status', '-a,+AA']);
  gitIn(repo, 'add', 'a.txt');
  assert.deepEqual(await read(), ['diff, ls-files, status', '-a,+AA']);
  await git.snapshot(repo);
  gitIn(repo, 'commit', '-q', '-m', 'A');
  await assert.rejects(git.fileDiff(repo, 'a.txt'), /no changes any more/);
  await git.snapshot(repo);
  fs.rmSync(path.join(repo, 'new.txt'));
  await assert.rejects(git.fileDiff(repo, 'new.txt'), /no changes any more/);
  await assert.rejects(git.fileDiff(repo, '../x'), /outside the repository/);
});

test('a filter that comes into the config a moment after a look does not run', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=z\n' });
  const ran = path.join(repo, '.git', 'ran');
  const command = `touch '${ran.split(path.sep).join('/')}'; cat`;
  write(repo, 'a.txt', 'A\n');
  await git.snapshot(repo);
  configure(repo, { 'filter.z.clean': command });
  assert.match((await git.fileDiff(repo, 'a.txt')).diff, /^\+A$/m);
  assert.deepEqual((await git.snapshot(repo)).filtersOff, ['z']);
  // A config that includes another file can change without being written.
  const more = makeRepo(t, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=z\n', 'more.inc': '' });
  configure(more, { 'include.path': '../more.inc' });
  write(more, 'a.txt', 'A\n');
  await git.snapshot(more);
  write(more, 'more.inc', `[filter "z"]\n\tclean = "${command}"\n`);
  await git.fileDiff(more, 'a.txt');
  await git.snapshot(more);
  assert.equal(fs.existsSync(ran), false);
});

/** The files of the list, as the page hands them to main. */
const seenIn = async (repo, ...names) => (await git.snapshot(repo)).changes.filter(({ path: name }) => names.includes(name));

test('stage, unstage, commit, amend, discard: with all that the page shows afterwards', needsGit, async (t) => {
  const repo = makeRepo(t);
  for (const name of ['a.txt', 'b.txt']) write(repo, name, 'other\n');
  const same = async ({ state }) => assert.deepEqual(state, await git.snapshot(repo));
  const step = async (act, wanted) => { const { answer, gits } = await gitsOf(act); assert.equal(gits, wanted); await same(answer); return answer; };

  let seen = await seenIn(repo, 'a.txt', 'b.txt');
  await step(() => setStaged(repo, seen, true), 'config, diff, log, ls-files, status, status, update-index');
  seen = await seenIn(repo, 'b.txt');
  await step(() => setStaged(repo, seen, false), 'config, diff, diff-index, log, ls-files, status, status, update-index');
  seen = await seenIn(repo, 'a.txt');
  const { made, last } = await step(() => commit(repo, { message: 'one\n\nmore', seen }), 'commit, config, diff, diff-tree, log, log, ls-files, rev-list, status, status');
  assert.deepEqual([made.subject, made.differs, made.short], ['one', [], gitIn(repo, 'rev-parse', '--short', 'HEAD')]);
  const { answer, gits } = await gitsOf(() => lastCommit(repo));
  assert.deepEqual([gits, last], ['log, rev-list', answer]);
  assert.deepEqual([answer.message, answer.shared], ['one\n\nmore', false]);
  const amended = await step(() => commit(repo, { message: 'two', amend: made.id, seen: [] }), 'commit, config, diff, diff-tree, log, log, log, rev-list, rev-list, rev-parse, status, status');
  assert.deepEqual([amended.made.subject, amended.made.differs, gitIn(repo, 'rev-list', '--count', 'HEAD')], ['two', [], '2']);

  seen = await seenIn(repo, 'b.txt');
  const binned = [];
  await step(() => discard(repo, seen, { trash: async (file) => { binned.push(fs.readFileSync(file, 'utf8')); } }), 'checkout-index, config, diff, log, ls-files, status, status');
  assert.deepEqual([binned, fs.readFileSync(path.join(repo, 'b.txt'), 'utf8')], [['other\n'], 'b\n']);
});

test('a session commits on top at once: this commit is found and compared, and not called the last one', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, '.git/hooks/post-commit', '#!/bin/sh\n[ -z "$INNER" ] || exit 0\necho x > theirs\ngit add theirs\nINNER=1 git commit -q -m theirs\n');
  fs.chmodSync(path.join(repo, '.git', 'hooks', 'post-commit'), 0o755);
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', 'a.txt');
  const { made, last, state, failed } = await commit(repo, { message: 'one', seen: await seenIn(repo, 'a.txt') });
  assert.deepEqual([made.id, made.differs, last, failed], [gitIn(repo, 'rev-parse', 'HEAD^'), [], null, undefined]);
  assert.equal(state.commits[0].subject, 'theirs');
});

test('an empty commit of a session between the look and the commit is noticed, though it leaves the index as it is', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'now the index is complete');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', 'a.txt');
  gitIn(repo, 'write-tree');
  const seen = await seenIn(repo, 'a.txt');
  const { changedFiles } = git;
  let theirs = '';
  t.mock.method(git, 'changedFiles', async (...args) => {
    const looked = await changedFiles(...args);
    if (!theirs) theirs = gitIn(repo, 'commit-tree', '-p', 'HEAD', '-m', 'theirs', 'HEAD^{tree}');
    else return looked;
    gitIn(repo, 'update-ref', '-m', 'theirs', 'HEAD', theirs);
    return looked;
  });
  const { made } = await commit(repo, { message: 'one', seen });
  assert.deepEqual([made.id, gitIn(repo, 'rev-parse', 'HEAD^')], [gitIn(repo, 'rev-parse', 'HEAD'), theirs]);
});

test('the last commit is shared once a remote branch has it, and there is none before the first', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal((await lastCommit(repo)).shared, true);
  assert.equal(await lastCommit(initRepo(folder(t))), null);
  const { runBounded } = git;
  t.mock.method(git, 'runBounded', async (args, ...rest) => { if (args.includes('rev-list')) throw new Error('git rev-list timed out'); return runBounded(args, ...rest); });
  await assert.rejects(lastCommit(repo), /timed out/, 'the page asks again');
});

test('what a hook puts into the first commit, and into a later one, is said', needsGit, async (t) => {
  const repo = initRepo(folder(t));
  write(repo, '.git/hooks/pre-commit', '#!/bin/sh\nn=$(ls | wc -l)\necho x > "hook $n"\ngit add "hook $n"\n');
  fs.chmodSync(path.join(repo, '.git', 'hooks', 'pre-commit'), 0o755);
  for (const name of ['a.txt', 'c.txt']) {
    write(repo, name, 'a\n');
    await setStaged(repo, [name], true);
    const { made } = await commit(repo, { message: name, seen: await seenIn(repo, name) });
    assert.match(made.differs.join(), /^hook \d$/);
  }
});

test('a file that is staged as a submodule: its config is found by the look after it', needsGit, async (t) => {
  const repo = makeRepo(t);
  const sub = repoWith({ 'x.txt': 'x\n', '.gitattributes': '*.txt filter=z\n' }, path.join(repo, 'sub'));
  gitIn(repo, '-c', 'advice.addEmbeddedRepo=false', 'add', 'sub');
  commitAll(repo, 'sub');
  gitIn(repo, 'rm', '-q', '--cached', 'sub');
  write(sub, 'x.txt', 'X\n');
  const ran = path.join(repo, '.git', 'ran');
  configure(sub, { 'filter.z.clean': `touch '${ran.split(path.sep).join('/')}'; cat` });
  const [staged] = (await git.snapshot(repo)).changes.filter(({ code }) => code === 'D ');
  const { left, state } = await setStaged(repo, [staged], false);
  assert.deepEqual([left, state.changes.map(({ code }) => code), fs.existsSync(ran)], [[], [' M'], false]);
});

test('branch, last commit and upstream come from the same look', needsGit, async (t) => {
  const repo = makeRepo(t);
  const said = async () => { const { branch, detached, head, ahead, behind } = await git.snapshot(repo); return [branch, detached, head, ahead, behind]; };
  const short = () => gitIn(repo, 'rev-parse', '--short', 'HEAD');
  assert.deepEqual(await said(), ['main', false, short(), null, null]);
  gitIn(repo, 'branch', 'up');
  gitIn(repo, 'branch', '-q', '--set-upstream-to=up');
  configure(repo, { 'status.aheadBehind': 'false', 'core.abbrev': '12' });
  write(repo, 'a.txt', 'A\n');
  commitAll(repo, 'more');
  assert.deepEqual(await said(), ['main', false, short(), 1, 0]);
  assert.equal(short().length, 12);
  assert.deepEqual(await git.status(repo), { branch: 'main', dirty: false, ahead: 1, behind: 0 });
  gitIn(repo, 'branch', '-D', 'up'); // its name is still in the config
  assert.deepEqual(await said(), ['main', false, short(), null, null]);
  gitIn(repo, 'checkout', '-q', '--detach');
  gitIn(repo, 'pack-refs', '--all');
  assert.deepEqual(await said(), ['', true, short(), null, null]);
  assert.equal((await git.status(repo)).branch, 'HEAD');
});

test('before the first commit: as ever, no branch and no number', needsGit, async (t) => {
  const repo = initRepo(folder(t));
  write(repo, 'a.txt', 'a\n');
  const { branch, head, detached, changes, commits, stats } = await git.snapshot(repo);
  assert.deepEqual([branch, head, detached, changes.length, commits, stats], ['', '', false, 1, [], { insertions: 1, deletions: 0 }]);
  await assert.rejects(git.status(repo), /no commit yet/);
});

test('what is kept of a folder goes when its repository is another one, or gone', needsGit, async (t) => {
  const outer = makeRepo(t, { 'in/a.txt': 'a\n' });
  const inner = path.join(outer, 'in');
  const root = async () => (await git.snapshot(inner)).root;
  assert.equal(await root(), outer);
  assert.doesNotMatch((await gitsOf(root)).gits, /rev-parse/, 'a folder of the repository is kept too');
  initRepo(inner);
  assert.equal(await root(), inner, 'a repository of its own now');
  fs.rmSync(path.join(inner, '.git'), { recursive: true });
  assert.equal(await root(), outer);

  await git.snapshot(outer);
  fs.rmSync(path.join(outer, '.git'), { recursive: true });
  assert.deepEqual(await git.snapshot(outer), { git: false });
  initRepo(outer);
  assert.deepEqual((await git.snapshot(outer)).commits, []);
  fs.rmSync(path.join(outer, '.git', 'HEAD'));
  assert.deepEqual(await git.snapshot(outer), { git: false }, 'the folder is there, and no repository any more');
});

test('a config that names another folder for the files is seen', needsGit, async (t) => {
  const [repo, other] = [makeRepo(t), folder(t)];
  assert.equal((await git.snapshot(repo)).root, repo);
  configure(repo, { 'core.worktree': other });
  await assert.rejects(git.fileDiff(repo, 'a.txt'));
  configure(repo, { 'core.worktree': repo });
  write(repo, 'a.txt', 'A\n');
  assert.equal((await git.snapshot(repo)).changes.length, 1);
  configure(repo, { 'core.bare': 'true' }, path.join(repo, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
  assert.deepEqual(await git.snapshot(repo), { git: false });
});

test('a worktree has its own index, and the repository of the main folder', needsGit, async (t) => {
  const repo = makeRepo(t);
  const tree = path.join(folder(t), 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'other', tree);
  write(tree, 'a.txt', 'A\n');
  const { root, branch, changes } = await git.snapshot(tree);
  assert.deepEqual([root, branch, changes.length, (await git.snapshot(repo)).changes.length], [tree, 'other', 1, 0]);
  assert.equal(await git.gitCommonDir(tree), path.join(repo, '.git'));
  gitIn(tree, 'add', 'a.txt');
  const { gits, answer } = await gitsOf(() => git.snapshot(tree));
  assert.deepEqual([gits, answer.changes[0].code], ['diff, log, ls-files, status', 'M ']);
});

test('a submodule that comes later is looked into, with the filters of its own config off', needsGit, async (t) => {
  const repo = makeRepo(t);
  await git.snapshot(repo);
  const sub = repoWith({ 'x.txt': 'x\n', '.gitattributes': '*.txt filter=z\n' }, path.join(repo, 'sub'));
  gitIn(repo, '-c', 'advice.addEmbeddedRepo=false', 'add', 'sub');
  commitAll(repo, 'sub');
  const ran = path.join(repo, '.git', 'ran');
  configure(sub, { 'filter.z.clean': `touch '${ran.split(path.sep).join('/')}'; cat` });
  write(sub, 'x.txt', 'X\n');
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await git.snapshot(repo)).changes.map(({ path: name }) => name), ['sub']);
  assert.equal(fs.existsSync(ran), false);
});

test('History: where the repository is and which filters are off is known, and no stash is looked for where there is none', needsGit, async (t) => {
  const repo = makeRepo(t);
  const service = createGitGraphService();
  write(repo, 'a.txt', 'A\n');
  await service.log(repo);
  const look = () => gitsOf(() => service.log(repo));
  assert.equal((await look()).gits, 'for-each-ref, log, status');
  gitIn(repo, 'stash', '-q');
  const { answer, gits } = await look();
  assert.deepEqual([gits, answer.stashes.length, answer.refs.map(({ name }) => name), answer.repo.branch], ['for-each-ref, log, log, status', 1, ['main'], 'main']);
  gitIn(repo, 'pack-refs', '--all');
  assert.equal((await look()).answer.stashes.length, 1);
  gitIn(repo, 'checkout', '-q', '--detach');
  assert.deepEqual((({ repo: { branch, detached }, head }) => [branch, detached, head])((await look()).answer), ['', true, gitIn(repo, 'rev-parse', 'HEAD')]);
  const empty = initRepo(folder(t));
  assert.deepEqual((({ repo: { branch }, head, commits }) => [branch, head, commits])(await service.log(empty)), ['main', null, []]);
  fs.rmSync(path.join(repo, '.git', 'HEAD'));
  assert.equal((await service.log(repo)).state, 'not-a-repo');
});

test('Worktrees: the config they share is read once, and one with a config of its own is asked for it', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=z\n' });
  const at = folder(t);
  const trees = ['one', 'two', 'three'].map((name) => path.join(at, name));
  for (const tree of trees) { gitIn(repo, 'worktree', 'add', '-q', '-b', path.basename(tree), tree); write(tree, 'a.txt', 'A\n'); }
  const ran = path.join(repo, '.git', 'ran');
  const own = createGitWorktrees({ log: { info() {}, warn() {} } });
  await own.list(repo);
  const all = () => gitsOf(() => Promise.all(trees.map((tree) => own.details(repo, tree))));
  const { answer, gits } = await all();
  assert.deepEqual([gits, answer.map(({ changed }) => changed)], ['config, rev-list, rev-parse, status, status, status', [1, 1, 1]]);
  configure(repo, { 'extensions.worktreeConfig': 'true' });
  configure(repo, { 'filter.z.clean': `touch '${ran.split(path.sep).join('/')}'; cat` }, path.join(repo, '.git', 'worktrees', 'two', 'config.worktree'), '');
  await all();
  assert.ok(started.some(({ args, cwd }) => args.includes('config') && cwd === trees[1]));
  assert.equal(fs.existsSync(ran), false);
});

test('a user who includes a config for some folders only: each worktree is asked', needsGit, async (t) => {
  const repo = makeRepo(t);
  const tree = path.join(folder(t), 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'tree', tree);
  const user = path.join(folder(t), 'user');
  configure(null, { [`includeIf.gitdir:${tree.split(path.sep).join('/')}/.path`]: '/none' }, user, '');
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = user;
  t.after(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; });
  await Promise.all([git.snapshot(repo), git.snapshot(tree)]);
  started.length = 0;
  fs.appendFileSync(user, '# written\n');
  await Promise.all([git.snapshot(repo), git.snapshot(tree)]);
  assert.deepEqual(started.filter(({ args }) => args.includes('config')).map(({ cwd }) => cwd).sort(), [repo, tree].sort());
});

test('on Windows the note of a virus scanner is no new index', () => {
  const { stampText } = require('../git-place');
  const file = (ctimeNs, mtimeNs = 1n) => ({ dev: 1n, ino: 2n, birthtimeNs: 3n, mtimeNs, ctimeNs, size: 5n, isDirectory: () => false });
  assert.equal(stampText(file(1n), 'win32'), stampText(file(2n), 'win32'));
  assert.notEqual(stampText(file(1n), 'win32'), stampText(file(1n, 2n), 'win32'));
  assert.notEqual(stampText(file(1n), 'linux'), stampText(file(2n), 'linux'));
});

test('the bench reads what git wrote of itself', () => {
  const trace = (sid, from, to, ...argv) => [{ event: 'version' }, { event: 'start', sid, time: `2026-12-22T10:00:00.${from}Z`, argv: ['git', ...argv] }, ...(to ? [{ event: 'atexit', sid, time: `2026-12-22T10:00:00.${to}Z` }] : [])].map((line) => JSON.stringify(line)).join('\n');
  const one = readTrace(trace('a', '000000', '000400', '--no-pager', '-c', 'a=b', 'status', '-z'));
  const two = readTrace(trace('b', '000500', '003000', 'log'));
  const three = readTrace(trace('c/d', '000200', '000900', 'gc'));
  assert.deepEqual([one.own, three.own, shortArgs(one.args)], [true, false, 'status -z']);
  assert.deepEqual([inARow([two, three, one]), inARow([one, three]), inARow([])], [2, 1, 0]);
  assert.equal(readTrace(trace('e', '000000', null, 'log')).to, null);
  assert.equal(readTrace(''), null);
});
