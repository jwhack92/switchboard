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
  assert.deepEqual((await searchOver(all, { titles: all.map((s) => ({ id: s.sessionId, title: 'x' })) }).search('x', true)).ids, ids, 'titles only, the same order');
});

test('limited to some sessions, the others are not looked at, and the text comes for those alone', async () => {
  const passage = { uuid: 'u' };
  const search = searchOver([session('a', 1), session('b', 2), session('c', 3), session('hidden', 4, { listed: false })], {
    state: READ, answer: ({ paths }) => ({ places: paths.map((_, i) => i), passages: paths.map(() => passage) }),
  });
  const { ids, passages } = await search.search('x', false, { only: ['a', 'c', 'hidden', 'gone'] });
  assert.deepEqual([ids, Object.keys(passages).sort(), search.requests[0].paths], [['c', 'a'], ['a', 'c'], ['F/c', 'F/a']]);
  assert.deepEqual((await searchOver([session('a', 1), session('b', 2)], { titles: [{ id: 'a', title: 'x' }, { id: 'b', title: 'x' }] }).search('x', true, { only: ['b'] })).ids, ['b']);
  assert.deepEqual((await search.search('x', false, { only: [] })).ids, [], 'a project without a session');
});

test('an empty query asks nobody', async () => {
  const search = createConversationSearch({ index: { query: no, state: no }, sessions: no, titles: no, searchStart: no });
  assert.deepEqual((await search.search('  ')).ids, []);
  assert.deepEqual(await search.within('', ['a']), []);
});

test('titles only: neither the worker nor the start of the text is asked', async () => {
  const titles = [{ id: 'a', title: 'Two of one kind' }, { id: 'b', title: 'One' }, { id: 'c', title: 'One, two' }];
  const search = searchOver([session('a', 1), session('b', 2), session('c', 3)], { answer: no, start: no, titles });
  const answer = await search.search('two one', true);
  assert.deepEqual([answer.ids, 'coverage' in answer], [['c', 'a'], false]);
  assert.deepEqual((await search.search('one two', true)).ids, ['c', 'a']);
  const wrong = await search.search('knid', true);
  assert.deepEqual([wrong.ids, wrong.instead], [['a'], ['kind']]);
});

test('a day of the week with a typing error is that day, in titles and in whole conversations; one in quotes is a word', async () => {
  const last = new Date(); // some Tuesday before today
  do last.setDate(last.getDate() - 1); while (last.getDay() !== 2);
  const on = { ...session('on', 1), created: last.toISOString(), modified: last.toISOString() };
  const titles = [{ id: 'on', title: 'Oil the hinge' }, { id: 'off', title: 'Oil the lamp' }];
  const inTitles = (request) => ({ places: request.near ? [] : [0, 1].filter((place) => request.inTitle.every((all) => all.includes(place))), passages: [] });
  const search = searchOver([on, session('off', 2)], { answer: inTitles, state: READ, titles });
  for (const titleOnly of [true, false]) {
    const answer = await search.search('oil tuseday', titleOnly);
    assert.deepEqual([answer.ids, answer.instead], [['on'], ['tuesday']]);
    assert.deepEqual((await search.search('"tuesday" hinje', titleOnly)).ids, []);
  }
  const inText = (request) => (request.near ? { places: [], passages: [], instead: request.near } : { places: request.words[0] === 'sunday' ? [0] : [], passages: [] });
  assert.equal((await searchOver([on], { answer: inText, state: READ, titles }).search('sundry oil')).instead, undefined, 'a word that some text has is no error');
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
  assert.deepEqual([later.ids.sort(), later.coverage, asked], [['a', 'b'], 'whole', 1]);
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
  const { points, ...request } = search.requests[0];
  assert.deepEqual(request, { words: ['cafe', 'red', 'x'], paths: ['G/b', 'F/a'], inTitle: [[1], [0, 1], []], passages: 200 });
  assert.ok(points[1] > points[0] && points[0] > 0, 'two of the words in the title before one');
});

// --- By id, and by the number of a pull request ---

const ID = 'a1b2c3d4-0000-4000-8000-000000000001', OTHER = 'a1b2c3ff-0000-4000-8000-000000000002';

test('an id finds its session beside what the words find; a whole one finds that session alone', async () => {
  const list = [session(ID, 1), session(OTHER, 2), session('text', 3)];
  const search = searchOver(list, { answer: { places: [0], passages: [null] }, state: READ, start: () => ['text'] });
  assert.deepEqual((await search.search(' A1B2C3 ')).ids, [OTHER, ID, 'text']);
  const whole = await search.search(ID.toUpperCase());
  assert.deepEqual([whole.ids, whole.shown, whole.words, search.requests.length], [[ID], 200, [], 1]);
  assert.deepEqual(await search.within('a1b2c3d4', [ID, OTHER]), [ID]);
  assert.deepEqual((await search.search('a1b2c3', true)).ids, [OTHER, ID], 'titles only');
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

test('the search for a pull request ends as a whole, and the quick switcher does not end the one of the sidebar', async () => {
  const resolvers = [];
  const search = searchOver([session('a', 1)], { answer: () => new Promise((resolve) => resolvers.push(resolve)), state: READ, start: no });
  const box = { window: 1, page: '' }, switcher = { window: 1, page: 'switcher' };
  const words = search.search('one', false, box), number = search.search('#12', false, switcher);
  assert.deepEqual(search.signals.map((s) => s.aborted), [false, false]);
  search.leave(1, 'switcher');
  assert.deepEqual(search.signals.map((s) => s.aborted), [false, true]);
  resolvers[1](null);
  await new Promise(setImmediate);
  assert.equal((await number).cancelled, true);
  assert.equal(search.requests.length, 2, 'its second way of naming it is not looked for any more');
  resolvers[0]({ places: [0], passages: [null] });
  assert.deepEqual((await words).ids, ['a']);
});

// --- The order, and what is done when nothing has the words ---

test('the title before the text, what the user wrote before what Claude did, and the newest where all is equal', async () => {
  const list = ['far', 'claude', 'own', 'title', 'older title'].map((id, i) => session(id, 9 - i));
  const titles = [{ id: 'title', title: 'Fix login timeout' }, { id: 'older title', title: 'Login timeout again' }];
  // The worker puts them in order, from what the titles are worth: here it only hands on what it would add.
  const answer = ({ points }) => {
    const all = [[0, 3], [1, 10], [2, 30], [3, 0], [4, 0]].map(([place, more]) => [place, points[place] + more]).sort((a, b) => b[1] - a[1]);
    return { places: all.map(([place]) => place), points: all.map(([, worth]) => worth), passages: [] };
  };
  const { ids } = await searchOver(list, { answer, titles, state: READ, start: no }).search('that login timeout');
  assert.deepEqual(ids, ['title', 'older title', 'own', 'claude', 'far']);
});

test('a folder or a day answers a word too, and the session says which', async () => {
  const list = [session('a', 5, { projectPath: '/work/harbor' }), session('b', 9, { projectPath: 'C:\\work\\harbor\\.claude\\worktrees\\tide' }), session('c', 14, { projectPath: '/work/other' })];
  const answer = ({ inTitle, points }) => { const places = list.map((_, i) => i).filter((i) => inTitle.every((p) => p.includes(i))); return { places, passages: places.map(() => null), points: places.map((p) => points[p]) }; };
  const search = searchOver(list, { answer, state: READ, start: no });
  const folder = await search.search('harbor');
  assert.deepEqual([folder.ids, folder.passages.a], [['b', 'a'], { note: 'In folder harbor' }]);
  assert.deepEqual((await search.search('C:\\work\\harbor')).ids, ['b']);
  const day = new Date(list[2].modified);
  const typed = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const one = await search.search(typed);
  assert.deepEqual([one.ids, one.passages.c], [['c'], { note: `Started ${typed}` }]);
});

test('nothing has the words: a typing error is put right, else what has most of them; the page of a project gets neither', async () => {
  const requests = [];
  const over = (reply) => searchOver([session('a', 2), session('b', 1)], { state: READ, start: no, answer: (request) => { requests.push(request); return reply(request) || { places: [], passages: [], points: [] }; } });
  const near = over(({ near, words }) => (near ? { places: [], passages: [], instead: ['login', 'timeout'] } : words.includes('timeout') && { places: [1], passages: [null], points: [1] }));
  const put = await near.search('login timeuot');
  assert.deepEqual([put.ids, put.words, put.instead], [['b'], ['login', 'timeout'], ['timeout']]);
  const some = await over(({ some }) => some && { places: [0], passages: [null], points: [1] }).search('login 4711');
  assert.deepEqual([some.ids, some.some], [['a'], true]);
  const reading = await searchOver([session('a', 1)], { answer: ({ near, some }) => { assert.ok(!near && !some); return { places: [], passages: [], points: [] }; }, state: { ready: false } }).search('login timeuot');
  assert.deepEqual([reading.ids, reading.coverage], [[], 'reading'], 'one that is not read yet can have the words');
  requests.length = 0;
  assert.deepEqual(await over(() => null).within('login timeuot', ['a']), []);
  assert.equal(requests.length, 1);
  assert.deepEqual((await over(() => null).search('login timeuot')).ids, []);
});
