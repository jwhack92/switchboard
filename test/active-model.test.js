'use strict';
// The rules of the active sessions on top of the list (public/active-model.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { sizeOf, pxOf, orderOf, othersLabel, foundText, stateWords, saysOf, flowsText, flowLines, agentsText } = require('../public/active-model');
const { ageText } = require('../public/sidebar-model');
const { pillFor } = require('../public/session-state');

test('up to three are large, up to eight have two lines, and more are rows', () => {
  const at = (count, availablePx = 900) => sizeOf({ count, availablePx });
  assert.deepEqual([1, 3, 4, 8, 9, 60].map((n) => at(n)), ['large', 'large', 'two', 'two', 'line', 'line']);
});

test('in a low window they are smaller, so that the others and what a search finds still have room', () => {
  assert.equal(sizeOf({ count: 3, availablePx: 450 }), 'two');
  assert.equal(sizeOf({ count: 8, availablePx: 450 }), 'line');
  assert.equal(sizeOf({ count: 1, availablePx: 100 }), 'two', 'one says what it is at, whatever the height');
  assert.equal(sizeOf({ count: 3, availablePx: 520, pinned: 0 }), 'large');
  assert.equal(sizeOf({ count: 3, availablePx: 520, pinned: 2 }), 'two');
  assert.equal(sizeOf({ count: 3, availablePx: 700, pinned: 40 }), 'large', 'many pinned ones do not make them small');
});

test('rows count as the others do', () => {
  assert.equal(pxOf('line', 12), 0);
  assert.ok(pxOf('large', 2) > pxOf('two', 2));
});

test('a card keeps its place, and a new one comes last', () => {
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'd', 'b', 'a'] }), { kept: ['a', 'b', 'c', 'd'], order: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['c', 'a'] }), { kept: ['a', 'c'], order: ['a', 'c'] });
  assert.deepEqual(orderOf({ kept: ['a', 'c'], active: ['b', 'c', 'a'] }).order, ['a', 'c', 'b'], 'one that comes back is a new one');
});

test('while the window starts nobody loses his place', () => {
  const start = orderOf({ kept: ['a', 'b', 'c'], active: ['c'], settled: false });
  assert.deepEqual(start, { kept: ['a', 'b', 'c'], order: ['c'] });
  assert.deepEqual(orderOf({ kept: start.kept, active: ['c', 'b', 'a'] }).order, ['a', 'b', 'c']);
});

test('after a /clear the session has the place it had', () => {
  const priorOf = (id) => (id === 'b2' ? ['b0', 'b'] : []);
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['a', 'b2', 'c'], priorOf }).order, ['a', 'b2', 'c']);
  // Unless the one before it is active as well.
  assert.deepEqual(orderOf({ kept: ['a', 'b', 'c'], active: ['a', 'b', 'b2', 'c'], priorOf }).order, ['a', 'b', 'c', 'b2']);
});

test('the list of places does not grow for ever', () => {
  const many = Array.from({ length: 500 }, (_, i) => `s${i}`);
  const { kept } = orderOf({ kept: many, active: ['new'], settled: false });
  assert.equal(kept.length, 200);
  assert.equal(kept.at(-1), 'new');
});

test('the line of all others says how many there are, and what was found', () => {
  assert.equal(othersLabel({ sessions: 214, folders: 31 }), 'All other sessions · 214 in 31 folders');
  assert.equal(othersLabel({ sessions: 1, folders: 1 }), 'All other sessions · 1 in 1 folder');
  assert.equal(othersLabel({ sessions: 0, folders: 0 }), 'All other sessions · none in 0 folders');
  assert.equal(othersLabel({ sessions: 18, folders: 2, isAll: true }), 'All sessions · 18 in 2 folders', 'with nothing on top there are no others');
  assert.equal(othersLabel({ sessions: 1, folders: 1, found: 'search' }), '1 other session found');
  assert.equal(othersLabel({ sessions: 0, folders: 0, found: 'filter' }), 'No other session found');
});

test('a search says how many of what it found are on top', () => {
  assert.equal(foundText('6 sessions found.', 0), '6 sessions found.');
  assert.equal(foundText('1 session found.', 1), '1 session found. 1 is on top.');
  assert.equal(foundText('9 sessions found.', 2), '9 sessions found. 2 are on top.');
});

const NOW = Date.parse('2026-12-23T15:00:00Z');
const words = (st, more = {}) => stateWords(st, { pill: pillFor(st), nowMs: NOW, ago: ageText, ...more });

test('the state is said in words, with its time', () => {
  assert.equal(words({ state: 'running' }, { sinceMs: NOW - 8 * 60000 }), 'Working 8m');
  assert.equal(words({ state: 'running' }, { sinceMs: NOW - 20000 }), 'Working');
  assert.equal(words({ state: 'long', longMinutes: 70 }, { sinceMs: NOW - 70 * 60000 }), 'Working 1h');
  assert.equal(words({ state: 'attention' }), 'Needs you');
  assert.equal(words({ state: 'ready' }, { usedMs: NOW - 3 * 60000 }), 'Finished 3m ago');
  assert.equal(words({ state: 'ready' }, { usedMs: NOW - 20000 }), 'Just finished');
  assert.equal(words({ state: 'idle' }), 'Idle');
  assert.equal(words({ state: '' }), 'Ended');
  assert.equal(words({ state: 'running', behind: true, agents: 2 }), 'Agents at work');
  assert.equal(words({ state: 'idle', waiting: true, workflows: { count: 1, started: 3, finished: 1 } }), 'Workflow at work');
});

test('what the pill says is not said twice', () => {
  assert.equal(words({ state: 'error', word: 'turn failed' }), '');
  assert.equal(words({ state: 'aside', asideText: 'until 16:00' }), '');
  assert.equal(words({ state: 'idle', limitText: 'limit until 16:00' }), '');
  assert.equal(words({ state: 'idle', unsent: true }), '');
});

test('what it is about: the question, the last words of this turn, the step it is at, or how the answer began', () => {
  const now = { said: 'All done. It has a test.', last: 'It has a test.', doing: 'Runs npm test' };
  assert.equal(saysOf({ state: 'attention' }, { now, question: 'Which one first?' }), 'Which one first?');
  assert.equal(saysOf({ state: 'attention' }, { now }), 'Runs npm test');
  assert.equal(saysOf({ state: 'running' }, { now }), 'It has a test.');
  assert.equal(saysOf({ state: 'running' }, { now: { ...now, last: '' } }), 'Runs npm test');
  assert.equal(saysOf({ state: 'ready' }, { now }), 'All done. It has a test.');
  assert.equal(saysOf({ state: 'error', errorText: 'The service is overloaded' }, { now }), 'The service is overloaded');
  assert.equal(saysOf({ state: 'idle' }), '');
});

test('five workflows are one line, and a line for each', () => {
  const list = [{ id: 'wf_1', name: 'paint-the-gate', started: 8, finished: 3 }, { id: 'wf_2', started: 1, finished: 0 }];
  assert.deepEqual(flowsText({ count: 5, started: 52, finished: 38, list }), { short: '5 workflows', long: '14 agents running, 38 done' });
  assert.deepEqual(flowsText({ count: 1, started: 1, finished: 0, list }), { short: '1 workflow', long: '1 agent running, 0 done' });
  assert.equal(flowsText(null), null);
  assert.deepEqual(flowLines({ list }), [{ id: 'wf_1', name: 'paint-the-gate', text: '5 running, 3 done' }, { id: 'wf_2', name: 'wf_2', text: '1 running, 0 done' }]);
  assert.equal(agentsText({ agents: 1 }), '1 agent');
  assert.equal(agentsText({ agents: 0 }), '');
});

test('two windows that do not have the same cards leave each other alone, and no card loses its place', () => {
  // One is marked as unread in the second window only: the first one never drew it.
  const second = orderOf({ kept: ['a', 'b'], active: ['a', 'x', 'b'], drawn: ['a', 'b'] });
  assert.deepEqual(second.kept, ['a', 'b', 'x']);
  assert.deepEqual(orderOf({ kept: second.kept, active: ['a', 'b'], drawn: ['a', 'b'] }), { kept: ['a', 'b', 'x'], order: ['a', 'b'] });
  // The first window drops one that the second still has, which puts it back where it stands there.
  const { kept } = orderOf({ kept: ['a', 'b', 'c'], active: ['b', 'c'], drawn: ['a', 'b', 'c'] });
  assert.deepEqual(kept, ['b', 'c']);
  assert.deepEqual(orderOf({ kept, active: ['a', 'b', 'c'], drawn: ['a', 'b', 'c'] }).kept, ['a', 'b', 'c']);
  assert.deepEqual(orderOf({ kept: ['a', 'c'], active: ['c', 'b', 'a'], drawn: ['a', 'b', 'c'] }).kept, ['a', 'b', 'c']);
});

test('one that runs and is not in the list for a moment, as right after a /clear, keeps its place', () => {
  const runs = (id) => id === 'b2';
  const gone = orderOf({ kept: ['a', 'b2', 'c'], active: ['a', 'c'], drawn: ['a', 'b2', 'c'], runs });
  assert.deepEqual(gone, { kept: ['a', 'b2', 'c'], order: ['a', 'c'] });
  assert.deepEqual(orderOf({ kept: gone.kept, active: ['a', 'c', 'b2'], drawn: ['a', 'c'], runs }).order, ['a', 'b2', 'c']);
});

test('one that has just finished says so in words that make sense', () => {
  const at = (usedMs) => stateWords({ state: 'ready' }, { usedMs, nowMs: 10 * 60000, ago: ageText });
  assert.deepEqual([at(10 * 60000 - 5000), at(7 * 60000)], ['Just finished', 'Finished 3m ago']);
});
