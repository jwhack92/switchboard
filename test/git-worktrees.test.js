'use strict';
// git-worktrees.js and its channel: which worktree can go, against real
// repositories in a temporary folder. The page in the real app: scripts/smoke/worktrees.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { createGitWorktrees, parseList } = require('../git-worktrees');
const { registerGitWorktreesIpc } = require('../git-worktrees-ipc');
const networkLink = require('../network-link');
const { fileKey } = require('../file-identity');
const { walk } = require('../workers/walk-folder');
const { branchNameProblem, folderNameOf } = require('../public/branch-name');
const { gitIn, configure, initRepo, commitAll, hashOf, repoWith, worktreeWith } = require('../test-support/git-repo');

const log = { info() {}, warn() {} };

function setUp(t, options = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-worktrees-')));
  t.after(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith({ 'a.txt': 'one\n', 'sub/b.txt': 'two\n', '.gitignore': 'node_modules/\n*.log\n' }, path.join(base, 'repo'));
  const at = (name) => path.join(base, name);
  const make = (name, ...more) => { if (more.length) gitIn(repo, 'worktree', 'add', '-q', ...more, at(name)); else worktreeWith(repo, at(name), name); return at(name); };
  const write = (file, text = 'new\n') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  return { base, repo, at, make, write, trees: createGitWorktrees({ log, ...options }) };
}

/** A link to a folder. On Windows a junction, which needs no right of its own. */
const linkTo = (target, link) => fs.symlinkSync(target, link, 'junction');

/** Says no in check() and in remove() for this reason, and the folder is still there. */
async function stays(trees, repo, place, reason) {
  const seen = await trees.check(repo, place);
  assert.equal(seen.stays.length, 1, seen.stays.join(' | '));
  assert.match(seen.stays[0], reason);
  await assert.rejects(trees.remove(repo, place, seen), (err) => reason.test(err.message));
  assert.ok(fs.existsSync(path.join(place, 'a.txt')), 'the folder is still there');
  assert.ok(gitIn(repo, 'worktree', 'list').includes(path.basename(place)));
}

async function removes(trees, repo, place) {
  const seen = await trees.check(repo, place);
  assert.deepEqual(seen.stays, []);
  await trees.remove(repo, place, seen);
  assert.ok(!fs.existsSync(place));
  return seen;
}

test.describe('worktrees', { concurrency: 4 }, () => {

test('a clean one goes, its branch stays, and what Git ignores is named before', async (t) => {
  const removed = [];
  const { repo, make, write, trees } = setUp(t, { onRemoved: async (place) => { removed.push(place); } });
  const place = make('fix');
  write(path.join(place, 'c.txt'));
  const head = commitHere(place);
  write(path.join(place, 'node_modules', 'x', 'index.js'));
  write(path.join(place, 'debug.log'));
  const seen = await removes(trees, repo, place);
  assert.deepEqual([seen.branch, seen.head, seen.only, seen.ignored, seen.ignoredNames.sort()], ['fix', head, 1, 2, ['debug.log', 'node_modules/']]);
  assert.equal(hashOf(repo, 'refs/heads/fix'), head);
  assert.deepEqual(removed, [place]);
});

test('before a checkout of a project goes on Windows: what runs in it and what a link leads to stop it, and links inside are taken out', async (t) => {
  const uses = [];
  const { base, make, write, trees } = setUp(t, { uses: () => uses });
  const place = make('fix');
  const ready = (platform = 'win32') => trees.readyToGo(place, { platform });
  write(path.join(place, 'node_modules', 'x', 'index.js'));
  const inner = path.join(place, 'node_modules', 'y');
  linkTo(path.join(place, 'node_modules', 'x'), inner);
  const putBack = await ready();
  assert.equal(fs.existsSync(inner), false);
  await putBack();
  assert.equal(fs.existsSync(path.join(inner, 'index.js')), true);

  uses.push({ folder: path.join(place, 'sub'), running: true });
  await assert.rejects(ready(), /A session runs in it/);
  uses[0].running = false;
  write(path.join(base, 'mine', 'a.txt'));
  linkTo(path.join(base, 'mine'), path.join(place, 'node_modules', 'out'));
  await assert.rejects(ready(), /leads out of it: node_modules.out/);
  await ready('linux'); // git there takes a link for a link
});

test('one that was being made when the app ended is taken back with its branch, and a whole one stays', async (t) => {
  const { repo, at, trees } = setUp(t);
  const start = hashOf(repo, 'HEAD');
  const made = (name) => ({ main: repo, place: at(name), key: fileKey(at(name)), name, start, folders: [] });
  const gitDir = (name) => path.join(repo, '.git', 'worktrees', name);
  const add = (name) => gitIn(repo, 'worktree', 'add', '-q', '--lock', '--reason', 'initializing', '-b', name, at(name));

  add('half'); // as Git leaves it: locked, without its index, some files there
  fs.renameSync(path.join(gitDir('half'), 'index'), path.join(gitDir('half'), 'index.lock'));
  fs.unlinkSync(path.join(at('half'), 'a.txt'));
  gitIn(repo, 'branch', 'only-the-branch');
  add('whole');
  for (const name of ['half', 'only-the-branch', 'whole']) await trees.finishAdd(made(name));
  assert.deepEqual(gitIn(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').trim().split(/\r?\n/).sort(), ['main', 'whole']);
  assert.deepEqual([fs.existsSync(at('half')), fs.existsSync(gitDir('half')), fs.existsSync(path.join(at('whole'), 'a.txt'))], [false, false, true]);
  assert.equal((await trees.list(repo)).find((entry) => entry.branch === 'whole').locked, null);

  // Somebody has gone on with the name since: their commit stays.
  gitIn(repo, 'branch', 'later');
  gitIn(repo, 'update-ref', 'refs/heads/later', gitIn(repo, 'commit-tree', '-p', 'HEAD', '-m', 'theirs', 'HEAD^{tree}').trim());
  await trees.finishAdd(made('later')).catch(() => {});
  assert.ok(hashOf(repo, 'refs/heads/later'));
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'moved', at('another place'));
  await trees.finishAdd(made('moved'));
  assert.equal(hashOf(repo, 'refs/heads/moved'), start);
});

test('the main folder stays', async (t) => {
  const { repo, make, trees } = setUp(t);
  make('fix');
  await stays(trees, repo, repo, /^This is the main folder of the repository\.$/);
  // Asked from a worktree it is the main one all the same.
  await stays(trees, path.join(path.dirname(repo), 'fix'), repo, /main folder/);
});

test('one that a scheduled task starts in stays, by the name of the task; one in another folder does not count', async (t) => {
  let schedules = [];
  const { repo, make, at, trees } = setUp(t, { schedules: () => schedules });
  const place = make('fix');
  schedules = [{ label: 'Nightly look', projectPath: path.join(place, 'sub') }];
  await stays(trees, repo, place, /^A scheduled task starts in it: Nightly look\. Turn it off first\.$/);
  schedules = [{ label: 'Nightly look', projectPath: at('fix-2') }, { label: 'Main', projectPath: repo }];
  await removes(trees, repo, place);
});

test('one with a running session or task stays, also when the session is in a subfolder', async (t) => {
  let used = [];
  let tasks = [];
  const { repo, make, at, trees } = setUp(t, { uses: () => used, tasks: () => tasks });
  const place = make('fix');
  used = [{ folder: path.join(place, 'sub'), running: true, at: 5 }];
  await stays(trees, repo, place, /^A session is running in it\.$/);
  used = [{ folder: place, running: true, at: 5 }, { folder: place, running: true, at: 6 }, { folder: at('fix-2'), running: true, at: 9 }];
  await stays(trees, repo, place, /^2 sessions are running in it\.$/);
  used = [{ folder: place, running: false, at: 7 }];
  tasks = [{ label: 'dev', projectPath: place }];
  await stays(trees, repo, place, /^A task is running in it: dev\.$/);
  tasks = [];
  assert.deepEqual((await trees.list(repo))[1].sessions, { count: 1, running: 0, at: 7, tasks: [] });
  // One that starts after the question.
  const seen = await trees.check(repo, place);
  used = [{ folder: place, running: true, at: 8 }];
  await assert.rejects(trees.remove(repo, place, seen), /session is running/);
  used = [];
  await removes(trees, repo, place);
});

test('a session that starts while the folder is looked through keeps it', async (t) => {
  let asked = 0;
  const { repo, make, trees } = setUp(t, { uses: () => (++asked < 3 ? [] : [{ folder: place, running: true, at: 1 }]) });
  const place = make('fix');
  const seen = await trees.check(repo, place); // 1; remove() asks at its beginning, 2, and after the look, 3
  await assert.rejects(trees.remove(repo, place, seen), /session is running/);
  assert.equal(asked, 3);
  assert.ok(fs.existsSync(place));
});

test('text that is typed in a file of it and not saved keeps it, and nothing else does', async (t) => {
  let files = [];
  const { repo, make, at, trees } = setUp(t, { unsaved: async () => files });
  const place = make('fix');
  files = [path.join(place, 'a.txt'), path.join(place, 'a.txt')];
  await stays(trees, repo, place, /^Text that you typed in Switchboard is not saved: a\.txt\.$/);
  files = [path.join(repo, 'a.txt'), path.join(at('fix-2'), 'a.txt')];
  await removes(trees, repo, place);
});

test('looked at once more before a session is stopped for it: what is new since the question is told, and nothing is removed', async (t) => {
  const { repo, make, write, trees } = setUp(t, { uses: () => [{ id: 's', folder: path.join(repo, '..', 'fix'), running: true, at: 1 }] });
  const place = make('fix');
  const seen = await trees.check(repo, place, null, { atRest: ['s'] });
  assert.deepEqual([seen.stays, seen.sessions], [[], 1]);
  const again = () => trees.check(repo, place, null, { atRest: ['s'], seen });
  assert.deepEqual(await again(), { ready: true });
  write(path.join(place, 'debug.log'));
  await assert.rejects(again(), /^Error: More would go with it now/);
  write(path.join(place, 'new.txt'));
  await assert.rejects(again(), /1 file is not tracked by Git: new\.txt/);
  fs.rmSync(path.join(place, 'new.txt'));
  fs.rmSync(path.join(place, 'debug.log'));
  commitHere(place);
  await assert.rejects(again(), /another branch or commit/);
  assert.ok(fs.existsSync(place));
});

test('a commit that only a ref of the worktree itself holds is named', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  gitIn(place, 'commit', '-q', '--allow-empty', '-m', 'Kept aside');
  gitIn(place, 'update-ref', 'refs/worktree/aside', 'HEAD');
  gitIn(place, 'reset', '-q', '--hard', 'HEAD~1');
  gitIn(place, 'reflog', 'expire', '--expire=now', '--all');
  const seen = await trees.check(repo, place);
  assert.deepEqual([seen.stays, seen.lost, /Kept aside$/.test(seen.lostNames[0])], [[], 1, true]);
});

test('a locked one stays, with the reason', async (t) => {
  const { repo, make, trees } = setUp(t);
  const place = make('fix');
  gitIn(repo, 'worktree', 'lock', '--reason', 'on a stick', place);
  await stays(trees, repo, place, /^It is locked: “on a stick”/);
  gitIn(repo, 'worktree', 'unlock', place);
  gitIn(repo, 'worktree', 'lock', place);
  await stays(trees, repo, place, /^It is locked\. /);
});

test('one with files not committed stays: changed, staged, deleted', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('fix');
  write(path.join(place, 'a.txt'), 'other\n');
  await stays(trees, repo, place, /^1 file is not committed: a\.txt\.$/);
  write(path.join(place, 'new.txt'));
  gitIn(place, 'add', '-A');
  fs.rmSync(path.join(place, 'sub', 'b.txt'));
  await stays(trees, repo, place, /^3 files are not committed: /);
});

test('one with files Git does not track stays, also where the config hides them', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('fix');
  configure(repo, { 'status.showUntrackedFiles': 'no' });
  for (const name of ['1.txt', '2.txt', '3.txt', '4.txt', '5.txt']) write(path.join(place, 'notes', name));
  await stays(trees, repo, place, /^5 files are not tracked by Git: notes\/1\.txt, notes\/2\.txt, notes\/3\.txt and 2 more\.$/);
});

test('one with changes that Git was told not to look for stays', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('fix');
  gitIn(place, 'update-index', '--assume-unchanged', 'a.txt');
  write(path.join(place, 'a.txt'), 'only here\n');
  await stays(trees, repo, place, /^Git was told not to look for changes in 1 file: a\.txt\.$/);
  gitIn(place, 'update-index', '--no-assume-unchanged', 'a.txt');
  gitIn(place, 'checkout', '-q', '--', 'a.txt');
  gitIn(place, 'update-index', '--skip-worktree', 'sub/b.txt');
  await stays(trees, repo, place, /told not to look .* sub\/b\.txt/);
  fs.rmSync(path.join(place, 'sub'), { recursive: true }); // as a sparse checkout leaves it out
  await removes(trees, repo, place);
});

test('one with a link that leads out of it stays, and what is behind the link too', async (t) => {
  const { repo, make, at, write, trees } = setUp(t);
  const place = make('fix');
  write(path.join(at('shared'), 'keep.js'));
  linkTo(at('shared'), path.join(place, 'node_modules')); // "node_modules/" ignores a folder only
  write(path.join(repo, '.git', 'info', 'exclude'), 'node_modules\n');
  await stays(trees, repo, place, /^It has a link that leads out of it: node_modules\./);
  fs.unlinkSync(path.join(place, 'node_modules'));
  linkTo(at('shared'), path.join(place, 'debug.log'));
  await stays(trees, repo, place, /leads out of it: debug\.log/);
  fs.unlinkSync(path.join(place, 'debug.log'));
  // Deep inside, and to a folder that is not there.
  fs.mkdirSync(path.join(place, 'node_modules', 'x'), { recursive: true });
  linkTo(at('nowhere'), path.join(place, 'node_modules', 'x', 'y'));
  await stays(trees, repo, place, /leads out of it: node_modules.x.y/);
  fs.unlinkSync(path.join(place, 'node_modules', 'x', 'y'));
  // Those that stay inside are no reason, and are not followed in a circle either, by git least of all.
  linkTo(place, path.join(place, 'node_modules', 'x', 'top'));
  fs.mkdirSync(path.join(place, 'node_modules', 'y'));
  linkTo(path.join(place, 'node_modules', 'y'), path.join(place, 'node_modules', 'x', 'y'));
  linkTo(path.join(place, 'node_modules', 'x'), path.join(place, 'node_modules', 'y', 'x'));
  await removes(trees, repo, place);
  assert.ok(fs.existsSync(path.join(at('shared'), 'keep.js')));
});

test('the links inside are there again when git refuses in the end', async (t) => {
  const real = { ...git, run: async (args, ...more) => { if (args.includes('remove')) throw new Error('git says no'); return git.run(args, ...more); } };
  const { repo, make, trees } = setUp(t, { git: real });
  const place = make('fix');
  fs.mkdirSync(path.join(place, 'node_modules', 'x'), { recursive: true });
  linkTo(path.join(place, 'sub'), path.join(place, 'node_modules', 'x', 'sub'));
  const seen = await trees.check(repo, place);
  await assert.rejects(trees.remove(repo, place, seen), /git says no/);
  assert.equal(fs.readFileSync(path.join(place, 'node_modules', 'x', 'sub', 'b.txt'), 'utf8').trim(), 'two');
});

test('one that holds another worktree or repository stays, also where Git ignores it', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('fix');
  write(path.join(repo, '.git', 'info', 'exclude'), 'inner/\nvendor/\n');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'inner', path.join(place, 'inner'));
  await stays(trees, repo, place, /^Another worktree is inside it: inner\.$/);
  await removes(trees, repo, path.join(place, 'inner'));
  initRepo(path.join(place, 'vendor', 'lib'));
  await stays(trees, repo, place, /^Another repository is inside it: vendor.lib\.$/);
});

test('one that is on no branch stays while its commits are nowhere else', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('loose', '--detach');
  write(path.join(place, 'c.txt'));
  gitIn(place, 'add', '-A');
  gitIn(place, 'commit', '-q', '-m', 'on no branch');
  await stays(trees, repo, place, /^1 commit is on no branch and would be lost\.$/);
  gitIn(repo, 'branch', 'saved', hashOf(place));
  await removes(trees, repo, place);
});

test('one in the middle of a merge or with submodules stays', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const place = make('fix');
  write(path.join(gitIn(place, 'rev-parse', '--absolute-git-dir'), 'MERGE_HEAD'), hashOf(repo) + '\n');
  await stays(trees, repo, place, /^A merge is not finished in it\.$/);
  const other = make('subs');
  write(path.join(other, '.gitmodules'), '');
  gitIn(other, 'add', '-A');
  gitIn(other, 'commit', '-q', '-m', 'modules');
  await stays(trees, repo, other, /^It has submodules/);
});

test('one that changed since the question stays, and one that is no worktree is not touched', async (t) => {
  const { repo, at, make, write, trees } = setUp(t);
  const place = make('fix');
  const seen = await trees.check(repo, place);
  write(path.join(place, 'c.txt'));
  gitIn(place, 'add', '-A');
  gitIn(place, 'commit', '-q', '-m', 'later');
  await assert.rejects(trees.remove(repo, place, seen), /another branch or commit now/);
  await assert.rejects(trees.remove(repo, place), /another branch or commit now/);
  write(path.join(at('plain'), 'a.txt'));
  await assert.rejects(trees.remove(repo, at('plain'), seen), /not in the list/);
  assert.ok(fs.existsSync(path.join(at('plain'), 'a.txt')) && fs.existsSync(place));
  // Its folder was replaced by another repository's.
  fs.rmSync(place, { recursive: true });
  repoWith({ 'a.txt': 'one\n' }, place);
  await stays(trees, repo, place, /^The folder belongs to another repository\.$/);
});

test('the list: last commit, sessions, files not committed, commits that are only there', async (t) => {
  const { repo, at, make, write, trees } = setUp(t, { uses: () => [{ folder: repoPath, running: true, at: 3 }] });
  const repoPath = repo;
  const place = make('größe/fix', '-b', 'größe/fix');
  write(path.join(place, 'c.txt'));
  gitIn(place, 'add', '-A');
  gitIn(place, 'commit', '-q', '-m', 'Mend the gate');
  write(path.join(place, 'd.txt'));
  write(path.join(place, 'a.txt'), 'x');
  const list = await trees.list(repo);
  assert.deepEqual(list.map((one) => [one.path, one.branch, one.main, one.gone, one.sessions.running]), [[repo, 'main', true, false, 1], [at('größe/fix'), 'größe/fix', false, false, 0]]);
  assert.equal(list[1].commit.subject, 'Mend the gate');
  assert.ok(Math.abs(Date.now() - list[1].commit.at) < 600_000);
  const facts = await trees.details(repo, place);
  assert.deepEqual([facts.changed, facts.untracked, facts.only, facts.stays.length], [1, 1, 1, 2]);
  // On another branch as well, or pushed: not only there.
  gitIn(repo, 'update-ref', 'refs/remotes/origin/fix', 'refs/heads/größe/fix');
  assert.equal((await trees.details(repo, place)).only, 0);
  assert.ok(trees.knows(repo, place) && !trees.knows(repo, at('elsewhere')));
  write(path.join(place, 'large.log'), 'x'.repeat(20_000)); // NTFS has room for a small one beside its name
  const { bytes } = await trees.size(repo, place, 1);
  assert.ok(bytes >= 16_384, String(bytes));
});

test('clean up offers those that can go and are merged, and names the merged ones that stay', async (t) => {
  const { repo, make, write, trees } = setUp(t);
  const commit = (place) => { write(path.join(place, `${path.basename(place)}.txt`)); commitAll(place, 'work'); };
  const [merged, open, dirty] = [make('merged'), make('open'), make('dirty')];
  make('loose', '--detach');
  for (const place of [merged, open, dirty]) commit(place);
  gitIn(repo, 'merge', '-q', '--no-edit', 'merged', 'dirty');
  write(path.join(dirty, 'more.txt'));
  const found = await trees.mergedOnes(repo);
  assert.deepEqual([found.main, found.safe.map((one) => one.path), found.staying.map((one) => [one.path, one.stays])],
    ['main', [merged], [[dirty, ['1 file is not tracked by Git: more.txt.']]]]);
  assert.equal(found.safe[0].commit.subject, 'work');
});

test('those whose folder is gone are forgotten only as they were named', async (t) => {
  const { repo, make, trees } = setUp(t);
  const [one, two, kept] = [make('one'), make('two'), make('kept')];
  gitIn(repo, 'worktree', 'lock', kept);
  for (const place of [one, two, kept]) fs.rmSync(place, { recursive: true });
  assert.deepEqual((await trees.list(repo)).filter((entry) => entry.gone).map((entry) => entry.path).sort(), [one, two]);
  await assert.rejects(trees.prune(repo, [one]), /has changed meanwhile/);
  assert.equal((await trees.list(repo)).length, 4);
  assert.deepEqual(await trees.prune(repo, [two, one]), { count: 2 });
  assert.deepEqual((await trees.list(repo)).map((entry) => entry.path), [repo, kept]);
  assert.ok(gitIn(repo, 'branch', '--list', 'one'));
});

test('a new one begins where it was told to, and follows no branch it could push to', async (t) => {
  const { repo, base, at, write, trees } = setUp(t);
  gitIn(repo, 'update-ref', 'refs/remotes/origin/side', 'HEAD');
  configure(repo, { 'remote.origin.url': 'x', 'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*' });
  const start = hashOf(repo);
  write(path.join(repo, 'c.txt'));
  commitAll(repo, 'later');
  const plan = await trees.plan(repo);
  assert.deepEqual([plan.refs, plan.from, plan.base], [['refs/heads/main', 'refs/remotes/origin/side'], 'refs/heads/main', path.join(base, 'repo-worktrees')]);
  write(path.join(repo, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  assert.equal((await trees.plan(repo)).base, path.join(repo, '.claude', 'worktrees'));

  const good = { name: 'feat/new', from: 'refs/remotes/origin/side', target: at('new') };
  const no = (change, reason) => assert.rejects(trees.add(repo, { ...good, ...change }), reason);
  await no({ name: 'a b' }, /cannot have spaces/);
  await no({ name: 'MAIN' }, /There is a branch “MAIN” already/);
  await no({ from: 'refs/heads/none' }, /not there any more/);
  await no({ from: '--help' }, /not there any more/);
  await no({ target: 'new' }, /full path/);
  await no({ target: repo }, /something at this path/);
  await no({ target: path.join(repo, '.git', 'x') }, /where Git keeps the repository/);
  assert.equal(gitIn(repo, 'worktree', 'list').split('\n').length, 1);
  assert.deepEqual(await trees.add(repo, good), { path: at('new'), branch: 'feat/new', base: start });
  assert.equal(hashOf(at('new')), start);
  assert.equal(gitIn(repo, 'for-each-ref', '--format=%(upstream)', 'refs/heads/feat/new'), '');
  await no({ name: 'inner', target: path.join(at('new'), 'inner') }, /inside another worktree/);
});

test('a folder that cannot be deleted whole is said so', async (t) => {
  const { repo, make } = setUp(t);
  const place = make('fix');
  const removed = [];
  const failing = { ...git, async run(args, cwd) { gitIn(cwd, 'worktree', 'remove', args.at(-1)); throw new Error('Permission denied'); } };
  const trees = createGitWorktrees({ log, git: failing, onRemoved: async (gone) => { removed.push(gone); } });
  await assert.rejects(trees.remove(repo, place, await trees.check(repo, place)), /could not delete all of its folder[\s\S]*Permission denied/);
  assert.deepEqual(removed, [place]);
});

test('the channel: folders come from main, and a removed worktree leaves the projects it is attached to', async (t) => {
  const { repo, at, make } = setUp(t);
  const [place, sibling] = [make('fix'), make('fix-2')];
  const detached = [];
  const listed = [];
  let live = [{ id: 's1', folder: repo }];
  let handler;
  const folders = [{ projectId: 'p', path: repo }, { projectId: 'q', path: path.join(place, 'sub') }, { projectId: 'q', path: sibling }];
  const lines = [];
  const noted = { info: (line) => lines.push(line), warn: (line) => lines.push(line) };
  const channel = registerGitWorktreesIpc({
    ipcMain: { handle: (_name, fn) => { handler = fn; } }, log: noted, allFolders: () => folders, projectName: (id) => `Project ${id}`,
    projects: {
      ...require('../test-support/held-checkout'),
      attachedFolder(id, folder) { const found = folders.find((one) => one.projectId === id && one.path === folder); if (!found) throw new Error('not attached'); return found; },
      detachFolder: async (...args) => { detached.push(args); },
    },
    // Claude went from the main folder into a worktree of its own.
    allSessions: () => [{ sessionId: 's1', projectPath: place, modified: '2026-01-01T00:00:00Z' }],
    liveSessions: () => live, elsewhereIds: () => [], tasks: () => [], withoutWatches: (_top, act) => act(), listedFolders: () => listed,
  });
  const ask = (...args) => handler({ sender: { id: 1 } }, ...args);
  assert.deepEqual(await ask('list', 'p', at('other')), { ok: false, error: 'not attached' });
  assert.deepEqual(await ask('constructor', 'p', repo), { ok: false, error: 'Unknown action' });
  assert.throws(() => channel.folderOf('p', place), /not attached/);
  const { entries } = await ask('list', 'p', repo);
  assert.deepEqual(entries.map((one) => one.sessions.running), [1, 1, 0]);
  assert.equal(channel.folderOf('p', place), place);
  assert.throws(() => channel.folderOf('q', repo), /not attached/);
  // The menu in the list of sessions names a folder a session was in, and can look and remove there, no more.
  assert.match((await ask('check', null, place, place)).stays[0], /session/i);
  assert.equal((await ask('check', null, sibling, sibling)).error, 'This folder is not known.');
  for (const action of ['list', 'add', 'prune']) assert.equal((await ask(action, null, place)).error, 'This folder is not known.');
  assert.deepEqual((await ask('check', null, place, place, { atRest: ['s1'] })).stays, [], 'the user is asked about the one that rests');
  assert.match((await ask('remove', null, place, place, await ask('check', null, place, place, { atRest: ['s1'] }))).error, /A session is running/, 'and it has to be stopped before');
  assert.equal((await ask('check', null, place, `${place}${path.sep}.`)).path, place, 'spelled in another way');
  live = [{ id: 's1', folder: repo, working: true }];
  assert.match((await ask('check', null, place, place, { atRest: ['s1'] })).stays[0], /A session is running/, 'one that works is not at rest, whatever the page says');
  live = [{ id: 's2', folder: place }];
  assert.match((await ask('check', null, place, place, { atRest: ['s1'] })).stays[0], /A session is running/, 'another one is not the one the user is asked about');
  live = [{ id: 's1', folder: path.join(place, 'sub') }];
  assert.deepEqual((await ask('check', null, place, place)).stays, ['A session is running in it.'], 'one with two folders in it is one');
  listed.push(sibling);
  assert.deepEqual((await ask('check', null, sibling, sibling)).stays, [], 'one of the list that no session was in');
  listed.push(at('was-here'));
  assert.match((await ask('check', null, at('was-here'), at('was-here'))).error, /^Its folder is gone already/);
  live = [];
  const seen = await ask('check', 'p', repo, place);
  assert.deepEqual([seen.ok, seen.stays, seen.attached], [true, [], ['Project q']]);
  assert.equal((await ask('remove', 'p', repo, place, seen)).ok, true);
  assert.deepEqual(detached, [['q', path.join(place, 'sub')]]);

  // The log gets the names, and the page the paths.
  const { refs } = await ask('plan', 'p', repo);
  const spec = { name: 'new', from: refs[0], target: at('made') };
  assert.equal((await ask('add', 'p', repo, spec)).path, at('made'));
  const refused = await ask('add', 'p', repo, { ...spec, name: 'newer', target: path.join(at('made'), 'x') });
  assert.ok(refused.error.includes(at('made')), refused.error);
  assert.ok(lines.some((line) => line.endsWith('removed fix')) && lines.some((line) => line.endsWith('made made')), lines.join('\n'));
  assert.ok(lines.some((line) => /add: This is inside another worktree/.test(line)));
  assert.equal(lines.some((line) => line.includes(path.dirname(repo))), false, lines.join('\n'));
});

});

test('one on another network share is listed and never touched', () => {
  const entries = parseList('worktree /r\0HEAD 1\0branch refs/heads/main\0\0worktree /x\0HEAD 000\0detached\0locked a b\0prunable gone\0\0', '\0');
  assert.deepEqual(entries.map(({ path: at, branch, head, locked, gone, main }) => [at, branch, head, locked, gone, main]),
    [[path.resolve('/r'), 'main', '1', null, false, true], [path.resolve('/x'), '', '', 'a b', true, false]]);
  const { reasonsToStay } = require('../git-worktrees');
  assert.match(reasonsToStay({ foreign: true, locked: null })[0], /another network folder/);
});

test('one that is reached over a link to another computer counts as one on a share', async (t) => {
  const { repo, make } = setUp(t);
  const place = make('fix');
  const asked = t.mock.method(networkLink, 'leadsToNetwork', (_root, rest) => place.endsWith(rest));
  const looked = t.mock.method(fs.promises, 'lstat');
  const trees = createGitWorktrees({ log });
  const [main, entry] = await trees.list(repo);
  assert.deepEqual([main.foreign, entry.foreign, entry.gone], [false, true, false]);
  assert.match(entry.stays[0], /another network folder/);
  assert.equal(looked.mock.calls.some(({ arguments: [file] }) => String(file).startsWith(place)), false, 'nothing is asked there');
  // The repository itself is reached that way: then so are its worktrees.
  asked.mock.mockImplementation(() => true);
  assert.deepEqual((await trees.list(repo)).map((one) => one.foreign), [false, false]);
});

test('looking through a folder: a file with two names counts once', (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-walk-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, 'a'), Buffer.alloc(100_000, 1));
  const one = walk(base, { sizes: true }).bytes;
  fs.linkSync(path.join(base, 'a'), path.join(base, 'b'));
  assert.ok(one >= 100_000);
  assert.equal(walk(base, { sizes: true }).bytes, one);
});

test('what a branch can be called', () => {
  for (const name of ['fix', 'feat/größe-2', 'a.b', 'x@y', "it's"]) assert.equal(branchNameProblem(name), '', name);
  for (const name of ['', ' ', 'a b', '-x', 'a..b', 'a~1', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'a^', '@', 'HEAD', 'a@{1}', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.', 'a.lock', 'con', 'x/nul.txt', 'a\x01', 'a\nb', null, 'x'.repeat(201)]) assert.ok(branchNameProblem(name), JSON.stringify(name));
  assert.deepEqual(['feat/new', '../x', 'a:b'].map(folderNameOf), ['feat-new', 'x', 'a-b']);
});

function commitHere(place) {
  return commitAll(place, 'work');
}
