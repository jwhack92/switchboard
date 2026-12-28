'use strict';
// own-checkout.js: a folder whose .git is gone is answered for by the checkout around it. Nothing of that one is shown
// or written under the name of the folder, whether it is one of the page Changes or of a project made by hand.
// Real repositories, a fake db.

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
const known = require('../known-folders');
const projects = require('../projects');
const { mustBeOwn } = require('../own-checkout');
const { gitRaw: gitIn, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

const folders = [];
const parts = { log: {}, db: {
  getSetting: () => ({}), getProject: (id) => (folders.some((one) => one.projectId === id) ? { id } : null),
  listProjectFolders: (id) => folders.filter((one) => one.projectId === id), listAllProjectFolders: () => folders,
  noteOwnTop: (dir) => { for (const one of folders) if (one.path === dir) one.ownTop = 1; },
} };
projects.init(parts);
/** projects.js as after a new start of the app: it has only what is written down. */
function newStart() {
  const file = require.resolve('../projects');
  const { [file]: before } = require.cache;
  delete require.cache[file];
  const later = require('../projects');
  require.cache[file] = before;
  later.init(parts);
  return later;
}

function write(dir, name, text) {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), text);
}
function harborIn(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-oc-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(path.join(root, 'harbor'));
  return repoWith({ '.gitignore': '.wt/\n', 'note.txt': 'one\n', 'sub/deep.txt': 'one\n' }, path.join(root, 'harbor'));
}
/** harbor, and in it the worktree .wt/fix, both with changes of the same names. */
function two(t) {
  const harbor = harborIn(t);
  const fix = path.join(harbor, '.wt', 'fix');
  gitIn(harbor, 'worktree', 'add', '-q', '-b', 'fix', fix);
  for (const [name, dir] of [['harbor', harbor], ['fix', fix]]) {
    write(dir, 'note.txt', `${name}\n`);
    write(dir, 'sub/deep.txt', `${name}\n`);
    write(dir, 'new.txt', `new ${name}\n`);
  }
  gitIn(harbor, 'add', 'sub/deep.txt');
  return { harbor, fix };
}
const loseGit = (dir) => fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
const stateOf = (dir) => [gitIn(dir, 'status', '--porcelain'), gitIn(dir, 'log', '--format=%s'), ...['.gitignore', 'note.txt', 'sub/deep.txt', 'new.txt'].map((name) => fs.readFileSync(path.join(dir, name), 'utf8'))];

let made = 0;
const idFor = {
  'the page Changes': (dir) => known.idOf(known.add(dir)),
  'a project made by hand, with a worktree': (dir) => { folders.push({ projectId: `p${++made}`, path: dir, mode: 'worktree', sourcePath: 'x' }); return `p${made}`; },
  'a project made by hand, with the folder as it is': (dir) => { folders.push({ projectId: `p${++made}`, path: dir, mode: 'in-place' }); return `p${made}`; },
};
/** Everything that writes, and what shows something of the folder. */
const asks = (id, dir, changes, projects_ = projects) => ({
  stage: () => projects_.projectGitStage(id, dir, changes, true),
  unstage: () => projects_.projectGitStage(id, dir, changes, false),
  discard: () => projects_.projectGitDiscard(id, dir, changes, async (file) => fs.rmSync(file, { recursive: true })),
  commit: () => projects_.projectGitCommit(id, dir, { message: 'x', seen: changes.filter((one) => one.code[0] === 'M') }),
  ignore: () => projects_.projectGitIgnore(id, dir, 'new.txt'),
  edit: () => projects_.mustBeOnScreen(id, dir), // before the save, in main.js
  diff: () => projects_.projectGitDiff(id, dir, 'note.txt'),
  pictures: () => projects_.projectGitPictures(id, dir, 'note.txt'),
  'last commit': () => projects_.projectGitLastCommit(id, dir),
});

test.describe('with repositories', { concurrency: 3 }, () => {
  for (const [kind, idOf] of Object.entries(idFor)) {
    for (const isRead of [true, false]) {
      test(`${kind}: a worktree that lost its .git${isRead ? ' while it was on screen' : ' before'} shows and changes nothing of the checkout around it`, needsGit, async (t) => {
        const { harbor, fix } = two(t);
        const id = idOf(fix);
        if (isRead) assert.equal((await projects.projectGitInfo(id)).repositories[0].changes.length, 3);
        loseGit(fix);
        const before = stateOf(harbor);
        const { changes } = await git.snapshot(harbor); // as if the page had the list of the other one
        assert.equal(changes.length, 3);
        for (const [what, ask] of Object.entries(asks(id, fix, changes))) await assert.rejects(ask(), /no checkout of its own any more/, what);
        const [repo] = (await projects.projectGitInfo(id)).repositories;
        assert.match(repo.problem, /its \.git is missing/);
        assert.deepEqual([repo.git, repo.changes], [false, undefined]);
        assert.deepEqual(stateOf(harbor), before);
        assert.equal(fs.readFileSync(path.join(fix, 'note.txt'), 'utf8'), 'fix\n');
        // What the sentence says helps.
        gitIn(harbor, 'worktree', 'repair');
        assert.equal((await projects.projectGitInfo(id)).repositories[0].root, fix);
        await projects.mustBeOnScreen(id, fix);
      });
    }
  }

  test('a project made by hand can be a folder further down in a repository, but not in a worktree that lost its .git', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    const sub = path.join(harbor, 'sub');
    const id = idFor['a project made by hand, with the folder as it is'](sub);
    const [repo] = (await projects.projectGitInfo(id)).repositories;
    assert.equal(repo.root, harbor);
    await projects.projectGitStage(id, sub, repo.changes.filter((one) => one.path === 'note.txt'), true);
    assert.match(gitIn(harbor, 'status', '--porcelain'), /^M  note\.txt$/m);
    await projects.projectGitIgnore(id, sub, 'new.txt');

    const below = path.join(fix, 'sub');
    const other = idFor['a project made by hand, with the folder as it is'](below);
    assert.equal((await projects.projectGitInfo(other)).repositories[0].root, fix);
    loseGit(fix);
    const before = stateOf(harbor);
    for (const [what, ask] of Object.entries(asks(other, below, (await git.snapshot(harbor)).changes))) await assert.rejects(ask(), /no checkout of its own any more/, what);
    assert.deepEqual(stateOf(harbor), before);
  });

  test('a repository in another one that is none any more does not turn into that one, not at the next read and not after a new start of the app', needsGit, async (t) => {
    const harbor = harborIn(t);
    const inner = path.join(harbor, 'inner');
    fs.mkdirSync(inner);
    repoWith({ 'note.txt': 'one\n' }, inner);
    write(inner, 'note.txt', 'inner\n');
    write(harbor, 'note.txt', 'harbor\n');
    write(harbor, 'new.txt', 'x');
    const id = idFor['a project made by hand, with the folder as it is'](inner);
    assert.equal((await projects.projectGitInfo(id)).repositories[0].root, inner);
    loseGit(inner);
    const before = stateOf(harbor);
    const { changes } = await git.snapshot(harbor);
    const later = newStart();
    for (const app of [projects, projects, later]) {
      const [repo] = (await app.projectGitInfo(id)).repositories;
      assert.deepEqual([repo.git, repo.changes], [false, undefined]);
      assert.match(repo.problem, /no checkout of its own any more.*remove it from the project and add it again/);
      for (const [what, ask] of Object.entries(asks(id, inner, changes, app))) await assert.rejects(ask(), /no checkout of its own any more/, what);
    }
    // Nor for what is attached or runs further down in it.
    write(inner, 'below/x.txt', 'x');
    const below = idFor['a project made by hand, with the folder as it is'](path.join(inner, 'below'));
    assert.match((await later.projectGitInfo(below)).repositories[0].problem, /no checkout of its own/);
    assert.deepEqual(stateOf(harbor), before);
    // The way out that the sentence names: it is a new folder then.
    folders.splice(folders.findIndex((one) => one.projectId === id), 1, { projectId: id, path: inner, mode: 'in-place' });
    for (const app of [projects, newStart()]) assert.equal((await app.projectGitInfo(id)).repositories[0].root, harbor);
    await projects.projectGitIgnore(id, inner, 'new.txt');
  });

  test('that a folder is a checkout of its own is known from the list of projects too, before its changes were ever read', needsGit, async (t) => {
    const harbor = harborIn(t);
    const inner = path.join(harbor, 'inner');
    fs.mkdirSync(inner);
    repoWith({ 'note.txt': 'one\n' }, inner);
    const [id, sub] = [inner, path.join(harbor, 'sub')].map(idFor['a project made by hand, with the folder as it is']);
    for (const one of [id, sub]) await projects.folderGitStatus(one);
    assert.deepEqual([id, sub].map((one) => !!folders.find(({ projectId }) => projectId === one).ownTop), [true, false]);
    loseGit(inner);
    const { byPath } = await projects.folderGitStatus(id, { force: true });
    assert.deepEqual(byPath[inner], { git: false }, 'the branch of the one around it is not said of this folder');
    assert.match((await newStart().projectGitInfo(id)).repositories[0].problem, /no checkout of its own/);
    assert.equal((await newStart().projectGitInfo(sub)).repositories[0].root, harbor);
  });

  test('a worktree that git has forgotten, and a submodule: neither turns into the checkout around it', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    const id = idFor['a project made by hand, with the folder as it is'](fix);
    await projects.projectGitInfo(id);
    loseGit(fix);
    gitIn(harbor, 'worktree', 'prune');
    assert.match((await projects.projectGitInfo(id)).repositories[0].problem, /no checkout of its own/);
    // As a submodule has it: its .git is a file that names a folder in the repository around it.
    const lib = path.join(harbor, 'lib');
    fs.mkdirSync(lib);
    repoWith({ 'note.txt': 'one\n' }, lib);
    fs.mkdirSync(path.join(harbor, '.git', 'modules'), { recursive: true });
    fs.cpSync(path.join(lib, '.git'), path.join(harbor, '.git', 'modules', 'lib'), { recursive: true }); // Windows may refuse to move it: something looks at new files
    loseGit(lib);
    gitIn(harbor, '--git-dir=.git/modules/lib', 'config', 'core.worktree', '../../../lib');
    write(lib, '.git', 'gitdir: ../.git/modules/lib\n');
    const module = idFor['a project made by hand, with the folder as it is'](lib);
    assert.equal((await projects.projectGitInfo(module)).repositories[0].root, lib);
    loseGit(lib);
    assert.match((await projects.projectGitInfo(module)).repositories[0].problem, /no checkout of its own/);
  });

  test('a .git that leads to another worktree by now: nothing is written there until the changes are read again', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    const other = path.join(harbor, '.wt', 'other');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'other', other);
    for (const kind of ['the page Changes', 'a project made by hand, with the folder as it is']) {
      const id = idFor[kind](fix);
      const back = fs.readFileSync(path.join(fix, '.git'));
      const [{ changes }] = (await projects.projectGitInfo(id)).repositories;
      fs.rmSync(path.join(fix, '.git'));
      fs.copyFileSync(path.join(other, '.git'), path.join(fix, '.git'));
      for (const [what, ask] of Object.entries(asks(id, fix, changes))) await assert.rejects(ask(), /leads to another checkout than a moment ago/, what);
      assert.equal(gitIn(other, 'status', '--porcelain'), '', kind);
      // While something is done, too, and for a session, whose changes nobody has read.
      fs.rmSync(path.join(fix, '.git')); // git hides it, and Windows does not write over a hidden file
      fs.writeFileSync(path.join(fix, '.git'), back);
      const own = await projects.holdCheckout(null, fix);
      await own();
      fs.rmSync(path.join(fix, '.git'));
      fs.copyFileSync(path.join(other, '.git'), path.join(fix, '.git'));
      await assert.rejects(own(), /leads to another checkout than a moment ago/);
      fs.rmSync(path.join(fix, '.git'));
      fs.writeFileSync(path.join(fix, '.git'), back);
    }
  });

  test('a plain folder where a worktree used to be is one, and anything less sure is not', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    fs.rmSync(fix, { recursive: true });
    write(fix, 'built/x.txt', 'x');
    const entry = path.join(harbor, '.git', 'worktrees', 'fix');
    /** The folder was made so much later than the worktree. On Windows a name that is used again within seconds keeps its old time. */
    const later = (ms) => async (name) => ({ birthtimeMs: name === entry ? 1e12 : 1e12 + ms });
    const HOUR = 3600_000;
    for (const dir of [fix, path.join(fix, 'built')]) {
      assert.equal((await mustBeOwn(dir, { stat: later(HOUR) })).root, harbor);
      await assert.rejects(mustBeOwn(dir, { stat: later(1000) }), /no checkout of its own.*worktree repair.*If it is meant to be a plain folder now, “git worktree prune”/s);
      await assert.rejects(mustBeOwn(dir, { stat: async () => { throw new Error('no'); } }), /no checkout of its own/);
    }
    // One file of the checkout is enough: this can be the worktree, brought back from a copy without its .git.
    write(fix, 'sub/other.txt', 'x');
    await assert.rejects(mustBeOwn(fix, { stat: later(HOUR) }), /no checkout of its own/);
    // What the sentence names helps, and does not turn it into a worktree again.
    gitIn(harbor, 'worktree', 'prune');
    const { root } = await mustBeOwn(fix);
    assert.equal(root, harbor);
    assert.equal(fs.existsSync(path.join(fix, '.git')), false);
  });

  test('a folder further down in a worktree, whose place is written over a link with a longer name', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    const link = path.join(path.dirname(harbor), 'a-much-longer-name-that-leads-to-the-same-folder');
    fs.symlinkSync(harbor, link, 'junction');
    const slashed = (name) => name.split(path.sep).join('/');
    fs.writeFileSync(path.join(harbor, '.git', 'worktrees', 'fix', 'gitdir'), `${slashed(path.join(link, '.wt', 'fix', '.git'))}\n`);
    const spellings = [path.join(fix, 'sub'), path.join(link, '.wt', 'fix', 'sub')];
    for (const dir of spellings) assert.equal((await mustBeOwn(dir)).root, fix);
    loseGit(fix);
    for (const dir of [...spellings, fix]) await assert.rejects(mustBeOwn(dir), /no checkout of its own/);
    assert.equal((await mustBeOwn(path.join(link, 'sub'))).root, harbor);
  });

  test('the folder is asked for once more right before something is written', needsGit, async (t) => {
    const { harbor } = two(t);
    const before = stateOf(harbor);
    const { changes } = await git.snapshot(harbor);
    const late = () => { let asked = 0; return async (root) => { assert.equal(root, harbor); if (++asked === 2) throw new Error('gone meanwhile'); }; };
    await assert.rejects(gitStage.setStaged(harbor, changes, true, { own: late() }), /gone meanwhile/);
    await assert.rejects(gitCommit.commit(harbor, { message: 'x', seen: changes.filter((one) => one.code[0] === 'M') }, { own: late() }), /gone meanwhile/);
    await assert.rejects(git.addToGitignore(harbor, 'new.txt', { own: late() }), /gone meanwhile/);
    assert.deepEqual(stateOf(harbor), before);
    await gitStage.setStaged(harbor, changes, true); // and nothing is held after a refusal
  });

  test('a .git that goes while the recycle bin works: nothing is written, and it is said where the text is', needsGit, async (t) => {
    const { harbor, fix } = two(t);
    const id = known.idOf(known.add(fix));
    const { changes } = (await projects.projectGitInfo(id)).repositories[0];
    const before = stateOf(harbor);
    const binned = [];
    const trash = async (file) => { binned.push(path.basename(file)); loseGit(fix); };
    await assert.rejects(projects.projectGitDiscard(id, fix, changes.filter((one) => one.path === 'note.txt'), trash), /no checkout of its own any more/);
    assert.equal(binned.length, 1);
    assert.deepEqual([stateOf(harbor), fs.readFileSync(path.join(fix, 'note.txt'), 'utf8')], [before, 'fix\n']);
  });
});

test('a folder reached through a link says the repository it is of, and one in a worktree without its .git is refused there too', needsGit, async (t) => {
  const { harbor, fix } = two(t);
  const link = (name, to) => { const at = path.join(path.dirname(harbor), name); fs.symlinkSync(to, at, 'junction'); return at; };
  const [plain, top, deep] = [link('to-sub', path.join(harbor, 'sub')), link('to-fix', fix), link('to-fix-sub', path.join(fix, 'sub'))];
  const common = path.join(harbor, '.git');
  for (const dir of [plain, top, deep]) {
    assert.equal((await git.placeOf(dir)).commonDir, common, dir);
    await mustBeOwn(dir);
  }
  loseGit(fix);
  for (const dir of [top, deep]) await assert.rejects(mustBeOwn(dir), { code: 'NOT_OWN' }, dir);
  assert.equal((await mustBeOwn(plain)).root, harbor, 'the folder of the repository itself goes on');
});
