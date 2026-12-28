'use strict';
// How far a branch is behind (branch-behind.js), "Fetch", and "Bring in main…" (git-land.js),
// against throwaway repositories and one on the disk for origin. git may use no other way
// than the disk here. The page in the real app: scripts/smoke/catch-up.js.

process.env.GIT_ALLOW_PROTOCOL = 'file';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { createGitWorktrees } = require('../git-worktrees');
const { createGitLand } = require('../git-land');
const { createBranchBehind, inParts, refusal } = require('../branch-behind');
const { asText } = require('../pull-make');
const { registerGitLandIpc } = require('../git-land-ipc');
const { gitIn, configure, commitAll, hashOf, repoWith, worktreeWith } = require('../test-support/git-repo');

const log = { info() {}, warn() {} };
const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout) || [0, 0, 0];
const oneGit = Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 41); // the field ahead-behind
const needsGit = { skip: (Number(major) < 2 || (Number(major) === 2 && Number(minor) < 38)) && 'git merge-tree --write-tree came with 2.38' };
const FILES = { 'a.txt': '1\n2\n3\n', 'b.txt': 'b\n' };

/** repo with a branch per name, each in a worktree; far: a clone of origin, where somebody else works. */
function setUp(t, { remote = true, sessions = [], gitWith = git } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb behind é ')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith(FILES, path.join(base, 'repo'));
  const origin = path.join(base, 'origin.git');
  const far = path.join(base, 'far');
  if (remote) {
    gitIn(base, 'clone', '-q', '--bare', '--template=', repo, origin);
    gitIn(repo, 'remote', 'add', 'origin', origin);
    gitIn(repo, 'fetch', '-q', 'origin');
  }
  const worktrees = createGitWorktrees({ log, git: gitWith, uses: () => sessions });
  const main = createBranchBehind({ worktrees, log, git: gitWith });
  const land = createGitLand({ worktrees, log });
  const at = (name) => path.join(base, name.replace(/\//g, '-'));
  const branch = (name, ...commits) => worktreeWith(repo, at(name), name, commits);
  const commit = (dir, files) => { for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text); return commitAll(dir, 'work'); };
  /** Somebody else pushes these to main. */
  const pushed = (...commits) => {
    if (!fs.existsSync(far)) { gitIn(base, 'clone', '-q', origin, far); configure(far, { 'user.name': 'Far', 'user.email': 'far@example.invalid' }); }
    for (const files of commits) commit(far, files);
    gitIn(far, 'push', '-q', 'origin', 'main');
  };
  const head = (name) => hashOf(repo, `refs/heads/${name}`);
  return { base, repo, origin, far, at, branch, commit, pushed, head, main, land, worktrees };
}
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8').replace(/\r\n/g, '\n');
const bring = { bring: true, asItIs: true };

test.describe('behind and catching up', { concurrency: 4 }, () => {

test('nothing is told before a fetch; Fetch gets it, says since when, and all branches are counted by one git', async (t) => {
  const asked = [];
  const { repo, main, branch, pushed, at } = setUp(t, { gitWith: { ...git, runBounded: (args, ...rest) => { asked.push(args); return git.runBounded(args, ...rest); } } });
  const names = ['one', 'größe/two', 'three'];
  for (const name of names) branch(name, { [`${name.length}.txt`]: 'x\n' });
  pushed({ 'new.txt': '1\n' }, { 'new.txt': '2\n' });
  const before = await main.behind(repo, { branches: names });
  assert.deepEqual([before.main, before.canFetch, before.counts], [{ name: 'main', branch: 'origin/main', remote: true }, true, { one: 0, 'größe/two': 0, three: 0 }]);
  const from = Date.now();
  await main.fetch(at('one'));
  asked.length = 0;
  const seen = await main.behind(repo, { branches: [...names, 'main', 'gone', '--all'] });
  assert.deepEqual(seen.counts, { one: 2, 'größe/two': 2, three: 2, main: 2 });
  assert.ok(seen.at >= from - 2000 && seen.at <= Date.now() + 2000, 'the fetch in another worktree counts');
  if (oneGit) assert.ok(asked.length <= 3, `${asked.length} gits`);
  else t.diagnostic(`this git counts one by one: ${asked.length} gits`);
  const own = await main.behind(at('one'));
  assert.deepEqual([own.branch, own.counts], ['one', { one: 2 }]);
});

test('right before a fetch the folder is asked for once more: when it is another checkout, nothing is fetched', async (t) => {
  const { repo, main, pushed } = setUp(t);
  pushed({ 'new.txt': '1\n' });
  const before = gitIn(repo, 'for-each-ref');
  await assert.rejects(main.fetch(repo, { own: async () => { throw Object.assign(new Error('This is another checkout.'), { code: 'NOT_OWN' }); } }), /^Error: This is another checkout\.$/);
  assert.equal(gitIn(repo, 'for-each-ref'), before);
});

test('an older git counts them one by one', async (t) => {
  const old = { ...git, runBounded: (args, ...rest) => (args.some((arg) => arg.includes('ahead-behind')) ? Promise.reject(new Error('fatal: unknown field name: ahead-behind:1')) : git.runBounded(args, ...rest)) };
  const { repo, main, branch, commit } = setUp(t, { remote: false, gitWith: old });
  branch('one', { 'x.txt': 'x\n' });
  commit(repo, { 'new.txt': '1\n' });
  assert.deepEqual((await main.behind(repo, { branches: ['one', 'main'] })).counts, { one: 1 });
});

test('without a remote the local main branch counts, and there is nothing to fetch', needsGit, async (t) => {
  const { repo, main, land, branch, commit, at } = setUp(t, { remote: false });
  branch('one', { 'x.txt': 'x\n' });
  commit(repo, { 'new.txt': '1\n' });
  const seen = await main.behind(at('one'));
  assert.deepEqual(seen, { branch: 'one', main: { name: 'main', branch: 'main', remote: false }, at: null, canFetch: false, counts: { one: 1 } });
  await assert.rejects(main.fetch(repo), /no remote “origin”/);
  const { done } = await land.merge(repo, { into: 'one', ...bring });
  assert.deepEqual([done, read(at('one'), 'new.txt')], [['main'], '1\n']);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%s', 'one'), "Merge branch 'main' into one");
  await assert.rejects(land.look(repo, { into: 'main', bring: true }), /is the main branch itself/);
});

test('a remote that is gone, or refuses, says so, and the time of the last fetch stays', async (t) => {
  const { repo, main, base } = setUp(t);
  const { at } = await main.behind(repo, { branches: [] });
  assert.ok(at);
  gitIn(repo, 'remote', 'set-url', 'origin', path.join(base, 'nowhere'));
  await assert.rejects(main.fetch(repo), (err) => /could not be read\. Git said:$/.test(err.message) && /nowhere/.test(err.output));
  assert.equal((await main.behind(repo, { branches: [] })).at, at);
  const said = (stderr, more) => refusal({ stderr, ...more })[0];
  assert.match(said('fatal: could not read Username for \'https://x\': terminal prompts disabled'), /refused the sign-in/);
  assert.match(said("fatal: unable to access 'https://x/': The requested URL returned error: 403"), /refused the sign-in/);
  assert.match(said("fatal: unable to access 'https://x/': Could not resolve host: x"), /gave no answer/);
  assert.match(said('', { timedOut: true }), /gave no answer/);
});

test('a fetch is stopped only when no other window waits for it', async (t) => {
  let end;
  const { repo, main } = setUp(t, { gitWith: { ...git, runBounded: (args, cwd, options) => (args[0] === 'ls-remote'
    ? new Promise((_resolve, reject) => { end = () => reject(Object.assign(new Error('ended'), { timedOut: true })); options.onStart(end); }) : git.runBounded(args, cwd, options)) } });
  const [first, second] = [main.fetch(repo, { by: 1 }), main.fetch(repo, { by: 2 })].map((run) => run.then(() => 'fetched', (err) => err.message));
  while (!end) await new Promise((resolve) => { setTimeout(resolve, 5); });
  main.stop(1);
  main.stop(1);
  assert.equal(await Promise.race([first, new Promise((resolve) => { setTimeout(resolve, 50, 'waits'); })]), 'waits');
  main.stop(2);
  assert.deepEqual(await Promise.all([first, second]), ['The fetch was stopped.', 'The fetch was stopped.']);
});

test('the main branch of origin comes into the folder of the branch after a look, and Undo takes it out', needsGit, async (t) => {
  const { repo, main, land, branch, pushed, at, head } = setUp(t);
  branch('one', { 'x.txt': 'x\n' });
  pushed({ 'a.txt': 'zero\n1\n2\n3\n' });
  await main.fetch(repo);
  const was = head('one');
  const seen = await land.look(repo, { into: 'one', bring: true });
  const [source] = seen.sources;
  assert.deepEqual([seen.target.branch, seen.target.place, seen.target.isThere, seen.target.why], ['one', at('one'), true, []]);
  assert.deepEqual([source.branch, source.fits, source.commitCount, source.place, source.canForward], ['origin/main', true, 1, '', false]);
  assert.equal(head('one'), was);
  const result = await land.merge(repo, { into: 'one', head: seen.target.head, bring: true, sources: [{ branch: source.branch, head: source.head, forward: false, message: source.message }] });
  assert.deepEqual([result.done, read(at('one'), 'a.txt')], [['origin/main'], 'zero\n1\n2\n3\n']);
  assert.equal(gitIn(repo, 'log', '-1', '--format=%s', 'one'), "Merge remote-tracking branch 'origin/main' into one");
  assert.deepEqual((await main.behind(at('one'))).counts, { one: 0 });
  assert.deepEqual((await land.merges(repo)).map((one) => [one.into, one.branches]), [['one', ['origin/main']]]);
  await land.undo(repo, result.undo);
  assert.deepEqual([head('one'), read(at('one'), 'a.txt')], [was, '1\n2\n3\n']);
});

test('one that moved since the look is looked at again', needsGit, async (t) => {
  const { repo, main, land, branch, pushed, head } = setUp(t);
  branch('one', { 'x.txt': 'x\n' });
  pushed({ 'n.txt': '1\n' });
  await main.fetch(repo);
  const { target, sources: [source] } = await land.look(repo, { into: 'one', bring: true });
  pushed({ 'n.txt': '2\n' });
  await main.fetch(repo);
  const was = head('one');
  await assert.rejects(land.merge(repo, { into: 'one', head: target.head, bring: true, sources: [{ ...source, forward: false }] }), (err) => err.stale && /“origin\/main” has another commit now/.test(err.message));
  assert.equal(head('one'), was);
});

test('several at once: a branch without commits moves on, one that does not fit stays and names the files, one in work is left alone', needsGit, async (t) => {
  const sessions = [];
  const { repo, main, land, branch, pushed, at, head } = setUp(t, { sessions });
  branch('fits', { 'x.txt': 'x\n' });
  branch('empty');
  branch('clash', { 'a.txt': 'mine\n' });
  branch('works', { 'w.txt': 'w\n' });
  sessions.push({ folder: at('works'), running: true, working: true, at: 1 });
  pushed({ 'a.txt': 'theirs\n' });
  await main.fetch(repo);
  const [clash, works, empty] = ['clash', 'works', 'empty'].map(head);
  assert.deepEqual((await land.merge(repo, { into: 'fits', ...bring })).done, ['origin/main']);
  const moved = await land.merge(repo, { into: 'empty', ...bring });
  assert.deepEqual([head('empty'), read(at('empty'), 'a.txt')], [hashOf(repo, 'refs/remotes/origin/main'), 'theirs\n']);
  await assert.rejects(land.merge(repo, { into: 'clash', ...bring }), (err) => { assert.deepEqual(err.conflicts, ['a.txt']); return true; });
  await assert.rejects(land.merge(repo, { into: 'works', ...bring }), /A session is working in its folder/);
  assert.deepEqual([head('clash'), head('works'), gitIn(at('clash'), 'status', '--porcelain')], [clash, works, '']);
  assert.deepEqual(await land.merge(repo, { into: 'fits', ...bring }), { done: [], already: true, undo: null });
  // The commit of origin is at a remote of course: the branch is not, so it can go back.
  assert.deepEqual((await land.merges(repo)).map((one) => one.into), ['empty', 'fits']);
  gitIn(at('fits'), 'push', '-q', 'origin', 'fits');
  assert.deepEqual((await land.merges(repo)).map((one) => one.into), ['empty']);
  await land.undo(repo, moved.undo);
  assert.equal(head('empty'), empty);
});

test('the channel finds the folder of a session, and hands on what git said', async (t) => {
  const { repo, worktrees, branch, at, base } = setUp(t);
  branch('one', { 'x.txt': 'x\n' });
  const told = [];
  let call;
  registerGitLandIpc({
    ipcMain: { handle: (_name, act) => { call = (...args) => act({ sender: { id: 1 } }, ...args); } }, log, worktrees, projects: { ...require('../test-support/held-checkout') }, sessionFolders: () => [],
    cachedFolder: (id) => ({ s: at('one'), share: '//host/x' })[id], liveFolder: () => null, told: (_event, folder) => told.push(folder),
  });
  const seen = await call('behind', { session: 's' });
  assert.deepEqual([seen.ok, seen.branch, seen.counts], [true, 'one', { one: 0 }]);
  assert.match((await call('behind', { session: 'share' })).error, /not known/, 'a share that only a transcript names');
  assert.match((await call('behind', { session: 'nobody' })).error, /not known/);
  assert.equal((await call('fetch', { session: 's' })).ok, true);
  assert.deepEqual(told, [at('one')]);
  gitIn(repo, 'remote', 'set-url', 'origin', path.join(base, 'nowhere'));
  const failed = await call('fetch', { session: 's' });
  assert.deepEqual([failed.ok, /nowhere/.test(failed.output), told.length], [false, true, 1]);
});

test('Fetch moves no branch and no tag of the user, whatever the settings of origin say', async (t) => {
  const { repo, main, pushed, head } = setUp(t);
  for (const args of [['branch', 'mine'], ['tag', 'v-mine'], ['checkout', '-q', '--detach']]) gitIn(repo, ...args);
  const [was, gone] = [head('main'), 'refs/remotes/origin/gone'];
  gitIn(repo, 'update-ref', gone, 'HEAD');
  for (const [key, value] of [['fetch.prune', 'true'], ['fetch.pruneTags', 'true']]) gitIn(repo, 'config', key, value);
  const own = () => gitIn(repo, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/tags');
  const before = own();
  pushed({ 'n.txt': '1\n' });
  gitIn(repo, 'config', '--add', 'remote.origin.fetch', '+refs/heads/main:refs/heads/main');
  await main.fetch(repo);
  assert.equal(own(), before);
  assert.notEqual(hashOf(repo, 'refs/remotes/origin/main'), was);
  assert.equal(gitIn(repo, 'for-each-ref', gone), '', 'what the user has set up for the branches of origin holds');
  gitIn(repo, 'config', '--replace-all', 'remote.origin.fetch', '+refs/*:refs/*');
  pushed({ 'n.txt': '2\n' });
  await assert.rejects(main.fetch(repo), /not set up to keep the branches of “origin”.*Nothing was fetched/);
  assert.equal(own(), before);
  gitIn(repo, 'config', '--unset-all', 'remote.origin.fetch'); // as "git clone --bare" leaves it
  await assert.rejects(main.fetch(repo), /not set up to keep the branches of “origin”/);
});

test('a fetch that gets only a part says so, and the pages read again', async (t) => {
  const { repo, far, main, worktrees, branch, pushed, at } = setUp(t);
  branch('one', { 'x.txt': 'x\n' });
  gitIn(repo, 'update-ref', 'refs/remotes/origin/zz', 'HEAD');
  pushed({ 'n.txt': '1\n' });
  gitIn(far, 'push', '-q', 'origin', 'HEAD:refs/heads/zz/deep');
  await assert.rejects(main.fetch(repo), (err) => err.partly && /Not all of “origin” could be fetched/.test(err.message) && /zz\/deep/.test(err.output));
  assert.deepEqual((await main.behind(repo, { branches: ['one'] })).counts, { one: 1 });
  const told = [];
  let call;
  registerGitLandIpc({ ipcMain: { handle: (_name, act) => { call = (...args) => act({ sender: { id: 1 } }, ...args); } }, log, worktrees, projects: { ...require('../test-support/held-checkout') }, sessionFolders: () => [at('one')], told: (_event, folder) => told.push(folder) });
  const answer = await call('fetch', { folder: at('one') });
  assert.deepEqual([answer.ok, answer.partly, told], [false, true, [at('one')]]);
});

test('two windows that know the folder by two names wait for one fetch', async (t) => {
  let asked = 0;
  const { base, repo, main } = setUp(t, { gitWith: { ...git, runBounded: (args, ...rest) => { asked += args[0] === 'fetch'; return git.runBounded(args, ...rest); } } });
  const other = path.join(base, 'other way');
  fs.symlinkSync(repo, other, 'junction');
  await Promise.all([main.fetch(repo, { by: 1 }), main.fetch(other, { by: 2 })]);
  assert.equal(asked, 1);
});

test('no password of an address is told, also one that git cannot read as such', () => {
  for (const address of ['https://me:SECRET@host/r.git', 'https://me:p/SECRET@host/r.git', 'https://me:p#SECRET@host/r.git', 'https://SECRET@host/r.git', 'https://host/r.git?private_token=SECRET']) {
    const text = asText(`fatal: unable to access '${address}/': no`);
    assert.ok(!text.includes('SECRET') && text.includes('host') && text.endsWith("': no"), text);
  }
  assert.equal(asText("fatal: unable to access 'https://host:8443/a/b.git/': no"), "fatal: unable to access 'https://host:8443/a/b.git/': no");
});

test('nothing comes in between two commits of a series of cherry-picks', needsGit, async (t) => {
  const { repo, main, land, branch, pushed, at, head } = setUp(t);
  branch('source', { 'a.txt': 'S\n' }, { 'c.txt': 'c\n' });
  branch('one', { 'a.txt': 'mine\n' });
  assert.throws(() => gitIn(at('one'), 'cherry-pick', 'source~1', 'source'));
  fs.writeFileSync(path.join(at('one'), 'a.txt'), 'both\n');
  gitIn(at('one'), 'commit', '-qam', 'solved'); // not "--continue": the second one is still to come
  pushed({ 'n.txt': '1\n' });
  await main.fetch(repo);
  const was = head('one');
  await assert.rejects(land.merge(repo, { into: 'one', ...bring }), /A series of cherry-picks or reverts is not finished in its folder/);
  assert.equal(head('one'), was);
});

test('an app that is killed leaves no merge that is done and looks unfinished', { skip: needsGit.skip || (process.platform === 'win32' && 'a hook that waits is not the same there') }, async (t) => {
  const { base, repo, main, branch, pushed, at, head } = setUp(t);
  branch('one', { 'x.txt': 'x\n' });
  pushed({ 'n.txt': '1\n' });
  await main.fetch(repo);
  const [begun, over] = [path.join(base, 'begun'), path.join(base, 'over')];
  fs.mkdirSync(path.join(repo, '.git/hooks'), { recursive: true });
  // It says nothing: what a hook prints when nobody reads any more can end the hook.
  fs.writeFileSync(path.join(repo, '.git/hooks/pre-merge-commit'), `#!/bin/sh\n: > '${begun}'\nwhile [ ! -e '${over}' ]; do sleep 0.05; done\n`, { mode: 0o755 });
  const code = `const log = { info() {}, warn() {} }; const worktrees = require('./git-worktrees').createGitWorktrees({ log });
    require('./git-land').createGitLand({ worktrees, log }).merge(${JSON.stringify(repo)}, { into: 'one', bring: true, asItIs: true });`;
  const app = spawn(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  t.after(() => app.kill('SIGKILL'));
  const until = async (is) => { for (let i = 0; i < 600 && !is(); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); }); assert.ok(is()); };
  await until(() => fs.existsSync(begun));
  const was = head('one');
  const ended = new Promise((resolve) => { app.once('exit', resolve); });
  app.kill('SIGKILL');
  await ended;
  fs.writeFileSync(over, '');
  await until(() => head('one') !== was);
  const left = path.join(repo, '.git/worktrees/one/MERGE_HEAD');
  for (let i = 0; i < 60 && fs.existsSync(left); i += 1) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(fs.existsSync(left), false, 'the merge is made, and git still says that it goes on');
  assert.equal(gitIn(at('one'), 'status', '--porcelain'), '');
});

});

test('names go in parts that fit on a command line', () => {
  assert.deepEqual(inParts(['aa', 'bb', 'cc'], 8), [['aa', 'bb'], ['cc']]);
  assert.deepEqual(inParts([]), []);
});
