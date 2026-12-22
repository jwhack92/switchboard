'use strict';
// conversation-search.js: which sessions a search finds, for the sidebar and for the page of a project.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversationSearch } = require('../conversation-search');

const session = (sessionId, day, more = {}) => ({ sessionId, folder: 'F', modified: new Date(Date.UTC(2026, 0, day)).toISOString(), listed: true, ...more });
const no = () => assert.fail('asked');

/** A search over `list`. index: what search-store.js answers, null when there is no worker. */
function searchOver(list, { answer = null, state = {}, start = () => [], titles = [] } = {}) {
  const requests = [];
  return Object.assign(createConversationSearch({
    index: {
      query: async (request) => { requests.push(request); return typeof answer === 'function' ? answer(request) : answer; },
      state: () => ({ ready: false, behind: true, failed: false, done: 0, files: 0, ...state }),
    },
    sessions: () => [...list], titles: () => titles, searchStart: start,
  }), { requests });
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

test('limited to some sessions, the others are not looked at, and the text comes for those alone', async () => {
  const passage = { uuid: 'u' };
  const search = searchOver([session('a', 1), session('b', 2), session('c', 3), session('hidden', 4, { listed: false })], {
    state: READ, answer: ({ paths }) => ({ places: paths.map((_, i) => i), passages: paths.map(() => passage) }),
  });
  const { ids, passages } = await search.search('x', false, ['a', 'c', 'hidden', 'gone']);
  assert.deepEqual([ids, Object.keys(passages).sort(), search.requests[0].paths], [['c', 'a'], ['a', 'c'], ['F/c', 'F/a']]);
  assert.deepEqual((await searchOver([session('a', 1), session('b', 2)], { start: () => ['a', 'b'] }).search('x', true, ['b'])).ids, ['b']);
  assert.deepEqual((await search.search('x', false, [])).ids, [], 'a project without a session');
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

// --- By id, and by the number of a pull request ---

const ID = 'a1b2c3d4-0000-4000-8000-000000000001', OTHER = 'a1b2c3ff-0000-4000-8000-000000000002';

test('an id finds its session beside what the words find; a whole one finds that session alone', async () => {
  const list = [session(ID, 1), session(OTHER, 2), session('text', 3)];
  const search = searchOver(list, { answer: { places: [0], passages: [null] }, state: READ, start: () => ['text'] });
  assert.deepEqual((await search.search(' A1B2C3 ')).ids, ['text', OTHER, ID]);
  const whole = await search.search(ID.toUpperCase());
  assert.deepEqual([whole.ids, whole.shown, whole.words, search.requests.length], [[ID], 200, [], 1]);
  assert.deepEqual(await search.within('a1b2c3d4', [ID, OTHER]), [ID]);
  assert.deepEqual((await search.search('a1b2c3', true)).ids, ['text', OTHER, ID], 'titles only');
  const hidden = searchOver([session(ID, 1, { listed: false })], { answer: { places: [], passages: [] }, state: READ, start: no });
  assert.deepEqual((await hidden.search(ID)).ids, []);
});

test('a pull request: either way of naming it, an address before its number', async () => {
  const list = [session('a', 1), session('b', 2), session('c', 3)];
  const holds = (texts) => ({ words: [word], numbered }) => { assert.equal(numbered, true); const places = texts[word] || []; return { places, passages: places.map(() => null) }; };
  const short = searchOver(list, { answer: holds({ '#12': [2], '/pull/12': [0] }), state: READ, start: no, titles: [{ id: 'b', title: 'See #123' }] });
  const answer = await short.search('#12');
  assert.deepEqual([answer.ids, answer.words, answer.coverage], [['c', 'a'], ['#12', '/pull/12'], 'whole']);
  const asked = short.requests[0].inTitle;
  assert.deepEqual(asked, [[]], '#123 in a title is another one');
  const url = 'https://github.com/o/r/pull/12';
  assert.deepEqual((await searchOver(list, { answer: holds({ '/o/r/pull/12': [1], '#12': [2] }), state: READ, start: no }).search(url)).ids, ['b']);
  assert.deepEqual((await searchOver(list, { answer: holds({ '#12': [0] }), state: READ, start: no }).search(url)).ids, ['c'], 'no transcript has the address');
  assert.deepEqual((await searchOver(list, { titles: [{ id: 'a', title: 'Fix #12' }, { id: 'b', title: '#120' }], start: no }).search('#12', true)).ids, ['a']);
});
