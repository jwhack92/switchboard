'use strict';
// What the Agents page says of an agent, and the order of its rows (public/agents-model.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../public/agents-model');

const MIN = 60000;
const NOW = 1000 * MIN;
const agent = (key, more) => ({ key, agentId: key, run: null, phase: '', toolUseId: '', name: key, type: '', model: '', startedMs: NOW - 10 * MIN, lastMs: NOW - MIN, tokens: 0, did: '', end: 'works', ended: null, parent: null, ...more });
const state = (more, facts = {}) => M.stateText(M.stateOf(agent('a', more), { aliveSince: 0, now: NOW, ...facts }));

test('the state of an agent whose session runs', () => {
  assert.equal(state(), 'Running 10m');
  assert.equal(state({ lastMs: NOW - 5 * MIN }), 'Silent for 5 minutes');
  assert.equal(state({ lastMs: NOW - 119 * MIN, startedMs: NOW - 121 * MIN }), 'Silent for 119 minutes');
  assert.equal(state({ lastMs: NOW - 120 * MIN, startedMs: NOW - 121 * MIN }), 'Stopped after 1m', 'it died, and nothing said so');
  assert.equal(state({ end: 'said' }), 'Running 10m', 'more can come');
  assert.equal(state({ end: 'answered' }), 'Done in 9m');
  assert.equal(state({ end: 'error' }), 'Failed after 9m');
  assert.equal(state({ end: 'interrupted' }), 'Stopped after 9m');
});

test('what whoever started it was told counts, until it goes on', () => {
  const ended = { status: 'failed', ms: NOW - MIN };
  assert.equal(state({ ended }), 'Failed after 9m');
  assert.equal(state({ ended: { ...ended, ms: null }, lastMs: NOW }), 'Failed after 10m');
  assert.equal(state({ ended, lastMs: NOW }), 'Running 10m', 'it was given more to do');
});

test('no agent runs when its program has ended', () => {
  assert.equal(state({}, { aliveSince: null }), 'Stopped after 9m');
  assert.equal(state({ end: 'said' }, { aliveSince: null }), 'Done in 9m');
  assert.equal(state({}, { aliveSince: NOW }), 'Stopped after 9m', 'the session was started again since');
  assert.equal(state({}, { runEnded: true }), 'Stopped after 9m', 'its workflow was stopped');
});

const show = (agents, options) => {
  const got = M.rowsOf(agents, { aliveSince: 0, now: NOW, ...options });
  return { ...got, lines: got.rows.map((row) => '  '.repeat(row.depth) + (row.kind === 'agent' ? row.id : `${row.name}: ${row.done} of ${row.count}`)) };
};

test('running ones on top, the newest first, and agents of agents below them', () => {
  const done = { end: 'answered' };
  const agents = [
    agent('old', { startedMs: 1, ...done }), agent('new', { startedMs: 9, ...done }), agent('runs', { startedMs: 5 }),
    agent('parent', { startedMs: 2, ...done }), agent('child', { startedMs: 3, parent: 'parent' }), agent('grandchild', { startedMs: 4, parent: 'child', ...done }),
  ];
  assert.deepEqual(show(agents).lines, ['runs', 'parent', '  child', '    grandchild', 'new', 'old']);
  assert.deepEqual(show(agents).counts, { all: 6, running: 2, failed: 0 });
});

test('a workflow with its phases in the order they began', () => {
  const of = (key, phase, startedMs, more) => agent(key, { run: 'wf_1', phase, startedMs, ...more });
  const agents = [of('v1', 'Verify', 5), of('r1', 'Review', 1, { end: 'answered' }), of('r2', 'Review', 2, { end: 'error' }), agent('solo', { startedMs: 9, end: 'answered' })];
  const runs = { wf_1: { name: 'review-changes', ended: false } };
  assert.deepEqual(show(agents, { runs }).lines, ['review-changes: 1 of 3', '  Review: 1 of 2', '    r2', '    r1', '  Verify: 0 of 1', '    v1', 'solo']);
  assert.deepEqual(show(agents, { runs, filter: 'failed' }).lines, ['review-changes: 1 of 3', '  Review: 1 of 2', '    r2'], 'the counts stay those of all');
  assert.deepEqual(show(agents, { runs, found: new Set(['solo']) }).lines, ['solo']);
  assert.deepEqual(show([of('x', '', 1)]).lines, ['wf_1: 0 of 1', '  x']);
});

test('one whose parent is left out by the filter stands by itself, and files that lead in a circle end', () => {
  const agents = [agent('p', { end: 'answered' }), agent('c', { parent: 'p' })];
  assert.deepEqual(show(agents, { filter: 'running' }).lines, ['c']);
  const circle = [agent('a', { parent: 'b' }), agent('b', { parent: 'a' }), agent('c', { parent: 'a' })];
  assert.deepEqual(show(circle).lines.map((line) => line.trim()).sort(), ['a', 'b', 'c']);
});

test('models and tokens in short', () => {
  assert.equal(M.modelText('claude-opus-4-20250514'), 'opus-4');
  assert.deepEqual([0, 950, 45210, 1250000].map(M.tokensText), ['', '950 tokens', '45k tokens', '1.3M tokens']);
});

test('an agent that waits for one it started is not silent, and is once that one is', () => {
  const quiet = { startedMs: NOW - 300 * MIN, lastMs: NOW - 200 * MIN };
  const of = (lastMs) => [agent('p', quiet), agent('c', { parent: 'p', ...quiet }), agent('g', { parent: 'c', lastMs })];
  const states = (agents) => Object.fromEntries(M.rowsOf(agents, { aliveSince: 0, now: NOW }).rows.map((row) => [row.id, M.stateText(row.state)]));
  assert.deepEqual(states(of(NOW - MIN)), { p: 'Running 5h 0m', c: 'Running 5h 0m', g: 'Running 10m' });
  assert.equal(states(of(NOW - 9 * MIN)).p, 'Silent for 9 minutes');
  assert.equal(M.rowsOf(of(NOW - MIN), { aliveSince: NOW - 100 * MIN, now: NOW }).counts.running, 1, 'not when its program has ended');
});
