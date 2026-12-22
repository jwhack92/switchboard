'use strict';
// What the page says of a session's own list of tasks (public/task-list.js), and
// that the signals carry it. The panel itself is looked at by the smoke run.

const test = require('node:test');
const assert = require('node:assert/strict');
const { standOf, lineText, cardLines, IN_CARD } = require('../public/task-list');
const { turnOf } = require('../public/session-state');
const { detailsLines } = require('../public/sidebar-details');
const { createSessionSignals } = require('../session-signals');

const tasks = (more) => ({ done: 4, total: 9, doing: 'Writing the tests', turnsSince: 0, list: [], before: 0, more: 0, ...more });
const says = (list, signals) => lineText(list, standOf(list, signals, turnOf));
const WORKS = { busy: true, busySinceMs: 1 };

test('"now" is said while the session works, waits for an answer, or its agents go on', () => {
  for (const signals of [WORKS, { needsYou: true }, { work: { agents: 1 } }]) assert.equal(says(tasks(), signals), '4 of 9, now: Writing the tests');
  assert.equal(says(tasks(), {}), '4 of 9, stopped at: Writing the tests');
  assert.equal(says(tasks({ doing: '' }), WORKS), '4 of 9');
});

test('a list that a whole turn left alone is old, and one that is done is done: neither claims work', () => {
  assert.equal(says(tasks({ turnsSince: 1 }), WORKS), '4 of 9, now: Writing the tests', 'the turn is not over yet');
  assert.equal(says(tasks({ turnsSince: 1 }), {}), '4 of 9, not touched in the last turn');
  assert.equal(says(tasks({ turnsSince: 2 }), WORKS), '4 of 9, not touched in the last turn');
  for (const turnsSince of [0, 2]) assert.equal(says(tasks({ done: 9, doing: '', turnsSince }), WORKS), '9 of 9, all done');
  assert.equal(says(tasks({ done: 1, total: 1, doing: '' }), {}), '1 of 1, done');
});

test('a card shows the whole list, or the part around the first task that is not done', () => {
  const list = (n, done) => Array.from({ length: n }, (_, i) => ({ text: `t${i}`, state: i < done ? 'completed' : i === done ? 'in_progress' : 'pending' }));
  assert.deepEqual(cardLines({ list: list(3, 1), more: 0 }), ['\u2713 t0', '\u25b8 t1', '\u25cb t2']);
  const long = cardLines({ list: list(30, 12), more: 5 });
  assert.deepEqual([long[0], long[1], long[3], long.at(-1), long.length], ['10 before these', '\u2713 t10', '\u25b8 t12', '15 after these', IN_CARD + 2]);
  assert.deepEqual([cardLines({ list: list(30, 12), before: 130, more: 5 })[0], cardLines({ list: list(3, 1), before: 7, more: 0 })[0]], ['140 before these', '7 before these']);
  assert.equal(cardLines({ list: list(30, 30), more: 0 }).at(-1), '\u2713 t29');
  assert.equal(cardLines({ list: list(30, 0), more: 0 })[0], '\u25b8 t0');
  assert.equal(cardLines({ list: [{ text: 'x'.repeat(200), state: 'pending' }], more: 0 })[0].length, 62);
});

test('the details card has them under the state, and nothing without a list', () => {
  const session = { sessionId: 'a' };
  const st = { state: 'running', word: '', longMinutes: null };
  assert.deepEqual(detailsLines(session, { st, tasks: '1 of 2\n\u2713 a' }).find(([label]) => label === 'Tasks'), ['Tasks', '1 of 2\n\u2713 a']);
  assert.ok(!detailsLines(session, { st }).some(([label]) => label === 'Tasks'));
});

test('the signals of a running Claude session carry the list, those of others do not', () => {
  const list = tasks();
  const activeSessions = new Map([['a', {}], ['t', { isPlainTerminal: true }], ['x', { exited: true }], ['n', { none: true }]]);
  const signals = createSessionSignals({ activeSessions, stopStateOf: () => null, faults: () => [], tasksOf: (_key, session) => (session.none ? null : list) });
  assert.equal(signals.entry('a').tasks, list);
  for (const id of ['t', 'x', 'n']) assert.ok(!('tasks' in signals.entry(id)), id);
});
