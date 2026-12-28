'use strict';
// Which session changed what: changed-by.js, session-changed-by.js,
// session-turn-read.js and the thread's part of it, on transcripts and
// repositories written here. And the page's parts that need no page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { spawnSync } = require('child_process');
const git = require('../git');
const { fileKey } = require('../file-identity');
const { createFilesOfSessions } = require('../workers/session-files');
const { createSessionFiles } = require('../session-files');
const { createChangedBy } = require('../changed-by');
const { sessionsNear, changedByOf } = require('../session-changed-by');
const { lastTurn } = require('../session-turn-read');
const { changedByShown, changedByGroups, createChangedBy: createPageSide } = require('../public/changed-by');
const { turnFilesNote } = require('../public/turn-files');
const { gitRaw: gitIn, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const MIN = 60000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const line = (entry) => JSON.stringify(entry) + '\n';
const said = (ms, text) => line({ type: 'user', timestamp: iso(ms), message: { role: 'user', content: text } });
const answer = (ms, text = 'Done.') => line({ type: 'assistant', timestamp: iso(ms), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const call = (id, name, file, ms) => line({ type: 'assistant', cwd: '/work', timestamp: iso(ms), message: { content: [{ type: 'tool_use', id, name, input: { file_path: file } }] } });
const result = (id, ms) => line({ type: 'user', timestamp: iso(ms), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
const done = (id, name, file, ms) => call(id, name, file, ms) + result(id, ms);
const interrupted = (ms) => line({ type: 'user', timestamp: iso(ms), message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
const [A, B, C] = ['a', 'b', 'c'].map((n) => `${n.repeat(8)}-1111-4111-8111-111111111111`);

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-by-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}

/** The thread and main's half of it, without a second thread. sessions: id -> { cwd, projectId, running }. */
function boot(t, { keyFor = fileKey, admit } = {}) {
  const root = folder(t);
  const h = { root, sent: [], sessions: {}, folders: [], workers: 0, posts: [], commitReads: 0 };
  const projectsDir = path.join(root, 'projects');
  const registry = { broadcast() {}, sendTo: (...a) => h.sent.push(a), windowIdOf: (event) => event.window };
  const running = () => Object.keys(h.sessions).filter((id) => h.sessions[id].running);
  h.files = createSessionFiles({
    projectsDir, registry, log: { error() {} },
    runningSessions: () => running().map((id) => ({ id, folder: 'F' })), folderOf: (id) => (h.sessions[id] ? 'F' : null),
    createWorker: () => {
      h.workers++;
      const worker = new EventEmitter();
      const { handle } = createFilesOfSessions({ post: (msg) => setImmediate(() => worker.emit('message', JSON.parse(JSON.stringify(msg)))), keyFor });
      return Object.assign(worker, { postMessage: (msg) => { h.posts.push(msg); return handle(msg); }, terminate: async () => { h.ended = (h.ended || 0) + 1; } });
    },
    setTimer: (fn) => { h.flush = fn; return 1; }, clearTimer() {},
  });
  h.by = createChangedBy({
    projectsDir, registry, log: { warn: (text) => h.warned = text }, sessionFiles: h.files,
    git: { worktrees: git.worktrees, lastCommits: (...a) => { h.commitReads++; return git.lastCommits(...a); } },
    projectFolder: (id, folderPath) => { if (!h.folders.some((f) => f.projectId === id && f.path === folderPath)) throw new Error('not attached'); return folderPath; },
    allSessions: () => Object.entries(h.sessions).map(([sessionId, s]) => ({ sessionId, folder: 'F', projectPath: s.cwd, modified: iso(NOW) })),
    runningIds: running, projectOf: (id) => h.sessions[id]?.projectId || null, allFolders: () => h.folders, admit,
  });
  h.write = (id, text, agent = '') => {
    const relative = path.join('F', id + (agent && path.join('/', 'subagents', agent)) + '.jsonl');
    fs.mkdirSync(path.dirname(path.join(projectsDir, relative)), { recursive: true });
    fs.appendFileSync(path.join(projectsDir, relative), text);
    h.files.noteTranscript(relative);
  };
  h.page = { window: 1, sender: new EventEmitter() };
  /** { path: [ids] } for what git lists in a folder now. */
  h.ask = async (dir, more = {}) => {
    const { changes, head } = await git.snapshot(dir);
    h.answer = await h.by.ask(h.page, 'p', dir, { head, files: changes.map(({ path: name, oldPath }) => ({ path: name, oldPath })), ...more });
    return Object.fromEntries(h.answer.by.map(([name, list]) => [name, list.map((one) => one.sessionId)]));
  };
  return h;
}

function write(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}
const TEXT = 'one\ntwo\nthree\nfour\nfive\nsix\n';
/** A repository whose one commit is an hour old. */
function makeRepo(root, name, files) {
  fs.mkdirSync(path.join(root, name));
  return repoWith(files, path.join(root, name), { date: iso(NOW - 60 * MIN) });
}

test('changed, renamed, deleted and new files name their sessions, the last one first; a file outside is left out', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'both.txt': TEXT, 'old name.txt': TEXT, 'gone.txt': TEXT, 'shell.txt': TEXT, 'sub/deep.txt': TEXT });
  h.folders = [{ projectId: 'p', path: repo }];
  h.sessions = { [A]: { cwd: repo }, [B]: { cwd: path.join(repo, 'sub') }, [C]: { cwd: h.root } };
  const at = (name) => path.join(repo, name);
  h.write(A, done('1', 'Edit', at('both.txt'), NOW - 9 * MIN) + done('2', 'Edit', at('old name.txt'), NOW - 8 * MIN) + done('3', 'Edit', at('gone.txt'), NOW - 7 * MIN)
    + done('4', 'Edit', path.join(h.root, 'elsewhere.txt'), NOW) + done('5', 'Read', at('shell.txt'), NOW));
  h.write(B, done('6', 'Edit', at('both.txt'), NOW - 5 * MIN) + done('7', 'Write', 'deep.txt', NOW).replace('"/work"', JSON.stringify(path.join(repo, 'sub'))));
  h.write(B, done('8', 'Write', at('new.txt'), NOW), 'agent-x');
  h.write(C, done('9', 'Edit', at('shell.txt'), NOW)); // ran elsewhere, and in no project: it is not looked at
  for (const name of ['both.txt', 'shell.txt', 'sub/deep.txt', 'new.txt']) write(repo, name, TEXT + 'more\n');
  fs.rmSync(at('gone.txt'));
  gitIn(repo, 'mv', 'old name.txt', 'new name.txt');
  const expected = { 'both.txt': [B, A], 'gone.txt': [A], 'new name.txt': [A], 'new.txt': [B], 'sub/deep.txt': [B] };
  assert.deepEqual(await h.ask(repo), expected);
  assert.equal(h.answer.left, 0);
  // A folder below the top is attached: git still names files from the top.
  h.folders.push({ projectId: 'p', path: path.join(repo, 'sub') });
  assert.deepEqual(await h.ask(path.join(repo, 'sub')), expected);
  // One that belongs to the project is looked at wherever it ran.
  h.sessions[C].projectId = 'p';
  assert.deepEqual((await h.ask(repo))['shell.txt'], [C]);
  await assert.rejects(h.by.ask(h.page, 'p', h.root, {}), /not attached/);
});

test('for files of no project: the repository most of them are in, when it is known from a session, or none', needsGit, async (t) => {
  const h = boot(t, { admit: async (top) => (/loose/.test(top) ? null : { id: `folder:${top}`, path: top }) });
  const [one, two] = ['one', 'two'].map((name) => makeRepo(h.root, name, { 'a.txt': TEXT, 'sub/b.txt': TEXT }));
  const [x, y, z] = [path.join(one, 'a.txt'), path.join(two, 'a.txt'), path.join(two, 'sub', 'b.txt')];
  assert.deepEqual(await h.by.repoOf([x, y, z], A), { projectId: `folder:${two}`, folderPath: two, inside: [y, z] });
  assert.deepEqual(await boot(t).by.repoOf([x]), { unknown: true });
  assert.equal(await h.by.repoOf([path.join(h.root, 'loose.txt')]), null);
  assert.equal(await h.by.repoOf('nonsense'), null);
});

test('the worktrees of a repository: a session in one that changed a file in the other', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'a.txt': TEXT });
  const tree = path.join(h.root, 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', tree);
  h.folders = [repo, tree].map((dir) => ({ projectId: 'p', path: dir }));
  h.sessions = { [A]: { cwd: repo }, [B]: { cwd: path.join(tree, 'not-there-any-more') } };
  h.write(A, done('1', 'Edit', path.join(repo, 'a.txt'), NOW - MIN) + done('2', 'Edit', path.join(tree, 'a.txt'), NOW - MIN));
  h.write(B, done('3', 'Edit', path.join(tree, 'a.txt'), NOW));
  for (const dir of [repo, tree]) write(dir, 'a.txt', 'other\n');
  assert.deepEqual(await h.ask(repo), { 'a.txt': [A] });
  assert.deepEqual(await h.ask(tree), { 'a.txt': [B, A] });
});

// A name git writes in quotes. Windows has no tab in a name.
const QUOTED = process.platform === 'win32' ? 'überall.txt' : 'tab\there.txt';

test('a change that was committed is not in the list any more, so it does not count', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'a.txt': TEXT, 'b.txt': TEXT, [QUOTED]: TEXT });
  h.folders = [{ projectId: 'p', path: repo }];
  h.sessions = { [A]: { cwd: repo }, [B]: { cwd: repo } };
  h.write(A, done('1', 'Edit', path.join(repo, 'a.txt'), NOW - 90 * MIN) + done('2', 'Edit', path.join(repo, QUOTED), NOW - 90 * MIN) + done('3', 'Edit', path.join(repo, 'b.txt'), NOW - 2 * MIN));
  h.write(B, done('4', 'Edit', path.join(repo, 'a.txt'), NOW - MIN));
  for (const name of ['a.txt', 'b.txt', QUOTED]) write(repo, name, 'other\n');
  assert.deepEqual(await h.ask(repo), { 'a.txt': [B], 'b.txt': [A] });
  await h.ask(repo);
  assert.equal(h.commitReads, 1, 'asked once for each commit');
  gitIn(repo, 'commit', '-q', '-m', 'Take a', 'a.txt');
  write(repo, 'a.txt', 'by a shell\n');
  assert.deepEqual(await h.ask(repo), { 'b.txt': [A] });
  assert.equal(h.warned, undefined);
});

test('for the list of all folders: the last session of each file, of those used since the oldest change alone', needsGit, async (t) => {
  const h = boot(t);
  const [one, two] = ['one', 'two'].map((name) => makeRepo(h.root, name, { 'a.txt': TEXT, 'b.txt': TEXT }));
  h.sessions = { [A]: { cwd: one }, [B]: { cwd: one }, [C]: { cwd: two } };
  h.write(A, done('1', 'Edit', path.join(one, 'a.txt'), NOW - 5 * MIN) + done('2', 'Edit', path.join(one, 'b.txt'), NOW - 5 * MIN));
  h.write(B, done('3', 'Edit', path.join(one, 'a.txt'), NOW - MIN));
  h.write(C, done('4', 'Edit', path.join(two, 'a.txt'), NOW - MIN));
  const files = ['a.txt', 'b.txt'].map((name) => ({ path: name, oldPath: null }));
  const ask = async (root, more) => Object.fromEntries((await h.by.whoChanged({ root, roots: [root], head: gitIn(root, 'rev-parse', 'HEAD').trim(), files, sinceMs: NOW - MIN, max: 15, ...more })).by.map(([name, list]) => [name, list[0].sessionId]));
  assert.deepEqual([await ask(one), await ask(two)], [{ 'a.txt': B, 'b.txt': A }, { 'a.txt': C }]);
  gitIn(one, 'add', 'a.txt');
  write(one, 'a.txt', 'taken\n');
  gitIn(one, 'commit', '-q', '-m', 'Take a', 'a.txt');
  assert.deepEqual(await ask(one), { 'b.txt': A }, 'a change that is committed does not count');
  assert.deepEqual(await h.by.whoChanged({ root: one, roots: [one], head: '', files, sinceMs: NOW + 5 * MIN, max: 15 }), { by: [], ids: [] });
  assert.deepEqual((await h.by.changedIn(A)).sort(), [path.join(one, 'a.txt'), path.join(one, 'b.txt')]);
  assert.deepEqual(await h.by.changedIn('nobody'), []);
});

test('for the list of all folders: sessions of other places and no project take no place from those of the repository, and are not tied to it', needsGit, async (t) => {
  const h = boot(t);
  const [one, two] = ['one', 'two'].map((name) => makeRepo(h.root, name, { 'a.txt': TEXT, 'b.txt': TEXT }));
  const others = Array.from({ length: 20 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
  const [runs, idle] = others;
  h.sessions = { [A]: { cwd: one }, [B]: { cwd: one }, ...Object.fromEntries(others.map((id) => [id, { cwd: two, running: id === runs }])) };
  h.write(A, done('1', 'Edit', path.join(one, 'a.txt'), NOW - 5 * MIN));
  h.write(B, said(NOW, 'Only a question'));
  for (const id of others) h.write(id, done('2', 'Edit', path.join(id === runs ? one : two, 'b.txt'), NOW));
  const files = ['a.txt', 'b.txt'].map((name) => ({ path: name, oldPath: null }));
  const ask = async (max) => {
    const { by, ids } = await h.by.whoChanged({ root: one, roots: [one], head: '', files, sinceMs: NOW - 10 * MIN, max });
    return [Object.fromEntries(by.map(([name, list]) => [name, list[0].sessionId])), ids.sort()];
  };
  assert.deepEqual(await ask(15), [{ 'a.txt': A, 'b.txt': runs }, [runs, A, B].sort()], 'one that runs elsewhere is read too');
  assert.deepEqual(h.posts.filter((msg) => msg.type === 'changed-by').at(-1).sessions.map(({ id }) => id).includes(idle), false);
  assert.deepEqual(await ask(2), [{ 'a.txt': A }, [A, B]], 'those of the repository come first');
});

test('a repository without a commit', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'a.txt': TEXT });
  gitIn(repo, 'update-ref', '-d', 'HEAD');
  h.folders = [{ projectId: 'p', path: repo }];
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, done('1', 'Write', path.join(repo, 'a.txt'), NOW));
  assert.deepEqual(await h.ask(repo), { 'a.txt': [A] });
});

test('only what is new is read, the window hears of it while the view can be seen, and a closed view lets go', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'a.txt': TEXT, 'b.txt': TEXT });
  h.folders = [{ projectId: 'p', path: repo }];
  h.sessions = { [A]: { cwd: repo }, [B]: { cwd: h.root } };
  h.write(A, done('1', 'Edit', path.join(repo, 'a.txt'), NOW - MIN));
  for (const name of ['a.txt', 'b.txt']) write(repo, name, 'other\n');
  await h.ask(repo);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  h.write(A, done('2', 'Read', path.join(repo, 'b.txt'), NOW));
  h.flush();
  await settle();
  assert.deepEqual(h.sent, [], 'reading is no change');
  h.write(A, done('3', 'Edit', path.join(repo, 'b.txt'), NOW));
  h.flush();
  await settle();
  assert.deepEqual(h.sent, [[1, 'changed-by-touched', { again: false }]]);
  assert.deepEqual(await h.ask(repo), { 'a.txt': [A], 'b.txt': [A] });
  assert.equal(h.posts.filter((msg) => msg.type === 'changed-by').at(-1).again, false);
  // One that is new, and ran nowhere before.
  h.sessions[C] = { cwd: repo, running: true };
  h.write(C, done('9', 'Edit', path.join(repo, 'b.txt'), NOW + 1));
  h.flush();
  await settle();
  assert.equal(h.sent.length, 2);
  assert.deepEqual((await h.ask(repo))['b.txt'], [C, A]);
  h.sessions[C].running = false;
  h.sent.length = 1;
  // Hidden: nothing is read, and the next question reads what was missed.
  h.by.setView(h.page, 'hidden');
  const reads = () => h.posts.filter((msg) => msg.type === 'changed').length;
  const before = reads();
  h.write(A, done('4', 'Edit', path.join(repo, 'b.txt'), NOW));
  h.flush();
  await settle();
  assert.deepEqual([reads(), h.sent.length], [before, 1]);
  await h.ask(repo);
  assert.equal(h.posts.filter((msg) => msg.type === 'changed-by').at(-1).again, true);
  assert.equal(h.ended, undefined);
  h.page.sender.emit('render-process-gone');
  assert.deepEqual([h.workers, h.ended], [1, 1], 'nothing else needs the thread');
});

test('on Windows upper and lower case are one file, and one folder', () => {
  const keyOf = (name) => fileKey(name, { platform: 'win32', realpath: (p) => p });
  const { used } = sessionsNear([{ id: A, cwd: '/Work/REPO/sub', modified: 1 }, { id: B, cwd: '/work/repository', modified: 2 }], ['/work/repo'], (name) => name.toLowerCase());
  assert.deepEqual(used.map((s) => s.id), [A], 'and a longer name is another folder');
  const [upper, lower] = [keyOf('C:\\Work\\Repo\\Src\\A.js'), keyOf('c:\\work\\repo\\src\\a.js')];
  assert.equal(upper, lower);
  const by = changedByOf({ root: '/Work/Repo', files: [{ path: 'Src/A.js' }], changes: new Map([[path.normalize('/work/repo/src/a.js'), new Map([[A, 5]])]]), keyOf: (name) => path.normalize(name).toLowerCase() });
  assert.deepEqual(by, [['Src/A.js', [{ sessionId: A, ms: 5 }]]]);
});

test('a repository inside this one has the changes of all that is in it, and the sessions are not without end', () => {
  const changes = new Map([['/r/inner/deep/x.js', new Map([[A, 1]])], ['/r/inner/y.js', new Map([[B, 2], [A, 3]])], ['/r/innermost', new Map([[C, 9]])]].map(([name, by]) => [path.normalize(name), by]));
  assert.deepEqual(changedByOf({ root: '/r', files: [{ path: 'inner/' }, { path: 'none' }], changes, keyOf: path.normalize }),
    [['inner/', [{ sessionId: A, ms: 3 }, { sessionId: B, ms: 2 }]]]);
  const many = Array.from({ length: 5 }, (_, i) => ({ id: String(i), sure: true, modified: i }));
  const { used, left } = sessionsNear(many, [], String, 3);
  assert.deepEqual([used.map((s) => s.id), left], [['4', '3', '2'], 2]);
});

// --- The last turn ---

test('a turn that ended has the files it changed, with those of its agents, and not those before it', async (t) => {
  const h = boot(t);
  h.sessions = { [A]: { cwd: h.root, running: true } };
  const at = (name) => path.join(h.root, name);
  h.write(A, said(NOW - 60 * MIN, 'First') + done('1', 'Edit', at('before.js'), NOW - 59 * MIN) + answer(NOW - 58 * MIN)
    + said(NOW - 9 * MIN, 'Now this') + done('2', 'Read', at('read.js'), NOW - 8 * MIN) + done('3', 'Edit', at('a.js'), NOW - 7 * MIN) + done('4', 'Edit', at('a.js'), NOW - 6 * MIN) + answer(NOW - 5 * MIN));
  h.write(A, done('5', 'Edit', at('long-ago.js'), NOW - 50 * MIN) + done('6', 'Write', at('agent.js'), NOW - 6.5 * MIN), 'agent-x');
  const turn = await h.files.turn(A);
  assert.deepEqual([turn.state, turn.startMs, turn.files.map((f) => [path.basename(f.path), f.counts, f.agent])],
    ['done', NOW - 9 * MIN, [['a.js', { edit: 2 }, false], ['agent.js', { write: 1 }, true]]]);
  assert.deepEqual([h.workers, h.ended], [1, 1], 'the thread ran for this answer alone');
  assert.ok(!h.posts.some((msg) => msg.type === 'running'), 'and read nothing else');
  assert.equal(await h.files.turn(C), null);
});

test('how a turn ended, and what begins none', (t) => {
  const file = path.join(folder(t), 't.jsonl');
  const first = said(1000, 'Go') + done('1', 'Edit', '/a', 2000);
  const state = (text) => { fs.writeFileSync(file, text); const turn = lastTurn(file); return turn && [turn.state, turn.startMs]; };
  assert.deepEqual(state(first), ['open', 1000]);
  assert.deepEqual(state(first + answer(3000)), ['done', 1000]);
  assert.deepEqual(state(first + interrupted(3000)), ['interrupted', 1000]);
  assert.deepEqual(state(first + answer(3000) + call('2', 'Edit', '/b', 4000)), ['open', 1000], 'it waits for permission');
  assert.deepEqual(state(first + answer(3000) + said(5000, 'And?')), ['open', 5000]);
  assert.deepEqual(state(first + answer(3000) + said(5000, '<command-name>/cost</command-name>') + said(5001, '<local-command-stdout>1 $</local-command-stdout>')), ['done', 1000]);
  assert.deepEqual(state(first + answer(3000) + line({ type: 'user', isMeta: true, message: { content: 'Caveat' } })), ['done', 1000]);
  assert.deepEqual(state(first + line({ type: 'user', isCompactSummary: true, message: { content: 'So far' } }) + answer(3000)), ['done', 1000]);
  assert.deepEqual(state(first + answer(3000) + said(5000, '<task-notification>back</task-notification>') + answer(6000)), ['done', 5000]);
  assert.deepEqual([state(''), state('broken\n')], [null, null]);
});

test('of a transcript of 50 MB only the end is read for its last turn, and all of it soon enough for the list', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo', { 'a.txt': TEXT });
  h.folders = [{ projectId: 'p', path: repo }];
  h.sessions = { [A]: { cwd: repo } };
  const filler = done('x', 'Read', '/work/x', NOW - 40 * MIN).replace('"ok"', JSON.stringify('words '.repeat(16000)));
  h.write(A, said(NOW - 50 * MIN, 'Begin') + done('1', 'Edit', path.join(repo, 'a.txt'), NOW - 45 * MIN));
  for (let i = 0; i < 26; i++) h.write(A, filler.repeat(20));
  h.write(A, answer(NOW - 30 * MIN) + said(NOW - 3 * MIN, 'Last') + done('2', 'Write', path.join(repo, 'b.txt'), NOW - 2 * MIN) + answer(NOW - MIN));
  const file = path.join(h.root, 'projects', 'F', `${A}.jsonl`);
  assert.ok(fs.statSync(file).size > 49e6);
  const { readSync } = fs;
  let bytes = 0;
  fs.readSync = (...args) => { const n = readSync(...args); bytes += n; return n; };
  t.after(() => { fs.readSync = readSync; });
  const turn = await h.files.turn(A);
  assert.deepEqual(turn.files.map((f) => path.basename(f.path)), ['b.txt']);
  assert.ok(bytes < 3e6, `${bytes} bytes were read`);
  fs.readSync = readSync;
  for (const name of ['a.txt', 'b.txt']) write(repo, name, 'other\n');
  assert.deepEqual(await h.ask(repo), { 'a.txt': [A], 'b.txt': [A] });
  // A turn that is itself longer than the first look back.
  h.write(A, said(NOW, 'A long one') + done('3', 'Edit', path.join(repo, 'c.txt'), NOW) + filler.repeat(60) + interrupted(NOW));
  const long = await h.files.turn(A);
  assert.deepEqual([long.state, long.files.map((f) => path.basename(f.path))], ['interrupted', ['c.txt']]);
});

test('Review goes to the attached folder with the most of the files, that of the own project first', async (t) => {
  const h = boot(t);
  for (const name of ['one/.git', 'one/sub', 'two/.git', 'plain']) fs.mkdirSync(path.join(h.root, name), { recursive: true });
  const at = (name) => path.join(h.root, name);
  h.sessions = { [A]: { projectId: 'mine' } };
  h.folders = [{ projectId: 'other', path: at('one') }, { projectId: 'other', path: at('two') }, { projectId: 'mine', path: at('one/sub') }, { projectId: 'mine', path: at('plain') }];
  const place = (...names) => h.by.placeOf(A, names.map((name) => (name.startsWith('\\\\') ? name : at(name))));
  assert.deepEqual(await place('one/a.js', 'one/gone/b.js', 'two/c.js'), { projectId: 'mine', folderPath: at('one/sub'), inside: [at('one/a.js'), at('one/gone/b.js')] });
  assert.equal((await place('two/c.js')).folderPath, at('two'));
  assert.deepEqual([await place('plain/x.js'), await place('else/x.js'), await place('\\\\server\\share\\x.js'), await h.by.placeOf(A, 'x')], [null, null, null, null]);
});

// --- The page ---

test('the list by session: the last one has the file, by name, and what nobody is known for comes last', () => {
  const changes = ['a', 'b', 'c', 'd'].map((name) => ({ path: name }));
  const by = new Map([['a', [{ sessionId: B }, { sessionId: A }]], ['c', [{ sessionId: A }]], ['d', [{ sessionId: B }]]]);
  const names = { [A]: 'Zebra', [B]: 'Ape' };
  assert.deepEqual(changedByGroups(changes, by, (id) => names[id]).map(([id, list]) => [names[id] || null, list.map((c) => c.path)]), [['Ape', ['a', 'd']], ['Zebra', ['c']], [null, ['b']]]);
  const shown = (show) => changedByShown(changes, { show, sessionId: A }, by, new Set(['d'])).map((c) => c.path);
  assert.deepEqual([shown('all'), shown('session'), shown('turn')], [['a', 'b', 'c', 'd'], ['a', 'c'], ['d']]);
  assert.deepEqual(changedByShown(changes, { show: 'session', sessionId: A }, null, new Set()), [], 'not known yet');
});

test('the page asks while the view is shown, once for one list, and again when it is told', async (t) => {
  const asked = [], states = [];
  const before = [global.window, global.document];
  t.after(() => { [global.window, global.document] = before; });
  global.document = { hidden: false };
  let answerWith = { ok: true, by: [['a', [{ sessionId: A, ms: 1 }]]], listed: ['a'], left: 2 };
  global.window = { api: { changedBy: async (...args) => { asked.push(args); return answerWith; }, changedByView: async (state) => { states.push(state); } } };
  let changed = 0;
  const who = createPageSide({ projectId: 'p', folderPath: '/r', onChange: () => { changed++; } });
  const list = { head: 'h', changes: [{ path: 'a', oldPath: null, stamp: 1 }] };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  who.update(list, ['/r/a']);
  who.touched();
  assert.equal(asked.length, 0, 'not on screen');
  who.setShown(true);
  who.update({ ...list, changes: [{ path: 'a', oldPath: null, stamp: 2 }] }, ['/r/a']);
  await settle();
  assert.deepEqual(asked, [['p', '/r', { head: 'h', files: [{ path: 'a', oldPath: null }], paths: ['/r/a'], again: true }]]);
  assert.deepEqual([changed, who.known.get('a').length, who.listed.has('a')], [1, 1, true]);
  assert.match(who.hint, /shell command .* 2 sessions were left out/);
  who.touched();
  who.touched();
  await settle();
  await settle();
  assert.deepEqual(asked.slice(1).map(([, , ask]) => ask.again), [false, false], 'the second while the first was at work');
  answerWith = { error: 'no' };
  who.touched();
  await settle();
  assert.deepEqual([who.known.size, who.hint], [1, 'Which session changed what cannot be told: no'], 'what is known stays');
  global.document.hidden = true;
  who.setShown(false);
  who.touched();
  who.destroy();
  await settle();
  assert.deepEqual([asked.length, states], [4, ['hidden']]);
});

test('the note says how many files, and that a turn did not come to its end', () => {
  const files = (n) => Array.from({ length: n }, () => ({}));
  assert.equal(turnFilesNote({ state: 'done', files: files(3) }, true).text, '3 files changed in this turn');
  assert.equal(turnFilesNote({ state: 'done', files: files(1) }, false).text, '1 file changed in this turn');
  assert.match(turnFilesNote({ state: 'interrupted', files: files(2) }, true).text, /interrupted/);
  assert.equal(turnFilesNote({ state: 'open', files: files(2) }, true), null, 'it goes on');
  assert.match(turnFilesNote({ state: 'open', files: files(2) }, false).ended, /session ended before/);
  assert.deepEqual([turnFilesNote({ state: 'interrupted', files: [] }, true), turnFilesNote(null, true)], [null, null]);
});

test('names of sessions and files are written as text only, and the files are loaded after what they use', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const file of ['public/changed-by.js', 'public/turn-files.js']) assert.doesNotMatch(read(file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, file);
  const html = read('public/index.html');
  const order = ['project-git-view.js', 'changed-by.js', 'git-changes-view.js', 'git-graph-panel.js', 'session-files.js', 'turn-files.js', 'app.js'].map((name) => html.indexOf(`<script defer src="${name}">`));
  assert.ok(order.every((at, i) => at > (i ? order[i - 1] : 0)), String(order));
});
