'use strict';
// The search box of public/app.js: an answer that comes after the search was
// cleared or changed is not applied, and an empty box means the whole list.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const APP = 'public/app.js';
const PAGE = cut(APP, '// --- Search (debounced, per-tab FTS) ---', '// --- Stop session helper ---')
  + cut(APP, '// --- Tab switching ---', '// Plans & viewer helpers') + cut('public/lit-tab.js', '/** The terminals, or the grid');

const settle = () => new Promise(setImmediate);

function element() {
  const listeners = {};
  return {
    value: '', style: {}, dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener: (name, fn) => { listeners[name] = fn; },
    focus() {},
    fire: (name) => listeners[name] && listeners[name](),
  };
}

function boot() {
  const byId = {};
  const get = (id) => (byId[id] ||= element());
  const tabs = ['sessions', 'projects', 'plans', 'stats', 'memory'].map((tab) => Object.assign(element(), { dataset: { tab } }));
  const requests = [];
  const left = [];     // for each time the page said that it waits no more: how many searches there were
  const shown = {};   // what each list was last drawn with; null = everything
  let timer = null;
  const nothing = () => {};
  const globals = {
    document: { getElementById: get, querySelectorAll: () => tabs },
    window: { api: {
      getSetting: async () => null, setSetting: async () => {}, onSearchState() {}, leaveSearch: () => { left.push(requests.length); },
      search: (type, query) => new Promise((resolve, reject) => {
        requests.push({ type, query, answer: (...ids) => resolve({ ids, shown: 200, words: [query], coverage: 'whole' }), fail: () => reject(new Error('no')) });
      }),
    } },
    setTimeout: (fn, ms) => { if (ms !== 100) return 2; timer = fn; return 1; },
    clearTimeout: (id) => { if (id !== 2) timer = null; },
    searchStatusText: () => '', setSearchPassages: nothing, searchLimit: null, searchShown: null, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false, showScheduledOnly: false,
    searchInput: get('search-input'), searchBar: element(),
    searchMatchIds: null, searchMatchProjectPaths: null, activeTab: 'sessions',
    cachedAllProjects: [], cachedPlans: [{ filename: 'p1' }, { filename: 'p2' }],
    refreshSidebar: () => { shown.sessions = context.searchMatchIds && [...context.searchMatchIds]; },
    renderPlans: (plans) => { shown.plans = plans.map((p) => p.filename); },
    loadPlans: () => { shown.plans = ['p1', 'p2']; },
    renderMemories: (ids) => { shown.memory = ids ? [...ids] : null; },
    loadMemories: () => { shown.memory = null; },
    searchMemories: async (query, titlesOnly, isCurrent) => {
      const { ids } = await globals.window.api.search('memory', query);
      if (isCurrent()) shown.memory = ids;
    },
    loadStats: nothing, hideAllViewers: nothing, showNoteGraphButton: nothing, searchAlso: nothing, searchAlsoWithList: nothing, hideSearchAlso: nothing, loadProjects: async () => {},
    gridViewActive: false, activeTaskView: null, SessionRecent: { fill: () => false }, activeSessionId: null, openSessions: new Map(), projectReload: { pending: () => false }, SidebarMotion: { seenAgain: nothing },
  };
  for (const name of ['sidebarContent', 'projectsContent', 'plansContent', 'statsContent', 'memoryContent', 'sessionFilters',
    'placeholder', 'terminalHeader', 'terminalArea', 'gridViewer', 'planViewer', 'memoryViewer', 'settingsViewer', 'statsViewer']) globals[name] = element();
  const context = load(PAGE, { file: APP, globals });
  return {
    context, requests, shown, left,
    /** Types the text and lets the 100 ms pass. */
    type(text, { wait = true } = {}) {
      globals.searchInput.value = text;
      globals.searchInput.fire('input');
      if (wait) { const run = timer; timer = null; run(); }
    },
    clear: () => get('search-clear').fire('click'),
    tab: (name) => tabs.find((t) => t.dataset.tab === name).fire('click'),
  };
}

test('an answer that comes after the box was emptied is not applied', async () => {
  for (const empty of [(h) => h.clear(), (h) => h.type(''), (h) => h.type('', { wait: false })]) {
    const h = boot();
    h.type('abc');
    empty(h);
    h.requests[0].answer('s1');
    await settle();
    assert.equal(h.context.searchMatchIds, null);
    assert.ok(!h.shown.sessions);
  }
});

test('the answer of an older query does not replace a newer one, and neither does its failure', async () => {
  for (const late of [(r) => r.answer('old'), (r) => r.fail()]) {
    const h = boot();
    h.type('a');
    h.type('ab');
    h.requests[1].answer('new');
    await settle();
    assert.deepEqual(h.shown.sessions, ['new']);
    late(h.requests[0]);
    await settle();
    assert.deepEqual(h.shown.sessions, ['new']);
  }
});

test('an answer that comes while more is typed is not applied', async () => {
  const h = boot();
  h.type('a');
  h.type('ab', { wait: false });
  h.requests[0].answer('old');
  await settle();
  assert.equal(h.context.searchMatchIds, null);
});

test('an answer that comes after a tab switch filters neither tab', async () => {
  const h = boot();
  h.type('abc');
  h.tab('plans');
  h.requests[0].answer('s1');
  await settle();
  assert.equal(h.context.searchMatchIds, null);
  h.type('abc');
  h.tab('memory');
  h.tab('plans');
  h.requests[1].answer('p1');
  await settle();
  assert.deepEqual(h.shown.plans, ['p1', 'p2']);
});

test('the notes are asked whether the search still counts', async () => {
  const h = boot();
  h.tab('memory');
  h.type('a');
  h.type('ab');
  h.requests[1].answer('new');
  await settle();
  h.requests[0].answer('old');
  await settle();
  assert.deepEqual(h.shown.memory, ['new']);
  h.type('abc');
  h.clear();
  h.requests[2].answer('late');
  await settle();
  assert.equal(h.shown.memory, null);
});

test('a tab switch empties the box, so the filtered session list is drawn in full again', async () => {
  const h = boot();
  h.type('abc');
  h.requests[0].answer('s1');
  await settle();
  assert.deepEqual(h.shown.sessions, ['s1']);
  h.tab('plans');
  h.tab('sessions');
  assert.equal(h.shown.sessions, null);
});

test('main is told at once when nobody waits for a search any more', () => {
  for (const leave of [(h) => h.type('abcd', { wait: false }), (h) => h.clear(), (h) => h.tab('plans')]) {
    const h = boot();
    h.type('abc');
    leave(h);
    assert.equal(h.left.at(-1), 1);
    assert.equal(h.requests.length, 1);
  }
});

test('the page of a project ends its older search, and names itself, so that another page keeps its own', async () => {
  const said = [], timers = [];
  const { updateProjectSessionSearch } = load(cut('public/projects-view.js', 'function updateProjectSessionSearch(', 'function buildSessionPaneList('), {
    file: 'public/projects-view.js',
    globals: {
      window: { api: { leaveSearch: (id) => said.push(['leave', id]), searchSessionIds: async (query, ids, id) => { said.push([query, ids.join(), id]); return []; } } },
      setTimeout: (fn) => timers.push(fn), clearTimeout() {},
      projectsUi: {}, cachedProjectTreeAll: null, projectSessionsAll: () => [{ sessionId: 's' }],
    },
  });
  const state = { query: 'one', version: 0 };
  updateProjectSessionSearch({ id: 'p1' }, state);
  await timers.pop()();
  updateProjectSessionSearch({ id: 'p1' }, Object.assign(state, { query: '' }));
  assert.deepEqual(said, [['leave', 'p1'], ['one', 's', 'p1'], ['leave', 'p1']]);
  assert.equal(timers.length, 0);
});
