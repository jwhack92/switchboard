const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const git = require('../git');
const { createSessionLeft } = require('../session-left');
const { heldTimers } = require('../test-support/git-repo');

// Which files the running sessions changed and did not commit (session-left.js), with a real git.

const run = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, stdio: 'pipe' });
const log = { info() {}, warn() {} };

function repository(t, files = ['a.js', 'b.js', 'lib/c.js']) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'session-left-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  run(root, 'init', '-q');
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'old\n');
  }
  run(root, 'add', '.');
  run(root, 'commit', '-q', '-m', 'Begin');
  return root;
}
const later = Date.now() + 60000; // after every commit made here
const changed = (file, changedMs = later) => ({ path: file, changed: true, changedMs });
const leftOf = (lists, more = {}) => createSessionLeft({
  git, log, runningSessions: () => Object.keys(lists).map((key) => ({ key, id: key })), sessionFiles: { list: async (id) => lists[id] }, ...more,
});

test('each session has its own files that are not committed; what it only read, or committed since, does not count', async (t) => {
  const root = repository(t);
  const at = (name) => path.join(root, name);
  fs.writeFileSync(at('a.js'), 'new\n');
  fs.writeFileSync(at('lib/c.js'), 'new\n');
  fs.writeFileSync(at('fresh.js'), 'new\n');
  const left = await leftOf({
    one: { files: [changed(at('a.js')), changed(at('b.js')), changed(at('fresh.js'))] },
    two: { files: [changed(at('a.js')), { path: at('lib/c.js'), changed: false, changedMs: 0 }] },
    old: { files: [changed(at('a.js'), Date.now() - 3600000)] },
    none: { files: [] },
  }).look();
  assert.deepEqual(left, {
    one: { count: 2, names: ['a.js', 'fresh.js'] }, two: { count: 1, names: ['a.js'] },
    old: { count: 0, names: [] }, none: { count: 0, names: [] },
  });
});

test('a renamed file is still the one that was changed, and a worktree has files of its own', async (t) => {
  const root = repository(t);
  run(root, 'mv', 'a.js', 'z.js');
  const tree = path.join(root, '.claude', 'worktrees', 'side');
  run(root, 'worktree', 'add', '-q', '-b', 'side', tree);
  fs.writeFileSync(path.join(tree, 'b.js'), 'new\n');
  const left = await leftOf({ main: { files: [changed(path.join(root, 'a.js')), changed(path.join(root, 'b.js'))] }, side: { files: [changed(path.join(tree, 'b.js'))] } }).look();
  assert.deepEqual(left, { main: { count: 1, names: ['z.js'] }, side: { count: 1, names: ['b.js'] } });
});

test('what cannot be known is null, and holds up no other: a transcript, a repository without an answer', async (t) => {
  const root = repository(t);
  const other = repository(t);
  fs.writeFileSync(path.join(root, 'a.js'), 'new\n');
  // The time is up when the other one has its answer, however long git takes for that.
  const timeIsUp = heldTimers(t, 6000);
  let answered;
  const hasAnswer = new Promise((resolve) => { answered = resolve; });
  const slow = { ...git, changedFiles: (top) => (top === other ? new Promise(() => {}) : git.changedFiles(top)),
    lastCommits: (...args) => git.lastCommits(...args).finally(() => setImmediate(answered)) };
  const lists = { good: { files: [changed(path.join(root, 'a.js'))] }, stuck: { files: [changed(path.join(other, 'a.js'))] }, broken: { error: 'no' } };
  const looking = leftOf(lists, { git: slow, repositoryMs: 6000 }).look();
  await hasAnswer;
  assert.equal(timeIsUp(), 1, 'one repository is still waited for');
  const left = await looking;
  assert.deepEqual(left, { good: { count: 1, names: ['a.js'] }, stuck: null, broken: null });
});

test('a file on a network share is not looked up, and nobody says that all is committed', async () => {
  const left = leftOf({ far: { files: [changed('\\\\server\\share\\a.js')] } }, { findTop: () => assert.fail('it was looked up') });
  assert.deepEqual(await left.look(), { far: null });
});

test('files outside of a repository, and before the first commit', async (t) => {
  const plain = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'session-left-'));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  fs.writeFileSync(path.join(plain, 'a.js'), 'new\n');
  const lists = { one: { files: [changed(path.join(plain, 'a.js'))] } };
  assert.deepEqual(await leftOf(lists, { findTop: async () => null }).look(), { one: { count: 0, names: [] } });
  run(plain, 'init', '-q');
  assert.deepEqual(await leftOf(lists).look(), { one: { count: 1, names: ['a.js'] } });
});

test('three windows that ask at once are one question, and each repository is asked once', async (t) => {
  const root = repository(t);
  fs.writeFileSync(path.join(root, 'a.js'), 'new\n');
  let looks = 0;
  const counted = { ...git, changedFiles: (top) => { looks++; return git.changedFiles(top); } };
  const left = leftOf({ one: { files: [changed(path.join(root, 'a.js'))] }, two: { files: [changed(path.join(root, 'a.js'))] } }, { git: counted });
  const answers = await Promise.all([left.look(), left.look(), left.look()]);
  assert.equal(looks, 1);
  assert.equal(answers[0], answers[2]);
});

test('of those that ended: the last days only, none that runs here or elsewhere, no scripted run, and only what is open', async (t) => {
  const root = repository(t);
  const at = (name) => path.join(root, name);
  fs.writeFileSync(at('a.js'), 'new\n');
  fs.writeFileSync(at('b.js'), 'new\n');
  const now = Date.now();
  const all = (id, daysAgo, more) => ({ sessionId: id, modified: new Date(now - daysAgo * 86400000).toISOString(), ...more });
  const file = { files: [changed(at('a.js'))] };
  const asked = [];
  const left = createSessionLeft({
    git, log, runningSessions: () => [{ key: 'shown-as', id: 'runs' }], elsewhereIds: () => ['elsewhere'],
    allSessions: () => [all('older', 2), all('last', 1), all('clean', 1), all('broken', 3), all('runs', 0), all('elsewhere', 0), all('script', 1, { scripted: 1 }), all('long-ago', 9)],
    sessionFiles: { list: async (id) => { asked.push(id); return { older: { files: [changed(at('a.js')), changed(at('b.js'))] }, clean: { files: [] }, broken: { error: 'no' } }[id] || file; } },
  });
  const [first, second] = [left.lookEnded(now), left.lookEnded(now)];
  assert.equal(first, second, 'three windows can ask the same');
  assert.deepEqual(await first, { list: [{ id: 'last', count: 1, names: ['a.js'] }, { id: 'older', count: 2, names: ['a.js', 'b.js'] }], looked: 4, unknown: 1, more: 0, days: 7 });
  assert.deepEqual(asked.sort(), ['broken', 'clean', 'last', 'older']);
});

test('only the hundred that ended last are read, a few at a time, and the rest is counted', async () => {
  const now = Date.now();
  let busy = 0, most = 0;
  const left = createSessionLeft({
    git, log, runningSessions: () => [], allSessions: () => Array.from({ length: 130 }, (_, i) => ({ sessionId: `s${i}`, modified: new Date(now - i * 60000).toISOString() })),
    sessionFiles: { list: async () => { most = Math.max(most, ++busy); await new Promise((done) => setImmediate(done)); busy--; return { files: [] }; } },
  });
  const { looked, more } = await left.lookEnded(now);
  assert.deepEqual([looked, more, most], [100, 30, 4]);
});

test('a folder that is gone, and a drive that does not answer, are not known, and hold up nobody', async (t) => {
  const root = repository(t);
  fs.writeFileSync(path.join(root, 'a.js'), 'new\n');
  const gone = path.join(path.dirname(root), 'session-left-gone');
  const scratch = path.join(path.dirname(root), 'session-left-scratch', 'x.txt');
  const now = Date.now();
  const row = (sessionId, projectPath) => ({ sessionId, projectPath, modified: new Date(now - 1000).toISOString() });
  const files = { good: path.join(root, 'a.js'), gone: path.join(gone, 'lib', 'a.js'), scratch, asleep1: '/asleep/one/a.js', asleep2: '/asleep/one/b.js' };
  const { topOf } = require('../changed-by');
  let asked = 0;
  const left = createSessionLeft({
    git, log, runningSessions: () => [], placeMs: 100, reaches: async (file) => { if (!file.includes('asleep')) return true; asked++; return new Promise(() => {}); },
    findTop: (file, known) => (file === scratch || file === files.gone ? null : topOf(file, known)),
    allSessions: () => [row('good', root), row('gone', gone), row('scratch', root), ...Array.from({ length: 12 }, (_, i) => row(`asleep${i + 1}`, '/asleep/one'))],
    sessionFiles: { list: async (id) => ({ files: [changed(files[id] || files.asleep1)] }) },
  });
  const from = Date.now();
  const { list, looked, unknown } = await left.lookEnded(now);
  assert.deepEqual([list.map(({ id }) => id), looked, unknown], [['good'], 15, 13], 'a file elsewhere that is gone has left nothing');
  assert.ok(asked <= 4, `${asked} threads were held`);
  assert.ok(Date.now() - from < 20000, 'a drive that says nothing would take for ever'); // git itself can take seconds on a busy computer
});
