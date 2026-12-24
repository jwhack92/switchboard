'use strict';
// Where each start of git takes most of a second (npm run smoke -- --slow-git): how many gits come
// one after the other, that what is read out of the files of a repository is what git says, and that
// a look with what was known before does not count when something is another by now.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/git-here'); // the gits are started on this thread, where they can be counted
require('../test-support/patient-git');
const starter = require('../git-off-main');
const LATE_MS = 60;
let calls = [];
let onStart = null; // is told of each git right before it starts
let lateMs = LATE_MS;
const { runGit } = starter;
/** Each git begins late, as on the computer this is about. */
starter.runGit = (file, args, options, done, ...rest) => {
  const call = { from: performance.now(), to: null, args };
  calls.push(call);
  let stop = () => {};
  setTimeout(() => {
    onStart?.(args);
    stop = runGit(file, args, options, (...answer) => { call.to = performance.now(); done(...answer); }, ...rest);
  }, lateMs);
  return () => stop();
};

const git = require('../git');
const { headOf, branchesOf, checkedOut } = require('../git-refs');
const { createCounted } = require('../git-counted');
const { setStaged } = require('../git-stage');
const { commit } = require('../git-commit');
const { createGitGraphService } = require('../git-graph-service');
const { createGitWorktrees } = require('../git-worktrees');
const { createGitLand } = require('../git-land');
const { createBranchBehind } = require('../branch-behind');
const { createPullMake } = require('../pull-make');
const { unmergedBranches } = require('../project-branches');
const { shapeOf, parseCalls, whoAsked } = require('../scripts/smoke/git-wrapper');
const { gitIn, configure, commitAll, repoWith, initRepo, hashOf } = require('../test-support/git-repo');

const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout || '') || [0, 0, 0];
const isNew = Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 41);
const needsGit = { skip: !Number(major) && 'git not installed' };
const needsNew = { skip: !isNew && 'needs Git 2.41' };
const log = { info() {}, warn() {} };

function folder(t) {
  const made = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-slow-')));
  t.after(() => fs.promises.rm(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  t.after(() => { onStart = null; lateMs = LATE_MS; });
  return made;
}
const write = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text);
/** Its config is a minute old: what was written this moment is not relied on (git-place.js). */
function makeRepo(t, files = { 'a.txt': 'a\n', 'b.txt': 'b\n' }) {
  const repo = repoWith(files, path.join(folder(t), 'repo'));
  settle(repo);
  return repo;
}
function settle(repo) {
  const then = new Date(Date.now() - 60_000);
  fs.utimesSync(path.join(repo, '.git', 'config'), then, then);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
}
/** { answer, steps, count } of act(): so many gits, and so many of them one after the other. */
async function during(act) {
  calls = [];
  const answer = await act();
  return { answer, ...shapeOf(calls), verbs: calls.map(({ args }) => args.join(' ')) };
}
const seenIn = async (repo, ...names) => (await git.snapshot(repo)).changes.filter(({ path: name }) => names.includes(name));

test('the Git tab: what was one git after the other goes at the same time', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  const first = await during(() => git.snapshot(repo));
  assert.equal(first.answer.changes.length, 1);
  assert.ok(first.steps <= 2, `the first list after ${first.steps}`);
  // The filters are asked for again after a while. The list does not wait for that.
  const now = performance.now();
  const clock = t.mock.method(performance, 'now', () => now + 11_000);
  calls = [];
  const [again, diff] = [await git.snapshot(repo), await (async () => { clock.mock.restore(); return git.fileDiff(repo, 'a.txt'); })()];
  assert.equal(again.changes.length, 1);
  assert.match(diff.diff, /^\+A$/m);
  const seen = await seenIn(repo, 'a.txt');
  const staged = await during(() => setStaged(repo, seen, true));
  assert.deepEqual([staged.answer.changes[0].code, staged.answer.left], ['M ', []]);
  assert.ok(staged.steps <= 3, `staged after ${staged.steps}`);
  const committed = await during(async () => commit(repo, { message: 'one', seen: staged.answer.changes }));
  assert.equal(committed.answer.made.subject, 'one');
  assert.ok(committed.steps <= 3, `committed after ${committed.steps}`);
});

test('a diff that is asked for after a while takes one step, and is not that of an older list', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  write(repo, 'new.txt', 'new\n');
  await git.snapshot(repo);
  const real = performance.now.bind(performance);
  let more = 11_000;
  t.mock.method(performance, 'now', () => real() + more);
  const { answer, steps, verbs } = await during(() => git.fileDiff(repo, 'a.txt'));
  assert.match(answer.diff, /^\+A$/m);
  assert.equal(steps, 1);
  assert.ok(verbs.some((one) => one.includes('status')), 'the list is looked at beside it');
  // Now it is in .gitignore, which no stamp of the file tells.
  more = 30_000;
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
  write(repo, '.git/info/exclude', 'new.txt\n');
  await assert.rejects(git.fileDiff(repo, 'new.txt'), /no changes any more/);
});

test('a filter the repository names since the last look does not run in the look that goes ahead', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=z\n' });
  const ran = path.join(repo, '.git', 'ran');
  write(repo, 'a.txt', 'A\n');
  await git.snapshot(repo);
  const real = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => real() + 11_000);
  configure(repo, { 'filter.z.clean': `touch '${ran.split(path.sep).join('/')}'; cat` });
  assert.deepEqual((await git.snapshot(repo)).filtersOff, ['z']);
  assert.match((await git.fileDiff(repo, 'a.txt')).diff, /^\+A$/m);
  assert.equal(fs.existsSync(ran), false);
});

test('a filter of the user that is another by now: the look that went ahead does not count', needsGit, async (t) => {
  const user = path.join(folder(t), 'user');
  const included = `${user}.inc`;
  configure(null, { 'include.path': included.split(path.sep).join('/') }, user, '');
  fs.writeFileSync(included, '');
  const before = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = user;
  t.after(() => { if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = before; });
  const then = new Date(Date.now() - 60_000);
  fs.utimesSync(user, then, then);
  const repo = makeRepo(t, { 'a.txt': 'a\n', '.gitattributes': '*.txt filter=z\n' });
  configure(repo, { 'filter.z.clean': 'tr A-Z a-z' }); // the repository names one, and so far the user does not
  settle(repo);
  write(repo, 'a.txt', 'A\n');
  assert.deepEqual((await git.snapshot(repo)).filtersOff, ['z']);
  // No config file git-place.js looks at has another time: only the included one says more.
  configure(null, { 'filter.z.clean': 'tr A-Z a-z' }, included, '');
  const real = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => real() + 11_000);
  assert.deepEqual((({ changes, filtersOff }) => [changes, filtersOff])(await git.snapshot(repo)), [[], []]);
});

test('HEAD and the branches out of the files are those git names, or nothing', needsGit, async (t) => {
  lateMs = 0;
  const repo = makeRepo(t);
  const place = await git.placeOf(repo);
  const same = async () => {
    const known = await branchesOf(place);
    const lines = gitIn(repo, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)', 'refs/heads', 'refs/remotes').split('\n').filter(Boolean).map((line) => line.split(' '));
    assert.deepEqual([...known.ids].sort(), lines.filter(([, , symref]) => !symref).map(([ref, id]) => [ref, id]).sort());
    assert.deepEqual([...known.symrefs].sort(), lines.filter(([, , symref]) => symref).map(([ref, , symref]) => [ref, symref]).sort());
    return known;
  };
  gitIn(repo, 'branch', 'team/größe');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  gitIn(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  assert.equal((await same()).isPlain, true);
  gitIn(repo, 'pack-refs', '--all');
  await same();
  write(repo, 'a.txt', 'A\n');
  commitAll(repo, 'on top of a packed one');
  await same();
  assert.deepEqual(await headOf(place), { head: hashOf(repo), branch: 'main' });
  gitIn(repo, 'branch', '-D', 'team/größe');
  await same();
  gitIn(repo, 'replace', '--graft', 'HEAD');
  assert.equal((await same()).isPlain, false, 'a count can change without another commit');
  gitIn(repo, 'pack-refs', '--all');
  assert.equal((await same()).isPlain, false);
  gitIn(repo, 'checkout', '-q', '--detach');
  assert.deepEqual(await headOf(place), { head: gitIn(repo, 'rev-parse', 'HEAD'), branch: '' });
  assert.deepEqual(await git.folderBranch(repo), { branch: '', detached: true, worktree: false });
  // What they do not say for sure is git's to say.
  write(repo, '.git/refs/heads/broken', 'nothing\n');
  assert.equal(await branchesOf(place), null);
  const empty = initRepo(folder(t));
  assert.equal(await headOf(await git.placeOf(empty)), null);
  assert.deepEqual(await git.folderBranch(empty), { branch: '', detached: false, worktree: false });
  write(repo, '.git/HEAD', 'ref: refs/heads/.invalid\n'); // as reftable leaves it there
  fs.mkdirSync(path.join(repo, '.git', 'reftable'));
  assert.deepEqual([await headOf(place), await branchesOf(place)], [null, null]);
});

test('a number between two commits is asked for once, and again when older commits have come', async (t) => {
  const commonDir = folder(t);
  const counted = createCounted();
  const asked = [];
  let isAsked, end;
  const [asking, ended] = [new Promise((done) => { isAsked = done; }), new Promise((done) => { end = done; })];
  const count = async (ids) => { asked.push(ids.join()); isAsked(); await ended; return ids.map((id) => [id, id.length]); };
  const first = counted({ commonDir }, 'main', ['a', 'bb'], count);
  await asking;
  const second = counted({ commonDir }, 'main', ['bb', 'ccc'], async (ids) => { end(); return count(ids); });
  const [one, two] = await Promise.all([first, second]);
  assert.deepEqual([[...one], [...two], asked], [[['a', 1], ['bb', 2]], [['bb', 2], ['ccc', 3]], ['a,bb', 'ccc']]);
  await counted({ commonDir }, 'main', ['a'], count);
  assert.equal(asked.length, 2);
  await counted({ commonDir }, 'other', ['a'], count);
  write(commonDir, 'shallow', 'x\n');
  await counted({ commonDir }, 'main', ['a'], count);
  await counted(null, 'main', ['a'], count);
  assert.deepEqual(asked.slice(2), ['a', 'a', 'a']);
  await assert.rejects(counted({ commonDir }, 'main', ['d'], async () => { throw new Error('late'); }), /late/);
  assert.equal((await counted({ commonDir }, 'main', ['d'], count)).get('d'), 1, 'no answer is not kept');
});

/** A repository with branches that part and meet, each checked out in a worktree or not, and an origin. */
function manyBranches(t, { trees = 4 } = {}) {
  const repo = makeRepo(t);
  configure(repo, { 'remote.origin.url': 'https://github.com/acme/harbor.git', 'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*' });
  settle(repo);
  const next = (message, ...parents) => gitIn(repo, 'commit-tree', ...parents.flatMap((one) => ['-p', one]), '-m', message, 'HEAD^{tree}');
  const root = hashOf(repo);
  const a = next('a', root), b = next('b', a), c = next('c', root), d = next('d', b, c), e = next('e', d), f = next('f', c);
  const set = (ref, id) => gitIn(repo, 'update-ref', ref, id);
  set('refs/heads/one', e); set('refs/heads/two', b); set('refs/heads/three', f); set('refs/heads/same', f);
  set('refs/remotes/origin/main', a);
  const at = path.dirname(repo);
  const places = ['one', 'two', 'three'].slice(0, trees).map((name) => { const place = path.join(at, name); gitIn(repo, 'worktree', 'add', '-q', place, name); return place; });
  const loose = path.join(at, 'loose');
  gitIn(repo, 'worktree', 'add', '-q', '--detach', loose, next('g', next('h', b)));
  return { repo, places: [repo, ...places, loose] };
}

test('Worktrees: one git counts what is only in each, and says what a git for each would', needsGit, async (t) => {
  lateMs = 0;
  const { repo } = manyBranches(t);
  const trees = createGitWorktrees({ log });
  const entries = await trees.list(repo);
  assert.equal(entries.length, 5);
  const { answer, verbs } = await during(() => Promise.all(entries.map((entry) => trees.details(repo, entry.path))));
  const wanted = entries.map(({ head, branch }) => Number(gitIn(repo, 'rev-list', '--count', head, '--not', ...(branch ? [`--exclude=${branch}`] : []), '--branches', '--remotes', '--tags', '--')));
  assert.deepEqual(answer.map(({ only }) => only), wanted);
  assert.ok(wanted.some((n) => n > 1) && wanted.includes(0), 'the example says something');
  assert.equal(verbs.filter((one) => one.includes('rev-list')).length, 1);
  assert.equal((await during(() => trees.list(repo))).verbs.length, 1, 'the last commits are known');
});

test('how far the branches are behind, and whether there is a pull request to make: a git each, and none the next time', needsNew, async (t) => {
  const { repo, places } = manyBranches(t);
  const worktrees = createGitWorktrees({ log });
  const { behind } = createBranchBehind({ worktrees, log });
  await git.placeOf(repo);
  const first = await during(() => behind(repo, { branches: 'trees' }));
  assert.deepEqual([first.count, first.answer.counts], [1, { main: 1, one: 0, two: 0, three: 1 }]);
  assert.deepEqual((await checkedOut(await git.placeOf(repo))).sort(), ['main', 'one', 'three', 'two']);
  await git.placeOf(places[1]);
  assert.deepEqual([(await during(() => behind(places[1]))).count, (await behind(places[1])).branch], [0, 'one']);
  const pulls = createPullMake({ log });
  const facts = await during(async () => (await Promise.all([pulls.facts(places[1]), pulls.facts(places[1])]))[1]);
  assert.equal(facts.count, 2, 'both wait for the same');
  assert.deepEqual([facts.answer.applies, facts.answer.commitCount, facts.answer.repo, facts.steps], [true, 4, 'acme/harbor', 1]);
  assert.equal((await during(() => pulls.facts(places[1]))).count, 0);
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', 'refs/heads/three');
  assert.equal((await behind(repo, { branches: ['two'] })).counts.two, 2, 'another main branch is counted anew');
  configure(repo, { 'remote.origin.url': 'https://example.com/acme/harbor.git' });
  assert.equal((await pulls.facts(places[1])).applies, false, 'another origin is seen');
});

test('the branches with open work are counted by the git that lists them', needsNew, async (t) => {
  lateMs = 0;
  const { repo } = manyBranches(t);
  gitIn(repo, 'update-ref', 'refs/heads/main', 'refs/remotes/origin/main');
  const { answer, verbs } = await during(() => unmergedBranches(repo));
  assert.equal(verbs.filter((one) => one.includes('rev-list')).length, 0);
  for (const { hash, ahead } of answer.branches) assert.equal(ahead, Number(gitIn(repo, 'rev-list', '--count', hash, '--not', 'refs/heads/main')));
  assert.equal(answer.branches.length, 4);
});

test('History: the list after one git, and one commit with its files after another', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  const hash = commitAll(repo, 'more');
  const service = createGitGraphService();
  await service.log(repo);
  const list = await during(() => service.log(repo));
  assert.deepEqual([list.steps, list.answer.commits.length, list.answer.repo.branch], [1, 2, 'main']);
  const { parents } = list.answer.commits[0];
  const one = await during(() => service.commit(repo, hash, { parents }));
  assert.deepEqual([one.steps, one.answer.files.map((file) => file.path), one.answer.commit.parents], [1, ['a.txt'], parents]);
  const wrong = await service.commit(repo, hash, { parents: [] });
  assert.deepEqual([wrong.files, wrong.commit], [one.answer.files, one.answer.commit], 'what the page says of the parents is not believed');
  await assert.rejects(service.commit(repo, hash, { parents: ['--help'] }), /not a commit hash/);
});

test('merge, Undo and a new worktree: fewer gits after each other, and the last looks still there', needsNew, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'branch', 'fix');
  const place = path.join(path.dirname(repo), 'fix');
  gitIn(repo, 'worktree', 'add', '-q', place, 'fix');
  write(place, 'new.txt', 'new\n');
  commitAll(place, 'fix');
  const worktrees = createGitWorktrees({ log });
  const land = createGitLand({ worktrees, log });
  const seen = await during(() => land.look(repo, { branches: ['fix'] }));
  assert.equal(seen.answer.sources[0].fits, true);
  assert.ok(seen.steps <= 4, `the look after ${seen.steps}`);
  const { target, sources: [one] } = seen.answer;
  const merged = await during(() => land.merge(repo, { into: target.branch, head: target.head, sources: [{ branch: 'fix', head: one.head, message: 'Merge it' }] }));
  assert.deepEqual([merged.answer.done, merged.answer.failed], [['fix'], undefined]);
  assert.ok(merged.steps <= 11, `merged after ${merged.steps}`);
  const at = (what) => merged.verbs.findLastIndex((verb) => verb.includes(what));
  const theMerge = at('merge --quiet');
  assert.ok(at('status') < at('ls-files -v') && at('ls-files -v') < theMerge && at('worktree list') < theMerge, 'the files first, then which of them git does not watch, and where the branch is');
  const undone = await during(() => land.undo(repo, merged.answer.undo));
  assert.equal(hashOf(repo), target.head);
  assert.ok(undone.steps <= 8, `undone after ${undone.steps}`);
  const plan = await during(() => worktrees.plan(repo));
  assert.ok(plan.steps <= 1, `the dialog after ${plan.steps}`);
  const made = await during(() => worktrees.add(repo, { name: 'more', from: plan.answer.from, target: path.join(path.dirname(repo), 'more') }));
  assert.deepEqual([made.answer.base, made.steps <= 4], [hashOf(repo), true], `made after ${made.steps}`);
});

test('a session that begins to work while the files are looked at a last time: nothing is merged', needsNew, async (t) => {
  lateMs = 0;
  const repo = makeRepo(t);
  const place = path.join(path.dirname(repo), 'fix');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'fix', place);
  write(place, 'new.txt', 'new\n');
  const head = commitAll(place, 'fix');
  let working = false;
  const worktrees = createGitWorktrees({ log, uses: () => [{ id: 's', folder: repo, running: true, working, at: 1 }] });
  const land = createGitLand({ worktrees, log });
  const was = hashOf(repo);
  let looks = 0;
  onStart = (args) => { if (args.includes('status') && (looks += 1) === 2) working = true; };
  const { done, failed } = await land.merge(repo, { into: 'main', head: was, sources: [{ branch: 'fix', head, message: 'Merge it' }] });
  assert.deepEqual([done, failed.why, hashOf(repo)], [[], 'A session or a task has begun to work in its folder.', was]);
});

test('the slow git of the smoke check: its lines, and how calls follow each other', () => {
  const text = ['+\t1\t10.0\t/r\tgit-land:look\t--no-pager --literal-pathspecs -c core.fsmonitor= -c a=b status -z', '+\t2\t10.1\t/r\t\tlog', '-\t1\t10.9', '-\t2\t11.0', '+\t1\t11.0\t/r\t\tdiff'].join('\n');
  const all = parseCalls(`${text}\n`);
  assert.deepEqual(all.map(({ args, to }) => [args, to]), [['status -z', 10_900], ['log', 11_000], ['diff', null]]);
  assert.deepEqual(shapeOf(all), { count: 3, atOnce: 2, steps: 2 });
  assert.deepEqual(shapeOf([]), { count: 0, atOnce: 0, steps: 0 });
  assert.equal(whoAsked('Error\n    at read (/a/git.js:1:2)\n    at async Object.look (/a/git-land.js:3:4)\n    at new Promise (<anonymous>)\n    at async read (/a/git-worktrees.js:5:6)\n    at async merge (/a/git-land-ipc.js:5:6)'), 'git-land:look < git-land-ipc:merge');
});
