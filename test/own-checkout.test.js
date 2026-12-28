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
const { gitRaw: gitIn, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

const folders = [];
projects.init({ log: {}, db: {
  getSetting: () => ({}), getProject: (id) => (folders.some((one) => one.projectId === id) ? { id } : null),
  listProjectFolders: (id) => folders.filter((one) => one.projectId === id),
} });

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
const asks = (id, dir, changes) => ({
  stage: () => projects.projectGitStage(id, dir, changes, true),
  unstage: () => projects.projectGitStage(id, dir, changes, false),
  discard: () => projects.projectGitDiscard(id, dir, changes, async (file) => fs.rmSync(file, { recursive: true })),
  commit: () => projects.projectGitCommit(id, dir, { message: 'x', seen: changes.filter((one) => one.code[0] === 'M') }),
  ignore: () => projects.projectGitIgnore(id, dir, 'new.txt'),
  edit: () => projects.mustBeOnScreen(id, dir), // before the save, in main.js
  diff: () => projects.projectGitDiff(id, dir, 'note.txt'),
  pictures: () => projects.projectGitPictures(id, dir, 'note.txt'),
  'last commit': () => projects.projectGitLastCommit(id, dir),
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

  test('a repository in another one that is none any more: what was on screen is refused until the changes are read again', needsGit, async (t) => {
    const harbor = harborIn(t);
    const inner = path.join(harbor, 'inner');
    fs.mkdirSync(inner);
    repoWith({ 'note.txt': 'one\n' }, inner);
    write(inner, 'new.txt', 'x');
    const id = idFor['a project made by hand, with the folder as it is'](inner);
    await projects.projectGitInfo(id);
    loseGit(inner);
    await assert.rejects(projects.projectGitIgnore(id, inner, 'inner/new.txt'), /another folder than the one on screen/);
    assert.equal(fs.readFileSync(path.join(harbor, '.gitignore'), 'utf8'), '.wt/\n');
    assert.equal((await projects.projectGitInfo(id)).repositories[0].root, harbor, 'now it is said whose changes these are');
    await projects.projectGitIgnore(id, inner, 'inner/new.txt');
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
