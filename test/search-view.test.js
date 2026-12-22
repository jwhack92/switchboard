'use strict';
// The search box: what public/search-view.js says about a result, and the block of public/app.js
// that asks, on fakes for the page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { searchStatusText } = require('../public/search-view');

const nextTurn = () => new Promise(setImmediate);

test('searchStatusText: how many were found, and what is not shown', () => {
  const line = (found, more) => searchStatusText({ found, noun: 'session', ...more });
  assert.equal(line(0), 'No session matches.');
  assert.equal(line(1), '1 session found.');
  assert.equal(line(12), '12 sessions found.');
  assert.equal(line(829, { shown: 200 }), '829 sessions found, the 200 newest are shown.');
  assert.equal(line(1829, { shown: 200, filtered: true }), '1,829 sessions found. Only those that fit the filter are shown.');
  assert.equal(line(3, { folders: 1 }), '3 sessions found. 1 folder matches by name.');
  assert.equal(line(0, { folders: 2 }), 'No session matches. 2 folders match by name.');
  assert.equal(searchStatusText({ found: 0, noun: 'plan' }), 'No plan matches.');
});

function element() {
  const classes = new Set(), handlers = {};
  return {
    value: '', hidden: true, textContent: '', handlers,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    addEventListener(type, fn) { handlers[type] = fn; },
    focus() {},
  };
}

/** The block of app.js, with the answers and the timers in the test's hands. */
function searchPage(globals = {}) {
  const els = {}, timers = new Map(), asked = [];
  let nextTimer = 1;
  const page = load(cut('public/app.js', '// --- Search (debounced, per-tab FTS) ---', '// --- Stop session helper ---'), {
    file: 'public/app.js',
    globals: {
      document: { getElementById: (id) => (els[id] ??= element()) },
      searchInput: element(), searchBar: element(),
      setTimeout: (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; },
      clearTimeout: (id) => timers.delete(id),
      window: { api: {
        getSetting: async () => false, setSetting: async () => {},
        search: (...args) => new Promise((resolve, reject) => asked.push({ args, resolve: (ids, more) => resolve({ ids, shown: 200, words: [], ...more }), reject })),
      } },
      console: { error() {} },
      searchStatusText,
      searchMatchIds: null, searchLimit: null, searchShown: null, searchMatchProjectPaths: null,
      showStarredOnly: false, showRunningOnly: false, showTodayOnly: false,
      activeTab: 'sessions', cachedAllProjects: [], cachedPlans: [{ filename: 'p1' }, { filename: 'p2' }],
      shortProjectPath: (p) => p,
      renderPlans: (plans) => { page.plans = plans.map((p) => p.filename); }, renderMemories: (ids) => { page.memories = ids; },
      refreshSidebar: () => { page.draws = (page.draws || 0) + 1; page.showSessionsFound(); },
      ...globals,
    },
  });
  const line = () => (els['search-status'].hidden ? null : els['search-status'].textContent);
  const run = (ms) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  const type = (text) => { page.searchInput.value = text; page.searchInput.handlers.input(); };
  return { page, els, timers, asked, line, run, type, search(text) { type(text); run(200); return asked.at(-1); } };
}

test('a late answer is dropped', async () => {
  const { page, asked, search } = searchPage();
  search('a');
  search('ab');
  asked[1].resolve(['2']);
  await nextTurn();
  asked[0].resolve(['1']);
  await nextTurn();
  assert.deepEqual([...page.searchMatchIds], ['2']);
  assert.deepEqual(asked.map((a) => a.args), [['session', 'a', false], ['session', 'ab', false]]);
});

test('an answer after clearing filters nothing', async () => {
  const { page, search, line } = searchPage();
  const one = search('a');
  page.clearSearch();
  one.resolve(['1']);
  await nextTurn();
  assert.equal(page.searchMatchIds, null);
  assert.equal(line(), null);
});

test('a slow search says that it is searching, until the answer is there', async () => {
  const { search, run, timers, line } = searchPage();
  const one = search('a');
  assert.equal(line(), null);
  run(400);
  assert.equal(line(), 'Searching…');
  one.resolve(['1']);
  await nextTurn();
  assert.equal(line(), '1 session found.');
  search('b').resolve([]);
  await nextTurn();
  assert.equal(timers.size, 0);
  assert.equal(line(), 'No session matches.');
});

test('a failed search keeps the list and says so', async () => {
  const { page, search, line } = searchPage();
  search('a').resolve(['1']);
  await nextTurn();
  assert.equal(line(), '1 session found.');
  search('ab').reject(new Error('no'));
  await nextTurn();
  assert.deepEqual([...page.searchMatchIds], ['1']);
  assert.equal(line(), 'The search failed. Try again.');
  page.refreshSidebar();
  assert.equal(line(), 'The search failed. Try again.');
});

test('the Projects tab and the Sessions tab get every id; the sidebar draws the first 200', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => 's' + i);
  for (const [activeTab, said] of [['projects', null], ['sessions', '250 sessions found.']]) {
    const { page, search, line } = searchPage({ activeTab });
    search('a').resolve(ids);
    await nextTurn();
    assert.equal(page.searchMatchIds.size, 250);
    assert.equal(page.searchLimit, 200);
    assert.equal(line(), said, activeTab); // refreshSidebar, a fake here, says how many it draws: test/search-hits.test.js
  }
});

test('plans and agent files are found by their own type, and counted', async () => {
  const plans = searchPage({ activeTab: 'plans' });
  const asked = plans.search('a');
  assert.equal(asked.args[0], 'plan');
  asked.resolve(['p2']);
  await nextTurn();
  assert.deepEqual([...plans.page.plans], ['p2']);
  assert.equal(plans.line(), '1 plan found.');
  const files = searchPage({ activeTab: 'memory' });
  files.search('a').resolve(['x', 'y']);
  await nextTurn();
  assert.deepEqual([...files.page.memories], ['x', 'y']);
  assert.equal(files.line(), '2 files found.');
});

test('titles only: a folder is found when its name holds every word', async () => {
  const { page, els, search, line } = searchPage({ cachedAllProjects: [{ projectPath: 'red/boat' }, { projectPath: 'red' }] });
  await els['search-titles-toggle'].handlers.click();
  const asked = search('Boat red');
  assert.equal(asked.args[2], true);
  asked.resolve([]);
  await nextTurn();
  assert.deepEqual([...page.searchMatchProjectPaths], ['red/boat']);
  assert.equal(line(), 'No session matches. 1 folder matches by name.');
});

test('page: leaving a tab empties the box, and a list that was filtered is drawn whole', () => {
  const block = cut('public/app.js', '    // Clear search on tab switch', '    // Hide all sidebar content areas');
  for (const ids of [null, new Set(['1'])]) {
    const calls = [];
    load(`{${block}}`, { file: 'public/app.js', globals: { searchMatchIds: ids, forgetSearch: () => calls.push('forget'), refreshSidebar: () => calls.push('draw') } });
    assert.deepEqual(calls, ids ? ['forget', 'draw'] : ['forget']);
  }
});
