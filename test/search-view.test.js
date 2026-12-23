'use strict';
// The search box: what public/search-view.js says about a result, and the block of public/app.js
// that asks, on fakes for the page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const view = require('../public/search-view');
const { searchStatusText, emptyFilterText, searchMarks, setSearchPassages, buildSearchPassage, bindSearchPassage } = view;

const nextTurn = () => new Promise(setImmediate);

test('searchStatusText: how many were found, and what is not shown', () => {
  const line = (found, more) => searchStatusText({ found, noun: 'session', ...more });
  assert.equal(line(0), 'No session matches.');
  assert.equal(line(1), '1 session found.');
  assert.equal(line(12), '12 sessions found.');
  assert.equal(line(829, { shown: 200 }), '829 sessions found, the 200 best are shown.');
  assert.equal(line(1829, { shown: 200, filtered: true }), '1,829 sessions found. Only those that fit the filter are shown.');
  assert.equal(line(3, { folders: 1 }), '3 sessions found. 1 folder matches by name.');
  assert.equal(line(0, { folders: 2 }), 'No session matches. 2 folders match by name.');
  assert.equal(searchStatusText({ found: 0, noun: 'plan' }), 'No plan matches.');
});

test('the line says what was not searched', () => {
  const line = (more) => searchStatusText({ found: 12, noun: 'session', ...more });
  assert.equal(line({ coverage: 'reading', done: 340, files: 1122 }), '12 sessions found. Still reading: 340 of 1,122 conversations, more may be found.');
  assert.equal(line({ coverage: 'reading', done: 0, files: 0 }), '12 sessions found. Still reading the conversations, more may be found.');
  assert.equal(line({ coverage: 'start' }), '12 sessions found. Only titles and the start of each conversation were searched.');
  assert.equal(line({ coverage: 'whole' }), '12 sessions found.');
  assert.equal(line({ found: 0, coverage: 'reading', files: 2, done: 1 }), 'No session matches. Still reading: 1 of 2 conversations, more may be found.');
});

test('searchMarks: the words, whatever the case, as plain text', () => {
  const pieces = searchMarks('The Context of a+b', ['a+b', 'context']);
  assert.equal(pieces.map((p) => p.text).join(''), 'The Context of a+b');
  assert.deepEqual(pieces.filter((p) => p.hit).map((p) => p.text), ['Context', 'a+b']);
  assert.equal(pieces.length, 4);
  assert.deepEqual(searchMarks('x', []), [{ text: 'x', hit: false }]);
  assert.deepEqual(searchMarks('Le Caf\u00e9 noir', ['cafe']).map((p) => p.text), ['Le ', 'Caf\u00e9', ' noir'], 'the accent of the text stays');
});

test('the line says what was searched for in the place of what was typed', () => {
  const line = (more) => searchStatusText({ found: 2, noun: 'session', ...more });
  assert.equal(line({ instead: ['timeout'] }), 'Nothing has the words as typed. Searched for \u201ctimeout\u201d. 2 sessions found.');
  assert.equal(line({ some: true }), 'No session has all the words. These have the most of them. 2 sessions found.');
  assert.equal(line({ found: 0, some: true }), 'No session matches.');
});

test('a session that its folder or its day answers says so, and there is no message to open', () => withDocument(() => {
  setSearchPassages({ a: { note: 'In folder harbor' } }, ['harbor']);
  const why = buildSearchPassage('a');
  assert.deepEqual([why.tag, why.textContent, why.dataset.of], ['div', 'In folder harbor', 'a']);
}));

/** Runs fn with a document whose elements take text only. */
function withDocument(fn) {
  globalThis.document = { createElement: (tag) => ({
    tag, children: [], dataset: {}, textContent: '', appendChild(el) { this.children.push(el); },
    set innerHTML(_) { throw new Error('markup'); },
  }) };
  try { return fn(); } finally { delete globalThis.document; setSearchPassages(); }
}

test('a passage holds text, never markup, and can be reached with the keyboard', () => withDocument(() => {
  const snippet = '<img src=x onerror=1> needle';
  setSearchPassages({ a: { uuid: 'u', find: 'needle', snippet } }, ['needle']);
  const line = buildSearchPassage('a');
  assert.equal(line.tag, 'button');
  assert.equal(line.children.map((c) => c.textContent).join(''), snippet);
  assert.deepEqual(line.children.filter((c) => c.tag === 'mark').map((c) => c.textContent), ['needle']);
  for (const id of ['b', 'constructor']) assert.equal(buildSearchPassage(id), null);
}));

test('a click on it opens the history there and not the session', () => {
  const passage = { uuid: 'u', find: 'needle', snippet: 'needle' }, session = { sessionId: 'a' }, calls = [];
  setSearchPassages({ a: passage }, ['needle']);
  globalThis.showJsonlViewer = (...args) => calls.push(args);
  try {
    const line = { dataset: { of: 'a' } };
    bindSearchPassage({ querySelectorAll: (s) => (s === '.session-passage:not(.is-note)' ? [line] : []) }, session);
    let stopped = 0;
    line.onclick({ stopPropagation: () => stopped++ });
    assert.equal(stopped, 1);
    assert.deepEqual(calls, [[session, passage]]);
    bindSearchPassage({ querySelectorAll: () => [] }, session);
  } finally { delete globalThis.showJsonlViewer; setSearchPassages(); }
});

test('the sidebar uses both', () => {
  assert.match(cut('public/sidebar.js', 'function buildSessionItem(', 'function startRename('), /SessionChains\.passages\(session\)/);
  assert.match(cut('public/sidebar.js', 'function rebindSidebarEvents('), /bindSearchPassage\(item, session\)/);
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
  const els = {}, timers = new Map(), asked = [], onState = {}, passages = [], notes = {}, also = [];
  let nextTimer = 1;
  const page = load(cut('public/app.js', '// --- Search (debounced, per-tab FTS) ---', '// --- Stop session helper ---'), {
    file: 'public/app.js',
    globals: {
      document: { getElementById: (id) => (els[id] ??= element()) },
      searchInput: element(), searchBar: element(),
      setTimeout: (fn, ms) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; },
      clearTimeout: (id) => timers.delete(id),
      window: { api: {
        onSearchState: (fn) => { onState.fn = fn; }, leaveSearch() {},
        getSetting: async () => false, setSetting: async () => {},
        search: (...args) => new Promise((resolve, reject) => asked.push({ args, resolve: (ids, more) => resolve({ ids, shown: 200, words: [], ...more }), reject })),
      } },
      console: { error() {} },
      searchAlso: (tab, query, titlesOnly) => also.push([tab, query, titlesOnly]), searchAlsoWithList: async () => {}, hideSearchAlso: () => also.push(null),
      searchStatusText, looseText: view.looseText, bestFirst: view.bestFirst, setSearchPassages: (...args) => passages.push(args),
      searchMatchIds: null, searchLimit: null, searchShown: null, searchMatchProjectPaths: null,
      showStarredOnly: false, showRunningOnly: false, showTodayOnly: false, showScheduledOnly: false,
      activeTab: 'sessions', cachedAllProjects: [], cachedPlans: [{ filename: 'p1' }, { filename: 'p2' }],
      shortProjectPath: (p) => p,
      renderPlans: (plans) => { page.plans = plans.map((p) => p.filename); }, renderMemories() {},
      searchMemories: async (query, titlesOnly, isCurrent) => { notes.query = query; Object.assign(notes, { titlesOnly, isCurrent }); },
      refreshSidebar: () => { page.draws = (page.draws || 0) + 1; page.showSessionsFound(); },
      ...globals,
    },
  });
  const line = () => (els['search-status'].hidden ? null : els['search-status'].textContent);
  const run = (ms) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  const type = (text) => { page.searchInput.value = text; page.searchInput.handlers.input(); };
  return { page, els, timers, asked, passages, notes, also, state: (s) => onState.fn(s), line, run, type, search(text) { type(text); run(100); return asked.at(-1); } };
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
  assert.deepEqual(asked.map((a) => a.args), [['session', 'a', false, undefined], ['session', 'ab', false, undefined]]);
});

test('what another text found is shown from its top, and the same search again leaves the place', async () => {
  const sidebarContent = { scrollTop: 700 };
  let last = null;
  const ListPlace = { searchBegins: (text) => { const isOther = text !== last; last = text; return isOther; } };
  // The browser holds on to a row that both lists have.
  const { search } = searchPage({ sidebarContent, ListPlace, refreshSidebar: () => { sidebarContent.scrollTop = 5377; } });
  for (const [text, top] of [['pier', 0], ['pier', 5377], ['pier 2', 0]]) {
    search(text).resolve(['1']);
    await nextTurn();
    assert.equal(sidebarContent.scrollTop, top, text);
  }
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

test('emptying the box of the Projects tab does not end the place that is kept for the search of the Sessions tab', () => {
  const ended = [];
  const { page } = searchPage({ ListPlace: { searchEnded: () => ended.push(page.activeTab) } });
  for (const tab of ['projects', 'sessions']) {
    page.activeTab = tab;
    page.clearSearch();
  }
  assert.deepEqual(ended, ['sessions']);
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

test('a filter button that leaves nothing says so, and only its own line goes again', async () => {
  let rows = 0;
  const { page, search, line } = searchPage({ emptyFilterText, sidebarContent: { querySelector: () => (rows ? {} : null) } });
  page.refreshSidebar();
  assert.equal(line(), null, 'no session at all: the first start has words for that');
  page.showStarredOnly = true;
  page.refreshSidebar();
  assert.equal(line(), 'No pinned sessions.');
  page.showTodayOnly = true;
  page.refreshSidebar();
  assert.equal(line(), 'No pinned sessions today.');
  page.showTodayOnly = page.showStarredOnly = 'not'; page.showScheduledOnly = true;
  page.refreshSidebar();
  assert.equal(line(), 'No sessions from a schedule that are not pinned and not from today.');
  rows = 1;
  page.refreshSidebar();
  assert.equal(line(), null);
  rows = 0;
  page.refreshSidebar();
  search('a').reject(new Error('no'));
  await nextTurn();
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

test('plans are found by their own type, and counted; the notes are asked by their own search', async () => {
  const plans = searchPage({ activeTab: 'plans' });
  const asked = plans.search('a');
  assert.equal(asked.args[0], 'plan');
  asked.resolve(['p2']);
  await nextTurn();
  assert.deepEqual([...plans.page.plans], ['p2']);
  assert.equal(plans.line(), '1 plan found.');
  plans.search('ab').resolve(['p2', 'p1']);
  await nextTurn();
  assert.deepEqual([...plans.page.plans], ['p2', 'p1'], 'the best first');
  const files = searchPage({ activeTab: 'memory' });
  files.search('a');
  assert.deepEqual([files.notes.query, files.notes.titlesOnly, files.notes.isCurrent()], ['a', false, true]);
  files.type('ab');
  assert.equal(files.notes.isCurrent(), false);
  assert.equal(files.asked.length, 0);
  assert.deepEqual(files.also, [['memory', 'a', false]], 'the other kind is asked for beside it');
  files.page.clearSearch();
  assert.equal(files.also.at(-1), null);
});

test('titles only: a folder is found when its name holds every word', async () => {
  const { page, els, search, line } = searchPage({ cachedAllProjects: [{ projectPath: 'red/boat' }, { projectPath: 'red' }] });
  await els['search-titles-toggle'].handlers.click();
  const asked = search('Boat red');
  assert.equal(asked.args[2], true);
  asked.resolve([], { words: ['boat', 'red'] });
  await nextTurn();
  assert.deepEqual([...page.searchMatchProjectPaths], ['red/boat']);
  assert.equal(line(), 'No session matches. 1 folder matches by name.');
});

test('page: leaving a tab empties the box and keeps what was in it for the way back; a list that was filtered is drawn whole then', () => {
  const block = cut('public/app.js', "    // The search belongs to its tab", '    // Hide all sidebar content areas');
  for (const ids of [null, new Set(['1'])]) {
    const calls = [];
    const page = load(`{${block}}`, { file: 'public/app.js', globals: { ListPlace: { keepQuery: (...args) => calls.push(args.join()) }, leftTab: 'sessions', searchInput: { value: 'pier' }, searchMatchIds: ids, listWasSearched: false, forgetSearch: () => calls.push('forget'), refreshSidebar: () => calls.push('draw') } });
    assert.deepEqual([calls, page.listWasSearched], [['sessions,pier', 'forget'], !!ids]);   // drawn now, the terminal would get the focus
  }
});

test('when all is read the search runs again', async () => {
  const { page, asked, search, state, line } = searchPage();
  search('a').resolve(['1'], { coverage: 'reading', done: 1, files: 10 });
  await nextTurn();
  assert.equal(line(), '1 session found. Still reading: 1 of 10 conversations, more may be found.');
  state({ ready: false, failed: false, done: 5, files: 10 });
  assert.equal(line(), '1 session found. Still reading: 5 of 10 conversations, more may be found.');
  assert.equal(asked.length, 1);
  state({ ready: true, failed: false, done: 10, files: 10 });
  assert.equal(asked.length, 2);
  asked[1].resolve(['1', '2'], { coverage: 'whole' });
  await nextTurn();
  assert.equal(line(), '2 sessions found.');
  state({ ready: true, failed: false, done: 11, files: 11 });
  assert.equal(asked.length, 2, 'nothing to wait for any more');
  search('b').resolve(['1'], { coverage: 'reading', done: 1, files: 10 });
  await nextTurn();
  page.clearSearch();
  state({ ready: false, failed: false, done: 5, files: 10 });
  state({ ready: true, failed: false, done: 10, files: 10 });
  assert.deepEqual([asked.length, line()], [3, null]);
});

test('sessions that are written while it runs again do not begin it anew', async () => {
  const { asked, search, state, line } = searchPage();
  search('a').resolve(['1'], { coverage: 'reading', done: 9, files: 10 });
  await nextTurn();
  state({ ready: true, failed: false, done: 10, files: 10 });
  for (const done of [9, 8, 10]) state({ ready: true, failed: false, done, files: 10 });
  assert.equal(asked.length, 2);
  asked[1].resolve(['1'], { coverage: 'reading', done: 1, files: 10 });   // the index was damaged and is made anew
  await nextTurn();
  assert.equal(line(), '1 session found. Still reading: 1 of 10 conversations, more may be found.');
  state({ ready: true, failed: false, done: 10, files: 10 });
  assert.equal(asked.length, 3);
});

test('the Projects tab has no line, and is searched again too', async () => {
  const { asked, search, state, line } = searchPage({ activeTab: 'projects' });
  search('a').resolve(['1'], { coverage: 'reading', done: 1, files: 10 });
  await nextTurn();
  state({ ready: false, failed: false, done: 5, files: 10 });
  assert.deepEqual([asked.length, line()], [1, null]);
  state({ ready: true, failed: false, done: 10, files: 10 });
  assert.equal(asked.length, 2);
});

test('the passages are those of the list that is shown', async () => {
  const { page, search, passages } = searchPage();
  const found = { 1: { uuid: 'u', find: 'a', snippet: 'a' } };
  search('a').resolve(['1'], { passages: found, words: ['a'] });
  await nextTurn();
  assert.deepEqual(passages.at(-1), [found, ['a']]);
  page.clearSearch();
  assert.deepEqual(passages.at(-1), []);
  const projects = searchPage({ activeTab: 'projects' });
  projects.search('a').resolve(['1'], { passages: found, words: ['a'] });
  await nextTurn();
  assert.deepEqual({ ...projects.passages.at(-1)[0] }, {}, 'that tab has no rows of sessions');
});

test('a box that is limited to a folder searches its sessions only: no notes stand beside them', async () => {
  let only = null;
  const { page, asked, also, search } = searchPage();
  page.window.SearchIn = { sessionIds: () => only };
  search('tide');
  assert.deepEqual(also.at(-1), ['sessions', 'tide', false]);
  only = ['s1'];
  search('tide');
  assert.equal(also.at(-1), null);
  assert.deepEqual(asked.at(-1).args, ['session', 'tide', false, ['s1']]);
});
