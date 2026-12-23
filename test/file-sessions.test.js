'use strict';
// "Sessions that changed it…" of a file: session-file-changes.js on transcripts written here, main's
// half in changed-by.js, and the rows of the menu (public/file-sessions.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { changesOfFile, outOfWorktree } = require('../session-file-changes');
const { createChangedBy } = require('../changed-by');
const { fileKey } = require('../file-identity');
const { createFilesOfSessions } = require('../workers/session-files');
const { rowsOf } = require('../public/file-sessions');

const NOW = Date.now();
const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
const line = (entry) => JSON.stringify(entry) + '\n';
const done = (id, name, file, ms, block = {}) => line({ type: 'assistant', timestamp: iso(ms), message: { content: [{ type: 'tool_use', id, name, input: { file_path: file } }] } })
  + line({ type: 'user', timestamp: iso(ms), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...block }] } });

function boot(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-file-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = path.join(root, 'harbor'), tree = path.join(root, 'elsewhere', 'tide');
  for (const dir of [repo, tree, path.join(root, 'projects')]) fs.mkdirSync(dir, { recursive: true });
  const h = { root, repo, tree, sessions: [], file: path.join(repo, 'src', 'gate.js') };
  h.add = (id, text, { cwd = repo, days = 1, running = false, agent = '' } = {}) => {
    const dir = path.join(root, 'projects', id);
    fs.writeFileSync(`${dir}.jsonl`, agent ? line({ type: 'user' }) : text);
    if (agent) { fs.mkdirSync(path.join(dir, 'subagents'), { recursive: true }); fs.writeFileSync(path.join(dir, 'subagents', `agent-${agent}.jsonl`), text); }
    h.sessions.push({ id, dir, cwd, modified: NOW - days * DAY, running });
  };
  h.ask = (more = {}) => changesOfFile({ file: h.file, roots: [repo, tree], sessions: h.sessions, keyOf: fileKey, ...more });
  h.ids = async (more) => (await h.ask(more)).sessions.map((one) => one.sessionId);
  return h;
}

test('who changed it, the last change first, with the place in the history; reading and failing is no change', async (t) => {
  const h = boot(t);
  h.add('old', done('o1', 'Write', h.file, NOW - 9 * DAY) + done('o2', 'Edit', h.file, NOW - 8 * DAY), { days: 8 });
  h.add('new', done('n1', 'Edit', h.file, NOW - DAY));
  h.add('reads', done('r1', 'Read', h.file, NOW));
  h.add('fails', done('f1', 'Edit', h.file, NOW, { is_error: true }));
  h.add('other', done('x1', 'Edit', path.join(h.repo, 'lib', 'gate.js'), NOW));
  h.add('helper', done('a1', 'Edit', h.file, NOW - 2 * DAY), { agent: 'a77' });
  assert.deepEqual(await h.ask(), { left: 0, elsewhere: 0, unread: 0, sessions: [
    { sessionId: 'new', ms: NOW - DAY, event: { id: 'n1', agentKey: null }, tree: '' },
    { sessionId: 'helper', ms: NOW - 2 * DAY, event: { id: 'a1', agentKey: 'agent-a77' }, tree: '' },
    { sessionId: 'old', ms: NOW - 8 * DAY, event: { id: 'o2', agentKey: null }, tree: '' },
  ] });
});

test('the same file in another worktree counts and says where, also when that worktree is gone', async (t) => {
  const h = boot(t);
  const gone = path.join(h.repo, '.claude', 'worktrees', 'fix-1');
  h.add('tree', done('t1', 'Edit', path.join(h.tree, 'src', 'gate.js'), NOW - 1000), { cwd: h.tree });
  h.add('gone', done('g1', 'Edit', path.join(gone, 'src', 'gate.js'), NOW - 2000), { cwd: gone });
  h.add('own', done('w1', 'Edit', path.join(h.root, 'harbor-worktrees', 'fix-2', 'src', 'gate.js'), NOW - 3000), { cwd: path.join(h.root, 'harbor-worktrees', 'fix-2') });
  assert.deepEqual((await h.ask()).sessions.map(({ sessionId, tree }) => [sessionId, tree]), [['tree', 'tide'], ['gone', 'fix-1'], ['own', 'fix-2']]);
  assert.deepEqual(outOfWorktree('C:\\w\\app\\.claude\\worktrees\\x\\a.js'), { key: 'C:\\w\\app\\a.js', tree: 'x' });
});

test('a fork has the calls of its source: they are of the older one', async (t) => {
  const h = boot(t);
  const copied = done('c1', 'Edit', h.file, NOW - DAY);
  h.add('source', copied, { days: 5 });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  h.add('fork', copied, { days: 0 });
  assert.deepEqual(await h.ids(), ['source']);
});

test('only sessions near the file are read, those above it too, and any that runs', async (t) => {
  const h = boot(t);
  h.add('far', done('1', 'Edit', h.file, NOW), { cwd: path.join(h.root, 'market') });
  h.add('runs', done('2', 'Edit', h.file, NOW - 1), { cwd: path.join(h.root, 'market'), running: true });
  h.add('above', done('3', 'Edit', h.file, NOW - 2), { cwd: h.root });
  assert.deepEqual(await h.ids(), ['runs', 'above']);
  assert.deepEqual(await h.ids({ roots: [] }), ['runs', 'above'], 'outside of a repository');
});

test('a change under another name of the file counts, whichever of them is asked for', async (t) => {
  const h = boot(t);
  fs.mkdirSync(path.dirname(h.file));
  fs.writeFileSync(h.file, '');
  const link = path.join(h.repo, 'door.js');
  try { fs.symlinkSync(h.file, link); } catch { t.skip('no links here'); return; }
  h.add('link', done('l1', 'Edit', link, NOW - 1));
  h.add('itself', done('i1', 'Edit', h.file, NOW - 2));
  h.add('spelled', done('s1', 'Edit', path.join(h.repo, 'src', 'GATE.js'), NOW - 3));
  // Where the disk takes GATE.js for gate.js it is one file without being told.
  const all = fs.existsSync(path.join(h.repo, 'src', 'GATE.js')) ? ['link', 'itself', 'spelled'] : ['link', 'itself'];
  assert.deepEqual(await h.ids(), all);
  assert.deepEqual(await h.ids({ file: link }), all);
  const keyOf = (name) => fileKey(name).toLowerCase(); // as on Windows
  assert.deepEqual(await h.ids({ keyOf }), ['link', 'itself', 'spelled']);
});

test('those that were not looked at or could not be read are counted, not taken for none', async (t) => {
  const h = boot(t);
  h.add('far', '', { cwd: path.join(h.root, 'market') });
  h.add('gone', '');
  fs.rmSync(path.join(h.root, 'projects', 'gone.jsonl'));
  assert.deepEqual(await h.ask(), { sessions: [], left: 0, elsewhere: 1, unread: 1 });
});

test('the next question of a window ends the one before; one of another window does not', async (t) => {
  const h = boot(t);
  for (let i = 1; i <= 3; i++) h.add(`s${i}`, done(`${i}`, 'Edit', h.file, NOW - i), { days: i });
  const answers = [];
  const { handle } = createFilesOfSessions({ post: (msg) => answers.push([msg.ask, msg.list.left]) });
  const ask = (n, page) => handle({ type: 'file-changes', ask: n, page, file: h.file, roots: [h.repo], sessions: h.sessions });
  await Promise.all([ask(1, 7), ask(2, 8), ask(3, 7)]);
  assert.deepEqual(answers, [[1, 2], [2, 0], [3, 0]]);
});

test('when it takes too long the older ones are counted', async (t) => {
  const h = boot(t);
  for (let i = 1; i <= 4; i++) h.add(`s${i}`, done(`${i}`, 'Edit', h.file, NOW - i), { days: i });
  let clock = 0;
  const { sessions, left } = await h.ask({ now: () => (clock += 1000), mostMs: 1500 });
  assert.deepEqual([sessions.map((one) => one.sessionId), left], [['s1', 's2'], 2]);
});

test('main compares a full path and asks for all sessions; without the worktrees this checkout still counts', async (t) => {
  const h = boot(t);
  fs.mkdirSync(path.join(h.repo, '.git'));
  const asked = [];
  const by = createChangedBy({
    projectsDir: '/projects', registry: {}, log: { warn() {} }, runningIds: () => ['b'],
    git: { worktrees: async () => { throw new Error('too slow'); } },
    allSessions: () => [{ sessionId: 'a', folder: 'F', projectPath: h.repo, modified: iso(5000) }, { sessionId: 'b', folder: 'F', modified: iso(6000) }, { sessionId: 'c' }],
    sessionFiles: { ask: async (question) => { asked.push(question); return { sessions: [], left: 0 }; } },
  });
  assert.deepEqual(await by.sessionsOfFile(h.file, 7), { ok: true, sessions: [], left: 0 });
  assert.deepEqual(asked, [{ type: 'file-changes', page: 7, file: h.file, roots: [h.repo], sessions: [
    { id: 'a', dir: path.join('/projects', 'F', 'a'), cwd: h.repo, modified: 5000, running: false }, { id: 'b', dir: path.join('/projects', 'F', 'b'), cwd: null, modified: 6000, running: true }] }]);
  for (const bad of ['gate.js', '', null, 'a\0b']) await assert.rejects(by.sessionsOfFile(bad), /No file/);
});

test('the rows: name, when and where; what is missing is said in gray', () => {
  const opened = [];
  const rows = (answer) => rowsOf(answer, { nameOf: (id) => `<b>${id}`, ago: (ms) => `${ms}d ago`, open: (one) => opened.push(one.event.id) });
  const some = Array.from({ length: 14 }, (_, i) => ({ sessionId: `s${i}`, ms: i + 1, event: { id: `e${i}` }, tree: i ? '' : 'tide' }));
  const all = rows({ sessions: some, left: 1 });
  assert.equal(all.length, 15);
  assert.deepEqual([all[0].label, all[0].hint, all[1].hint], ['<b>s0', '1d ago in tide', '2d ago']);
  assert.deepEqual(all.slice(-3).map((row) => [row.label, row.disabled]), [['2 more before that', true], ['Not looked at: 1 older session', true], ['Not known: shell commands, former names', true]]);
  all[1].onClick();
  assert.deepEqual(opened, ['e1']);
  assert.deepEqual(rows({ sessions: [], elsewhere: 2, unread: 1 }).map((row) => row.label), ['No session is known', 'Not looked at: 2 sessions in other folders', 'Not readable: 1 session', 'Not known: shell commands, former names']);
  assert.deepEqual(rows({ error: 'why' }).map((row) => [row.label, row.title]), [['It cannot be told', 'why']]);
});
