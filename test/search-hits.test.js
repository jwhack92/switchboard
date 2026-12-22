'use strict';
// public/search-view.js: which search hits the sidebar lists when they are too many, and what the
// line under the box says then; and that app.js's refreshSidebar goes by it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { pickSearchHits, searchStatusText } = require('../public/search-view');

/** What the line under the box says about a pick out of `found` hits. */
const lineOf = (found, { shown, newestOnly }) => searchStatusText({ found, shown, newestOnly, noun: 'session' });

const session = (id, day, more = {}) => ({ sessionId: id, modified: new Date(Date.UTC(2026, 0, day)).toISOString(), ...more });
const project = (projectPath, ...sessions) => ({ projectPath, sessions });
const never = () => false;

test('search hits: all are listed, and nothing is said to be left out, when they fit', () => {
  const projects = [project('a', session('1', 1), session('2', 2)), project('b', session('3', 3))];
  const hits = pickSearchHits(projects, new Set(['1', '3', 'of a hidden project']), { limit: 2, isRunning: never });
  assert.deepEqual([...hits.ids].sort(), ['1', '3']);
  assert.equal(lineOf(2, hits), '2 sessions found.');
});

test('search hits: past the limit running and starred ones are listed first, then the newest, and the line gives both numbers', () => {
  const projects = [
    project('a', session('old', 1), session('starred', 2, { starred: 1 }), session('running', 3), session('mid', 4)),
    project('b', session('new', 9), session('newer', 10), session('no hit', 11), session('undated', 0, { modified: null })),
  ];
  const match = new Set(['old', 'starred', 'running', 'mid', 'new', 'newer', 'undated']);
  const hits = pickSearchHits(projects, match, { limit: 4, isRunning: (id) => id === 'running' });
  assert.deepEqual([...hits.ids].sort(), ['new', 'newer', 'running', 'starred']);
  assert.equal(lineOf(7, hits), '7 sessions found, 4 are shown: running and pinned ones, then the newest.');
  const newest = pickSearchHits(projects, match, { limit: 2, isRunning: never });
  assert.deepEqual([...newest.ids].sort(), ['newer', 'starred'], 'a pinned one is on top');
  const plain = pickSearchHits(projects, new Set(['old', 'mid', 'new', 'newer']), { limit: 2, isRunning: never });
  assert.deepEqual([...plain.ids].sort(), ['new', 'newer']);
  assert.equal(lineOf(4, plain), '4 sessions found, the 2 newest are shown.');
});

test('search hits: 50,000 of them are picked quickly', () => {
  const sessions = Array.from({ length: 50000 }, (_, i) => session('s' + i, i % 900));
  const hits = pickSearchHits([project('a', ...sessions)], new Set(sessions.map(s => s.sessionId)), { limit: 500, isRunning: never });
  assert.equal(hits.ids.size, 500);
  assert.equal(lineOf(50000, hits), '50,000 sessions found, the 500 newest are shown.');
});

const LIMIT = 200;

/** Runs refreshSidebar on 2,000 hits in one project; answers what it hands to renderProjects, and the line. */
function draw(globals) {
  const out = { lines: 0 };
  const sessions = Array.from({ length: 2000 }, (_, i) => session('s' + i, i));
  const page = load(cut('public/app.js', 'function refreshSidebar(', '// --- The filters this window had before a reload'), {
    file: 'public/app.js',
    globals: {
      pickSearchHits, isSessionRunning: never, SessionChains: require('../test-support/no-session-chains'),
      cachedProjects: [], cachedAllProjects: [project('a', ...sessions), project('named')],
      searchMatchIds: new Set(sessions.map(s => s.sessionId)), searchMatchProjectPaths: new Set(['named']), searchLimit: LIMIT,
      searchShown: { found: 2000, noun: 'session' },
      showArchived: false, sidebarFiltered: () => false,
      renderProjects: (projects) => { out.projects = projects; },
      showSessionsFound: () => { out.lines++; },
      ...globals,
    },
  });
  page.refreshSidebar();
  out.line = page.searchShown && searchStatusText({ ...page.searchShown, filtered: page.sidebarFiltered() });
  return out;
}

test('page: a search with very many hits lists the newest and says so', () => {
  const { projects, line, lines } = draw({});
  assert.equal(projects[0].sessions.length, LIMIT);
  assert.ok(projects[0].sessions.some(s => s.sessionId === 's1999'));
  assert.ok(!projects[0].sessions.some(s => s.sessionId === 's1799'));
  assert.equal(projects[1].projectPath, 'named', 'a project found by its name stays');
  assert.equal(line, '2,000 sessions found, the 200 newest are shown.');
  assert.equal(lines, 1);
});

test('page: with a filter button on, the button decides over every hit; without a search nothing is left out', () => {
  const { projects, line, lines } = draw({ sidebarFiltered: () => true });
  assert.equal(projects[0].sessions.length, 2000);
  assert.equal(line, '2,000 sessions found. Only those that fit the filter are shown.');
  assert.equal(lines, 1);
  const all = draw({ searchMatchIds: null, searchShown: null, showArchived: true });
  assert.equal(all.projects[0].sessions.length, 2000);
  assert.equal(all.line, null);
});

test('page: Pinned, Running and Today are the filters', () => {
  for (const button of [null, 'showStarredOnly', 'showRunningOnly', 'showTodayOnly', 'showScheduledOnly']) {
    const page = load(cut('public/app.js', 'function sidebarFiltered() {', '/** The line for a search over sessions'), {
      file: 'public/app.js', globals: { showStarredOnly: false, showRunningOnly: false, showTodayOnly: false, showScheduledOnly: false, ...(button && { [button]: true }) },
    });
    assert.equal(page.sidebarFiltered(), !!button, String(button));
  }
});
