'use strict';
// The agents of a session (session-agents.js): which conversations there are,
// and reading one. What comes from the page is only ever compared with names
// found in the session's own folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { listSessionAgents, readSessionAgent } = require('../session-agents');
const { cut, load } = require('../test-support/source-cut');

function session(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-agents-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const dir = path.join(root, 'session');
  const put = (name, text) => { const file = path.join(dir, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text)); };
  return { root, dir, put };
}

test('it lists agents and workflow agents with what their meta file says', async (t) => {
  const s = session(t);
  s.put('subagents/agent-a1.jsonl', '{"type":"user"}\n');
  s.put('subagents/agent-a1.meta.json', { agentType: 'Explore', description: 'Find the bug', toolUseId: 'toolu_1' });
  s.put('subagents/workflows/wf_9-x/agent-b2.jsonl', '{"type":"user"}\n');
  s.put('subagents/workflows/wf_9-x/agent-b2.meta.json', { agentType: 'workflow-subagent', description: 'review:x', workflowPhase: 'Review' });
  s.put('subagents/workflows/wf_9-x/journal.jsonl', '{}\n');
  s.put('subagents/model-calls/calls.jsonl.record', 'x');
  assert.deepEqual((await listSessionAgents(s.dir)).map(({ startedMs, ...a }) => a), [
    { key: 'agent-a1', agentId: 'a1', run: null, type: 'Explore', description: 'Find the bug', phase: '', toolUseId: 'toolu_1' },
    { key: 'wf_9-x/agent-b2', agentId: 'b2', run: 'wf_9-x', type: 'workflow-subagent', description: 'review:x', phase: 'Review', toolUseId: '' },
  ]);
});

test('no folder, no agents; a missing, broken or odd meta file costs only its texts', async (t) => {
  const s = session(t);
  assert.deepEqual(await listSessionAgents(s.dir), []);
  s.put('subagents/agent-a1.jsonl', '');
  s.put('subagents/agent-a2.jsonl', '');
  s.put('subagents/agent-a2.meta.json', '{broken');
  s.put('subagents/agent-a3.jsonl', '');
  s.put('subagents/agent-a3.meta.json', { agentType: { x: 1 }, description: 7, toolUseId: null });
  const list = await listSessionAgents(s.dir);
  assert.deepEqual(list.map((a) => [a.agentId, a.type, a.description, a.toolUseId]), [['a1', '', '', ''], ['a2', '', '', ''], ['a3', '', '', '']]);
});

test('it reads the one that was listed, and skips a line that is not complete yet', async (t) => {
  const s = session(t);
  s.put('subagents/workflows/wf_1/agent-b2.jsonl', '{"n":1}\n\n{"n":2}\n{"n":');
  assert.deepEqual(await readSessionAgent(s.dir, 'wf_1/agent-b2'), { entries: [{ n: 1 }, { n: 2 }], start: 0, size: 22 });
});

test('a long conversation comes in pages from its end, none of it read at once', async (t) => {
  const s = session(t);
  const entries = Array.from({ length: 5 }, (_, n) => ({ n, text: 'x'.repeat(600 * 1024) }));
  s.put('subagents/agent-a1.jsonl', entries.map((e) => JSON.stringify(e) + '\n').join(''));
  const pages = [];
  for (let before; before !== 0;) {
    const page = await readSessionAgent(s.dir, 'agent-a1', before);
    pages.unshift(page.entries);
    before = page.start;
  }
  assert.deepEqual(pages.map((p) => p.length), [1, 2, 2]);
  assert.deepEqual(pages.flat(), entries);
});

test('a key that is not in the list reads nothing, whatever it points at', async (t) => {
  const s = session(t);
  s.put('subagents/agent-a1.jsonl', '{"n":1}\n');
  s.put('subagents/workflows/wf_1/journal.jsonl', '{"secret":1}\n');
  fs.writeFileSync(path.join(s.root, 'agent-out.jsonl'), '{"secret":1}\n');
  for (const key of ['../../agent-out', 'wf_1/../../../../agent-out', 'wf_1/journal', path.join(s.root, 'agent-out'), 'agent-a1.jsonl', '', null, { key: 'agent-a1' }]) {
    const r = await readSessionAgent(s.dir, key);
    assert.ok(r.error && !r.entries, String(key));
  }
});

test('the folder itself being a link is not followed either', async (t) => {
  const s = session(t);
  const other = path.join(s.root, 'other');
  fs.mkdirSync(path.join(other, 'wf_1'), { recursive: true });
  fs.writeFileSync(path.join(other, 'agent-z.jsonl'), '{"secret":1}\n');
  fs.writeFileSync(path.join(other, 'wf_1/agent-y.jsonl'), '{"secret":1}\n');
  s.put('subagents/agent-a1.jsonl', '');
  fs.symlinkSync(other, path.join(s.dir, 'subagents/workflows'), 'junction');
  assert.deepEqual((await listSessionAgents(s.dir)).map((a) => a.key), ['agent-a1']);
  const second = path.join(s.root, 'second');
  fs.mkdirSync(second);
  fs.symlinkSync(other, path.join(second, 'subagents'), 'junction');
  assert.deepEqual(await listSessionAgents(second), []);
  assert.ok((await readSessionAgent(second, 'agent-z')).error);
});

test('only a few files are open at a time, and reading one opens no meta file', async (t) => {
  const s = session(t);
  for (let i = 0; i < 200; i++) { s.put(`subagents/agent-a${i}.jsonl`, '{"n":1}\n'); s.put(`subagents/agent-a${i}.meta.json`, { description: 'd' + i }); }
  const fsp = require('fs/promises');
  const real = fsp.readFile;
  const opened = [], realOpen = fsp.open;
  t.mock.method(fsp, 'open', (file, ...a) => { opened.push(path.basename(file)); return realOpen(file, ...a); });
  let open = 0, most = 0, reads = 0;
  t.mock.method(fsp, 'readFile', async (...a) => { reads++; most = Math.max(most, ++open); try { return await real(...a); } finally { open--; } });
  const list = await listSessionAgents(s.dir);
  assert.ok(list.length === 200 && list.every((a) => a.description === 'd' + a.agentId.slice(1)));
  assert.ok(most <= 64, String(most));
  reads = opened.length = 0;
  assert.deepEqual(await readSessionAgent(s.dir, 'agent-a7'), { entries: [{ n: 1 }], start: 0, size: 8 });
  assert.deepEqual([reads, opened], [0, ['agent-a7.jsonl']]);
});

test('a link in the folder is not followed', async (t) => {
  const s = session(t);
  s.put('subagents/agent-a1.jsonl', '');
  const other = path.join(s.root, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'agent-z.jsonl'), '{"secret":1}\n');
  fs.mkdirSync(path.join(s.dir, 'subagents/workflows'));
  fs.symlinkSync(other, path.join(s.dir, 'subagents/workflows/wf_link'), 'junction');
  assert.deepEqual((await listSessionAgents(s.dir)).map((a) => a.key), ['agent-a1']);
});

test('main.js hands the page asked for to the reader, and takes only a byte offset for it', async (t) => {
  const s = session(t);
  const line = JSON.stringify({ text: 'x'.repeat(1024 * 1024) }) + '\n';
  s.put('subagents/agent-a1.jsonl', line + line);
  const handlers = {};
  load(cut('main.js', 'const pageEnd = ', '// --- IPC: open-terminal ---'), {
    file: 'main.js',
    globals: { path, PROJECTS_DIR: s.root, placeOfSession: (id) => (id === 'session' ? path.join(s.root, 'session') : null), ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, rememberingDialogs: { showSaveDialog: async () => ({ canceled: true }) }, registry: { windowOf() {} }, log: null },
    modules: { './session-agents': undefined, './history-export': undefined },
  });
  const read = (...a) => handlers['read-session-agent']({}, ...a);
  assert.deepEqual((await handlers['list-session-agents']({}, 'session')).map((a) => a.key), ['agent-a1']);
  const last = await read('session', 'agent-a1');
  assert.deepEqual([last.entries.length, last.start], [1, line.length]);
  const first = await read('session', 'agent-a1', last.start);
  assert.deepEqual([first.entries.length, first.start], [1, 0]);
  for (const bad of [-1, 1.5, '7', NaN, null]) assert.equal((await read('session', 'agent-a1', bad)).start, last.start);
  assert.ok((await read('unknown', 'agent-a1')).error);

  // The export looks for the same files, by the same names.
  const found = async (id, agentKey) => !(await handlers['export-history']({}, id, { agentKey })).error;
  assert.deepEqual([await found('session', 'agent-a1'), await found('session', null)], [true, true]);
  assert.deepEqual([await found('session', '../agent-a1'), await found('unknown', null)], [false, false]);
});
