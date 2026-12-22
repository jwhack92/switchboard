'use strict';
// conversation-search.js: which sessions a search finds, for the sidebar and for the page of a project.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createConversationSearch } = require('../conversation-search');

const session = (sessionId, day, more = {}) => ({ sessionId, folder: 'F', modified: new Date(Date.UTC(2026, 0, day)).toISOString(), listed: true, ...more });

test('newest first, the whole list, only what the sidebar can show', async () => {
  const all = Array.from({ length: 250 }, (_, i) => session('s' + i, i, i === 100 ? { listed: false } : {}));
  const shuffled = all.map((s) => s.sessionId).sort((a, b) => (a + 'x').localeCompare(b));
  const search = createConversationSearch({ sessions: () => [...all], searchStart: () => shuffled });
  const { ids, shown, words } = await search.search('X');
  assert.deepEqual(ids, all.filter((s) => s.listed).map((s) => s.sessionId).reverse());
  assert.equal(ids.length, 249);
  assert.equal(shown, 200);
  assert.deepEqual(words, ['x']);
  assert.deepEqual((await search.search('x', true)).ids, ids, 'titles only, the same order');
});

test('an empty query asks nobody', async () => {
  const no = () => assert.fail('asked');
  const search = createConversationSearch({ sessions: no, searchStart: no });
  assert.deepEqual((await search.search('  ')).ids, []);
  assert.deepEqual(await search.within('', ['a']), []);
});

test('titles only is asked for as such', async () => {
  const asked = [];
  const search = createConversationSearch({ sessions: () => [session('a', 1)], searchStart: (...args) => { asked.push(args); return []; } });
  await search.search('one two', true);
  assert.deepEqual(asked, [[['one', 'two'], { titleOnly: true }]]);
});

test('within answers only from the ids it was given, also hidden ones', async () => {
  const search = createConversationSearch({
    sessions: () => [session('a', 1), session('b', 2, { listed: false }), session('c', 3)], searchStart: () => ['a', 'b', 'c', 'gone'],
  });
  assert.deepEqual((await search.within('x', ['b', 'a', 'gone'])).sort(), ['a', 'b']);
});
