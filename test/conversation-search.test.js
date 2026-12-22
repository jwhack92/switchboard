'use strict';
// conversation-search.js: which sessions a search finds, for the sidebar and for the page of a project.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversationSearch } = require('../conversation-search');

const session = (sessionId, day, more = {}) => ({ sessionId, folder: 'F', modified: new Date(Date.UTC(2026, 0, day)).toISOString(), listed: true, ...more });
const no = () => assert.fail('asked');

/** A search over `list`. index: what search-store.js answers, null when there is no worker. */
function searchOver(list, { answer = null, state = {}, start = () => [], titles = [] } = {}) {
  const requests = [], signals = [];
  return Object.assign(createConversationSearch({
    index: {
      query: async (request, signal) => { signals.push(signal); requests.push(request); return typeof answer === 'function' ? answer(request) : answer; },
      state: () => ({ ready: false, behind: true, failed: false, done: 0, files: 0, ...state }),
    },
    sessions: () => [...list], titles: () => titles, searchStart: start,
  }), { requests, signals });
}
const READ = { ready: true, behind: false };

test('newest first, the whole list, only what the sidebar can show', async () => {
  const all = Array.from({ length: 250 }, (_, i) => session('s' + i, i, i === 100 ? { listed: false } : {}));
  const shuffled = all.map((s) => s.sessionId).sort((a, b) => (a + 'x').localeCompare(b));
  const search = searchOver(all, { start: () => shuffled });
  const { ids, shown, words } = await search.search('X');
  assert.deepEqual(ids, all.filter((s) => s.listed).map((s) => s.sessionId).reverse());
  assert.equal(ids.length, 249);
  assert.equal(shown, 200);
  assert.deepEqual(words, ['x']);
  assert.deepEqual((await search.search('x', true)).ids, ids, 'titles only, the same order');
});

test('an empty query asks nobody', async () => {
  const search = createConversationSearch({ index: { query: no, state: no }, sessions: no, titles: no, searchStart: no });
  assert.deepEqual((await search.search('  ')).ids, []);
  assert.deepEqual(await search.within('', ['a']), []);
});

test('titles only is asked for as such, and not of the worker', async () => {
  const asked = [];
  const search = searchOver([session('a', 1)], { answer: no, start: (...args) => { asked.push(args); return []; } });
  const answer = await search.search('one two', true);
  assert.deepEqual(asked, [[['one', 'two'], { titleOnly: true }]]);
  assert.equal('coverage' in answer, false);
});

test('within answers only from the ids it was given, also hidden ones', async () => {
  const list = [session('a', 1), session('b', 2, { listed: false }), session('c', 3)];
  assert.deepEqual((await searchOver(list, { start: () => ['a', 'b', 'c', 'gone'] }).within('x', ['b', 'a', 'gone'])).sort(), ['a', 'b']);
  const search = searchOver(list, { answer: { places: [1], passages: [] }, state: READ, start: no });
  assert.deepEqual(await search.within('x', ['b', 'a', 'gone']), ['b']);
  assert.deepEqual(search.requests[0].paths, ['F/a', 'F/b']);
  assert.equal(search.requests[0].passages, 0);
});

test('whole: the old index is not asked', async () => {
  const passage = { uuid: 'u', find: 'x', snippet: 'x' };
  const search = searchOver([session('a', 3), session('b', 2), session('c', 1)], { answer: { places: [0, 2], passages: [passage, null] }, state: READ, start: no });
  assert.deepEqual(await search.search('x'), { ids: ['a', 'c'], passages: { a: passage }, coverage: 'whole', shown: 200, words: ['x'] });
});

test('what is read while a search runs is not in its answer: it asks again, or adds the start of each', async () => {
  const list = [session('a', 3), session('b', 2)];
  const state = { ready: false, behind: true, failed: false, done: 0, files: 2 };
  let asked = 0;
  const change = (next, places) => async () => { asked++; Object.assign(state, next); return { places: asked > 1 ? [0, 1] : places, passages: [] }; };
  const over = (query, searchStart) => createConversationSearch({ index: { query, state: () => ({ ...state }) }, sessions: () => [...list], titles: () => [], searchStart });
  const first = await over(change({ ready: true, behind: false }, [0]), no).search('x');
  assert.deepEqual([first.ids, first.coverage, asked], [['a', 'b'], 'whole', 2]);
  Object.assign(state, { behind: true });
  asked = 0;
  const later = await over(change({ behind: false }, [0]), () => ['b']).search('x');
  assert.deepEqual([later.ids, later.coverage, asked], [['a', 'b'], 'whole', 1]);
});

test('while reading, both count, in time order', async () => {
  const search = searchOver([session('a', 3), session('b', 2), session('c', 1)],
    { answer: { places: [2], passages: [null] }, state: { done: 5, files: 9 }, start: () => ['a'] });
  assert.deepEqual(await search.search('x'), { ids: ['a', 'c'], passages: {}, coverage: 'reading', done: 5, files: 9, shown: 200, words: ['x'] });
});

test('what changed while the app was closed is found by the old index until it is read', async () => {
  const search = searchOver([session('a', 3), session('b', 2)], { answer: { places: [1], passages: [null] }, state: { ready: true, behind: true }, start: () => ['a'] });
  const { ids, coverage } = await search.search('x');
  assert.deepEqual([ids, coverage], [['a', 'b'], 'whole']);
});

test('no worker: the old index alone', async () => {
  for (const state of [{ failed: true }, READ, {}]) {
    const { ids, coverage } = await searchOver([session('a', 3), session('b', 2)], { state, start: () => ['b'] }).search('x');
    assert.deepEqual([ids, coverage], [['b'], 'start']);
  }
});

test('the index is asked with paths and titles', async () => {
  const search = searchOver([session('a', 1), session('b', 2, { folder: 'G' })],
    { answer: { places: [], passages: [] }, state: READ, titles: [{ id: 'a', title: 'Red CAFE\u0301' }, { id: 'b', title: 'a red boat' }, { id: 'gone', title: 'red' }] });
  await search.search('caf\u00e9 red x');
  assert.deepEqual(search.requests, [{ words: ['caf\u00e9', 'red', 'x'], paths: ['G/b', 'F/a'], inTitle: [[1], [0, 1], []], passages: 200 }]);
});

test('a search nobody waits for any more ends, and the old index is not asked in its place', async () => {
  const resolvers = [];
  const search = searchOver([session('a', 1)], { answer: () => new Promise((resolve) => resolvers.push(resolve)), state: READ, start: no });
  const cancelled = () => search.signals.map((s) => s.aborted);
  const box = { window: 1, page: '' }, otherWindow = { window: 2, page: '' }, project = { window: 1, page: 'p1' }, otherProject = { window: 1, page: 'p2' };
  const asked = [search.search('one', false, box), search.search('two', false, otherWindow), search.within('three', ['a'], project), search.within('four', ['a'], otherProject)];
  assert.deepEqual(cancelled(), [false, false, false, false]);

  asked.push(search.search('newer', false, box));
  assert.deepEqual(cancelled(), [true, false, false, false, false], 'only the older one of the same box');
  resolvers[0](null);
  assert.deepEqual(await asked[0], { ids: [], shown: 200, words: ['one'], cancelled: true });

  search.leave(1, 'p1');
  assert.deepEqual(cancelled(), [true, false, true, false, false]);
  resolvers[2](null);
  assert.deepEqual(await asked[2], []);

  search.leave(1);
  assert.deepEqual(cancelled(), [true, false, true, true, true], 'the window is gone');
  resolvers[1]({ places: [0], passages: [null] });
  assert.deepEqual((await asked[1]).ids, ['a']);
  search.leave(2);
  assert.equal(cancelled()[1], false, 'it had its answer');
});

test('an empty box and titles only end the older search too', async () => {
  for (const next of [['', false], ['x', true]]) {
    const search = searchOver([], { answer: () => new Promise(() => {}), state: READ });
    search.search('one', false, { window: 1, page: '' });
    await search.search(...next, { window: 1, page: '' });
    assert.deepEqual(search.signals.map((s) => s.aborted), [true]);
  }
});
