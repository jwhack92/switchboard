'use strict';
// What a removed worktree takes with it (git-worktrees.js): nothing goes that
// the question did not name. Against real repositories in a temporary folder.
// The rules that are plain to see: git-worktrees.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../test-support/patient-git'); // before git.js
const { createGitWorktrees } = require('../git-worktrees');
const { walk, mountsIn } = require('../workers/walk-folder');
const { gitIn, commitAll, repoWith, worktreeWith } = require('../test-support/git-repo');

const log = { info() {}, warn() {} };
const write = (file, text = 'new\n') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

function setUp(t, options = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-worktrees-loss-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith({ 'a.txt': 'one\n', '.gitignore': 'node_modules/\n*.log\n*.db\n.env*\nout/\n' }, path.join(base, 'repo'));
  const at = (name) => path.join(base, name);
  const make = (name, ...more) => { if (more.length) gitIn(repo, 'worktree', 'add', '-q', ...more, at(name)); else worktreeWith(repo, at(name), name); return at(name); };
  return { base, repo, at, make, trees: createGitWorktrees({ log, ...options }) };
}
function commitIn(place, name) {
  write(path.join(place, `${name}.txt`));
  return commitAll(place, name);
}

test.describe('what goes with a worktree', { concurrency: 4 }, () => {
test('commits that only the history of its HEAD still has are named, and those that another place has are not', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  // Made on no branch, and then the branch was checked out again.
  gitIn(place, 'checkout', '-q', '--detach');
  const lost = commitIn(place, 'forgotten work');
  gitIn(place, 'checkout', '-q', 'fix');
  // These stay: in the history of the branch, on a tag, in a stash.
  commitIn(place, 'first try');
  gitIn(place, 'commit', '-q', '--amend', '-m', 'second try');
  gitIn(place, 'checkout', '-q', '--detach');
  commitIn(place, 'tagged');
  gitIn(place, 'tag', 'kept');
  gitIn(place, 'checkout', '-q', 'fix');
  write(path.join(place, 'a.txt'), 'put away\n');
  gitIn(place, 'stash', '-q');
  const seen = await trees.check(repo, place);
  assert.deepEqual([seen.stays, seen.lost, seen.lostNames], [[], 1, [`${gitIn(repo, 'rev-parse', '--short', lost)} forgotten work`]]);
  await trees.remove(repo, place, seen);
  assert.equal(gitIn(repo, 'show', 'stash@{0}:a.txt'), 'put away');
  // One made since the question is not what was agreed to.
  const other = make('other');
  const before = await trees.check(repo, other);
  assert.equal(before.lost, 0);
  gitIn(other, 'checkout', '-q', '--detach');
  commitIn(other, 'later');
  gitIn(other, 'checkout', '-q', 'other');
  await assert.rejects(trees.remove(repo, other, before), /more would go/i);
  assert.ok(fs.existsSync(other));
});

test('what is known of one without a folder: the commits that go when it is forgotten', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  gitIn(place, 'checkout', '-q', '--detach');
  commitIn(place, 'forgotten work');
  gitIn(place, 'checkout', '-q', 'fix');
  fs.rmSync(place, { recursive: true });
  const facts = await trees.details(repo, place);
  assert.deepEqual([facts.only, facts.lost], [0, 1]);
});

test('of the ignored files the ones that nobody can make again are named first', async (t) => {
  const { repo, make, trees } = setUp(t);
  write(path.join(repo, '.git', 'info', 'exclude'), 'build/\ncoverage/\ndeps/node_modules/*\nnotes/\n');
  const place = make('fix');
  for (const name of ['build/x.js', 'coverage/y', 'node_modules/z/index.js', 'out/w', '1.log', '2.log', '3.log', 'notes/plan.md', 'sub/shop.db', 'sub/.env.local']) write(path.join(place, name));
  for (let i = 0; i < 400; i += 1) write(path.join(place, 'deps/node_modules', `m${i}.js`));
  const seen = await trees.check(repo, place);
  assert.deepEqual(seen.stays, []);
  assert.deepEqual(seen.ignoredNames, ['sub/.env.local', 'sub/shop.db', 'notes/', '1.log', '2.log', '3.log', 'build/', 'coverage/', 'deps/node_modules/', 'node_modules/']);
  assert.equal(seen.ignored, 11); // a folder of packages counts as one, however Git lists it
});

test('an ignored file that comes after the question keeps the folder', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  write(path.join(place, 'debug.log'));
  const seen = await trees.check(repo, place);
  write(path.join(place, '.env'), 'KEY=invented\n');
  await assert.rejects(trees.remove(repo, place, seen), /more would go/i);
  assert.ok(fs.existsSync(path.join(place, '.env')));
  const again = await trees.check(repo, place);
  assert.deepEqual(again.ignoredNames, ['.env', 'debug.log']);
  // Less than was agreed to is no reason to ask again.
  fs.rmSync(path.join(place, 'debug.log'));
  await trees.remove(repo, place, again);
  assert.ok(!fs.existsSync(place));
});

test('one between two cherry-picks stays, and patches half applied are called that', async (t) => {
  const { repo, make, trees } = setUp(t);
  const from = make('from');
  for (const text of ['x\n', 'y\n']) { write(path.join(from, 'a.txt'), text); gitIn(from, 'commit', '-q', '-am', 'change'); }
  const place = make('fix');
  write(path.join(place, 'a.txt'), 'mine\n');
  gitIn(place, 'commit', '-q', '-am', 'mine');
  assert.throws(() => gitIn(place, 'cherry-pick', 'from~1', 'from'));
  write(path.join(place, 'a.txt'), 'settled\n');
  gitIn(place, 'commit', '-q', '-am', 'the first one'); // the second one is still to come
  assert.match((await trees.check(repo, place)).stays.join(), /^A series of cherry-picks or reverts is not finished in it\.$/);
  gitIn(place, 'cherry-pick', '--quit');

  const patch = path.join(path.dirname(repo), 'one.patch');
  fs.writeFileSync(patch, gitIn(repo, 'format-patch', '-1', '--stdout', 'from') + '\n');
  assert.throws(() => gitIn(place, 'am', patch));
  assert.match((await trees.check(repo, place)).stays.join(), /^A series of patches \(git am\) is not finished in it\.$/);
});

test('a commit on a tag is not lost', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('loose', '--detach');
  commitIn(place, 'released');
  gitIn(place, 'tag', 'v1');
  const seen = await trees.check(repo, place);
  assert.deepEqual([seen.stays, seen.only], [[], 0]);
  await trees.remove(repo, place, seen);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%s', 'v1'), 'released');
});

test('a new file whose name differs only by case is seen where the disk tells them apart', { skip: process.platform !== 'linux' && 'the disk decides' }, async (t) => {
  const { repo, make, trees } = setUp(t);
  gitIn(repo, 'config', 'core.ignorecase', 'true'); // as in a repository that came from Windows
  const place = make('fix');
  write(path.join(place, 'A.txt'), 'only here\n');
  assert.deepEqual((await trees.check(repo, place)).stays, ['1 file is not tracked by Git: A.txt.']);
});

test('a folder of another disk and a bare repository inside are found', (t) => {
  const { at } = setUp(t);
  const top = at('plain');
  write(path.join(top, 'node_modules', 'big', 'x.js'));
  for (const name of ['objects/info/x', 'refs/heads/main', 'HEAD']) write(path.join(top, 'store', 'lib.git', name));
  const other = path.join(top, 'node_modules', 'big');
  const lstat = fs.lstatSync;
  // A second disk takes a right that a test does not have.
  t.mock.method(fs, 'lstatSync', (file, ...more) => { const stat = lstat(file, ...more); if (file === other) stat.dev = 987654n; return stat; });
  const found = walk(top);
  assert.deepEqual(found.mounts, [path.join('node_modules', 'big')]);
  assert.deepEqual(found.repositories, [path.join('store', 'lib.git')]);
  assert.deepEqual(walk(at('repo')).mounts, []);
});

test('a folder that is mounted from the same disk is found', () => {
  const table = '30 1 8:1 / / rw - ext4 /dev/sda1 rw\n31 30 8:1 /home/x /work/fix/a\\040b rw - ext4 /dev/sda1 rw\n32 30 8:1 /y /work/fix-2/c rw - ext4 /dev/sda1 rw\n';
  assert.deepEqual(mountsIn('/work/fix', table), ['a b']);
});

test('nothing goes on for a view that is closed', async (t) => {
  const { repo, make, trees } = setUp(t);
  const places = [];
  for (let i = 0; i < 8; i += 1) places.push(make(`fix${i}`));
  const started = [];
  const git = { ...require('../git') };
  const { runBounded } = git;
  git.runBounded = (args, cwd, options) => { if (args.includes('status')) started.push(cwd); return runBounded(args, cwd, options); };
  const slow = createGitWorktrees({ log, git });
  const looking = slow.mergedOnes(repo, 7);
  while (!started.length) await new Promise((resolve) => setTimeout(resolve, 5));
  slow.stop(7);
  await assert.rejects(looking, /^Error: stopped$/);
  await new Promise((resolve) => setTimeout(resolve, 700));
  // Two are looked at in one go, and the second one may be about to ask when the first one hears of the stop.
  assert.ok(started.length <= 2, String(started.length));
  // One that is asked for later is not stopped, and a removal never is.
  const seen = await slow.check(repo, places[0], 7);
  assert.deepEqual(seen.stays, []);
  const going = slow.remove(repo, places[0], seen);
  slow.stop(7);
  await going;
  assert.ok(trees && !fs.existsSync(places[0]));
});

test('a new one that fails half way leaves nothing behind, and takes nothing that was there', async (t) => {
  const { repo, at, trees } = setUp(t);
  const spec = { name: 'feat/new', from: 'refs/heads/main', target: path.join(at('deep'), 'down', 'new') };
  const traces = () => [fs.existsSync(at('deep')), gitIn(repo, 'branch', '--list', 'feat/new'), gitIn(repo, 'worktree', 'list').split('\n').length];
  // A file that cannot be written: Git itself takes the folder away, but not the branch.
  gitIn(repo, 'config', 'filter.broken.smudge', 'false');
  gitIn(repo, 'config', 'filter.broken.required', 'true');
  write(path.join(repo, '.git', 'info', 'attributes'), 'a.txt filter=broken\n');
  await assert.rejects(trees.add(repo, spec), /smudge filter broken failed/);
  assert.deepEqual(traces(), [false, '', 1]);
  fs.rmSync(path.join(repo, '.git', 'info', 'attributes'));
  // A hook that says no: Git leaves both.
  const hook = path.join(repo, '.git', 'hooks', 'post-checkout');
  write(hook, '#!/bin/sh\necho no such luck >&2\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  await assert.rejects(trees.add(repo, spec), /no such luck/);
  assert.deepEqual(traces(), [false, '', 1]);
  // A folder that was there stays, empty as it is.
  fs.mkdirSync(at('deep'));
  await assert.rejects(trees.add(repo, spec), /no such luck/);
  assert.deepEqual(traces(), [true, '', 1]);
  assert.deepEqual(fs.readdirSync(at('deep')), []);
  // What the hook made a link to is not gone through.
  write(path.join(at('shared'), 'keep.js'));
  // By Node: ln -s of Git for Windows makes a copy.
  write(at('link.js'), `require('fs').symlinkSync(${JSON.stringify(at('shared'))}, 'node_modules', 'junction');`);
  write(hook, `#!/bin/sh\n'${process.execPath.replaceAll('\\', '/')}' '${at('link.js').replaceAll('\\', '/')}'\nexit 1\n`);
  await assert.rejects(trees.add(repo, spec), /is still there/);
  assert.ok(fs.existsSync(path.join(at('shared'), 'keep.js')) && fs.existsSync(spec.target));
  assert.ok(gitIn(repo, 'branch', '--list', 'feat/new'));
});

test('a new one where a worktree was whose folder is gone: said so, and nothing is made', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  fs.rmSync(place, { recursive: true });
  await assert.rejects(trees.add(repo, { name: 'again', from: 'refs/heads/main', target: place }), /still on Git's list/);
  assert.equal(gitIn(repo, 'branch', '--list', 'again'), '');
});

});
