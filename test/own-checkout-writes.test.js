'use strict';
// own-checkout.js where something is merged, pushed, fetched or made: a folder that has lost its .git is answered for by
// the checkout around it, and that one has work of its own. Asked before anything is told of it, and once more right
// before each git that writes. Such a git may not look above its folder either, for a .git that goes in that moment.
// Real repositories in temporary folders, a fake db, no remote and no gh.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const gitStage = require('../git-stage');
const gitCommit = require('../git-commit');
const gitDiscard = require('../git-discard');
const projects = require('../projects');
const { createGitWorktrees } = require('../git-worktrees');
const { createGitLand } = require('../git-land');
const { registerGitLandIpc } = require('../git-land-ipc');
const { registerPullMakeIpc } = require('../pull-make-ipc');
const { registerGitWorktreesIpc } = require('../git-worktrees-ipc');
const { registerSessionAttempts } = require('../session-attempts');
const { gitRaw: gitIn, commitAll, hashOf, repoWith } = require('../test-support/git-repo');

const [, major, minor] = /(\d+)\.(\d+)/.exec(spawnSync('git', ['--version'], { encoding: 'utf8' }).stdout) || [0, 0, 0];
const needsGit = { skip: (Number(major) < 2 || (Number(major) === 2 && Number(minor) < 38)) && 'git merge-tree --write-tree came with 2.38' };
const log = { info() {}, warn() {} };
const LOST = /no checkout of its own any more/;

const folders = [];
projects.init({ log: {}, db: {
  getSetting: () => ({}), getProject: (id) => (folders.some((one) => one.projectId === id) ? { id } : null),
  listProjectFolders: (id) => folders.filter((one) => one.projectId === id), listAllProjectFolders: () => folders,
  noteOwnTop: (dir) => { for (const one of folders) if (one.path === dir) one.ownTop = 1; },
} });

function write(dir, name, text) {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
}
const loseGit = (dir) => fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
const seenOf = async (dir) => (await git.snapshot(dir)).changes;

/** harbor on the branch "private", with a commit nobody else has and a file that is half done, and in it the worktree .wt/fix with a commit. */
function setUp(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ow-')));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const harbor = repoWith({ '.gitignore': '.wt/\n', 'note.txt': 'one\n', 'sub/deep.txt': 'one\n' }, path.join(root, 'harbor'));
  const fix = path.join(harbor, '.wt', 'fix');
  gitIn(harbor, 'worktree', 'add', '-q', '-b', 'fix', fix);
  write(fix, 'fix.txt', 'fix\n');
  commitAll(fix, 'the fix');
  gitIn(harbor, 'checkout', '-q', '-b', 'private');
  write(harbor, 'private.txt', 'for nobody\n');
  commitAll(harbor, 'not for others');
  write(harbor, 'sub/deep.txt', 'half done\n');
  gitIn(harbor, 'add', 'sub/deep.txt');
  write(harbor, 'note.txt', 'half done too\n');
  const files = () => ['note.txt', 'sub/deep.txt', 'private.txt'].map((name) => fs.readFileSync(path.join(harbor, name), 'utf8'));
  const state = () => JSON.stringify([gitIn(harbor, 'status', '--porcelain'), gitIn(harbor, 'for-each-ref'), files()]);
  return { root, harbor, fix, state };
}

let made = 0;
const projectOf = (dir, mode = 'in-place', more = {}) => { folders.push({ projectId: `w${++made}`, path: dir, mode, ...more }); return `w${made}`; };

/** The three handlers, with every folder as the one of a session. */
function handlersFor(session, { create = {} } = {}) {
  const handlers = {};
  const ipcMain = { handle: (name, fn) => { handlers[name] = (...args) => fn({ sender: { id: 1, once() {}, removeListener() {} } }, ...args); } };
  const trees = registerGitWorktreesIpc({
    ipcMain, log, projects, allFolders: () => folders, projectName: String, allSessions: () => [], liveSessions: () => [], elsewhereIds: () => [],
    withoutWatches: (_top, act) => act(), listedFolders: () => [session],
  });
  registerGitLandIpc({ ipcMain, log, projects, worktrees: trees.worktrees, sessionFolders: () => [session], cachedFolder: (id) => (id === 's' ? session : null) });
  const pushed = [];
  registerPullMakeIpc({
    ipcMain, log, projects, cachedFolder: () => session, liveFolder: () => null, isSession: () => true, keptOf: () => null, changed() {},
    made: { ofBranch: () => null, add: () => false },
    create: () => ({ running: () => [], stop() {}, facts: async () => ({ applies: true }), look: async () => ({}), make: async (_folder, _request, { own }) => { await own(); pushed.push('it'); return {}; }, ...create }),
  });
  registerSessionAttempts({ ipcMain, log, ...trees, load: () => undefined, save() {}, changed() {}, history: {}, sessionsIn: () => [], readSession: async () => null, tokensOf: async () => null });
  return { ask: (name, ...args) => handlers[name](...args), pushed, trees };
}
const places = (dir) => ({ 'of a session': { session: 's' }, 'of the list of sessions': { folder: dir }, 'of a project': { projectId: projectOf(dir), folderPath: dir } });

test.describe('what writes into a repository', { concurrency: 3 }, () => {
  test('merging, bringing main in, fetching: a worktree that lost its .git does not act on the checkout around it', needsGit, async (t) => {
    const { harbor, fix, state } = setUp(t);
    const { ask } = handlersFor(fix);
    for (const place of Object.values(places(fix))) assert.equal((await ask('git-land', 'look', place, { into: 'main' })).sources[0].branch, 'fix');
    loseGit(fix);
    const before = state();
    const request = { into: 'main', head: hashOf(harbor, 'refs/heads/main'), sources: [{ branch: 'private', head: hashOf(harbor, 'refs/heads/private'), message: 'x' }] };
    for (const [what, place] of Object.entries(places(fix))) {
      for (const [action, more] of Object.entries({ look: { into: 'main' }, merge: request, merges: undefined, undo: 1, behind: {}, fetch: undefined })) {
        const answer = await ask('git-land', action, place, more);
        assert.deepEqual([answer.ok, LOST.test(answer.error)], [false, true], `${action} ${what}: ${JSON.stringify(answer)}`);
      }
      assert.match((await ask('git-land', 'look', place, { bring: true })).error, LOST);
    }
    assert.equal(state(), before);
  });

  test('a pull request: nothing is told of the checkout around it, and nothing of it is pushed', needsGit, async (t) => {
    const { fix } = setUp(t);
    const { ask, pushed } = handlersFor(fix);
    assert.equal((await ask('pull-make', 'facts', { session: 's' })).applies, true);
    loseGit(fix);
    for (const place of [{ session: 's' }, { projectId: projectOf(fix), folderPath: fix }]) {
      for (const action of ['facts', 'look', 'make']) assert.match((await ask('pull-make', action, place, {})).error, LOST, action);
    }
    assert.deepEqual(pushed, []);
  });

  test('a .git that goes while the look is made: what was found is of the other checkout, and is not told', needsGit, async (t) => {
    const { harbor, fix } = setUp(t);
    const back = fs.readFileSync(path.join(fix, '.git'));
    const { ask } = handlersFor(fix, { create: { look: async () => { loseGit(fix); return { branch: 'private' }; } } });
    assert.match((await ask('pull-make', 'look', { session: 's' }, {})).error, LOST);
    fs.writeFileSync(path.join(fix, '.git'), back);
    assert.equal((await ask('pull-make', 'facts', { session: 's' })).ok, true);
    assert.equal(gitIn(harbor, 'branch', '--show-current').trim(), 'private');
  });

  test('a session in a plain folder of a repository goes on working', needsGit, async (t) => {
    const { harbor } = setUp(t);
    const sub = path.join(harbor, 'sub');
    const { ask, pushed } = handlersFor(sub);
    for (const place of [{ session: 's' }, { folder: sub }]) {
      const seen = await ask('git-land', 'look', place, { into: 'main' });
      assert.deepEqual([seen.ok, seen.sources[0].branch], [true, 'private']);
      assert.equal((await ask('git-land', 'behind', place, {})).branch, 'private');
    }
    const seen = await ask('git-land', 'look', { session: 's' }, { into: 'fix' });
    const done = await ask('git-land', 'merge', { session: 's' }, { into: 'fix', head: seen.target.head, sources: seen.sources.map(({ branch, head, message }) => ({ branch, head, message })) });
    assert.deepEqual([done.ok, done.done, done.failed], [true, ['private'], undefined]);
    assert.equal((await ask('git-land', 'undo', { session: 's' }, done.undo)).ok, true);
    assert.equal((await ask('pull-make', 'make', { session: 's' }, {})).ok, true);
    assert.deepEqual(pushed, ['it']);
  });

  test('worktrees of a bare repository: one that lost its .git is not answered for by that one', needsGit, async (t) => {
    const { root, harbor } = setUp(t);
    const all = path.join(root, 'all');
    fs.mkdirSync(all);
    gitIn(all, 'clone', '-q', '--bare', harbor, '.bare');
    fs.writeFileSync(path.join(all, '.git'), 'gitdir: ./.bare\n');
    const fix = path.join(all, 'fix');
    gitIn(all, 'worktree', 'add', '-q', fix, 'fix');
    const { ask } = handlersFor(fix);
    assert.equal((await ask('git-land', 'look', { session: 's' }, { into: 'main' })).sources[0].branch, 'fix');
    loseGit(fix);
    assert.match((await ask('git-land', 'look', { session: 's' }, { into: 'main' })).error, LOST);
  });

  test('the Worktrees view: a repository in another one that lost its .git lists, makes, forgets and removes nothing of that other one', needsGit, async (t) => {
    const { harbor, fix, state } = setUp(t);
    const inner = repoWith({ 'a.txt': 'one\n' }, path.join(harbor, 'inner'));
    const gone = path.join(harbor, '.wt', 'gone');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'gone', gone);
    fs.rmSync(gone, { recursive: true });
    const id = projectOf(inner);
    const { ask } = handlersFor(inner);
    const act = (action, ...more) => ask('git-worktrees', action, id, inner, ...more);
    assert.equal((await act('list')).entries.length, 1);
    await projects.projectGitInfo(id); // it was on screen
    loseGit(inner);
    const before = state();
    const outer = createGitWorktrees({ log });
    const seen = await outer.check(harbor, fix);
    assert.deepEqual(seen.stays, []);
    const asked = { list: [], details: [fix], size: [fix], check: [fix], merged: [], remove: [fix, seen], pulls: [[]], prune: [[gone]], plan: [], add: [{ name: 'new', from: 'refs/heads/main', target: path.join(harbor, '.wt', 'new') }] };
    for (const [action, more] of Object.entries(asked)) assert.match((await act(action, ...more)).error || 'done', LOST, action);
    assert.equal(state(), before);
    assert.equal((await outer.entriesOf(harbor)).length, 3);
  });

  test('the Worktrees view, and one task for several sessions, in a worktree that lost its .git', needsGit, async (t) => {
    const { harbor, fix, state } = setUp(t);
    const { ask, trees } = handlersFor(fix);
    loseGit(fix);
    const before = state();
    assert.match((await ask('git-worktrees', 'check', null, fix, fix)).error, LOST);
    assert.match((await ask('session-attempts', 'plan', fix)).error, LOST);
    assert.match((await ask('session-attempts', 'make', fix, { name: 'x', from: 'refs/heads/main', attempts: [{}, {}] })).error, LOST);
    await assert.rejects(trees.remove(fix, 1, fix, {}), LOST);
    assert.equal(state(), before);
    // From a folder that is what it was, it is on the list as one that is gone.
    assert.equal((await trees.worktrees.list(harbor))[1].gone, true);
  });

  test('right before each git that writes, the folder is asked for once more', needsGit, async (t) => {
    const { root, harbor, fix } = setUp(t);
    gitIn(harbor, 'stash', '-q');
    const steps = [];
    const noted = { ...git };
    for (const name of ['run', 'runBounded', 'worktreeAdd']) noted[name] = (args, ...more) => { steps.push(name === 'worktreeAdd' ? 'worktree add' : args.filter((one, i) => !one.startsWith('-') && !/^-c$/.test(args[i - 1])).slice(0, 2).join(' ')); return git[name](args, ...more); };
    const own = async () => { steps.push('own'); };
    const before = (what) => { const at = steps.findIndex((step) => step.startsWith(`${what} `) || step === what); assert.notEqual(at, -1, `${what} in ${steps.join(', ')}`); const was = steps[at - 1]; steps.length = 0; return was; };
    const worktrees = createGitWorktrees({ log, git: noted });
    const land = createGitLand({ log, git: noted, worktrees });
    const requestFor = async (into, branches) => { const seen = await land.look(harbor, { into, branches }); steps.length = 0; return { into, head: seen.target.head, sources: seen.sources.map(({ branch, head, message }) => ({ branch, head, message })) }; };
    const inFolder = await land.merge(harbor, await requestFor('fix', ['private']), { own });
    assert.equal(before('merge'), 'own');
    await land.undo(harbor, inFolder.undo, { own });
    assert.equal(before('reset'), 'own');
    const without = await land.merge(harbor, await requestFor('main', ['fix']), { own });
    assert.equal(before('update-ref'), 'own');
    await land.undo(harbor, without.undo, { own });
    assert.equal(before('update-ref'), 'own');
    await worktrees.add(harbor, { name: 'new', from: 'refs/heads/main', target: path.join(root, 'new') }, { own });
    assert.equal(before('branch'), 'own');
    await worktrees.remove(harbor, fix, await worktrees.check(harbor, fix), { own });
    assert.equal(before('worktree remove'), 'own');
    fs.rmSync(path.join(root, 'new'), { recursive: true });
    await worktrees.prune(harbor, [path.join(root, 'new')], { own });
    assert.equal(before('worktree prune'), 'own');
  });

  test('a .git that goes after the last look: git writes nothing into the checkout around it', needsGit, async (t) => {
    const { harbor, fix, state } = setUp(t);
    const before = state();
    const back = fs.readFileSync(path.join(fix, '.git'));
    const again = () => { fs.writeFileSync(path.join(fix, '.git'), back); };
    /** The folder is right each time it is asked for, and its .git goes after the last one. */
    const lostAfter = (count) => { let asked = 0; return async () => { if (++asked === count) loseGit(fix); }; };
    write(fix, 'note.txt', 'fix\n');
    await assert.rejects(gitStage.setStaged(fix, await seenOf(fix), true, { own: lostAfter(2) }), /not a git repository/);
    assert.equal(state(), before, 'stage');
    again();
    gitIn(fix, 'add', 'note.txt');
    const { changes, branch } = await git.snapshot(fix);
    const commit = await gitCommit.commit(fix, { message: 'for the fix', seen: changes, branch }, { own: lostAfter(2) });
    assert.deepEqual([commit.made, /not a git repository/.test(commit.failed.output)], [null, true]);
    assert.equal(state(), before, 'commit');
    again();
    await gitDiscard.discard(fix, await seenOf(fix), { trash: async () => {}, own: lostAfter(3) }).catch(() => {});
    assert.equal(state(), before, 'discard');
    again();
    gitIn(fix, 'reset', '-q', '--hard');

    // A merge into the folder. The other checkout is on another branch, and has changes in files that the merge is about.
    gitIn(harbor, 'stash', '-q');
    gitIn(harbor, 'checkout', '-q', 'main');
    write(harbor, 'note.txt', 'main has gone on\n');
    commitAll(harbor, 'main goes on');
    gitIn(harbor, 'checkout', '-q', 'private');
    write(harbor, 'note.txt', 'half done too\n');
    const now = state();
    const worktrees = createGitWorktrees({ log });
    const land = createGitLand({ log, worktrees });
    const seen = await land.look(harbor, { into: 'fix', bring: true });
    const request = { into: 'fix', bring: true, head: seen.target.head, sources: seen.sources.map(({ branch: name, head, message }) => ({ branch: name, head, message })) };
    let asked = 0;
    const counted = async () => { asked += 1; };
    const once = await land.merge(harbor, request, { own: counted });
    assert.deepEqual(once.done, ['main']);
    await land.undo(harbor, once.undo);
    const merged = await land.merge(harbor, request, { own: lostAfter(asked) });
    assert.deepEqual([merged.done, !!merged.failed], [[], true]);
    assert.equal(state(), now, 'merge');
  });

  test('a git that writes may not look above the top of its checkout, and its hooks find what is elsewhere', needsGit, async (t) => {
    const { root, harbor, fix } = setUp(t);
    const other = repoWith({ 'far/x.txt': 'x\n' }, path.join(root, 'other'));
    const hook = path.join(harbor, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    const slashed = (name) => name.split(path.sep).join('/');
    fs.writeFileSync(hook, `#!/bin/sh\nunset $(git rev-parse --local-env-vars)\nfor at in . sub "${slashed(path.join(other, 'far'))}" ../..; do (cd "$at" && git rev-parse --show-toplevel); done > "${slashed(root)}/found.txt"\nprintf "%s" "$GIT_CEILING_DIRECTORIES" > "${slashed(root)}/ceiling.txt"\n`, { mode: 0o755 });
    write(fix, 'note.txt', 'fix\n');
    gitIn(fix, 'add', 'note.txt');
    const { changes, branch } = await git.snapshot(fix);
    const { made: commit, failed } = await gitCommit.commit(fix, { message: 'x', seen: changes, branch });
    assert.ok(commit, JSON.stringify(failed));
    assert.deepEqual(fs.readFileSync(path.join(root, 'found.txt'), 'utf8').trim().split('\n').map((line) => path.resolve(line)), [fix, fix, other, harbor]);
    assert.ok(fs.readFileSync(path.join(root, 'ceiling.txt'), 'utf8').split(path.delimiter).includes(path.dirname(fix)));
    // What the user has set stays, and comes along.
    assert.deepEqual(git.notAbove(fix, { GIT_CEILING_DIRECTORIES: root }).GIT_CEILING_DIRECTORIES.split(path.delimiter), [path.dirname(fix), root, '', path.dirname(fix)]);
  });
});
