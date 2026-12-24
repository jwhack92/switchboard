'use strict';
// The page "Work of this session": what a transcript says (work-page-read.js,
// work-page-facts.js), what git says (work-page-git.js) on real repositories, main's
// half (work-page.js), and the words and the Markdown of the page (public/work-text.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { spawnSync } = require('child_process');
const { createWorkLines, joined, pullOf } = require('../work-page-read');
const { workIn, linesFrom } = require('../work-page-git');
const { createWorkPage } = require('../work-page');
const { createSessionFiles } = require('../session-files');
const { createFilesOfSessions } = require('../workers/session-files');
const T = require('../public/work-text');
const { gitIn, gitWith, configure, commitAll, commitSame, hashOf, setRef, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const MIN = 60000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const iso = (ms) => new Date(ms).toISOString();
const line = (entry) => JSON.stringify(entry) + '\n';
const typed = (ms, text, more = {}) => line({ ...more, type: 'user', message: { role: 'user', content: text }, timestamp: iso(ms) });
const says = (ms, text, more = {}) => line({ ...more, type: 'assistant', message: { content: [{ type: 'text', text }] }, timestamp: iso(ms) });
const calls = (ms, id, name, input, more = {}) => line({ ...more, type: 'assistant', cwd: '/work', message: { content: [{ type: 'tool_use', id, name, input }] }, timestamp: iso(ms) });
const result = (ms, id, content = 'ok', more = {}) => line({ ...more, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(more.failed && { is_error: true }) }] }, timestamp: iso(ms) });
const edit = (ms, id, file) => calls(ms, id, 'Edit', { file_path: file }) + result(ms, id);
const [A, B, C] = ['a', 'b', 'c'].map((n) => `${n.repeat(8)}-1111-4111-8111-111111111111`);

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-work-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}
function linesOf(t, text) {
  const file = path.join(folder(t), 't.jsonl');
  fs.writeFileSync(file, text);
  const reader = createWorkLines(file);
  reader.read();
  return Object.assign(reader, { add: (more) => { fs.appendFileSync(file, more); reader.read(); }, file });
}

// --- The transcript ---

test('the time it worked: not while it waited for the user, nor half an hour without a line; it goes on where it stopped', (t) => {
  const at = (minute) => NOW + minute * MIN;
  const reader = linesOf(t, typed(at(0), 'Go') + says(at(5), 'Done.') + typed(at(100), 'More') + calls(at(102), 'c', 'Bash', {}) + result(at(142), 'c'));
  assert.deepEqual(reader.spans, [[at(0), at(5)], [at(100), at(102)], [at(142), at(142)]]);
  reader.add(says(at(150), 'Ready.'));
  assert.deepEqual(reader.spans.at(-1), [at(142), at(150)]);
  fs.writeFileSync(reader.file, typed(at(1), 'Anew'));
  reader.read();
  assert.deepEqual(reader.spans, [[at(1), at(1)]], 'another file: from its beginning');
  assert.deepEqual(joined([[5, 9], [1, 3], [2, 6], [20, 21]]), [[1, 9], [20, 21]]);
});

test('one line with a date in the future, or a clock that was set back, does not end the time it worked', (t) => {
  const reader = linesOf(t, typed(NOW, 'Go') + says(NOW + 500 * MIN, 'Wrong clock.') + says(NOW + 2 * MIN, 'Right again.') + says(NOW + 9 * MIN, 'Done.') + says(NOW + 8 * MIN, 'Of an agent, a little late.'));
  assert.deepEqual(joined(reader.spans), [[NOW, NOW], [NOW + 2 * MIN, NOW + 9 * MIN], [NOW + 500 * MIN, NOW + 500 * MIN]]);
});

test('commits only out of the answer to a command, pull requests only with an address that is one', (t) => {
  const reader = linesOf(t, says(NOW, '[main 1111111] said, not done') + result(NOW, 'x', '[feat/\u00e4 2222222] Paint\n 1 file changed\n[main (root-commit) 3333333] Start')
    + line({ type: 'pr-link', prNumber: 7, prUrl: 'https://github.com/o/r/pull/7', timestamp: iso(NOW) })
    + line({ type: 'pr-link', prNumber: 8, prUrl: 'javascript:alert(1)//pull/8', timestamp: iso(NOW) }) + '{"type":"pr-link", cut');
  assert.deepEqual([...reader.commits], ['2222222', '3333333']);
  assert.deepEqual([...reader.pulls.values()], [{ number: 7, repo: 'o/r', url: 'https://github.com/o/r/pull/7' }]);
  assert.equal(pullOf('https://git.example.org/a/b/-/merge_requests/3').repo, 'a/b');
  assert.equal(pullOf('https://github.com/o/r/issues/7'), null);
});

test('tasks of both shapes: what is done or deleted is not open, a refused call changes nothing', (t) => {
  const todo = (...states) => ({ todos: states.map((status, i) => ({ content: `Task ${i + 1}`, status })) });
  const reader = linesOf(t, calls(NOW, '1', 'TodoWrite', todo('completed', 'in_progress', 'pending')) + result(NOW, '1')
    + calls(NOW, '2', 'TodoWrite', todo('completed')) + result(NOW, '2', 'no', { failed: true }));
  assert.deepEqual(reader.tasks(), { total: 3, open: [{ text: 'Task 2', state: 'in_progress' }, { text: 'Task 3', state: 'pending' }] });
  const make = (call, id, subject) => calls(NOW, call, 'TaskCreate', { subject }) + result(NOW, call, 'ok', { toolUseResult: { task: { id, subject } } });
  const update = (call, input) => calls(NOW, call, 'TaskUpdate', input) + result(NOW, call, 'ok', { toolUseResult: { success: true } });
  reader.add(make('3', '1', 'A\nb') + make('4', '2', 'B') + make('5', '3', 'C') + update('6', { taskId: '1', status: 'in_progress' }) + update('7', { taskId: '2', status: 'completed' }) + update('8', { taskId: '3', status: 'deleted' }));
  assert.deepEqual(reader.tasks(), { total: 2, open: [{ text: 'A b', state: 'in_progress' }] });
});

test('agents that failed: by their result or by the notice; one that was refused never ran', (t) => {
  const notice = (id, status) => line({ type: 'user', origin: { kind: 'task-notification' }, message: { content: `<task-notification><task-id>${id}</task-id><status>${status}</status></task-notification>` }, timestamp: iso(NOW) });
  const reader = linesOf(t, calls(NOW, '1', 'Agent', {}) + result(NOW, '1', 'API error', { failed: true }) + calls(NOW, '2', 'Agent', {}) + result(NOW, '2', "The user doesn't want to proceed with this tool use.", { failed: true })
    + calls(NOW, '3', 'Agent', {}) + result(NOW, '3', 'started', { toolUseResult: { status: 'async_launched', agentId: 'x' } }) + notice('x', 'failed'));
  assert.deepEqual([reader.agentCalls.size, reader.failed.size], [2, 2]);
  reader.add(notice('x', 'completed')); // it was given more to do
  assert.equal(reader.failed.size, 1);
});

// --- With the thread and git ---

/** The page's two questions, with the thread's part in this one. sessions: id -> { cwd, created, modified, live }. */
function boot(t, options = {}) {
  const root = folder(t);
  const h = { root, sessions: {}, sent: [], asked: [] };
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(path.join(projectsDir, 'F'), { recursive: true });
  h.files = createSessionFiles({
    projectsDir, registry: { broadcast() {}, sendTo: (...a) => h.sent.push(a), windowIdOf: (event) => event.window }, log: { error() {} },
    runningSessions: () => [], folderOf: (id) => (h.sessions[id] ? 'F' : null),
    createWorker: () => {
      const worker = new EventEmitter();
      const { handle } = createFilesOfSessions({ post: (msg) => setImmediate(() => worker.emit('message', JSON.parse(JSON.stringify(msg)))) });
      return Object.assign(worker, { postMessage: (msg) => { h.asked.push(msg.type); return handle(msg); }, terminate: async () => {} });
    },
    setTimer: (fn) => { h.flush = fn; return 1; }, clearTimer() {},
  });
  h.files.watch({ window: 1, sender: new EventEmitter() }, A, true); // as the page that is open
  h.work = createWorkPage({
    projectsDir, sessionFiles: h.files, log: { info() {} }, folderOf: (id) => (h.sessions[id] ? 'F' : null),
    cachedPath: (id) => h.sessions[id]?.cwd, livePath: (id) => h.sessions[id]?.live,
    allSessions: () => Object.entries(h.sessions).map(([sessionId, s]) => ({ sessionId, folder: 'F', projectPath: s.cwd, created: iso(s.created || NOW - 60 * MIN), modified: iso(s.modified || NOW) })),
    runningIds: () => [], ...options,
  });
  h.write = (id, text, agent = '') => {
    const relative = path.join('F', id + (agent && path.join('/', 'subagents', agent)) + '.jsonl');
    fs.mkdirSync(path.dirname(path.join(projectsDir, relative)), { recursive: true });
    fs.appendFileSync(path.join(projectsDir, relative), text);
    h.files.noteTranscript(relative);
  };
  return h;
}
const put = (repo, name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
/** files: also what was changed in the folder. */
function commit(repo, subject, ms, { email = 'test@example.com', files = false } = {}) {
  return files ? commitAll(repo, subject, iso(ms)) : commitSame(repo, subject, { ms, email });
}
const addOrigin = (repo, url) => configure(repo, { 'remote.origin.url': url, 'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*' });
function makeRepo(root, name, files = { 'a.txt': 'one\ntwo\n', 'b.txt': 'b\n' }) {
  fs.mkdirSync(path.join(root, name));
  return repoWith(files, path.join(root, name), 0);
}

test('one repository: its commits by time and by hash, what is pushed, its files with their lines, and what is of others', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  const old = commit(repo, 'Before it', NOW - 300 * MIN);
  const pushed = commit(repo, 'Pushed <b>', NOW - 50 * MIN);
  addOrigin(repo, path.join(h.root, 'nowhere'));
  setRef(repo, 'refs/remotes/origin/main', pushed);
  commit(repo, 'Of a colleague', NOW - 45 * MIN, { email: 'other@example.com' });
  const late = commit(repo, 'By hash', NOW - 20 * MIN);           // while it waited, but git told it
  commit(repo, 'By the user', NOW - 21 * MIN);
  gitIn(repo, 'checkout', '-q', '-b', 'side');
  const side = commit(repo, 'On the side', NOW - 49 * MIN);
  gitIn(repo, 'checkout', '-q', 'main');
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, typed(NOW - 55 * MIN, 'Go') + edit(NOW - 54 * MIN, '1', path.join(repo, 'a.txt')) + edit(NOW - 53 * MIN, '2', path.join(repo, 'new name.txt'))
    + edit(NOW - 53 * MIN, '3', path.join(h.root, 'notes.md')) + says(NOW - 44 * MIN, 'Done.') + typed(NOW - 19 * MIN, 'Well?') + result(NOW - 19 * MIN, 'y', `[main ${late.slice(0, 7)}] By hash`));
  put(repo, 'a.txt', 'one\nthree\nfour\n');
  put(repo, 'new name.txt', 'x\ny');
  put(repo, 'b.txt', 'shell\n');
  put(h.root, 'notes.md', 'x\n');
  const facts = await h.work.facts(A);
  assert.deepEqual([facts.transcript, facts.folderState, facts.repos, facts.ownRoot, facts.outside.count], [true, 'ok', [repo], repo, 1]);
  const answer = await h.work.repository(A, repo);
  assert.deepEqual(answer.problems, []);
  assert.deepEqual(answer.commits.map((one) => [one.subject, one.sure, one.pushed, one.branch]), [
    ['By hash', true, false, null], ['On the side', false, false, 'side'], ['Pushed <b>', false, true, null],
  ]);
  assert.ok(!answer.commits.some((one) => one.hash === old));
  assert.deepEqual(answer.files.map((file) => [file.path, file.status, file.added, file.removed]).sort(), [['a.txt', 'modified', 2, 1], ['new name.txt', 'untracked', 2, 0]]);
  assert.equal(answer.others, 1);
  assert.deepEqual([answer.base, answer.branches.map((one) => [one.name, one.hash, one.ahead])], ['main', [['side', side, 1]]]);
});

test('a file it committed and that somebody changed after that is not one of its open files', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, edit(NOW - 10 * MIN, '1', path.join(repo, 'a.txt')));
  put(repo, 'a.txt', 'one\n');
  commit(repo, 'Its work', NOW - 9 * MIN, { files: true });
  put(repo, 'a.txt', 'by hand\n');
  await h.work.facts(A);
  const { files, others } = await h.work.repository(A, repo);
  assert.deepEqual([files, others], [[], 1]);
});

test('another session there at the same time: its own commits are left out, the rest is said to be a guess', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  const theirs = commit(repo, 'Theirs', NOW - 8 * MIN);
  commit(repo, 'Of one of them', NOW - 7 * MIN);
  h.sessions = { [A]: { cwd: repo, created: NOW - 10 * MIN }, [B]: { cwd: path.join(repo, 'sub'), created: NOW - 9 * MIN }, [C]: { cwd: h.root } };
  h.write(A, typed(NOW - 10 * MIN, 'Go') + says(NOW - 5 * MIN, 'Done.'));
  h.write(B, result(NOW - 8 * MIN, 'x', `[main ${theirs.slice(0, 7)}] Theirs`));
  await h.work.facts(A);
  const first = await h.work.repository(A, repo);
  assert.deepEqual(first.commits.map((one) => [one.subject, one.maybe]), [['Of one of them', [B]]]);
  const reads = h.asked.filter((type) => type === 'committed-by').length;
  await h.work.repository(A, repo);
  assert.equal(h.asked.filter((type) => type === 'committed-by').length, reads, 'the transcripts of the others are read once');
});

test('two worktrees: each with its branch, and nothing twice', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  const tree = path.join(h.root, 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'feat', tree);
  commit(tree, 'In the tree', NOW - 5 * MIN);
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, typed(NOW - 9 * MIN, 'Go') + edit(NOW - 8 * MIN, '1', path.join(tree, 'a.txt')) + says(NOW - 4 * MIN, 'Done.'));
  const facts = await h.work.facts(A);
  assert.deepEqual(facts.repos, [repo, tree]);
  const answers = T.withoutTwice(await Promise.all(facts.repos.map((root) => h.work.repository(A, root))));
  assert.deepEqual(answers.map((one) => [one.branch, one.worktree, one.commits.map((c) => c.subject), one.branches.map((b) => b.name)]),
    [['main', false, [], ['feat']], ['feat', true, ['In the tree'], []]]);
});

test('a fork: what the copied lines did is not its work, its list of tasks goes on', needsGit, async (t) => {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  const first = commit(repo, 'Of the first one', NOW - 30 * MIN);
  h.sessions = { [A]: { cwd: repo } };
  const copied = { forkedFrom: { sessionId: B, messageUuid: 'u' } };
  h.write(A, typed(NOW - 31 * MIN, 'Go', copied) + calls(NOW - 31 * MIN, '1', 'Edit', { file_path: path.join(repo, 'a.txt') }, copied) + result(NOW - 31 * MIN, '1', 'ok', copied)
    + result(NOW - 30 * MIN, '2', `[main ${first.slice(0, 7)}] Of the first one`, copied)
    + calls(NOW - 30 * MIN, '3', 'TodoWrite', { todos: [{ content: 'Paint', status: 'pending' }] }, copied) + result(NOW - 30 * MIN, '3', 'ok', copied)
    + typed(NOW - 5 * MIN, 'And now?') + edit(NOW - 4 * MIN, '4', path.join(repo, 'b.txt')));
  put(repo, 'a.txt', 'x\n');
  put(repo, 'b.txt', 'x\n');
  const facts = await h.work.facts(A);
  assert.deepEqual([facts.copiedFrom, facts.spans, facts.tasks.open.length], [B, [[NOW - 5 * MIN, NOW - 4 * MIN]], 1]);
  const answer = await h.work.repository(A, repo);
  assert.deepEqual([answer.commits, answer.files.map((file) => file.path)], [[], ['b.txt']]);
});

test('no transcript, a folder that is gone, one that does not answer, no repository, no commit: each is said, none is asked for in vain', needsGit, async (t) => {
  const h = boot(t, { folderMs: 50 });
  const repo = makeRepo(h.root, 'repo');
  const empty = path.join(h.root, 'empty');
  fs.mkdirSync(empty);
  gitIn(empty, 'init', '-q');
  h.sessions = { [A]: { cwd: repo }, [B]: { cwd: path.join(h.root, 'away') }, [C]: { cwd: empty } };
  const none = await h.work.facts(A);
  assert.deepEqual([none.transcript, none.repos], [false, [repo]]);
  assert.deepEqual((await h.work.repository(A, repo)).commits, []);
  assert.match(T.onlyHere(none, []).text, /not known/);
  h.write(B, typed(NOW, 'Go'));
  assert.deepEqual([(await h.work.facts(B)).folderState, (await h.work.facts(B)).repos], ['gone', []]);
  h.write(C, edit(NOW, '1', path.join(empty, 'n.txt')));
  put(empty, 'n.txt', 'n\n');
  await h.work.facts(C);
  const first = await h.work.repository(C, empty);
  assert.deepEqual([first.commits, first.files.map((file) => [file.path, file.added]), first.remote, first.problems], [[], [['n.txt', 1]], false, []]);
  fs.rmSync(repo, { recursive: true });
  await assert.rejects(h.work.repository(A, repo), /not there any more/);
  await assert.rejects(h.work.repository(A, h.root), /not one of this session/);

  const stat = fs.promises.stat;
  t.mock.method(fs.promises, 'stat', (name, ...more) => (name === empty ? new Promise(() => {}) : stat(name, ...more)));
  const silent = await h.work.facts(C);
  assert.deepEqual([silent.folderState, silent.repos, silent.shares], ['silent', [], 1], 'nothing in it is looked up');
  assert.equal((await h.work.facts(C)).folderState, 'silent');
  assert.equal(fs.promises.stat.mock.calls.filter((call) => call.arguments[0] === empty).length, 1, 'one that hangs holds one thread, not all');
});

test('a share: asked when the user opened the session there, not when a transcript names it', async (t) => {
  const h = boot(t, { look: async () => { throw new Error('asked'); } });
  const share = `${path.sep}${path.sep}server${path.sep}share`;
  h.sessions = { [A]: { cwd: share } };
  h.write(A, edit(NOW, '1', path.join(share, 'x.txt').replace(/^[\\/]?/, path.sep)));
  const facts = await h.work.facts(A);
  assert.deepEqual([facts.folder, facts.folderState, facts.repos], [share, 'share', []]);
});

test('git that takes long is said to, three windows ask once, and a later question joins the same git', async (t) => {
  let looks = 0;
  const h = boot(t, { repositoryMs: 30, look: () => { looks++; return new Promise(() => {}); } });
  const repo = path.join(h.root, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, typed(NOW, 'Go'));
  const handlers = {};
  h.work.registerIpc({ handle: (name, fn) => { handlers[name] = fn; } });
  await handlers['session-work']({}, A);
  const answers = await Promise.all([1, 2, 3].map(() => handlers['session-work-repository']({}, A, repo)));
  assert.deepEqual([looks, answers[0], answers[2]], [1, { error: 'Git is still looking at this folder. It takes longer than usual.', late: true }, answers[0]]);
  await handlers['session-work']({}, A);
  assert.equal((await handlers['session-work-repository']({}, A, repo)).late, true);
  assert.equal(looks, 1, 'no second one beside it');
  assert.deepEqual(await handlers['session-work']({}, { not: 'an id' }), { error: 'No session given' });
});

test('the page hears of every change of its transcript, not only of one that touched a file', async (t) => {
  const h = boot(t);
  h.sessions = { [A]: { cwd: h.root } };
  h.write(A, typed(NOW, 'Go'));
  h.flush();
  assert.deepEqual(h.sent.filter(([, channel]) => channel === 'session-work-touched'), [[1, 'session-work-touched', A]]);
});

test('the lines of a renamed file, a picture and a name with a tab', () => {
  assert.deepEqual([...linesFrom('1\t2\ta.txt\0' + '-\t-\tp.png\0' + '3\t0\t\0old.txt\0new.txt\0' + '4\t5\ttab\there.txt\0')],
    [['a.txt', [1, 2]], ['p.png', [null, null]], ['new.txt', [3, 0]], ['tab\there.txt', [4, 5]]]);
});

test('3,000 changed files are all there, with their lines', needsGit, async (t) => {
  const h = boot(t);
  const names = Array.from({ length: 3000 }, (_, i) => `d${i % 30}/f${i}.txt`);
  const repo = makeRepo(h.root, 'repo', Object.fromEntries(names.map((name) => [name, 'a\n'])));
  h.sessions = { [A]: { cwd: repo } };
  h.write(A, names.map((name, i) => edit(NOW + 10 * MIN, `c${i}`, path.join(repo, name))).join(''));
  for (const name of names) fs.writeFileSync(path.join(repo, name), 'a\nb\n');
  await h.work.facts(A);
  const { files, problems } = await h.work.repository(A, repo);
  const slow = process.platform === 'win32'; // there git can need longer for the lines than it is given, and then there are none
  assert.deepEqual([files.length, files.every((file) => (file.added === 1 && file.removed === 0) || (slow && file.added === null)), problems], [3000, true, []]);
});

// --- Calm answers that would be wrong ---

/** What one session finds in a repository, after `during` was done in it. origin/main is where the first commit is. */
async function found(t, during, { remote = true, says: said = () => '' } = {}) {
  const h = boot(t);
  const repo = makeRepo(h.root, 'repo');
  commit(repo, 'Base', NOW - 300 * MIN);
  if (remote) {
    addOrigin(repo, path.join(h.root, 'nowhere'));
    setRef(repo, 'refs/remotes/origin/main', hashOf(repo));
  }
  h.sessions = { [A]: { cwd: repo } };
  const made = await during(repo, h);
  h.write(A, typed(NOW - 51 * MIN, 'Go') + said(made, repo) + says(NOW - 35 * MIN, 'So far.') + says(NOW - 10 * MIN, 'Done.'));
  const facts = await h.work.facts(A);
  const answers = T.withoutTwice(await Promise.all(facts.repos.map((root) => h.work.repository(A, root))));
  return { h, repo, facts, answers, answer: answers[0], subjects: answers[0].commits.map((one) => [one.subject, one.pushed]), only: T.onlyHere(facts, answers) };
}
const OLD = NOW - 900 * MIN;
const told = (hash, subject) => result(NOW - 36 * MIN, 'told', `[main ${hash.slice(0, 7)}] ${subject}\n 1 file changed`);

test('a commit with an old date hides none before it, and makes none look pushed', needsGit, async (t) => {
  const branch = await found(t, (repo) => {
    commit(repo, 'Mine', NOW - 30 * MIN);
    gitIn(repo, 'checkout', '-q', '-b', 'side');
    commit(repo, 'Old date', OLD);
    gitIn(repo, 'checkout', '-q', 'main');
  });
  assert.deepEqual([branch.subjects, branch.only.state], [[['Mine', false]], 'only']);
  const tip = await found(t, (repo) => { commit(repo, 'Mine', NOW - 30 * MIN); commit(repo, 'Old date', OLD); });
  assert.deepEqual([tip.subjects, tip.only.state], [[['Mine', false]], 'only']);
});

test('more commits than are looked at: that is said', needsGit, async (t) => {
  const { only, answer } = await found(t, (repo) => {
    commit(repo, 'Mine', NOW - 50 * MIN);
    const from = hashOf(repo);
    const who = (i) => `O <o@example.com> ${NOW / 1000 - 40 * 60 + (i >> 1)} +0000`;
    gitWith(Array.from({ length: 2100 }, (_, i) => `commit refs/heads/main\nauthor ${who(i)}\ncommitter ${who(i)}\ndata 1\nx\n${i ? '' : `from ${from}\n`}\n`).join(''), repo, 'fast-import', '--quiet');
  });
  assert.equal(only.state, 'unknown');
  assert.match(answer.problems.join(), /newest 2,000 commits/);
});

test('a subject with a control character, and a branch without a commit yet: the commits are all there', needsGit, async (t) => {
  const { subjects, answer } = await found(t, (repo) => {
    commit(repo, 'One\x01two', NOW - 32 * MIN);
    commit(repo, 'Three', NOW - 31 * MIN);
    gitIn(repo, 'checkout', '-q', '--orphan', 'pages');
  });
  assert.deepEqual([subjects, answer.problems], [[['Three', false], ['One\x01two', false]], []]);
});

test('what was put into a stash while it worked is only here', needsGit, async (t) => {
  const stash = (repo, ms) => {
    put(repo, 'a.txt', `${ms}\n`);
    const made = spawnSync('git', ['stash', '-q'], { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: iso(ms), GIT_COMMITTER_DATE: iso(ms) } });
    assert.equal(made.status, 0);
  };
  const { answer, only } = await found(t, (repo) => { stash(repo, OLD); stash(repo, NOW - 35 * MIN); });
  assert.deepEqual([answer.stashes, only.state, only.text], [1, 'only', 'Only on this computer: 1 stash']);
});

test('commits on no branch: in another worktree, and left behind; not one that was amended', needsGit, async (t) => {
  const tree = await found(t, (repo, h) => {
    gitIn(repo, 'worktree', 'add', '-q', '--detach', path.join(h.root, 'tree'));
    commit(path.join(h.root, 'tree'), 'In the tree', NOW - 35 * MIN);
  });
  assert.deepEqual([tree.subjects, tree.only.state, T.commitNotes(tree.answer.commits[0], tree.answer)], [[['In the tree', false]], 'only', ['on no branch', 'not pushed']]);

  const left = await found(t, (repo) => {
    gitIn(repo, 'checkout', '-q', '--detach');
    const hash = commit(repo, 'Left', NOW - 35 * MIN);
    gitIn(repo, 'checkout', '-q', 'main');
    return hash;
  }, { says: (hash) => told(hash, 'Left') });
  assert.deepEqual([left.subjects, left.answer.lost, left.only.state], [[], 1, 'unknown']);
  assert.match(left.only.text, /1 commit .* on no branch any more/);

  const amended = await found(t, (repo) => {
    const hash = commit(repo, 'Before', NOW - 35 * MIN);
    gitIn(repo, 'commit', '-q', '--allow-empty', '--amend', '-m', 'After');
    setRef(repo, 'refs/remotes/origin/main', hashOf(repo));
    return hash;
  }, { says: (hash) => told(hash, 'Before') });
  assert.deepEqual([amended.subjects, amended.answer.lost, amended.only.state], [[['After', true]], 0, 'none']);
});

test('a commit in a repository that is not on the page is not passed over', needsGit, async (t) => {
  const { only } = await found(t, (repo, h) => commit(makeRepo(h.root, 'other'), 'Elsewhere', NOW - 35 * MIN), { says: (hash) => told(hash.replace(/^\d{7}/, 'abcdef0'), 'Elsewhere') });
  assert.equal(only.state, 'unknown');
  assert.match(only.text, /1 commit it was told of is not in these repositories/);

  // Its folder is in no repository, and the one it committed in is not known at all.
  const h = boot(t);
  h.sessions = { [A]: { cwd: h.root } };
  h.write(A, typed(NOW - 9 * MIN, 'Go') + told('abcdef0', 'Elsewhere') + told('1234567', 'a number'));
  const facts = await h.work.facts(A);
  assert.deepEqual([facts.repos, facts.named, T.onlyHere(facts, []).state], [[], 1, 'unknown']);
});

test('a file that git ignores is only here, one that is gone or committed is not', needsGit, async (t) => {
  const { answer, only } = await found(t, (repo) => {
    put(repo, '.gitignore', 'notes/\n*.log\n');
    commit(repo, 'Rules', OLD, { files: true });
    setRef(repo, 'refs/remotes/origin/main', hashOf(repo));
    put(repo, 'notes/my plan.md', 'x\n');
  }, { says: (_, repo) => ['notes/my plan.md', 'notes/gone.md', 'a.txt', 'b.log'].map((name, i) => edit(NOW - 36 * MIN, `i${i}`, path.join(repo, name))).join('') });
  assert.deepEqual([answer.ignored, answer.files, only.state, only.text], [['notes/my plan.md'], [], 'only', 'Only on this computer: 1 file that git ignores']);
});

test('what is not known to be of the session, and only here, is no "nothing found"', needsGit, async (t) => {
  const shell = await found(t, (repo) => { put(repo, 'a.txt', 'by sed\n'); });
  assert.deepEqual([shell.only.state, shell.only.text], ['unknown', 'Nothing found of this session that is only on this computer, but 1 changed file here is not known to be of it']);
  const quiet = await found(t, (repo) => { commit(repo, 'By a bot', NOW - 35 * MIN, { email: 'bot@example.com' }); commit(repo, 'Long after', NOW + 60 * MIN); });
  assert.deepEqual([quiet.answer.otherCommits, quiet.only.state], [1, 'unknown']);
  const other = await found(t, (repo, h) => {
    const hash = commit(repo, 'Of B', NOW - 35 * MIN, { email: 'bot@example.com' });
    h.sessions[B] = { cwd: repo };
    h.write(B, result(NOW - 35 * MIN, 'x', `[main ${hash.slice(0, 7)}] Of B`));
  });
  assert.deepEqual([other.answer.otherCommits, other.only.state], [0, 'none']);
});

test('a file in no repository that was deleted is not on this computer; one whose folder is gone is not passed over', needsGit, async (t) => {
  const { facts } = await found(t, (repo, h) => { put(h.root, 'there.md', 'x\n'); }, { says: (_, repo) => ['there.md', 'deleted.md', 'away/unknown.md'].map((name, i) => edit(NOW - 36 * MIN, `o${i}`, path.join(repo, '..', name))).join('') });
  assert.deepEqual([facts.outside.count, facts.outside.paths.map((name) => path.basename(name)).sort()], [2, ['there.md', 'unknown.md']]);
});

// --- The page: when it asks, and the order in which it fills ---

/** The page over a fake main: asked, and waiting: [[repository, resolve]]. */
function pageOf(t, repos) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  const { Element } = require('../test-support/fake-page');
  class El extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new El('text'), { textContent: node }) : node); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    get isConnected() { return true; }
  }
  const asked = [];
  const heard = {};
  const waiting = [];
  const document = { hidden: false, activeElement: null, createElement: (tag) => new El(tag), addEventListener: (type, fn) => { heard[type] = fn; }, removeEventListener: (type) => { delete heard[type]; }, getElementById: () => null };
  const el = (tag, className, text) => { const one = new El(tag); one.className = className || ''; if (text || text === 0) one.textContent = text; return one; };
  Object.assign(globalThis, {
    document, WorkText: T, sessionFilesEl: el, sessionFilesName: (id) => id, formatDate: () => 'now',
    window: { addEventListener: (type, fn) => { heard[type] = fn; }, removeEventListener: (type) => { delete heard[type]; }, api: {
      sessionWork: async (id) => { asked.push(id); return { ok: true, ...FACTS, folderState: 'ok', repos }; },
      sessionBranch: async () => null, sessionFilesWatch: async () => {},
      sessionWorkRepository: (_id, repo) => new Promise((resolve) => { waiting.push([repo, resolve]); }),
    } },
  });
  t.after(() => { for (const name of ['document', 'WorkText', 'sessionFilesEl', 'sessionFilesName', 'formatDate', 'window']) delete globalThis[name]; });
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const { createSessionWorkView } = require('../public/work-page');
  const view = createSessionWorkView('s');
  const body = new El();
  return { asked, heard, waiting, document, settle, view, body };
}

test('the page asks at once, then at most every five seconds, never while it is hidden or closed; a repository waits for the one above it', async (t) => {
  const { asked, heard, waiting, document, settle, view, body } = pageOf(t, ['/w/one', '/w/two']);
  const commits = () => body.querySelectorAll('.wp-hash').length;
  view.mount(body);
  await settle();
  assert.deepEqual([asked.length, waiting.map(([repo]) => repo)], [1, ['/w/one', '/w/two']]);
  const answer = (hash) => ({ ...ANSWER, common: hash, commits: [{ ...COMMIT, hash }] });
  waiting[1][1](answer('two'));
  await settle();
  assert.equal(commits(), 0, 'the second one is in, and stays behind the first');
  waiting[0][1](answer('one'));
  await settle();
  assert.equal(commits(), 2);
  assert.match(body.querySelector('.wp-only').textContent, /2 commits not pushed/);

  for (let i = 0; i < 5; i++) heard.focus();
  await settle();
  assert.equal(asked.length, 1);
  t.mock.timers.tick(4999);
  await settle();
  assert.equal(asked.length, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual([asked.length, commits()], [2, 2], 'what is there stays while it is read again');
  for (const [, resolve] of waiting) resolve(answer('one'));
  await settle();
  document.hidden = true;
  heard.focus();
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(asked.length, 2, 'hidden');
  document.hidden = false;
  view.destroy();
  t.mock.timers.tick(60000);
  await settle();
  assert.deepEqual([asked.length, Object.keys(heard)], [2, []]);
});

test('a repository git is still looking at is asked for again by itself, and its answer comes on the page', async (t) => {
  const { asked, waiting, settle, view, body } = pageOf(t, ['/w/one']);
  view.mount(body);
  await settle();
  waiting[0][1]({ error: 'Git is still looking at this folder. It takes longer than usual.', late: true });
  await settle();
  t.mock.timers.tick(5000);
  await settle();
  assert.deepEqual([asked.length, waiting.length], [2, 2]);
  waiting[1][1]({ ...ANSWER, common: 'one', commits: [{ ...COMMIT, hash: 'one' }] });
  await settle();
  assert.equal(body.querySelectorAll('.wp-hash').length, 1);
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(asked.length, 2, 'and then no more');
  view.destroy();
});

test('what there is none of has no box, and a failed agent has one', async (t) => {
  const { waiting, settle, view, body } = pageOf(t, []);
  const boxes = () => body.querySelector('.wp-right').querySelectorAll('.wp-title').map((el) => el.textContent);
  view.mount(body);
  await settle();
  assert.deepEqual([boxes(), waiting.length], [[], 0]);
  globalThis.window.api.sessionWork = async () => ({ ok: true, ...FACTS, folderState: 'ok', repos: [], tasks: { total: 3, open: [] }, agents: { total: 4, failed: 1 }, said: 'Done.' });
  view.rekey('s', 's2');
  await settle();
  assert.deepEqual(boxes(), ['Tasks still open', 'Agents', 'Said last']);
  view.destroy();
});

test('hidden while it reads: the repositories that are left are asked when it is seen again', async (t) => {
  const { asked, heard, waiting, document, settle, view, body } = pageOf(t, ['/w/one', '/w/two', '/w/three', '/w/four']);
  view.mount(body);
  await settle();
  document.hidden = true;
  heard.visibilitychange();
  for (const [, resolve] of waiting) resolve(ANSWER);
  await settle();
  assert.deepEqual([asked.length, waiting.length], [1, 2]);
  document.hidden = false;
  heard.visibilitychange();
  t.mock.timers.tick(5000);
  await settle();
  assert.deepEqual([asked.length, waiting.length], [2, 4]);
  view.destroy();
});

// --- Words ---

const FACTS = { transcript: true, folder: '/w/app', spans: [], repos: ['/w/app'], outside: { count: 0, paths: [] }, shares: 0, more: 0, pulls: [], tasks: { total: 0, open: [] }, agents: { total: 0, failed: 0 }, said: '' };
const ANSWER = { common: '/w/app/.git', branch: 'main', remote: true, commits: [], files: [], branches: [], others: 0, otherCommits: 0, stashes: 0, lost: 0, elsewhere: [], ignored: [], base: 'main', problems: [] };
const COMMIT = { hash: 'a'.repeat(40), short: 'aaaaaaa', subject: 'Paint', ms: 0, onHead: true, branch: null, sure: true, pushed: false, maybe: [] };

test('the line at the top: what is only here, and never "nothing" when something could not be looked at', () => {
  const line_ = (answers, facts = {}) => { const { state, text, unmerged } = T.onlyHere({ ...FACTS, ...facts }, answers); return [state, text, unmerged]; };
  assert.equal(line_([undefined])[0], 'wait');
  assert.deepEqual(line_([ANSWER]), ['none', 'Nothing found that is only on this computer', '']);
  assert.deepEqual(line_([{ ...ANSWER, files: [{}], commits: [COMMIT, { ...COMMIT, pushed: true }], branches: [{}, {}] }], { outside: { count: 2, paths: [] } }),
    ['only', 'Only on this computer: 1 file not committed, 1 commit not pushed, 2 files in no repository', 'Not merged: 2 branches']);
  assert.equal(line_([ANSWER, { error: 'gone' }])[0], 'unknown');
  assert.equal(line_([{ ...ANSWER, problems: ['x'] }])[0], 'unknown');
  assert.match(line_([{ ...ANSWER, files: [{}] }], { shares: 1 })[1], /, and maybe more$/);
  for (const folderState of ['gone', 'silent', 'share', 'unknown']) assert.equal(line_([], { folderState })[0], 'unknown', folderState);
});

test('a file has a name and a folder, and so has a repository inside this one, which git lists as a folder', () => {
  assert.deepEqual(['a.txt', 'x/y/a.txt', 'x/inner/', 'inner/'].map(T.placeOf), [['a.txt', ''], ['a.txt', 'x/y'], ['inner/', 'x'], ['inner/', '']]);
});

test('how long it worked, with the days when there are two', () => {
  const at = (day, hour, minute) => new Date(2026, 4, day, hour, minute).getTime();
  assert.equal(T.workedText([[at(1, 9, 0), at(1, 9, 50)], [at(1, 11, 0), at(1, 12, 15)]], 'en-US').replace(/\u202f/g, ' '), 'worked 2 h 5 min, May 1 9:00 AM to 12:15 PM');
  assert.match(T.workedText([[at(1, 9, 0), at(2, 9, 0)]], 'en-US'), /May 1 .* to May 2 /);
  assert.equal(T.workedText([], 'en-US'), '');
});

test('as text: short Markdown, in which the words of others stay words', () => {
  const text = T.workMarkdown({
    name: 'Paint [the] gate', place: { branch: 'main' }, nameOf: () => 'Other', language: 'en-US',
    facts: { ...FACTS, repos: ['/w/app', '/w/gone'], pulls: [{ number: 7, repo: 'o/r', url: 'https://github.com/o/r/pull/7' }],
      tasks: { total: 2, open: [{ text: 'Second coat', state: 'in_progress' }] }, agents: { total: 3, failed: 1 }, said: 'Done.\n<img src=x>' },
    answers: [{ ...ANSWER, commits: [{ ...COMMIT, subject: '![x](http://e.invalid) `red`', sure: false, maybe: ['b'] }], files: [{ path: 'a`b.txt', status: 'modified', added: 2, removed: 1 }] }, { error: 'This folder is not there any more.' }],
  });
  assert.equal(text, `## Paint \\[the\\] gate

\`/w/app\` on main
**Only on this computer: 1 file not committed, 1 commit not pushed, and maybe more**

### app, on main

1 commit:

- \`aaaaaaa\` !\\[x\\](http://e.invalid) \\\`red\\\`, not pushed, maybe of \u201cOther\u201d

Not committed:

- \`\` a\`b.txt \`\` +2 \u22121

### gone

\`/w/gone\` could not be read: This folder is not there any more.

### Pull requests

- [o/r #7](https://github.com/o/r/pull/7)

### Open tasks

- [ ] Second coat (in work)

3 agents, 1 failed.

### Said last

> Done. \\<img src=x\\>
`);
});

test('as text: words that begin like a heading, a list or an entity, and a name of blanks, are only words', () => {
  const text = (said, file = 'a') => T.workMarkdown({ name: 's', nameOf: () => '', language: 'en-US', facts: { ...FACTS, said }, answers: [{ ...ANSWER, files: [{ path: file, status: 'modified', added: 1, removed: 0 }] }] });
  for (const [said, is] of [['# Big', '\\# Big'], ['- one', '\\- one'], ['+ one', '\\+ one'], ['--- x', '\\--- x'], ['1. one', '1\\. one'], ['2) two', '2\\) two'], ['~~~ code', '\\~\\~\\~ code'],
    ['&lt;b&gt; & more', '\\&lt;b\\&gt; & more'], ['Fixed #12 - done', 'Fixed #12 - done']]) assert.ok(text(said).endsWith(`\n> ${is}\n`), said);
  assert.match(text('', '  '), /^- ` ` \+1/m);
});

test('as text: a repository with nothing but a stash, an ignored file or a problem says so', () => {
  const text = (more) => T.workMarkdown({ name: 's', nameOf: () => '', language: 'en-US', facts: FACTS, answers: [{ ...ANSWER, ...more }] });
  assert.doesNotMatch(text({}), /###/);
  assert.match(text({ stashes: 2 }), /### app, on main\n\n2 stashes were made here while it worked\./);
  assert.match(text({ ignored: ['x_y.md'] }), /### app, on main\n\nIgnored by git, so never committed:\n\n- `x_y\.md`\n/);
  assert.match(text({ lost: 1, others: 3, otherCommits: 1, problems: ['Its <commits> cannot be told'] }),
    /1 commit of it is on no branch any more[^]*3 other files are not committed[^]*1 other commit [^]*Its \\<commits\\> cannot be told/);
});
