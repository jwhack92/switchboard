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

// --- One workflow ---

const inRun = (key, phase, startedMs, more) => agent(key, { run: 'wf_1', phase, startedMs, ...more });
const RUN = { run: 'wf_1', runs: { wf_1: { name: 'review', ended: false } }, aliveSince: 0, now: NOW };

test('narrowed to a workflow there are its phases and agents, what those started, and its own counts', () => {
  const agents = [inRun('r1', 'Look', 1, { end: 'answered' }), inRun('v1', 'Judge', 2), agent('helper', { parent: 'v1', end: 'error' }), agent('solo'), agent('other', { run: 'wf_2' }), agent('child', { parent: 'solo' })];
  const got = show(agents, RUN);
  assert.deepEqual(got.lines, ['Look: 1 of 1', '  r1', 'Judge: 0 of 1', '  v1', '    helper']);
  assert.deepEqual(got.counts, { all: 3, running: 1, failed: 1 });
  assert.deepEqual([got.heading.name, got.heading.done, got.heading.count, got.heading.state], ['review', 1, 2, 'running']);
  const failed = show(agents, { ...RUN, filter: 'failed' });
  assert.deepEqual([failed.lines, failed.heading.count], [['helper'], 2], 'its heading is there whatever is left out');
  assert.deepEqual(M.agentsOf([agent('a', { parent: 'b' }), agent('b', { parent: 'a' })], 'wf_1'), [], 'files that lead in a circle end');
});

const flow = (agents, more) => { const got = M.flowOf(agents, { ...RUN, ...more }); return [got.state, got.text, got.tokens, M.countsText(got.counts)]; };

test('how a workflow goes: by its card while it runs, by its record after that', () => {
  const agents = [inRun('a', 'Look', NOW - 60 * MIN, { end: 'answered', lastMs: NOW - 50 * MIN }), inRun('b', 'Look', NOW - 9 * MIN), inRun('c', 'Look', NOW - 9 * MIN, { end: 'error' })];
  assert.deepEqual(flow(agents), ['running', 'Running 1h 0m', 0, '1 agent done \u00b7 1 running \u00b7 1 failed'], 'more can come');
  assert.equal(flow(agents, { card: { startedMs: NOW, planned: 40 } })[3], '1 of 40 agents done \u00b7 1 running \u00b7 1 failed');
  assert.deepEqual(flow(agents, { about: { status: '', startedMs: NOW - 61 * MIN } })[1], 'Running 1h 1m');
  assert.deepEqual(flow(agents, { card: { startedMs: NOW - 65 * MIN, tokens: 900 } }).slice(1, 3), ['Running 1h 5m', 900]);
  const about = { status: 'done', startedMs: NOW - 65 * MIN, tookMs: 12 * MIN, tokens: 77 };
  assert.deepEqual(flow(agents, { about, card: { startedMs: 1, tokens: 900 } }).slice(0, 3), ['done', 'Done in 12m', 77], 'its record counts, not one agent that failed');
  assert.equal(flow(agents, { about })[3], '1 of 3 agents done \u00b7 1 running \u00b7 1 failed', 'it is over: these were all');
  assert.equal(flow(agents, { about: { ...about, status: 'failed' } })[1], 'Failed after 12m');
});

test('between two phases a workflow runs, and one that ended with its session does not', () => {
  const done = [inRun('a', 'Look', NOW - 60 * MIN, { end: 'answered', lastMs: NOW - 50 * MIN })];
  assert.equal(flow(done, { card: { startedMs: NOW - 60 * MIN } })[0], 'running');
  assert.equal(flow(done)[1], 'Stopped after 10m');
  const now = [inRun('a', 'Look', NOW - 60 * MIN, { end: 'answered', lastMs: NOW - MIN })];
  assert.equal(flow(now)[0], 'running', 'a session of another program has no card');
  assert.equal(flow(now, { aliveSince: null })[0], 'stopped');
  assert.equal(flow(now, { runs: { wf_1: { name: '', ended: true } } })[0], 'done', 'its record is there and not read yet: what its agents say');
  assert.equal(M.countsText({ done: 1, all: 1, running: 0, failed: 0, stopped: 0 }), '1 of 1 agent done');
});

test('the phases as the script names them, those that have not begun, and then what else there is', () => {
  const agents = [inRun('a', 'Extra', 5, { end: 'answered' }), inRun('b', 'Judge', 3, { end: 'error' }), inRun('c', 'Judge', 4, { end: 'answered' }), inRun('d', '', 1), agent('solo')];
  const phases = M.phasesOf(agents, { ...RUN, named: [{ title: 'Look', detail: 'first' }, { title: 'Judge', detail: '' }] });
  assert.deepEqual(phases.map((p) => [p.id, p.name, p.detail, p.done, p.started, p.failed]), [
    ['wf_1/Look', 'Look', 'first', 0, 0, 0], ['wf_1/Judge', 'Judge', '', 1, 2, 1], ['wf_1/Extra', 'Extra', '', 1, 1, 0], ['wf_1/', '', '', 0, 1, 0],
  ]);
  assert.deepEqual(M.phasesOf([inRun('d', '', 1)], RUN), [], 'without any phase there is nothing to tell apart');
});
