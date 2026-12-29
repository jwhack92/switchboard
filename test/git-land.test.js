'use strict';
// "Merge into…" of the Worktrees view (git-land.js), against throwaway repositories.
// The page in the real app: scripts/smoke/land.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { createGitWorktrees } = require('../git-worktrees');
const { createGitLand, parseNumstat, configEnv } = require('../git-land');
const { registerGitLandIpc } = require('../git-land-ipc');
const { gitIn, gitRaw, configure, commitAll, hashOf, setRef, repoWith, worktreeWith } = require('../test-support/git-repo');

const log = { info() {}, warn() {} };
const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout) || [0, 0, 0];
const needsGit = { skip: (Number(major) < 2 || (Number(major) === 2 && Number(minor) < 38)) && 'git merge-tree --write-tree came with 2.38' };

const FILES = { 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n', 'mit größe/b c.txt': 'two\n', '.gitignore': '*.log\n' };

function setUp(t, options = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb land é ')));
  t.after(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith(FILES, path.join(base, 'repo'));
  const at = (name) => path.join(base, name.replace(/\//g, '-'));
  const worktrees = createGitWorktrees({ log, ...options });
  const land = createGitLand({ worktrees, log, ...options.git && { git: options.git } });
  const write = (dir, name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  const commit = (dir, files, message = 'work') => {
    for (const [name, text] of Object.entries(files)) if (text === null) fs.rmSync(path.join(dir, name)); else write(dir, name, text);
    return commitAll(dir, message);
  };
  /** A worktree on a new branch, with a commit for each { name: text }. */
  const branch = (name, ...commits) => worktreeWith(repo, at(name), name, commits);
  const hook = (name, script) => write(repo, `.git/hooks/${name}`, `#!/bin/sh\n${script}\n`) ?? fs.chmodSync(path.join(repo, '.git/hooks', name), 0o755);
  const head = (name) => hashOf(repo, `refs/heads/${name}`);
  const branchHere = (name) => setRef(repo, `refs/heads/${name}`, hashOf(repo));
  const landAll = async (into, branches, options) => land.merge(repo, askFor(repo, into, branches, options));
  return { base, repo, at, land, worktrees, write, commit, branch, branchHere, hook, head, landAll };
}
const requestOf = (seen, { forward = false, message } = {}) => ({
  into: seen.target.branch, head: seen.target.head,
  sources: seen.sources.map((one) => ({ branch: one.branch, head: one.head, forward, message: message ?? one.message })),
});
/** The same request, for a test that is not about the look: that one starts two dozen git programs. */
const askFor = (repo, into, branches, { forward = false, message } = {}) => ({
  into, head: hashOf(repo, `refs/heads/${into}`),
  sources: branches.map((branch) => ({ branch, head: hashOf(repo, `refs/heads/${branch}`), forward, message: message ?? `Merge branch '${branch}' into ${into}` })),
});
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
const parentsOf = (repo, ref) => gitIn(repo, 'log', '-1', '--format=%P', ref).split(' ');
/** Everything that would show half a merge, or a look that wrote something. */
const stateOf = (repo, { objects = true } = {}) => JSON.stringify([
  gitRaw(repo, 'status', '--porcelain', '-z', '--ignored'), gitRaw(repo, 'for-each-ref'), hashOf(repo),
  objects && fs.readdirSync(path.join(repo, '.git', 'objects'), { recursive: true }).sort(),
  fs.readdirSync(path.join(repo, '.git')).filter((name) => /MERGE|\.lock$|AUTO/.test(name)),
]);

test.describe('merging', { concurrency: 4 }, () => {

test('the look says what comes: commits, files with + and -, and changes nothing', needsGit, async (t) => {
  const { repo, land, branch, at } = setUp(t);
  branch('größe/fix', { 'mit größe/b c.txt': 'two\nthree\n' }, { 'neu ü.txt': 'n\n', 'a.txt': '1\n2\n3\n4\n5\n6\n7\nacht\n' });
  const before = stateOf(repo);
  const seen = await land.look(repo, { branches: ['größe/fix'] });
  assert.equal(stateOf(repo), before);
  assert.deepEqual([seen.target.branch, seen.main, seen.target.place, seen.target.why], ['main', 'main', repo, []]);
  assert.deepEqual(seen.targets, ['main']);
  assert.deepEqual(askFor(repo, 'main', ['größe/fix']), requestOf(seen), 'what the other tests ask for');
  const [one] = seen.sources;
  assert.deepEqual([one.fits, one.canForward, one.conflicts, one.place, one.notes, one.why], [true, true, [], at('größe/fix'), [], '']);
  assert.deepEqual(one.commits.map(({ subject }) => subject), ['größe/fix 2', 'größe/fix 1']);
  assert.deepEqual([one.commitCount, one.fileCount, one.added, one.removed], [2, 3, 3, 1]);
  assert.deepEqual(one.files.map(({ path: name, added, removed }) => [name, added, removed]), [['a.txt', 1, 1], ['mit größe/b c.txt', 1, 0], ['neu ü.txt', 1, 0]]);
});

test('merges in the folder of the target, with the message as it was typed; Undo takes it back', needsGit, async (t) => {
  const isFresh = [];
  const { repo, land, worktrees, branch, head, landAll } = setUp(t, { git: { ...git, filtersLeftOff: (dir, options) => { isFresh.push(options.fresh); return git.filtersLeftOff(dir, options); } } });
  const { filesOf } = worktrees;
  worktrees.filesOf = (dir, options) => { isFresh.push(options.fresh); return filesOf(dir, options); };
  branch('fix', { 'new.txt': 'new\n' });
  const [was, theirs] = [head('main'), head('fix')];
  const done = await landAll('main', ['fix'], { message: '--no-commit “ä”\n\n# not a comment' });
  assert.deepEqual([done.done, done.failed, done.was, done.is], [['fix'], undefined, was, head('main')]);
  assert.deepEqual(parentsOf(repo, 'main'), [was, theirs]);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%B', 'main'), '--no-commit “ä”\n\n# not a comment');
  assert.equal(read(repo, 'new.txt'), 'new\n');
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  assert.deepEqual((await land.merges(repo)).map(({ into, branches }) => [into, branches]), [['main', ['fix']]]);
  await land.undo(repo, done.undo);
  assert.equal(head('main'), was);
  assert.ok(!fs.existsSync(path.join(repo, 'new.txt')));
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  assert.deepEqual(await land.merges(repo), []);
  await assert.rejects(land.undo(repo, done.undo), /cannot be undone here any more/);
  assert.deepEqual(isFresh, [true, true, true, true, true], 'which filters run is asked anew each time before something is written');
});

test('Undo knows the merge also when the folder was attached by another way to it', needsGit, async (t) => {
  const { base, repo, landAll, branch, land, head } = setUp(t);
  const other = path.join(base, 'other way');
  fs.symlinkSync(repo, other, 'junction');
  branch('fix', { 'new.txt': 'new\n' });
  const before = head('main');
  const done = await landAll('main', ['fix']);
  assert.deepEqual((await land.merges(other)).map(({ id }) => id), [done.undo]);
  await land.undo(other, done.undo);
  assert.equal(head('main'), before);
});

test('fast-forward only when it is possible', needsGit, async (t) => {
  const { repo, land, branch, commit, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const done = await landAll('main', ['fix'], { forward: true });
  assert.equal(head('main'), head('fix'));
  await land.undo(repo, done.undo);
  commit(repo, { 'other.txt': 'x\n' });
  const seen = await land.look(repo, { into: 'main', branches: ['fix'] });
  assert.equal(seen.sources[0].canForward, false);
  await assert.rejects(land.merge(repo, requestOf(seen, { forward: true })), /not possible any more/);
});

test('no Undo for a fast-forward to a commit that a remote branch has', needsGit, async (t) => {
  const { repo, land, branch, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  setRef(repo, 'refs/remotes/origin/fix', head('fix'));
  const { done, undo } = await landAll('main', ['fix'], { forward: true });
  assert.deepEqual([done, undo, await land.merges(repo)], [['fix'], null, []]);
});

test('one that does not fit names the files, and nothing is merged', needsGit, async (t) => {
  const { repo, land, branch, commit } = setUp(t);
  branch('fix', { 'a.txt': '1\nTHEIRS\n3\n4\n5\n6\n7\n8\n', 'mit größe/b c.txt': 'theirs\n', 'fine.txt': 'f\n' });
  commit(repo, { 'a.txt': '1\nOURS\n3\n4\n5\n6\n7\n8\n', 'mit größe/b c.txt': 'ours\n' });
  const before = stateOf(repo);
  const seen = await land.look(repo, { into: 'main', branches: ['fix'] });
  assert.deepEqual([seen.sources[0].fits, seen.sources[0].conflicts, seen.sources[0].clashes], [false, ['a.txt', 'mit größe/b c.txt'], []]);
  assert.equal(seen.sources[0].fileCount, 3);
  await assert.rejects(land.merge(repo, requestOf(seen)), (err) => err.stale && /does not fit/.test(err.message));
  assert.equal(stateOf(repo), before);
});

test('several: in their order, and which one does not fit with which', needsGit, async (t) => {
  const { repo, land, branch, head } = setUp(t);
  branch('one', { 'a.txt': 'ONE\n2\n3\n4\n5\n6\n7\n8\n' });
  branch('two', { 'two.txt': '2\n' });
  branch('three', { 'a.txt': 'THREE\n2\n3\n4\n5\n6\n7\n8\n' });
  const seen = await land.look(repo, { into: 'main', branches: ['one', 'two', 'three'] });
  assert.deepEqual(seen.sources.map(({ branch: name, fits, clashes, conflicts, canForward }) => [name, fits, clashes, conflicts, canForward]),
    [['one', true, [], [], true], ['two', true, [], [], false], ['three', false, ['one'], ['a.txt'], false]]);
  const turned = await land.look(repo, { into: 'main', branches: ['three', 'one'] });
  assert.deepEqual(turned.sources.map(({ fits, clashes }) => [fits, clashes]), [[true, []], [false, ['three']]]);
  const was = head('main');
  const request = requestOf(seen);
  request.sources.pop();
  const done = await land.merge(repo, request);
  assert.deepEqual(done.done, ['one', 'two']);
  assert.deepEqual(parentsOf(repo, 'main~1'), [was, head('one')]);
  assert.equal(parentsOf(repo, 'main')[1], head('two'));
  await land.undo(repo, done.undo);
  assert.equal(head('main'), was);
});

test('a target that is checked out nowhere is merged into without a folder', needsGit, async (t) => {
  const { repo, land, branch, branchHere, commit, head, hook, landAll } = setUp(t);
  branchHere('release/1-ü');
  branch('fix', { 'new.txt': 'new\n' });
  commit(repo, { 'main.txt': 'm\n' });
  hook('commit-msg', 'exit 1');
  const [was, before] = [head('release/1-ü'), gitIn(repo, 'status', '--porcelain')];
  const seen = await land.look(repo, { into: 'release/1-ü', branches: ['fix', 'main'] });
  assert.equal(seen.target.place, '');
  const done = await land.merge(repo, requestOf(seen, { message: 'Größe\n\nmore' }));
  assert.deepEqual(done.done, ['fix', 'main']);
  assert.deepEqual(parentsOf(repo, 'release/1-ü~1'), [was, head('fix')]);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%B', 'release/1-ü'), 'Größe\n\nmore');
  assert.equal(gitIn(repo, 'show', 'release/1-ü:new.txt'), 'new');
  assert.equal(gitIn(repo, 'status', '--porcelain'), before);
  setRef(repo, 'refs/heads/release/1-ü', head('fix')); // somebody moves it
  await assert.rejects(land.undo(repo, done.undo), /has other commits now/);
  assert.equal(head('release/1-ü'), head('fix'));
  setRef(repo, 'refs/heads/release/1-ü', done.is);
  await land.undo(repo, done.undo);
  assert.equal(head('release/1-ü'), was);
  await landAll('release/1-ü', ['fix'], { forward: true });
  assert.equal(head('release/1-ü'), head('fix'));
});

test('hooks run in the folder; one that refuses leaves nothing behind, also when it wrote into the files', needsGit, async (t) => {
  const { repo, branch, hook, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n', 'a.txt': '1\n2\n3\n4\n5\n6\n7\nEIGHT\n' });
  branch('same', {}); // a commit that changes no file
  hook('pre-merge-commit', 'echo "lint: no"; exit 1');
  const before = stateOf(repo, { objects: false });
  const same = () => assert.equal(stateOf(repo, { objects: false }), before);
  const refused = await landAll('main', ['fix']);
  assert.deepEqual([refused.done, refused.undo, refused.failed.branch], [[], null, 'fix']);
  assert.match(refused.failed.output, /lint: no/);
  same();
  assert.deepEqual((await landAll('main', ['same'])).done, []);
  same();
  hook('pre-merge-commit', 'echo formatted >> a.txt; exit 1');
  const wrote = await landAll('main', ['fix']);
  assert.match(wrote.failed.why, /is in the stash \([0-9a-f]{10}\)/);
  assert.match(gitIn(repo, 'show', 'stash@{0}:a.txt'), /EIGHT\nformatted$/);
  gitIn(repo, 'stash', 'drop', '-q');
  same();
  hook('pre-merge-commit', 'exit 0');
  hook('commit-msg', 'echo checked >> "$1"');
  hook('post-merge', 'echo late; exit 1');
  const fine = await landAll('main', ['fix']);
  assert.deepEqual([fine.done, fine.failed], [['fix'], undefined]);
  assert.match(gitIn(repo, 'log', '-1', '--format=%B', 'main'), /checked$/);
});

test('after others were merged, a refusal does not say that nothing was', needsGit, async (t) => {
  const { repo, branch, hook, landAll } = setUp(t);
  for (const name of ['one', 'two', 'three']) branch(name, { [`${name}.txt`]: '1\n' });
  hook('commit-msg', 'grep -q two "$1" && exit 1; exit 0');
  const { done, failed } = await landAll('main', ['one', 'two', 'three']);
  assert.deepEqual([done, failed.branch, failed.why], [['one'], 'two', 'This is what Git and the hooks said:']);
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
});

test('a key that asks for its passphrase is named as the reason, in a folder and without one', needsGit, async (t) => {
  const { repo, write, branch, branchHere, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  branchHere('other');
  // As ssh-keygen says it when nobody can be asked.
  write(repo, '.git/sign', '#!/bin/sh\necho "Load key \\"/k\\": incorrect passphrase supplied to decrypt private key" >&2\nexit 255\n');
  fs.chmodSync(path.join(repo, '.git/sign'), 0o755);
  const slash = (name) => name.split(path.sep).join('/');
  configure(repo, { 'commit.gpgSign': 'true', 'gpg.format': 'ssh', 'gpg.ssh.program': slash(path.join(repo, '.git/sign')), 'user.signingKey': slash(path.join(repo, 'a.txt')) });
  for (const into of ['main', 'other']) {
    const was = head(into);
    const { failed } = await landAll(into, ['fix']);
    assert.match(failed.why, /^Nothing was merged: the signature could not be made/, into);
    assert.equal(head(into), was);
  }
});

test('what somebody writes in the last moment before git begins stays where it is', needsGit, async (t) => {
  let before = () => {};
  const { repo, land, write, branch } = setUp(t, { git: { ...git, runBounded: (args, ...rest) => { if (args.includes('--no-autostash')) before(); return git.runBounded(args, ...rest); } } });
  branch('fix', { 'a.txt': '1\n2\n3\n4\n5\n6\n7\nEIGHT\n' });
  before = () => write(repo, 'a.txt', 'mine\n');
  const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix']));
  assert.deepEqual([done, failed.why], [[], 'Nothing was merged. This is what Git and the hooks said:']);
  assert.match(failed.output, /a\.txt/);
  assert.deepEqual([read(repo, 'a.txt'), gitIn(repo, 'stash', 'list')], ['mine\n', '']);
});

test('a git that was ended while it wrote its note on the merge leaves nothing either, and is not somebody else', needsGit, async (t) => {
  // It writes that note once the hook has failed, and Stop can end the hook a moment before git.
  let note = '';
  const { repo, land, branch, hook } = setUp(t, { git: { ...git, runBounded: (args, ...rest) => git.runBounded(args, ...rest).catch((err) => {
    if (args.includes('--no-autostash')) fs.writeFileSync(note, '');
    throw err;
  }) } });
  note = path.join(repo, '.git/MERGE_HEAD');
  branch('fix', { 'new.txt': 'new\n' });
  hook('pre-merge-commit', 'exit 1');
  const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix']));
  assert.deepEqual([done, failed.why], [[], 'Nothing was merged. This is what Git and the hooks said:']);
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  assert.ok(!fs.existsSync(note));
});

test('hooks that run on are stopped, and nothing is left', needsGit, async (t) => {
  const { repo, land, branch, hook } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  hook('pre-merge-commit', 'touch .git/waits; sleep 60');
  const running = land.merge(repo, askFor(repo, 'main', ['fix']), { by: 7 });
  for (let i = 0; i < 600 && !fs.existsSync(path.join(repo, '.git/waits')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  land.stop(8); // another window
  land.stop(7);
  const { done, failed } = await running;
  assert.deepEqual([done, failed.why], [[], 'It was stopped, and nothing was merged.']);
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  assert.ok(!fs.existsSync(path.join(repo, '.git/MERGE_HEAD')));
});

test('a stop during the hook after a merge: it is merged, that is said, and Undo takes it back', needsGit, async (t) => {
  const { repo, land, branch, hook, head } = setUp(t);
  const was = head('main');
  branch('one', { 'one.txt': '1\n' });
  branch('two', { 'two.txt': '2\n' });
  hook('post-merge', 'touch .git/waits; sleep 60');
  const running = land.merge(repo, askFor(repo, 'main', ['one', 'two']), { by: 7 });
  for (let i = 0; i < 600 && !fs.existsSync(path.join(repo, '.git/waits')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  land.stop(7);
  const { done, failed, hookFailed, is, undo } = await running;
  assert.deepEqual([done, failed, hookFailed.why], [['one'], undefined, '“one” is merged, and the hook that runs after it was stopped.']);
  assert.deepEqual([is, parentsOf(repo, 'main')], [head('main'), [was, head('one')]]);
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  assert.ok(!fs.existsSync(path.join(repo, '.git/MERGE_HEAD')), 'git does not take it for a merge that is not finished');
  await land.undo(repo, undo);
  assert.equal(head('main'), was);
});

test('an error between two merges hides neither the one that is done nor its Undo', needsGit, async (t) => {
  let fails = null;
  const failing = { ...git, runBounded: (args, ...rest) => {
    if (args.includes('merge')) fails = fails === null;
    if (fails && args.includes('status')) { fails = false; return Promise.reject(new Error('git status took too long')); }
    return git.runBounded(args, ...rest);
  } };
  const { repo, land, branch, head } = setUp(t, { git: failing });
  const was = head('main');
  for (const name of ['one', 'two', 'three']) branch(name, { [`${name}.txt`]: 'x\n' });
  const { done, failed, is, undo } = await land.merge(repo, askFor(repo, 'main', ['one', 'two', 'three']));
  assert.deepEqual([done, failed.branch, failed.why, failed.isUnsure], [['one'], 'two', 'git status took too long', false]);
  assert.equal(is, head('main'));
  assert.deepEqual((await land.merges(repo)).map(({ branches }) => branches), [['one']]);
  await land.undo(repo, undo);
  assert.equal(head('main'), was);
});

test('worktrees inside the folder of the target are no files that nobody committed', needsGit, async (t) => {
  const { repo, land, write, landAll } = setUp(t);
  for (const name of ['one', 'two']) worktreeWith(repo, path.join(repo, '.claude', 'worktrees', name), name, [{ [`${name}.txt`]: 'x\n' }]);
  assert.deepEqual((await land.look(repo, { into: 'main', branches: ['one', 'two'] })).target.why, []);
  const { done, undo } = await landAll('main', ['one', 'two']);
  assert.deepEqual(done, ['one', 'two']);
  await land.undo(repo, undo);
  assert.ok(fs.existsSync(path.join(repo, '.claude/worktrees/one/one.txt')));
  write(repo, '.claude/worktrees/note.txt', 'mine'); // beside them
  assert.match((await land.look(repo, { into: 'main', branches: ['one'] })).target.why.join(), /^1 file is not committed in its folder: \.claude\/worktrees\/note\.txt\.$/);
});

test('a merge that runs is told to the question before a quit', needsGit, async (t) => {
  const { repo, land, branch } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const merging = land.merge(repo, askFor(repo, 'main', ['fix']));
  assert.deepEqual(land.running(), [{ label: 'Merge into main', projectPath: repo }]);
  await merging;
  assert.deepEqual(land.running(), []);
  // And main.js asks for it.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /tasks: \(\) => \[\.\.\.taskManager\.running\(\), \.\.\.gitLand\.running\(\)[,\]]/);
});

test('a stop before the merge has begun counts too', needsGit, async (t) => {
  const { repo, land, branch, branchHere, head } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  branchHere('other');
  for (const into of ['main', 'other']) {
    const was = head(into);
    const running = land.merge(repo, askFor(repo, into, ['fix']), { by: 7 });
    land.stop(7);
    assert.equal((await running).failed.why, 'It was stopped, and nothing was merged.');
    assert.equal(head(into), was);
  }
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
});

test('a commit that somebody makes while the hooks run stays, also when the merge fails', needsGit, async (t) => {
  // The second looks like the merge itself, but the folder is on another branch by then, and the merge is still going on there.
  for (const parents of [['main'], ['main', 'fix']]) {
    const { repo, branch, hook, head, landAll } = setUp(t);
    branch('fix', { 'new.txt': 'new\n' });
    const theirs = gitIn(repo, 'commit-tree', ...parents.flatMap((one) => ['-p', one]), '-m', 'theirs', 'main^{tree}');
    hook('pre-merge-commit', `${parents[1] ? 'git update-ref refs/heads/other main; git symbolic-ref HEAD refs/heads/other; ' : ''}git update-ref refs/heads/main ${theirs}; exit 1`);
    const { done } = await landAll('main', ['fix']);
    assert.deepEqual([done, head('main'), gitIn(repo, 'status', '--porcelain')], [[], theirs, '']);
    assert.ok(!fs.existsSync(path.join(repo, '.git/MERGE_HEAD')));
  }
});

/** Runs the merge until its hook says that it waits, and stops it there. */
async function stopInHook({ repo, land }, into, branches) {
  const running = land.merge(repo, askFor(repo, into, branches), { by: 7 });
  for (let i = 0; i < 600 && !fs.existsSync(path.join(repo, '.git/waits')); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  land.stop(7);
  return running;
}

test('a stop leaves a file alone that somebody has changed meanwhile, and brings back what the merge deleted', needsGit, async (t) => {
  const all = setUp(t);
  const { repo, branch, hook } = all;
  branch('fix', { 'new.txt': 'new\n', 'mit größe/b c.txt': null });
  hook('pre-merge-commit', 'echo mine >> a.txt; touch .git/waits; sleep 60');
  const { done, failed } = await stopInHook(all, 'main', ['fix']);
  assert.deepEqual([done, failed.why], [[], 'It was stopped, and nothing was merged.']);
  assert.match(read(repo, 'a.txt'), /8\nmine\n$/);
  assert.equal(gitIn(repo, 'status', '--porcelain'), 'M a.txt');
});

test('what a hook or a session has staged is in the stash when the merge fails', needsGit, async (t) => {
  const { repo, branch, hook, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  hook('pre-merge-commit', 'echo staged >> a.txt; echo formatted >> new.txt; git add a.txt new.txt; exit 1');
  const { failed } = await landAll('main', ['fix']);
  assert.match(failed.why, /is in the stash \([0-9a-f]{10}\)\.\nNothing was merged\. This is what Git and the hooks said:$/);
  assert.match(gitIn(repo, 'show', 'stash@{0}:a.txt'), /8\nstaged$/);
  assert.equal(gitIn(repo, 'show', 'stash@{0}:new.txt'), 'new\nformatted');
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
});

test('what is not committed in a submodule stays when a merge fails, also with submodule.recurse', needsGit, async (t) => {
  const { base, repo, branch, commit, write, hook, landAll } = setUp(t);
  gitIn(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', repoWith({ 'in.txt': '1\n' }, path.join(base, 'inner')), 'mod');
  commit(repo, {});
  configure(repo, { 'submodule.recurse': 'true' });
  branch('fix', { 'new.txt': 'new\n' });
  write(repo, 'mod/in.txt', 'mine\n');
  hook('pre-merge-commit', 'exit 1');
  assert.deepEqual((await landAll('main', ['fix'])).done, []);
  assert.equal(read(repo, 'mod/in.txt'), 'mine\n');
  assert.equal(gitIn(repo, 'stash', 'list'), '');
});

test('of several, the next one is not merged when the folder has changed during the hooks of the one before', needsGit, async (t) => {
  for (const [script, reason] of [
    ['git checkout -q -b other', /^“main” is not checked out in its folder any more/],
    ['echo mine >> a.txt', /^1 file is not committed in its folder: a\.txt/],
    ['test -f keys.log || echo mine > keys.log', /^1 file in its folder that Git does not keep would be written over: keys\.log/],
    ['echo x > x.txt; git add x.txt; test -f .git/once || { touch .git/once; git commit -q -m theirs; }', null],
  ]) {
    const { repo, branch, commit, write, hook, head, landAll } = setUp(t);
    branch('one', { 'one.txt': '1\n' });
    const place = branch('two', { 'a.txt': '1\n2\n3\n4\n5\n6\n7\nEIGHT\n' });
    write(place, 'keys.log', 'theirs\n');
    gitIn(place, 'add', '-f', 'keys.log');
    commit(place, {});
    hook('post-merge', script);
    const { done, failed } = await landAll('main', ['one', 'two']);
    if (!reason) { assert.deepEqual([done, failed], [['one', 'two'], undefined]); continue; } // a commit on top is not in the way
    assert.deepEqual([done, failed?.branch], [['one'], 'two'], script);
    assert.match(failed.why, reason);
    assert.equal(parentsOf(repo, 'main')[1], head('one'));
    if (/mine/.test(script)) assert.match(read(repo, /a\.txt/.test(script) ? 'a.txt' : 'keys.log'), /mine\n$/);
    assert.equal(gitIn(repo, 'stash', 'list'), '');
  }
});

test('a merge that went to another branch, because a hook or a session made one, is not said to be done', needsGit, async (t) => {
  const { repo, branch, hook, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  hook('pre-merge-commit', 'git checkout -q -b other');
  const was = head('main');
  const { done, undo, failed } = await landAll('main', ['fix']);
  assert.deepEqual([done, undo, failed?.branch, head('main')], [[], null, 'fix', was]);
});

test('not into a folder with something uncommitted, or where a session or a task works', needsGit, async (t) => {
  const state = { uses: [], tasks: [] };
  const { repo, land, branch, write, head } = setUp(t, { uses: () => state.uses, tasks: () => state.tasks });
  branch('fix', { 'new.txt': 'new\n' });
  const was = head('main');
  const refuses = async (reason) => {
    const seen = await land.look(repo, { branches: ['fix'] });
    assert.equal(seen.target.why.length, 1, seen.target.why.join(' | '));
    assert.match(seen.target.why[0], reason);
    await assert.rejects(land.merge(repo, requestOf(seen)), (err) => reason.test(err.message));
    assert.equal(head('main'), was);
  };
  state.uses = [{ folder: repo, running: true, working: true, at: 1 }];
  await refuses(/^A session is working in its folder/);
  state.uses = [{ folder: repo, running: true, working: false, at: 1 }]; // it rests at its prompt
  state.tasks = [{ label: 'build', projectPath: repo }];
  await refuses(/^A task is running in its folder: build/);
  state.tasks = [];
  write(repo, 'a.txt', 'mine\n');
  await refuses(/^1 file is not committed in its folder: a\.txt/);
  gitIn(repo, 'checkout', '--', 'a.txt');
  write(repo, 'left ü.txt', 'mine\n');
  await refuses(/not committed in its folder: left ü\.txt/);
  fs.rmSync(path.join(repo, 'left ü.txt'));
  gitIn(repo, 'update-index', '--assume-unchanged', 'a.txt');
  assert.deepEqual((await land.look(repo, { branches: ['fix'] })).target.why, []);
  // Of a worktree: what goes on there is not in the folder of the repository.
  branch('two', { 'two.txt': '2\n' });
  write(repo, '.git/worktrees/two/MERGE_HEAD', `${head('fix')}\n`);
  assert.deepEqual((await land.look(repo, { into: 'two', branches: ['fix'] })).target.why, ['A merge is not finished in its folder.']);
  await assert.rejects(land.merge(repo, askFor(repo, 'two', ['fix'])), /^Error: A merge is not finished in its folder\.$/);
});

test('not where the files need a filter that only the repository sets up, and it does not run', needsGit, async (t) => {
  const { base, repo, land, branch, write } = setUp(t);
  const mark = path.join(base, 'ran');
  branch('fix', { 'new.txt': 'new\n', '.gitattributes': '*.txt filter=evil\n' });
  branch('two', { 'two.txt': '2\n' });
  configure(repo, { 'filter.evil.smudge': `touch '${mark}'; cat`, 'filter.evil.clean': `touch '${mark}'; cat` });
  const { target } = await land.look(repo, { branches: ['fix'] });
  assert.match(target.why.join(), /^Some files need a filter that only this repository sets up \(evil\)[^|]*$/);
  await assert.rejects(land.merge(repo, askFor(repo, 'main', ['fix'])), /need a filter/);
  // And where the merge does not bring the list of attributes, but it is there already.
  const reasons = async () => (await land.look(repo, { branches: ['two'] })).target.why.join();
  assert.equal(await reasons(), '');
  write(repo, '.git/info/attributes', '*.txt filter=evil\n');
  assert.match(await reasons(), /need a filter/);
  assert.ok(!fs.existsSync(mark));
});

test('not into a branch that is checked out in two folders, and no Undo there', needsGit, async (t) => {
  const { repo, land, branch, at, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  branch('two', { 'two.txt': '2\n' });
  const { undo, is } = await landAll('main', ['fix']);
  gitIn(repo, 'worktree', 'add', '-q', '--force', at('again'), 'main');
  const seen = await land.look(repo, { into: 'main', branches: ['two'] });
  assert.match(seen.target.why.join('|'), /^It is checked out in 2 folders, [^|]*$/);
  await assert.rejects(land.merge(repo, requestOf(seen)), /in 2 folders/);
  await assert.rejects(land.undo(repo, undo), /in 2 folders/);
  assert.deepEqual([head('main'), gitIn(at('again'), 'status', '--porcelain')], [is, '']);
});

test('a file that Git ignores is not written over, and neither is a change it was told not to see', needsGit, async (t) => {
  const { repo, land, branch, write } = setUp(t);
  const place = branch('fix', { 'a.txt': '1\n2\n3\n4\n5\n6\n7\nEIGHT\n' });
  write(place, 'keys.log', 'theirs\n');
  gitIn(place, 'add', '-f', 'keys.log');
  gitIn(place, 'commit', '-q', '-m', 'forced');
  write(repo, 'keys.log', 'mine\n');
  const why = async () => (await land.look(repo, { branches: ['fix'] })).target.why;
  assert.match((await why()).join(), /^1 file in its folder that Git does not keep would be written over: keys\.log\.$/);
  await assert.rejects(land.merge(repo, askFor(repo, 'main', ['fix'])), /keys\.log/);
  assert.equal(read(repo, 'keys.log'), 'mine\n');
  fs.rmSync(path.join(repo, 'keys.log'));
  gitIn(repo, 'update-index', '--assume-unchanged', 'a.txt');
  write(repo, 'a.txt', 'hidden\n');
  assert.match((await why()).join(), /told not to look for changes in a\.txt/);
});

test('a target or a branch that moves between look and merge is looked at again', needsGit, async (t) => {
  const { repo, land, branch, commit, at, head } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const seen = await land.look(repo, { branches: ['fix'] });
  commit(at('fix'), { 'more.txt': 'm\n' });
  await assert.rejects(land.merge(repo, requestOf(seen)), (err) => err.stale && /“fix” has another commit/.test(err.message));
  const again = await land.look(repo, { branches: ['fix'] });
  const moved = commit(repo, { 'mine.txt': 'm\n' });
  await assert.rejects(land.merge(repo, requestOf(again)), (err) => err.stale && /“main” has another commit/.test(err.message));
  assert.equal(head('main'), moved);
});

test('a locked index and a locked branch are left alone', needsGit, async (t) => {
  const { repo, land, branch, branchHere, write } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  branchHere('other');
  const before = gitRaw(repo, 'for-each-ref');
  write(repo, '.git/index.lock', '');
  await assert.rejects(land.merge(repo, askFor(repo, 'main', ['fix']), { waitMs: 50 }), /Another Git command is changing this repository, so nothing was merged/);
  assert.ok(fs.existsSync(path.join(repo, '.git/index.lock')));
  fs.rmSync(path.join(repo, '.git/index.lock'));
  write(repo, '.git/refs/heads/other.lock', '');
  await assert.rejects(land.merge(repo, askFor(repo, 'other', ['fix'])), (err) => err.stale && /Nothing was merged/.test(err.message));
  fs.rmSync(path.join(repo, '.git/refs/heads/other.lock'));
  assert.equal(gitRaw(repo, 'for-each-ref'), before);
});

test('a detached HEAD, and a rebase that is going on', needsGit, async (t) => {
  const { repo, land, branch, commit, head, landAll } = setUp(t);
  const place = branch('fix', { 'a.txt': 'FIX\n2\n3\n4\n5\n6\n7\n8\n' });
  gitIn(repo, 'checkout', '-q', '--detach');
  const detached = hashOf(repo);
  await landAll('main', ['fix']);
  assert.equal(hashOf(repo), detached, 'its folder is not touched');
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
  gitIn(repo, 'reset', '-q', '--hard', 'main~1');
  commit(repo, { 'a.txt': 'OTHER\n2\n3\n4\n5\n6\n7\n8\n' });
  gitIn(repo, 'branch', 'base');
  assert.throws(() => gitIn(place, 'rebase', 'base'));
  const was = head('fix');
  const out = await land.look(repo, { into: 'fix', branches: ['base'] });
  assert.deepEqual([out.target.place, out.target.why], ['', ['A rebase of it is not finished.']]);
  await assert.rejects(land.merge(repo, requestOf(out)), /“fix”: A rebase of it is not finished/);
  const source = await land.look(repo, { into: 'main', branches: ['fix'] });
  assert.equal(source.sources[0].why, 'A rebase of it is not finished.');
  assert.equal(head('fix'), was);
});

test('Undo is there while the target is at the merge, and no remote branch has it', needsGit, async (t) => {
  const { base, repo, land, branch, commit, write, landAll } = setUp(t);
  gitIn(base, 'init', '-q', '--bare', 'far.git');
  gitIn(repo, 'remote', 'add', 'origin', path.join(base, 'far.git'));
  branch('fix', { 'new.txt': 'new\n' });
  branch('two', { 'two.txt': 'new\n' });
  const first = await landAll('main', ['fix']);
  write(repo, 'new.txt', 'changed\n');
  await assert.rejects(land.undo(repo, first.undo), /1 file is not committed in its folder: new\.txt/);
  gitIn(repo, 'checkout', '--', 'new.txt');
  const second = await landAll('main', ['two']);
  await assert.rejects(land.undo(repo, first.undo), /has other commits now/);
  assert.deepEqual((await land.merges(repo)).map(({ branches }) => branches), [['two']]);
  await land.undo(repo, second.undo);
  assert.deepEqual((await land.merges(repo)).map(({ branches }) => branches), [['fix']]);
  gitIn(repo, 'push', '-q', 'origin', 'main');
  assert.deepEqual(await land.merges(repo), []);
  await assert.rejects(land.undo(repo, first.undo), /A remote branch has the last commit/);
  commit(repo, { 'x.txt': 'x\n' });
});

test('no Undo when a hook or a session has made a commit on top or in between: it would go too', needsGit, async (t) => {
  for (const branches of [['one'], ['one', 'two']]) {
    const { repo, land, branch, hook, landAll } = setUp(t);
    for (const name of branches) branch(name, { [`${name}.txt`]: '1\n' });
    hook('post-merge', 'test -f x.txt && exit 0; echo x > x.txt; git add x.txt; git commit -q -m theirs');
    const { done, undo, failed } = await landAll('main', branches);
    assert.deepEqual([done, undo, failed, await land.merges(repo)], [branches, null, undefined, []]);
    assert.equal(read(repo, 'x.txt'), 'x\n');
  }
});

/** As long after git has written it that where it is may be kept. Checks that it is. */
async function keptPlace(dir) {
  const { gitDir, commonDir } = await git.placeOf(dir);
  for (const file of [path.join(dir, '.git'), path.join(gitDir, 'config.worktree'), path.join(commonDir, 'config')]) if (fs.existsSync(file)) fs.utimesSync(file, 1_700_000_000, 1_700_000_000);
  await new Promise((resolve) => setTimeout(resolve, 50)); // outside of Windows that counts as written too (git-place.js)
  const place = await git.placeOf(dir);
  assert.equal(await git.placeOf(dir), place, 'the same answer, not one that is like it');
  return place;
}

test('a folder that was made again as one of another repository is not taken for the old one', needsGit, async (t) => {
  const { base, repo, land, branch, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const { undo } = await landAll('main', ['fix']);
  const old = await keptPlace(repo);
  fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const second = repoWith({ 'b.txt': 'b\n' }, path.join(base, 'second'));
  worktreeWith(second, path.join(base, 'theirs'), 'theirs', [{ 'their.txt': 't\n' }]);
  gitIn(second, 'worktree', 'add', '-q', '-b', 'here', repo, 'main');
  const now = path.join(second, '.git', 'worktrees', 'repo');
  assert.notEqual(old.gitDir, now);
  // Not only "has other commits": it is known that this is no repository of that merge.
  await assert.rejects(land.undo(repo, undo), /cannot be undone here any more/);
  assert.deepEqual(await land.merges(repo), []);
  fs.writeFileSync(path.join(now, 'MERGE_HEAD'), hashOf(second, 'refs/heads/theirs') + '\n');
  await assert.rejects(land.merge(repo, askFor(second, 'here', ['theirs'])), /^Error: A merge is not finished in its folder\.$/);
  fs.rmSync(path.join(now, 'MERGE_HEAD'));
  assert.deepEqual((await land.merge(repo, askFor(second, 'here', ['theirs']))).done, ['theirs']);
  assert.equal(read(repo, 'their.txt'), 't\n');
});

test('a worktree that was removed and added again at its path is asked where it is now, before a merge and an Undo', needsGit, async (t) => {
  const { base, repo, land, branch, head, landAll } = setUp(t);
  const place = branch('two', { 'two.txt': '2\n' });
  branch('fix', { 'new.txt': 'new\n' });
  branch('one', { 'one.txt': '1\n' });
  const was = head('two');
  const { undo } = await landAll('two', ['fix']);
  const old = await keptPlace(place);
  gitIn(repo, 'worktree', 'remove', place);
  // Another one has the name in .git/worktrees by now, and something is not finished there.
  gitIn(repo, 'worktree', 'add', '-q', '--detach', path.join(base, 'elsewhere', 'two'));
  gitIn(repo, 'worktree', 'add', '-q', place, 'two');
  const now = path.join(repo, '.git', 'worktrees', 'two1');
  assert.deepEqual([old.gitDir, fs.existsSync(now)], [path.join(repo, '.git', 'worktrees', 'two'), true]);
  const [here, there] = [now, old.gitDir].map((dir) => path.join(dir, 'MERGE_HEAD'));
  fs.writeFileSync(here, `${head('fix')}\n`);
  const before = head('two');
  await assert.rejects(land.merge(repo, askFor(repo, 'two', ['one'])), /^Error: A merge is not finished in its folder\.$/);
  await assert.rejects(land.undo(repo, undo), /^Error: A merge is not finished in its folder\.$/);
  assert.equal(head('two'), before);
  fs.renameSync(here, there);
  const next = await landAll('two', ['one']);
  assert.deepEqual([next.done, read(place, 'one.txt')], [['one'], '1\n']);
  await land.undo(repo, next.undo);
  await land.undo(repo, undo);
  assert.deepEqual([head('two'), gitIn(place, 'status', '--porcelain')], [was, '']);
});

test('after the last branch only a diff is made with what the target would be, so its tree is enough', needsGit, async (t) => {
  const asked = [];
  const { repo, land, branch, write } = setUp(t, { git: { ...git, runBounded: (args, ...rest) => { asked.push(args); return git.runBounded(args, ...rest); } } });
  branch('one', { 'one.txt': '1\n' });
  const place = branch('two', { 'two.txt': '2\n' });
  write(place, 'keys.log', 'theirs\n');
  gitIn(place, 'add', '-f', 'keys.log');
  gitIn(place, 'commit', '-q', '-m', 'forced');
  const seen = await land.look(repo, { into: 'main', branches: ['one', 'two'] });
  assert.deepEqual([seen.target.why, seen.sources.map((one) => one.canForward)], [[], [true, false]]);
  write(repo, 'keys.log', 'mine\n');
  assert.match((await land.look(repo, { into: 'main', branches: ['one', 'two'] })).target.why.join(), /would be written over: keys\.log/, 'the tree says all that comes');
  fs.rmSync(path.join(repo, 'keys.log'));
  assert.deepEqual((await land.merge(repo, requestOf(seen))).done, ['one', 'two']);
  const tree = gitIn(repo, 'rev-parse', 'main^{tree}');
  const those = asked.filter((args) => args.includes(tree)).map((args) => args.find((arg) => /^[a-z]+-tree$/.test(arg)) || args.join(' '));
  assert.deepEqual(those, Array(6).fill('diff-tree')); // twice in each: what the branch brings, and what changes in the folder
});

test('Undo moves no commit and no other branch that was made in the folder at the last moment', needsGit, async (t) => {
  const { repo, land, worktrees, write, branch, head, landAll } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const { undo, is } = await landAll('main', ['fix']);
  gitIn(repo, 'update-index', '--assume-unchanged', 'new.txt');
  write(repo, 'new.txt', 'hidden\n');
  await assert.rejects(land.undo(repo, undo), /told not to look for changes in new\.txt/);
  write(repo, 'new.txt', 'new\n');
  gitIn(repo, 'update-index', '--no-assume-unchanged', 'new.txt');
  // The last look at the files, after the one at the branches.
  const { unwatchedFiles } = worktrees;
  worktrees.unwatchedFiles = async (dir) => { gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'theirs'); return unwatchedFiles(dir); };
  await assert.rejects(land.undo(repo, undo), /has other commits now/);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%s %P', 'main'), `theirs ${is}`);
  gitIn(repo, 'reset', '-q', '--soft', is);
  worktrees.unwatchedFiles = async (dir) => { gitIn(repo, 'checkout', '-q', '-b', 'other'); return unwatchedFiles(dir); };
  await assert.rejects(land.undo(repo, undo), /not checked out in its folder any more/);
  assert.deepEqual([head('main'), head('other')], [is, is]);
});

// --- Another program in the gap between two gits ---

/** As setUp(). before(is, act): act() runs once, right before the first git whose arguments hold `is`, or the nth of them. */
function withGap(t) {
  let gap = null;
  const runBounded = (args, ...rest) => {
    if (gap && args.includes(gap.is) && !(gap.nth -= 1)) { const { act } = gap; gap = null; act(); }
    return git.runBounded(args, ...rest);
  };
  const all = setUp(t, { git: { ...git, runBounded } });
  return { ...all, before: (is, act, nth = 1) => { gap = { is, act, nth }; }, isOver: () => !gap };
}
const [THE_MERGE, THE_RESET] = ['--no-autostash', '--keep'];
const tryGit = (repo, ...args) => { try { gitIn(repo, ...args); } catch { /* it stops at a conflict */ } };

test('what somebody else begins right before the merge or right after it stays, with what they have solved', needsGit, async (t) => {
  for (const [name, args, file] of [['a merge', ['merge', 'clash'], 'MERGE_HEAD'], ['a cherry-pick', ['cherry-pick', 'clash'], 'CHERRY_PICK_HEAD'], ['one without a conflict', ['merge', '--no-commit', '--no-ff', 'third'], 'MERGE_HEAD']]) {
    for (const gap of [THE_MERGE, 'refs/heads/main']) {
      const { repo, land, branch, commit, write, head, before, isOver } = withGap(t);
      branch('fix', { 'new.txt': 'new\n' });
      branch('clash', { 'mit größe/b c.txt': 'theirs\n' });
      branch('third', { 'third.txt': '3\n' });
      const was = commit(repo, { 'mit größe/b c.txt': 'ours\n' });
      const solved = args.includes('clash') ? 'mit größe/b c.txt' : 'third.txt';
      before(gap, () => { tryGit(repo, ...args); write(repo, solved, 'by hand\n'); });
      const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix']));
      assert.ok(isOver());
      assert.deepEqual([done, !!failed, head('main') === was], gap === THE_MERGE ? [[], true, true] : [['fix'], false, false], `${name} ${gap}`);
      assert.equal(read(repo, `.git/${file}`).trim(), head(args.at(-1)), `${name} goes on`);
      assert.deepEqual([read(repo, solved), gitIn(repo, 'stash', 'list')], ['by hand\n', '']);
    }
  }
});

test('while the files are looked at a last time: another branch, a second folder, a hidden change, a filter', needsGit, async (t) => {
  for (const [act, reason] of [
    [({ repo }) => gitIn(repo, 'checkout', '-q', '-b', 'other'), /^“main” is not checked out in its folder any more/],
    [({ repo, at }) => gitIn(repo, 'worktree', 'add', '-q', '--force', at('second'), 'main'), /^It is checked out in 2 folders/],
    [({ repo, write }) => { gitIn(repo, 'update-index', '--assume-unchanged', 'a.txt'); write(repo, 'a.txt', 'mine\n'); }, /^Git was told not to look for changes in a\.txt/],
    [({ repo }) => configure(repo, { 'filter.own.clean': 'cat', 'filter.own.smudge': 'cat' }), /names other filters than a moment ago/],
    [({ repo }) => tryGit(repo, 'merge', '--no-commit', '--no-ff', 'same'), /^A merge is not finished in its folder/],
  ]) {
    const all = withGap(t);
    const { repo, land, branch, head, before, isOver } = all;
    branch('fix', { 'a.txt': '1\n2\n3\n4\n5\n6\n7\nEIGHT\n' });
    branch('same', {});
    const was = head('main');
    let text = null;
    before('status', () => { act(all); text = read(repo, 'a.txt'); }, 2); // the first is the one before the look
    const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix']));
    assert.ok(isOver());
    assert.deepEqual([done, head('main'), read(repo, 'a.txt')], [[], was, text]);
    assert.match(failed.why, reason);
  }
});

test('an ignored file that is written right before a fast-forward stays', needsGit, async (t) => {
  const { repo, land, branch, commit, write, head, before } = withGap(t);
  const place = branch('fix', { 'new.txt': 'new\n' });
  write(place, 'keys.log', 'theirs\n');
  gitIn(place, 'add', '-f', 'keys.log');
  commit(place, {});
  const was = head('main');
  before(THE_MERGE, () => write(repo, 'keys.log', 'mine\n'));
  const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix'], { forward: true }));
  assert.deepEqual([done, head('main'), read(repo, 'keys.log')], [[], was, 'mine\n']);
  assert.match(failed.output, /keys\.log/);
});

test('a merge that went to a branch somebody checked out in the last moment is said to be there', needsGit, async (t) => {
  const { repo, land, branch, before, head } = withGap(t);
  branch('fix', { 'new.txt': 'new\n' });
  const was = head('main');
  before(THE_MERGE, () => gitIn(repo, 'checkout', '-q', '-b', 'other'));
  const { done, failed } = await land.merge(repo, askFor(repo, 'main', ['fix']));
  assert.deepEqual([done, head('main'), parentsOf(repo, 'other')], [[], was, [was, head('fix')]]);
  assert.match(failed.why, /^“other” was checked out in its folder meanwhile, and the merge went there\. “main” is as it was\.$/);
});

test('without a folder: a rebase of the target that has begun during the look, before a merge and an Undo', needsGit, async (t) => {
  const { repo, at, land, branch, head, before } = withGap(t);
  branch('fix', { 'new.txt': 'new\n' });
  branch('clash', { 'a.txt': 'CLASH\n' });
  const place = branch('target', { 'a.txt': 'TARGET\n' });
  gitIn(repo, 'worktree', 'remove', place);
  const was = head('target');
  const rebase = () => { gitIn(repo, 'worktree', 'add', '-q', at('again'), 'target'); tryGit(at('again'), 'rebase', 'clash'); };
  const end = () => { gitIn(at('again'), 'rebase', '--abort'); gitIn(repo, 'worktree', 'remove', at('again')); };
  before('merge-tree', rebase);
  await assert.rejects(land.merge(repo, askFor(repo, 'target', ['fix'])), /^Error: “target”: A rebase of it is not finished/);
  assert.equal(head('target'), was);
  end();
  const { undo, is } = await land.merge(repo, askFor(repo, 'target', ['fix']));
  before('list', rebase); // "worktree list"
  await assert.rejects(land.undo(repo, undo), /^Error: “target”: A rebase of it is not finished/);
  assert.equal(head('target'), is);
});

test('Undo in the moment somebody commits or checks another branch out: that stays, and nothing is undone', needsGit, async (t) => {
  for (const [on, act] of [
    ['main', ({ repo, commit }) => commit(repo, { 'theirs.txt': 't\n' })],
    ['other', ({ repo }) => { gitIn(repo, 'checkout', '-q', '-b', 'other'); return hashOf(repo); }],
  ]) {
    const all = withGap(t);
    const { repo, land, branch, before, head } = all;
    branch('fix', { 'new.txt': 'new\n' });
    const { undo } = await land.merge(repo, askFor(repo, 'main', ['fix']));
    let theirs = '';
    before(THE_RESET, () => { theirs = act(all); });
    await assert.rejects(land.undo(repo, undo), /at the same moment\. The folder is as it was before, and nothing was undone/);
    assert.deepEqual([head(on), gitIn(repo, 'status', '--porcelain'), read(repo, 'new.txt')], [theirs, '', 'new\n']);
    if (on === 'main') assert.equal(read(repo, 'theirs.txt'), 't\n');
  }
});

test('Undo looks at the files after it has waited for another git, and at the folder once more at the end', needsGit, async (t) => {
  const { repo, at, land, branch, write, head, before } = withGap(t);
  branch('fix', { 'new.txt': 'new\n' });
  const { undo, is } = await land.merge(repo, askFor(repo, 'main', ['fix']));
  // A session stages something, and it is written again before Undo goes on. No git runs in the
  // meantime: on a busy computer it would take longer than Undo waits.
  const index = path.join(repo, '.git/index');
  fs.copyFileSync(index, `${index}-before`);
  write(repo, 'a.txt', 'staged\n');
  gitIn(repo, 'add', 'a.txt');
  fs.renameSync(index, `${index}-staged`);
  fs.renameSync(`${index}-before`, index);
  gitIn(repo, 'checkout', '--', 'a.txt');
  write(repo, '.git/index.lock', '');
  const t0 = Date.now(), diag = [];
  const step = (name, fn) => { try { fn(); diag.push(`${Date.now() - t0} ${name} ok`); } catch (err) { diag.push(`${Date.now() - t0} ${name} ${err.code} ${err.message.slice(0, 80)}`); throw err; } };
  setTimeout(() => { step('rename', () => fs.renameSync(`${index}-staged`, index)); step('write', () => write(repo, 'a.txt', 'later\n')); step('rm', () => fs.rmSync(`${index}.lock`)); }, 700);
  const seen = await land.undo(repo, undo).then(() => 'undone', (err) => err.message.slice(0, 60));
  diag.push(`${Date.now() - t0} undo: ${seen}; lock ${fs.existsSync(`${index}.lock`)}`);
  fs.appendFileSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'diag.log'), `${diag.join(' / ')}\n`);
  assert.match(seen, /1 file is not committed in its folder: a\.txt/);
  assert.deepEqual([gitIn(repo, 'show', ':a.txt'), read(repo, 'a.txt'), head('main')], ['staged', 'later\n', is]);
  gitIn(repo, 'reset', '-q', '--hard');
  before('-v', () => gitIn(repo, 'worktree', 'add', '-q', '--force', at('second'), 'main')); // "ls-files -v"
  await assert.rejects(land.undo(repo, undo), /It is checked out in 2 folders/);
  gitIn(repo, 'worktree', 'remove', at('second'));
  before('list', () => configure(repo, { 'filter.own.clean': 'cat' }), 2);
  await assert.rejects(land.undo(repo, undo), /names other filters than a moment ago/);
  assert.equal(head('main'), is);
  await land.undo(repo, undo);
  assert.notEqual(head('main'), is);
});

test('a shallow clone, and two histories that have nothing in common', needsGit, async (t) => {
  const { base, repo, land, branch, commit, at } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' }, { 'new.txt': 'newer\n' });
  commit(repo, { 'x.txt': 'x\n' });
  gitIn(base, 'clone', '-q', '--depth', '1', '--no-single-branch', `file://${repo.split(path.sep).join('/')}`, at('thin'));
  gitIn(at('thin'), 'branch', 'fix', 'origin/fix');
  const thin = await land.look(at('thin'), { into: 'main', branches: ['fix'] });
  assert.deepEqual([thin.sources[0].fits, thin.sources[0].unrelated], [false, true]);
  assert.match(thin.sources[0].why, /cloned without its older commits/);
  gitIn(repo, 'checkout', '-q', '--orphan', 'apart');
  commit(repo, { 'y.txt': 'y\n' });
  assert.equal((await land.look(repo, { into: 'apart', branches: ['fix'] })).sources[0].why, 'The two branches have no commit in common.');
});

test('a submodule that comes with the merge, and Undo of it', needsGit, async (t) => {
  const { base, repo, land, branch, commit, landAll, head } = setUp(t);
  const inner = repoWith({ 'in.txt': '1\n' }, path.join(base, 'inner'));
  const first = hashOf(inner);
  const second = commit(inner, { 'in.txt': '2\n' });
  gitIn(repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', inner, 'mod');
  gitIn(path.join(repo, 'mod'), 'checkout', '-q', first);
  commit(repo, {});
  const place = branch('fix');
  gitIn(place, 'update-index', '--cacheinfo', `160000,${second},mod`);
  gitIn(place, 'commit', '-q', '-m', 'newer inner');
  const was = head('main');
  const done = await landAll('main', ['fix']);
  assert.equal(gitIn(repo, 'rev-parse', 'main:mod'), second);
  await land.undo(repo, done.undo);
  assert.equal(head('main'), was);
  assert.equal(gitIn(repo, 'status', '--porcelain'), '');
});

test('names that look like options, and branches nobody asked for', needsGit, async (t) => {
  const { repo, land, head, branchHere } = setUp(t);
  branchHere('--upload-pack=x');
  branchHere('-D');
  const seen = await land.look(repo, { into: '-D', branches: ['--upload-pack=x'] });
  assert.equal(seen.sources[0].already, true);
  for (const [request, reason] of [
    [{ into: 'main', branches: ['main'] }, /into itself/], [{ into: 'main', branches: ['nope'] }, /not there any more/], [{ into: 'HEAD', branches: ['-D'] }, /not there any more/],
    [{ into: 'main', branches: [] }, /not a list of branches/], [{ into: 'main', branches: [{}] }, /not a list of branches/], [{ into: 'main', branches: Array.from({ length: 21 }, (_, i) => `b${i}`) }, /At most 20/],
  ]) await assert.rejects(land.look(repo, request), reason);
  await assert.rejects(land.merge(repo, { into: 'main', head: head('main'), sources: [{ branch: '-D', head: head('-D'), message: ' ' }] }), /needs a message/);
});

test('what the repository sets up for a merge does not decide it', needsGit, async (t) => {
  const { base, repo, land, branch, commit, head } = setUp(t);
  const mark = path.join(base, 'ran');
  branch('fix', { 'a.txt': 'FIX\n2\n3\n4\n5\n6\n7\n8\n' });
  commit(repo, { 'a.txt': 'MAIN\n2\n3\n4\n5\n6\n7\n8\n', '.gitattributes': 'a.txt merge=evil=x\n' });
  configure(repo, { 'merge.evil=x.driver': `touch '${mark}'`, 'branch.main.mergeoptions': '-s ours --no-commit', 'merge.ff': 'only' });
  const seen = await land.look(repo, { branches: ['fix'] });
  assert.deepEqual([seen.sources[0].fits, seen.sources[0].conflicts, seen.programs], [false, ['a.txt'], ['evil=x']]);
  assert.ok(!fs.existsSync(mark));
  gitIn(repo, 'branch', '-f', 'fix2', 'main~1');
  gitIn(repo, 'worktree', 'add', '-q', path.join(base, 'fix2'), 'fix2');
  commit(path.join(base, 'fix2'), { 'other.txt': 'o\n' });
  const done = await land.merge(repo, askFor(repo, 'main', ['fix2']));
  assert.deepEqual(done.done, ['fix2']);
  assert.equal(parentsOf(repo, 'main')[1], head('fix2'));
  assert.equal(read(repo, 'other.txt'), 'o\n');
});

test('what is still open in the folder of the branch is told', needsGit, async (t) => {
  const uses = [];
  const tasks = [];
  const { repo, land, branch, write } = setUp(t, { uses: () => uses, tasks: () => tasks });
  const place = branch('fix', { 'new.txt': 'new\n' });
  tasks.push({ label: 'Manual run Nightly look', projectPath: place });
  write(place, 'more.txt', 'm\n');
  uses.push({ folder: place, running: true, working: true, at: 1 });
  const seen = await land.look(repo, { branches: ['fix'] });
  assert.deepEqual(seen.sources[0].notes, ['A session is still working in it.', 'A task is still running in it: Manual run Nightly look.', '1 file is not committed there and does not go along: more.txt.']);
  assert.deepEqual([seen.sources[0].fits, seen.target.why], [true, []]);
});

test('without a target that stands out none is chosen, and without a main branch that of the main folder', needsGit, async (t) => {
  const { repo, land, branch, write } = setUp(t);
  branch('fix');
  write(repo, '.git/refs/heads/alias', 'ref: refs/heads/fix\n'); // a name for another one is no target
  const seen = await land.look(repo, { branches: ['main'] });
  assert.deepEqual([seen.target, seen.targets], [null, ['fix']]);
  gitIn(repo, 'branch', '-m', 'main', 'trunk');
  const { main, target } = await land.look(repo, { branches: ['fix'] });
  assert.deepEqual([main, target.branch], ['', 'trunk']);
});

test('the channel takes a folder of a project or of a session, and nothing else', needsGit, async (t) => {
  const { repo, worktrees, branch } = setUp(t);
  const place = branch('fix', { 'new.txt': 'new\n' });
  let call;
  registerGitLandIpc({
    ipcMain: { handle: (name, act) => { assert.equal(name, 'git-land'); call = (...args) => act({ sender: { id: 1 } }, ...args); } }, log, worktrees,
    projects: { attachedFolder: (id, folder) => { if (id !== 'p' || folder !== repo) throw new Error('not attached'); return { path: repo }; }, ...require('../test-support/held-checkout') },
    sessionFolders: () => [place],
  });
  const ofProject = await call('look', { projectId: 'p', folderPath: repo }, { branches: ['fix'] });
  assert.equal(ofProject.ok, true);
  const ofSession = await call('look', { folder: place }, { branches: [] });
  assert.deepEqual([ofSession.ok, ofSession.sources[0].branch], [true, 'fix'], 'the branch of the folder itself');
  assert.match((await call('look', { folder: repo }, { branches: ['fix'] })).error, /not known/);
  assert.match((await call('look', { projectId: 'q', folderPath: repo }, {})).error, /not attached/);
  assert.equal((await call('constructor', { folder: place })).error, 'Unknown action');
  gitIn(repo, 'worktree', 'remove', place);
  assert.equal((await call('look', { folder: place }, { branches: [] })).error, `This folder is not there any more: ${place}`);
  gitIn(repo, 'worktree', 'add', '-q', place, 'fix');
  const gone = await call('merge', { folder: place }, { into: 'main', head: 'x', sources: [{ branch: 'fix', head: 'y', message: 'm' }] });
  assert.deepEqual([gone.ok, gone.stale], [false, true]);
});

});

// After the others: the environment is one for all of them.
test('objects that the environment has in another place are found there', needsGit, async (t) => {
  const { base, repo, land, branch } = setUp(t);
  branch('fix', { 'new.txt': 'new\n' });
  const objects = path.join(base, 'objects');
  fs.renameSync(path.join(repo, '.git', 'objects'), objects);
  t.after(() => { delete process.env.GIT_OBJECT_DIRECTORY; });
  process.env.GIT_OBJECT_DIRECTORY = objects;
  fs.mkdirSync(path.join(repo, '.git', 'objects')); // without it Git takes this for no repository
  const { sources: [one] } = await land.look(repo, { branches: ['fix'] });
  assert.deepEqual([one.fits, one.fileCount], [true, 1]);
});

test('numbers of files, renames and pictures', () => {
  assert.deepEqual(parseNumstat('1\t2\ta b.txt\0-\t-\tp.png\x003\t0\t\0old\0new\0'), [
    { path: 'a b.txt', oldPath: null, added: 1, removed: 2 }, { path: 'p.png', oldPath: null, added: null, removed: null }, { path: 'new', oldPath: 'old', added: 3, removed: 0 },
  ]);
});

test('settings go beside those that are in the environment already', () => {
  assert.deepEqual(configEnv([['a.b=c.d', 'x']], { GIT_CONFIG_COUNT: '2' }), { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_2: 'a.b=c.d', GIT_CONFIG_VALUE_2: 'x' });
});
