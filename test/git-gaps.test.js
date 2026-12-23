'use strict';
// Somebody else in the gap between two gits of the app: what the last looks before a merge, an Undo
// and a removal have to see, and what may not be read out of a file or remembered. At random and for
// longer: node scripts/git-gaps.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git');
const { loadApp, oneRun, OPS } = require('../scripts/git-gaps');
const app = loadApp(path.join(__dirname, '..'));
const { watch, git, createGitWorktrees, createGitLand } = app;
const { headOf, branchesOf, checkedOut } = require('../git-refs');
const { createCounted } = require('../git-counted');
const { createBranchBehind } = require('../branch-behind');
const { gitIn, hashOf, setRef, repoWith, worktreeWith } = require('../test-support/git-repo');

const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout || '') || [0, 0, 0];
const needsGit = { skip: (Number(major) < 2 || (Number(major) === 2 && Number(minor) < 38)) && 'git merge-tree --write-tree came with 2.38' };
const log = { info() {}, warn() {} };

function setUp(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-gap-')));
  t.after(() => {
    Object.assign(watch, { start() {}, end() {}, late: () => 0 });
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const repo = repoWith({ 'a.txt': 'a\n', '.gitignore': '*.log\n' }, path.join(base, 'repo'));
  const fix = worktreeWith(repo, path.join(base, 'fix'), 'fix', [{ 'new.txt': 'new\n' }]);
  const worktrees = createGitWorktrees({ log });
  const land = createGitLand({ worktrees, log });
  const head = (name) => hashOf(repo, `refs/heads/${name}`);
  const merge = (into) => land.merge(repo, { into, head: head(into), sources: [{ branch: 'fix', head: head('fix'), message: 'Merge it' }] });
  return { base, repo, fix, worktrees, land, head, merge };
}
/** act() runs once, right after the nth git that has all these words has ended, and its answer comes late. Answers whether it ran. */
function after(words, nth, act) {
  let left = nth;
  let isNow = false;
  watch.end = (args) => {
    if (!words.every((word) => args.includes(word)) || (left -= 1)) return;
    act();
    isNow = true;
  };
  watch.late = (args) => (isNow && words.every((word) => args.includes(word)) ? 50 : 0);
  return () => left <= 0;
}

test('where the branch is, is looked at after everything else: a branch that is checked out meanwhile does not get the merge', needsGit, async (t) => {
  const { repo, land, head, merge } = setUp(t);
  setRef(repo, 'refs/heads/other', head('main'));
  const was = head('main');
  // The git that looks which files are hidden takes long, and somebody comes at its end.
  const hiding = (args) => args.includes('ls-files') && args.includes('-v');
  let looks = 0;
  watch.start = (args) => { if (hiding(args)) looks += 1; };
  watch.end = (args) => { if (hiding(args) && looks === 2) gitIn(repo, 'checkout', '-q', 'other'); };
  watch.late = (args) => (hiding(args) ? 150 : 0);
  const { done, failed } = await merge('main');
  assert.equal(looks, 2);
  assert.deepEqual([done, failed.why], [[], '“main” is not checked out in its folder any more.']);
  assert.deepEqual([head('main'), head('other')], [was, was]);
  assert.deepEqual(await land.merges(repo), []);
});

test('Undo of a branch that nobody had checked out: a folder that has it by now keeps its files', needsGit, async (t) => {
  const { base, repo, land, head, merge } = setUp(t);
  setRef(repo, 'refs/heads/free', head('main'));
  const { undo, is } = await merge('free');
  const place = path.join(base, 'late');
  const came = after(['worktree', 'list'], 1, () => gitIn(repo, 'worktree', 'add', '-q', place, 'free'));
  await assert.rejects(land.undo(repo, undo), /“free” was checked out in a folder meanwhile\. Nothing was undone/);
  assert.ok(came());
  assert.deepEqual([head('free'), gitIn(place, 'status', '--porcelain')], [is, '']);
  await land.undo(repo, undo);
  assert.deepEqual([fs.existsSync(path.join(place, 'new.txt')), gitIn(place, 'status', '--porcelain')], [false, ''], 'the next time it goes with its folder');
});

test('Undo: what was pushed while the files were looked at stays', needsGit, async (t) => {
  const { repo, land, head, merge } = setUp(t);
  setRef(repo, 'refs/heads/free', head('main'));
  for (const [into, words] of [['main', ['status']], ['free', ['worktree', 'list']]]) {
    const { undo, is } = await merge(into);
    // In the free one the first question about origin has its answer by the time the branch is looked for.
    const came = after(words, 1, () => setRef(repo, `refs/remotes/origin/${into}`, is));
    watch.start = (args) => { if (into === 'free' && args.includes('rev-list')) watch.start = () => {}; };
    await assert.rejects(land.undo(repo, undo), /A remote branch has the last commit/);
    assert.ok(came());
    assert.equal(head(into), is);
  }
});

test('a change that is hidden during the last look at a merge is not written over', needsGit, async (t) => {
  const { repo, fix, head, merge } = setUp(t);
  fs.writeFileSync(path.join(fix, 'a.txt'), 'theirs\n');
  gitIn(fix, 'commit', '-q', '-am', 'more');
  const was = head('main');
  let seen = 0;
  watch.end = (args) => {
    if (args.includes('ls-files') && args.includes('-v')) seen += 1;
    if (seen !== 2 || !args.includes('worktree')) return;
    seen = 9;
    gitIn(repo, 'update-index', '--assume-unchanged', 'a.txt');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'mine\n');
  };
  const { done, failed } = await merge('main');
  assert.deepEqual([done, head('main'), fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')], [[], was, 'mine\n']);
  assert.match(failed.why, /Git was told not to look for changes in a\.txt/);
});

test('Undo that met another branch at the old commit does not say that it is done', needsGit, async (t) => {
  const { repo, land, head, merge } = setUp(t);
  setRef(repo, 'refs/heads/other', head('main'));
  const { undo, is, was } = await merge('main');
  watch.start = (args) => { if (args.includes('--keep')) { watch.start = () => {}; gitIn(repo, 'checkout', '-q', 'other'); } };
  await assert.rejects(land.undo(repo, undo), /nothing was undone/);
  assert.deepEqual([head('main'), head('other'), gitIn(repo, 'status', '--porcelain')], [is, was, '']);
  gitIn(repo, 'checkout', '-q', 'main');
  await land.undo(repo, undo);
  assert.equal(head('main'), was);
});

test('a commit that went to another branch, which was checked out right before it, says so', needsGit, async (t) => {
  const { repo, head } = setUp(t);
  const was = head('main');
  const staged = async (text) => {
    fs.writeFileSync(path.join(repo, 'a.txt'), text);
    return (await app.stage.setStaged(repo, (await git.snapshot(repo)).changes, true)).changes;
  };
  let seen = await staged('A\n');
  watch.start = (args) => { if (args.includes('commit')) { watch.start = () => {}; gitIn(repo, 'checkout', '-q', '-b', 'side'); } };
  const { made, failed } = await app.commit(repo, { message: 'mine', seen, branch: 'main' });
  assert.deepEqual([made.id, head('main')], [head('side'), was]);
  assert.match(failed.why, /made, but not on “main”: “side” was checked out/);
  // One that is checked out after it is no reason.
  seen = await staged('B\n');
  watch.end = (args) => { if (args.includes('commit')) { watch.end = () => {}; gitIn(repo, 'checkout', '-q', 'main'); } };
  assert.equal((await app.commit(repo, { message: 'again', seen, branch: 'side' })).failed, undefined);
});

test('Remove: an ignored file or a commit on no branch that comes during the look does not go unasked', needsGit, async (t) => {
  const { repo, fix, worktrees } = setUp(t);
  fs.writeFileSync(path.join(fix, 'old.log'), 'old\n');
  // What was written this moment is not relied on (git-place.js), and then no look goes ahead.
  const then = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(repo, '.git', 'config'), then, then);
  await new Promise((done) => { setTimeout(done, 60); });
  const seen = await worktrees.check(repo, fix);
  assert.deepEqual([seen.stays, seen.ignoredNames], [[], ['old.log']]);
  let came = after(['ls-files', '-v'], 1, () => fs.writeFileSync(path.join(fix, 'mine.log'), 'mine\n'));
  await assert.rejects(worktrees.remove(repo, fix, seen), /More would go with it now/);
  assert.ok(came());
  assert.equal(fs.readFileSync(path.join(fix, 'mine.log'), 'utf8'), 'mine\n');
  fs.rmSync(path.join(fix, 'mine.log'));
  // The last list of the files comes after the question about the filters, not beside it.
  let isEnd = false;
  let asked = 0;
  watch.end = (args) => {
    if (args.includes('--single-worktree')) isEnd = true;
    else if (isEnd && args.includes('config') && (asked += 1) === 1) fs.writeFileSync(path.join(fix, 'mine.log'), 'mine\n');
  };
  watch.late = (args) => (isEnd && args.includes('config') ? 150 : 0);
  await assert.rejects(worktrees.remove(repo, fix, seen), /More would go with it now/);
  assert.ok(asked);
  fs.rmSync(path.join(fix, 'mine.log'));
  came = after(['ls-files', '-v'], 1, () => { gitIn(fix, 'update-index', '--assume-unchanged', 'a.txt'); fs.writeFileSync(path.join(fix, 'a.txt'), 'hidden\n'); });
  await assert.rejects(worktrees.remove(repo, fix, seen), /told just now not to look/);
  assert.ok(came());
  gitIn(fix, 'update-index', '--no-assume-unchanged', 'a.txt');
  gitIn(fix, 'checkout', '-q', 'a.txt');
  // The last git that asks for such commits has its answer.
  came = after(['log', '--single-worktree'], 1, () => {
    gitIn(fix, 'checkout', '-q', '--detach');
    gitIn(fix, 'commit', '-q', '--allow-empty', '-m', 'on no branch');
    gitIn(fix, 'checkout', '-q', 'fix');
  });
  await assert.rejects(worktrees.remove(repo, fix, seen), /committed or checked out in it just now/);
  assert.ok(came());
  assert.equal(gitIn(fix, 'log', '-1', '--format=%s', 'HEAD@{1}'), 'on no branch');
  Object.assign(watch, { end() {}, late: () => 0 });
  const again = await worktrees.check(repo, fix);
  assert.equal(again.lost, 1);
  assert.deepEqual(await worktrees.remove(repo, fix, again), { branch: 'fix' });
});

test('a file among the refs that git takes for none is no branch', needsGit, async (t) => {
  const { repo } = setUp(t);
  const place = await git.placeOf(repo);
  const names = async () => [...(await branchesOf(place))?.ids.keys() || ['git is asked']].sort();
  assert.deepEqual(await names(), ['refs/heads/fix', 'refs/heads/main']);
  const heads = path.join(repo, '.git', 'refs', 'heads');
  for (const [name, text] of [['main (copy)', hashOf(repo)], ['zero', '0'.repeat(40)], ['half', hashOf(repo).slice(0, 17)], ['empty', ''], ['nul', '\0'.repeat(41)]]) {
    fs.writeFileSync(path.join(heads, name), text && `${text}\n`);
    assert.deepEqual(await names(), ['git is asked'], name);
    fs.rmSync(path.join(heads, name));
  }
  fs.writeFileSync(path.join(heads, 'main.lock'), '');
  assert.deepEqual(await names(), ['refs/heads/fix', 'refs/heads/main'], 'a git is writing it');
  fs.rmSync(path.join(heads, 'main.lock'));
  // HEAD at a branch that is another name for one.
  gitIn(repo, 'symbolic-ref', 'refs/heads/alias', 'refs/heads/main');
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/alias\n');
  assert.equal(await headOf(place), null);
});

test('with reftable git says which branches the worktrees have, and all are counted', async (t) => {
  const { repo, worktrees } = setUp(t);
  const { behind } = createBranchBehind({ worktrees, log });
  const place = await git.placeOf(repo);
  assert.deepEqual((await checkedOut(place)).sort(), ['fix', 'main']);
  setRef(repo, 'refs/remotes/origin/main', hashOf(repo, 'refs/heads/fix'));
  fs.mkdirSync(path.join(repo, '.git', 'reftable'));
  assert.equal(await checkedOut(place), null);
  assert.deepEqual((await behind(repo, { branches: 'trees' })).counts, { main: 1, fix: 0 });
});

test('a number that was counted while the older commits came or went is not kept', async (t) => {
  const commonDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-gap-'));
  t.after(() => fs.rmSync(commonDir, { recursive: true, force: true }));
  const counted = createCounted();
  const shallow = path.join(commonDir, 'shallow');
  let number = 2;
  const ask = async (during = () => {}) => (await counted({ commonDir }, 'main', ['a'], async () => { during(); return [['a', number]]; })).get('a');
  assert.equal(await ask(() => fs.writeFileSync(shallow, 'x\n')), 2);
  fs.rmSync(shallow);
  number = 9;
  assert.equal(await ask(), 9);
  number = 0;
  assert.equal(await ask(), 9, 'that one is kept');
});

test('at most twelve looks of git.js run at the same time, also after some that failed', async (t) => {
  const { repo } = setUp(t);
  let [now, most] = [0, 0];
  watch.start = () => { now += 1; most = Math.max(most, now); };
  watch.end = () => { now -= 1; };
  for (let round = 0; round < 2; round += 1) {
    const ended = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => git.read(['rev-parse', '--verify', '--quiet', i % 3 ? 'HEAD' : 'refs/heads/none'], repo)));
    assert.equal(ended.filter(({ status }) => status === 'rejected').length, 10);
  }
  assert.deepEqual([now, most], [0, 12]);
});

test('somebody at a random gap: no commit, file or stash is lost, and what is said is so', needsGit, async () => {
  for (const [i, only] of [...OPS, ...OPS].entries()) {
    const run = await oneRun(app, 7000 + i, { only });
    assert.deepEqual(run.findings.filter(({ isLate }) => !isLate), [], `seed ${run.seed} ${only}: ${run.acts.join(' + ')}; ${run.said}`);
  }
});
