'use strict';
// public/search-hits.js: which search hits the sidebar lists, and what it says
// when that is not all of them; and that app.js's refreshSidebar goes by it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const SearchHits = require('../public/search-hits');

const session = (id, day, more = {}) => ({ sessionId: id, modified: new Date(Date.UTC(2026, 0, day)).toISOString(), ...more });
const project = (projectPath, ...sessions) => ({ projectPath, sessions });
const never = () => false;

test('search hits: all are listed, without a note, when they fit', () => {
  const projects = [project('a', session('1', 1), session('2', 2)), project('b', session('3', 3))];
  const hits = SearchHits.pick(projects, new Set(['1', '3', 'of a hidden project']), { limit: 2, isRunning: never });
  assert.deepEqual([...hits.ids].sort(), ['1', '3']);
  assert.equal(hits.note, '');
});

test('search hits: past the limit running and starred ones are listed first, then the newest, and the note gives both numbers', () => {
  const projects = [
    project('a', session('old', 1), session('starred', 2, { starred: 1 }), session('running', 3), session('mid', 4)),
    project('b', session('new', 9), session('newer', 10), session('no hit', 11), session('undated', 0, { modified: null })),
  ];
  const match = new Set(['old', 'starred', 'running', 'mid', 'new', 'newer', 'undated']);
  const hits = SearchHits.pick(projects, match, { limit: 4, isRunning: (id) => id === 'running' });
  assert.deepEqual([...hits.ids].sort(), ['new', 'newer', 'running', 'starred']);
  assert.match(hits.note, /^7 sessions match, 4 are listed\b/);
});

test('search hits: 50,000 of them are picked quickly', () => {
  const sessions = Array.from({ length: 50000 }, (_, i) => session('s' + i, i % 900));
  const hits = SearchHits.pick([project('a', ...sessions)], new Set(sessions.map(s => s.sessionId)), { limit: 500, isRunning: never });
  assert.equal(hits.ids.size, 500);
  assert.match(hits.note, /^50,000 sessions match/);
});

/** Runs refreshSidebar on 2,000 hits in one project; answers what it hands to renderProjects. */
function draw(globals) {
  let drawn;
  const sessions = Array.from({ length: 2000 }, (_, i) => session('s' + i, i));
  const page = load(cut('public/app.js', 'function refreshSidebar(', '// --- Archive toggle ---'), {
    file: 'public/app.js',
    globals: {
      window: { SearchHits }, SearchHits, isSessionRunning: never,
      cachedProjects: [], cachedAllProjects: [project('a', ...sessions), project('named')],
      searchMatchIds: new Set(sessions.map(s => s.sessionId)), searchMatchProjectPaths: new Set(['named']),
      showArchived: false, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false,
      renderProjects: (projects, resort, note) => { drawn = { projects, note }; },
      ...globals,
    },
  });
  page.refreshSidebar();
  return drawn;
}

test('page: a search with very many hits lists the newest and says so', () => {
  const { projects, note } = draw({});
  assert.equal(projects[0].sessions.length, SearchHits.LIST_LIMIT);
  assert.ok(projects[0].sessions.some(s => s.sessionId === 's1999'));
  assert.equal(projects[1].projectPath, 'named', 'a project found by its name stays');
  assert.match(note, /^2,000 sessions match, 500 are listed\b/);
});

test('page: with a filter button on, the button decides over every hit; without a search nothing is said', () => {
  for (const button of ['showStarredOnly', 'showRunningOnly', 'showTodayOnly']) {
    const { projects, note } = draw({ [button]: true });
    assert.equal(projects[0].sessions.length, 2000, button);
    assert.equal(note, '');
  }
  const all = draw({ searchMatchIds: null, showArchived: true });
  assert.equal(all.projects[0].sessions.length, 2000);
  assert.equal(all.note, '');
});
