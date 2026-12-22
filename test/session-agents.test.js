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

function session(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-agents-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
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
  assert.deepEqual(await readSessionAgent(s.dir, 'wf_1/agent-b2'), { entries: [{ n: 1 }, { n: 2 }] });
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
