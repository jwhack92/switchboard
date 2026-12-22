'use strict';
// Branches with work that is not merged, and the session that made the last
// commit (project-branches.js, session-commits-read.js), on real repositories.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { unmergedBranches, createProjectBranches, BRANCHES_MAX } = require('../project-branches');
const { committedBy } = require('../session-commits-read');
const { createChangedBy } = require('../changed-by');
const { projectBranchList, showProjectBranches } = require('../public/project-branches');
const { gitIn, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-branches-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

/** A repository whose first commit is on main, and commit(branch, subject, minute): the branch is made when it is not there. */
function repository(t) {
  const repo = path.join(folder(t), 'repo');
  fs.mkdirSync(repo);
  repoWith({ 'a.txt': 'a\n' }, repo);
  gitIn(repo, 'branch', '-M', 'main');
  const commit = (branch, subject, minute, from = 'main') => {
    const parent = spawnSync('git', ['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { cwd: repo, encoding: 'utf8' }).stdout.trim() || gitIn(repo, 'rev-parse', from);
    const at = `2026-05-01T10:${String(minute).padStart(2, '0')}:00Z`;
    const made = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit-tree', `${parent}^{tree}`, '-p', parent, '-m', subject],
      { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at } }).stdout.trim();
    gitIn(repo, 'update-ref', `refs/heads/${branch}`, made);
    return made;
  };
  return { repo, commit };
}

test('the branches with commits that are not in main, the newest first, with how many', needsGit, async (t) => {
  const { repo, commit } = repository(t);
  commit('old', 'Old work', 1);
  commit('feat/new', 'One', 2);
  const last = commit('feat/new', 'Two <b>', 9);
  gitIn(repo, 'branch', 'same');
  const merged = commit('merged', 'In main', 3);
  gitIn(repo, 'update-ref', 'refs/heads/main', merged);
  const { base, branches, more } = await unmergedBranches(repo);
  assert.deepEqual([base, more], ['main', 0]);
  assert.deepEqual(branches.map(({ name, ahead, subject }) => [name, ahead, subject]), [['feat/new', 2, 'Two <b>'], ['old', 1, 'Old work']]);
  assert.deepEqual([branches[0].hash, branches[0].ms], [last, Date.parse('2026-05-01T10:09:00Z')]);
});

test('what is in the main branch of origin is merged too, by the last fetch; its name comes from origin/HEAD', needsGit, async (t) => {
  const { repo, commit } = repository(t);
  gitIn(repo, 'branch', '-m', 'main', 'trunk');
  const there = commit('done', 'Merged there', 1, 'trunk');
  commit('open', 'Not merged', 2, 'trunk');
  assert.equal((await unmergedBranches(repo)).base, null, 'nothing says which one is the main branch');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/trunk', there);
  gitIn(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  const { base, branches } = await unmergedBranches(repo);
  assert.deepEqual([base, branches.map((branch) => branch.name)], ['trunk', ['open']]);
});

test('branches that are merged at origin take no place from the open ones, and are not counted as more', needsGit, async (t) => {
  const { repo, commit } = repository(t);
  commit('open', 'Not merged', 1);
  // The local main branch was not pulled since: 30 newer branches are merged there only.
  let there = '';
  for (let i = 0; i < BRANCHES_MAX; i++) {
    there = commit('trunk', `Work ${i}`, 10 + i);
    gitIn(repo, 'update-ref', `refs/heads/done-${i}`, there);
  }
  gitIn(repo, 'branch', '-D', 'trunk');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', there);
  const { branches, more } = await unmergedBranches(repo);
  assert.deepEqual([branches.map(({ name }) => name), more], [['open'], 0]);
});

test('a project: each repository once, a folder that is none and one that is gone are left out', needsGit, async (t) => {
  const { repo, commit } = repository(t);
  commit('open', 'Work', 1);
  const tree = path.join(path.dirname(repo), 'tree');
  gitIn(repo, 'worktree', 'add', '-q', tree, 'open');
  const ask = createProjectBranches({ foldersOf: () => [repo, tree, path.dirname(repo), '/gone/away'], log: { info() {} } });
  const { repositories } = await ask('p');
  assert.deepEqual(repositories.map((one) => [one.path, one.branches.length]), [[repo, 1]]);
});

const HASH = (letter) => letter.repeat(40);
const result = (text) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: text }] } }) + '\n';

test('the session whose tool answered with the commit made it: not one that only names it, and of a fork the one it comes from', async (t) => {
  const root = folder(t);
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const now = Date.now();
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(HASH);
  write('origin.jsonl', result(`[feat/x ${a.slice(0, 7)}] Paint\n 1 file changed`));
  write('fork.jsonl', result(`[feat/x ${a.slice(0, 7)}] Paint\n 1 file changed`) + result(`[main (root-commit) ${b.slice(0, 9)}] Start`));
  write('talk.jsonl', result(`${c.slice(0, 7)} Paint the gate`) + JSON.stringify({ type: 'user', message: { content: `[feat/y ${c.slice(0, 7)}] pasted` } }) + '\n');
  write('lead.jsonl', result('ok'));
  write('lead/subagents/agent-1.jsonl', result(`[detached HEAD ${d.slice(0, 7)}] By an agent`));
  const session = (id, createdMs) => ({ id, dir: path.join(root, id), createdMs, modified: now });
  const sessions = [session('fork', now - 1000), session('origin', now - 9000), session('talk', now - 9000), session('lead', now - 9000)];
  const by = await committedBy([a, b, c, d].map((hash) => ({ hash, ms: now })), sessions);
  assert.deepEqual(Object.fromEntries(by), { [a]: 'origin', [b]: 'fork', [d]: 'lead' });
  assert.deepEqual(await committedBy([{ hash: a, ms: now - 3600000 }], sessions), [], 'none of them was there at that time');
});

test('main asks for each commit once it is known no more, takes only hashes, and only folders of the project', async () => {
  const asked = [];
  const by = createChangedBy({
    projectsDir: '/p', registry: {}, log: { warn() {} }, git: { worktrees: async () => ({ root: '/r', roots: ['/r'] }) },
    sessionFiles: { ask: async (question) => { asked.push(question); return [[HASH('a'), 's1']]; } },
    projectFolder: (_id, at) => { if (at !== '/r') throw new Error('not attached'); return at; },
    allSessions: () => [{ sessionId: 's1', folder: 'F', projectPath: '/r', created: '2026-05-01T10:00:00Z', modified: '2026-05-01T11:00:00Z' }],
    runningIds: () => [], projectOf: () => null, allFolders: () => [],
  });
  const commits = [{ hash: HASH('a'), ms: 5 }, { hash: HASH('b'), ms: 6 }, { hash: '--all', ms: 7 }, null, { hash: HASH('c') }];
  assert.deepEqual(await by.committedBy('p', '/r', commits), { ok: true, by: [[HASH('a'), 's1']] });
  await by.committedBy('p', '/r', commits);
  assert.deepEqual(asked.map((one) => one.commits.map(({ hash }) => hash[0])), [['a', 'b'], ['b']]);
  assert.equal(asked[0].sessions[0].createdMs, Date.parse('2026-05-01T10:00:00Z'));
  await assert.rejects(by.committedBy('p', '/elsewhere', commits), /not attached/);
});

test('the page: one list of all repositories, the newest first', () => {
  const list = projectBranchList([
    { path: '/a', base: 'main', branches: [{ name: 'x', ms: 3 }, { name: 'y', ms: 1 }] }, { path: '/b', base: 'master', branches: [{ name: 'z', ms: 2 }] },
  ]);
  assert.deepEqual(list.map(({ name, path: at }) => name + at), ['x/a', 'z/b', 'y/a']);
});

test('the page asks git at once, then once in ten seconds however often a session changes something, and not when nobody looks', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const settled = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => { setImmediate(resolve); }); };
  let asked = 0;
  const names = { window: { api: { getProjectBranches: async () => { asked++; return { repositories: [] }; } } }, selectedProject: () => ({ id: 'p' }),
    document: { hidden: false, getElementById: () => ({ hidden: false, _shown: '[[],0,0]' }) } };
  Object.assign(globalThis, names);
  t.after(() => { for (const name of Object.keys(names)) delete globalThis[name]; });
  const change = () => showProjectBranches({ id: 'p' }, { querySelector: () => null });
  change();
  for (let i = 0; i < 5; i++) change();
  await settled();
  assert.equal(asked, 1);
  t.mock.timers.tick(9999);
  change();
  await settled();
  assert.equal(asked, 1);
  t.mock.timers.tick(1);
  await settled();
  assert.equal(asked, 2, 'the last change is not missed');
  change();
  globalThis.document.hidden = true;
  t.mock.timers.tick(20000);
  await settled();
  assert.equal(asked, 2);
});
