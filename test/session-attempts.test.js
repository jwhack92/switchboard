'use strict';
// One task for several sessions, main's half (session-attempts.js), against real
// repositories. The page: attempts-page.test.js, and the real app: scripts/smoke/attempts.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../test-support/patient-git'); // before git.js
require('../test-support/quick-timers').worktreesAtOnce();
const { registerGitWorktreesIpc } = require('../git-worktrees-ipc');
const { createGitGraphService } = require('../git-graph-service');
const { createSessionAttempts, registerSessionAttempts, cleanTasks, slugOf, tidyName } = require('../session-attempts');
const { sessionsIn } = require('../session-attempts-in');
const { readAttempt } = require('../session-attempt-read');
const { gitIn, commitAll, hashOf, repoWith } = require('../test-support/git-repo');

const log = { info() {}, warn() {} };
const TWO = [{ model: 'opus', effort: 'high' }, { model: 'sonnet', effort: '' }];

function setUp(t, { live = () => [], ...more } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-attempts-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith({ 'a.txt': 'one\n', 'sub/b.txt': 'two\n', '.gitignore': '*.log\n' }, path.join(base, 'repo'));
  let stored;
  const told = [];
  const detached = [];
  let attempts;
  const trees = registerGitWorktreesIpc({
    ipcMain: { handle() {} }, log, projects: { ...require('../test-support/held-checkout'), detachFolder: async (id, at) => detached.push(at) }, allFolders: () => [], projectName: () => '',
    allSessions: () => [], liveSessions: live, elsewhereIds: () => [], tasks: () => [], withoutWatches: (_top, act) => act(),
    gone: (place) => attempts.removed(place),
  });
  const parts = {
    load: () => structuredClone(stored), save: (value) => { stored = structuredClone(value); }, changed: (tasks) => told.push(tasks), ...trees,
    history: createGitGraphService(), sessionsIn: () => [], readSession: async () => null, tokensOf: async () => null, log, newId: () => `t${told.length}`, ...more,
  };
  attempts = createSessionAttempts(parts);
  const branches = () => gitIn(repo, 'branch', '--format=%(refname:short)').split('\n');
  return { base, repo, attempts, parts, trees, told, branches, stored: () => stored };
}

test.describe('attempts', { concurrency: 4 }, () => {

test('each attempt gets a branch and a folder of its own from one commit, and the windows hear of it', async (t) => {
  const { base, repo, attempts, told, branches } = setUp(t);
  const head = hashOf(repo);
  const task = await attempts.make(repo, { name: 'Fix  the login', from: 'refs/heads/main', attempts: TWO });
  assert.equal(task.name, 'Fix the login');
  assert.deepEqual(task.attempts.map(({ n, tree, folder, branch, base: from, model, effort }) => [n, tree === folder, path.relative(base, tree), branch, from, model, effort]), [
    [1, true, path.join('repo-worktrees', 'fix-the-login-1'), 'fix-the-login-1', head, 'opus', 'high'],
    [2, true, path.join('repo-worktrees', 'fix-the-login-2'), 'fix-the-login-2', head, 'sonnet', ''],
  ]);
  assert.deepEqual(branches(), ['fix-the-login-1', 'fix-the-login-2', 'main']);
  assert.deepEqual(told.at(-1), attempts.list());
  // The same task once more has names of its own.
  const again = await attempts.make(repo, { name: 'Fix the login', from: 'refs/heads/main', attempts: TWO });
  assert.deepEqual(again.attempts.map((one) => one.branch), ['fix-the-login-round2-1', 'fix-the-login-round2-2']);
  assert.equal(attempts.list().length, 2);
});

test('when one cannot be made none is left, and nothing is kept', async (t) => {
  const { base, repo, attempts, branches } = setUp(t);
  // Git makes the first and says no to the second.
  const hooks = path.join(repo, '.git', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  fs.writeFileSync(path.join(hooks, 'post-checkout'), '#!/bin/sh\ncase "$PWD" in *-2) exit 1;; esac\n', { mode: 0o755 });
  await assert.rejects(attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO }));
  assert.deepEqual(branches(), ['main']);
  assert.ok(!fs.existsSync(path.join(base, 'repo-worktrees')));
  assert.deepEqual(attempts.list(), []);
});

test('when they cannot be written down none is left', async (t) => {
  let full = true;
  const { repo, attempts, parts, branches } = setUp(t);
  const refusing = createSessionAttempts({ ...parts, save: (value) => { if (full) throw new Error('database is locked'); parts.save(value); } });
  await assert.rejects(refusing.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO }), /database is locked/);
  assert.deepEqual(branches(), ['main']);
  assert.deepEqual(attempts.list(), []);
  full = false;
  assert.equal((await refusing.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO })).attempts.length, 2);
});

test('those that are made are written down at once, for an app that is closed before the last', async (t) => {
  const { repo, attempts, parts, told } = setUp(t);
  const { worktrees } = parts;
  const seen = [];
  const watched = createSessionAttempts({ ...parts, worktrees: { ...worktrees, add: (...args) => { seen.push(attempts.list().map((task) => task.attempts.length)); return worktrees.add(...args); } } });
  const task = await watched.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: [{}, {}, {}] });
  assert.deepEqual(seen, [[], [1], [2]]);
  assert.deepEqual(attempts.list(), [task]);
  assert.equal(told.length, 1, 'the windows hear of it once');
});

test('a branch in a folder of the name that is wanted is in the way too', async (t) => {
  const { repo, attempts } = setUp(t);
  gitIn(repo, 'branch', 'fix-1/part');
  const task = await attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  assert.deepEqual(task.attempts.map((one) => one.branch), ['fix-round2-1', 'fix-round2-2']);
});

test('a worktree that went is gone, also when that cannot be written down', async (t) => {
  let full = false;
  const { repo, attempts } = setUp(t, { save: (value) => { if (full) throw new Error('database is locked'); kept = structuredClone(value); }, load: () => structuredClone(kept) });
  let kept;
  const { id, attempts: [, other] } = await attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  const { safe: [seen] } = await attempts.others(id, 1, 7);
  full = true;
  await attempts.removeOne(id, 1, 7, other.tree, seen);
  assert.ok(!fs.existsSync(other.tree));
});

test('the others can go when the folder they were begun in is gone', async (t) => {
  const { repo, attempts } = setUp(t);
  const start = path.join(repo, 'later');
  fs.mkdirSync(start);
  const { id, attempts: [, other] } = await attempts.make(start, { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  fs.rmdirSync(start);
  const { safe, staying } = await attempts.others(id, 1, 7);
  assert.deepEqual([safe.map((one) => one.branch), staying], [['fix-2'], []]);
  await attempts.removeOne(id, 1, 7, other.tree, safe[0]);
  assert.ok(!fs.existsSync(other.tree));
});

test('what is asked for is looked at first', async (t) => {
  const { repo, attempts, branches } = setUp(t);
  const spec = { name: 'Fix', from: 'refs/heads/main', attempts: TWO };
  await assert.rejects(attempts.make(repo, { ...spec, attempts: [TWO[0]] }), /2 to 4/);
  await assert.rejects(attempts.make(repo, { ...spec, attempts: Array(5).fill({}) }), /2 to 4/);
  await assert.rejects(attempts.make('repo', spec), /Choose a folder/);
  await assert.rejects(attempts.make(repo, { ...spec, from: '--force' }), /not there any more/);
  assert.deepEqual(branches(), ['main']);
});

test('a folder inside the repository is the same folder in each worktree, if it is there', async (t) => {
  const { repo, attempts } = setUp(t);
  const task = await attempts.make(path.join(repo, 'sub'), { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  for (const one of task.attempts) assert.equal(one.folder, path.join(one.tree, 'sub'));
  fs.mkdirSync(path.join(repo, 'new'));
  const other = await attempts.make(path.join(repo, 'new'), { name: 'Else', from: 'refs/heads/main', attempts: TWO });
  assert.equal(other.attempts[0].folder, other.attempts[0].tree);
});

test('it starts from the branch the folder is on, and what is not committed is counted', async (t) => {
  const { repo, attempts } = setUp(t);
  gitIn(repo, 'checkout', '-q', '-b', 'topic');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'other\n');
  fs.writeFileSync(path.join(repo, 'c.txt'), 'new\n');
  const { from, open, refs } = await attempts.plan(path.join(repo, 'sub'));
  assert.deepEqual([from, open, refs.length], ['refs/heads/topic', 2, 2]);
  await assert.rejects(attempts.plan(path.dirname(repo)), /not a git repository/i);
});

test('what one did: commits, files that are committed or not, with new ones, and what its sessions said and used', async (t) => {
  const said = { s2: { text: '', workedMs: 1000 }, s1: { text: 'Done.', workedMs: 4000 } };
  const { repo, attempts } = setUp(t, {
    sessionsIn: () => ['s2', 's1', 's0'], readSession: async (id) => { if (!said[id]) throw new Error('gone'); return said[id]; },
    tokensOf: async (ids) => Object.fromEntries(ids.map((id, i) => [id, 10 ** i])),
  });
  const { id, attempts: [one] } = await attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  fs.writeFileSync(path.join(one.tree, 'a.txt'), 'one\nmore\n');
  gitIn(one.tree, 'commit', '-q', '-a', '-m', 'More');
  fs.rmSync(path.join(one.tree, 'sub', 'b.txt'));
  fs.writeFileSync(path.join(one.tree, 'new.txt'), '1\n2\n3\n');
  // What the main folder does meanwhile is none of its work.
  fs.writeFileSync(path.join(repo, 'z.txt'), 'z\n');
  commitAll(repo, 'Elsewhere');
  const seen = await attempts.look(id, 1);
  assert.deepEqual([seen.text, seen.workedMs, seen.tokens, seen.commits, seen.open], ['Done.', 5000, 111, 1, 2]);
  assert.deepEqual(seen.files.map((file) => [file.path, file.status, file.insertions, file.deletions]).sort(), [['a.txt', 'modified', 1, 0], ['new.txt', 'untracked', 3, 0], ['sub/b.txt', 'deleted', 0, 1]]);
  assert.deepEqual([seen.insertions, seen.deletions], [4, 1]);
  assert.match((await attempts.diff(id, 1, { path: 'a.txt' })).diff, /^\+more$/m);
  assert.match((await attempts.diff(id, 1, { path: 'new.txt' })).diff, /^\+3$/m);
  await assert.rejects(attempts.diff(id, 1, { path: '../../repo/a.txt' }));
  const other = await attempts.look(id, 2);
  assert.deepEqual([other.commits, other.open, other.files], [0, 0, []]);
  // Its folder was deleted by hand.
  fs.rmSync(one.tree, { recursive: true });
  const gone = await attempts.look(id, 1);
  assert.ok(gone.error);
  assert.deepEqual([gone.commits, gone.open, gone.text], [null, null, 'Done.']);
});

test('the others go only when nothing is lost with them, and one with open files stays and says which', async (t) => {
  let live = [];
  const { repo, attempts, branches } = setUp(t, { live: () => live });
  const { id, attempts: [kept, clean, dirty] } = await attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: [{}, {}, {}] });
  fs.writeFileSync(path.join(dirty.tree, 'mine.txt'), 'mine\n');
  live = [{ id: 's', folder: clean.tree }];
  const reasons = async () => { const { safe, staying } = await attempts.others(id, 1, 7); return [safe.map((one) => one.branch), staying.map((one) => one.stays[0])]; };
  assert.deepEqual(await reasons(), [[], ['A session is running in it.', '1 file is not tracked by Git: mine.txt.']]);
  live = [];
  const { safe, staying } = await attempts.others(id, 1, 7);
  assert.deepEqual([safe.length, staying.length], [1, 1]);
  await assert.rejects(attempts.removeOne(id, 1, 7, dirty.tree, staying[0]), /mine\.txt/);
  assert.ok(fs.existsSync(path.join(dirty.tree, 'mine.txt')));
  // Neither the one that is kept, nor a folder that is no attempt.
  await assert.rejects(async () => attempts.removeOne(id, 1, 7, kept.tree, safe[0]), /none of the other/);
  await assert.rejects(async () => attempts.removeOne(id, 1, 7, repo, safe[0]), /none of the other/);
  await attempts.removeOne(id, 1, 7, clean.tree, safe[0]);
  assert.ok(!fs.existsSync(clean.tree));
  assert.ok(branches().includes(clean.branch), 'the branch stays');
  assert.deepEqual(attempts.list()[0].attempts.map((one) => one.n), [1, 3]);
  attempts.forget(id);
  assert.deepEqual(attempts.list(), []);
  assert.ok(fs.existsSync(kept.tree) && fs.existsSync(dirty.tree));
});

test('only what add() has just made is taken back without a look', async (t) => {
  const { repo, attempts, trees } = setUp(t);
  const { attempts: [one] } = await attempts.make(repo, { name: 'Fix', from: 'refs/heads/main', attempts: TWO });
  assert.match(await trees.worktrees.undo(one.tree), /not made just now/);
  assert.ok(fs.existsSync(one.tree));
});

test('the channel answers with an object, and knows its actions only', async (t) => {
  const { parts } = setUp(t);
  let handler;
  registerSessionAttempts({ ...parts, ipcMain: { handle: (_name, fn) => { handler = fn; } } });
  const ask = (...args) => handler({ sender: { id: 1 } }, ...args);
  assert.deepEqual(await ask('list'), { ok: true, tasks: [] });
  assert.equal((await ask('look', 'gone', 1)).ok, false);
  assert.deepEqual(await ask('constructor'), { ok: false, error: 'Unknown action' });
});

});

test('names: a branch of a few plain words, and a title of one line', () => {
  assert.equal(slugOf('Fix the login, please; it is broken since last week'), 'fix-the-login-please-it-is');
  assert.equal(slugOf('Größe ändern: Café'), 'gro-e-andern-cafe');
  assert.equal(slugOf('修复登录'), 'task');
  assert.equal(slugOf('a'.repeat(90)), 'a'.repeat(32));
  assert.equal(tidyName(' one\n two\u0007 '), 'one two');
  assert.equal(Array.from(tidyName('😀'.repeat(90))).length, 60);
});

test('what is stored is only taken when it can be used', () => {
  const attempt = { n: 1, tree: '/w/a', folder: '/w/a', branch: 'a', base: 'a'.repeat(40), model: 7, effort: 'high' };
  const task = { id: 't', name: 'Fix', folder: '/r', at: 5, attempts: [attempt, { ...attempt, base: '--output=x' }, null] };
  assert.deepEqual(cleanTasks({ v: 1, tasks: [task, { ...task }, { id: '../x' }, null] }), [{ ...task, attempts: [{ ...attempt, model: '' }] }]);
  for (const broken of [null, 'x', { v: 2, tasks: [task] }, { v: 1, tasks: {} }]) assert.deepEqual(cleanTasks(broken), []);
});

test('the sessions of a folder: the one that runs first, then the one used last; no terminals', () => {
  const cached = [['old', '/w/a', 1], ['new', '/w/a/', 3], ['other', '/w/ab', 9]].map(([sessionId, projectPath, day]) => ({ sessionId, projectPath, modified: `2026-12-0${day}T00:00:00Z` }));
  const active = new Map([['k', { projectPath: '/w/a', realSessionId: 'old' }], ['t', { projectPath: '/w/a', isPlainTerminal: true }], ['x', { projectPath: '/w/a', exited: true }]]);
  assert.deepEqual(sessionsIn('/w/a', cached, active), ['old', 'new']);
  assert.deepEqual(sessionsIn('/w/none', cached, active), []);
});

test('a session worked from each message to the last thing done for it, and its last words are whole', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-attempt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.jsonl');
  const at = (minute, type, content, more) => JSON.stringify({ type, timestamp: `2026-12-22T10:${String(minute).padStart(2, '0')}:00Z`, message: { role: type, content }, ...more });
  const say = (text) => [{ type: 'text', text }];
  fs.writeFileSync(file, [
    at(0, 'user', 'Fix it'), at(3, 'assistant', say('Looking')), at(5, 'assistant', say('Fixed:\n\n- **one**')),
    at(30, 'user', 'And the test'), at(32, 'assistant', [{ type: 'tool_use', id: 'a', name: 'Read', input: {} }]), at(33, 'assistant', say('of an agent'), { isSidechain: true }), '{"type":"assistant","cut',
  ].join('\n') + '\n');
  assert.deepEqual(readAttempt(file), { text: 'Fixed:\n\n- **one**', workedMs: 7 * 60000 });
  fs.writeFileSync(file, '');
  assert.deepEqual(readAttempt(file), { text: '', workedMs: 0 });
});
