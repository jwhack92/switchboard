'use strict';
// Which tool call in the message history leads to which agent (public/history-agents.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { historyAgentLookup, historyAgentName } = require('../public/history-agents');

const agent = (agentId, more) => ({ key: (more && more.run ? more.run + '/' : '') + 'agent-' + agentId, agentId, run: null, type: '', description: '', phase: '', toolUseId: '', ...more });
const result = (id, toolUseResult) => ({ type: 'user', toolUseResult, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'text' }] } });
const ids = (list) => list.map((a) => a.agentId);

test('the call that the meta file of an agent names leads to it', () => {
  const look = historyAgentLookup([agent('a', { toolUseId: 't1' }), agent('b', { toolUseId: 't2' })], []);
  assert.deepEqual(ids(look({ id: 't2', name: 'Agent' })), ['b']);
  assert.deepEqual(look({ id: 't3', name: 'Agent' }), []);
  assert.deepEqual(look({ name: 'Agent' }), [], 'a call without an id is not the one of an agent without a call');
});

test('without that, the agent id in the result of the call does, when there is such an agent', () => {
  const look = historyAgentLookup([agent('a'), agent('a', { run: 'wf_1' })], [result('t1', { agentId: 'a' }), result('t2', { agentId: '../../x' })]);
  assert.deepEqual(look({ id: 't1' }).map((a) => a.key), ['agent-a']);
  assert.deepEqual(look({ id: 't2' }), []);
});

test('a workflow call leads to all agents of its run, also when a later result names none', () => {
  const list = [agent('a', { run: 'wf_1' }), agent('b', { run: 'wf_1' }), agent('c', { run: 'wf_2' })];
  const look = historyAgentLookup(list, [result('t1', { runId: 'wf_1' }), result('t1', undefined), result('t2', { runId: 'wf_9' }), result('t3', 'Error: no')]);
  assert.deepEqual(ids(look({ id: 't1', name: 'Workflow' })), ['a', 'b']);
  assert.deepEqual(look({ id: 't2' }), []);
  assert.deepEqual(look({ id: 't3' }), []);
});

test('a result on a later page still says which agent the call started, and the later one counts', () => {
  const facts = new Map();
  historyAgentLookup([agent('a'), agent('b')], [result('t1', { agentId: 'a' })], facts);
  const look = historyAgentLookup([agent('a'), agent('b')], [result('t1', { agentId: 'b' }), result('t2', { agentId: 'b' })], facts);
  assert.deepEqual([ids(look({ id: 't1' })), ids(look({ id: 't2' }))], [['a'], ['b']]);
});

test('entries of any shape are passed over', () => {
  assert.doesNotThrow(() => historyAgentLookup([], [null, {}, { message: null }, { toolUseResult: { agentId: 'a' }, message: { content: 'text' } }, { toolUseResult: { agentId: 'a' }, message: { content: [null, 'x'] } }]));
});

test('the name says the phase, the kind and the task, with what there is', () => {
  assert.equal(historyAgentName(agent('a', { type: 'Explore', description: 'Find the bug' })), 'Explore \u00b7 Find the bug');
  assert.equal(historyAgentName(agent('a', { type: 'workflow-subagent', description: 'review:x', phase: 'Review', run: 'wf_1' })), 'Review \u00b7 review:x');
  assert.equal(historyAgentName(agent('a')), 'Agent a');
});
