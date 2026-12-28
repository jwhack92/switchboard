'use strict';
// What the main area shows after a click on a sidebar tab, a plan or an agent
// file: public/plans-memory-view.js whole, and the tab handler of
// public/app.js. The viewers lie on top of each other, so the one that is
// left open can cover the one that was asked for.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');

const VIEWERS = cut('public/plans-memory-view.js', 'async function openPlan(plan, ', '// --- The list ---');
const MEMORY = cut('public/plans-memory-view.js', 'async function openMemory(file, ');
const TABS = cut('public/app.js', '// --- Tab switching ---', '// The notes & viewer helpers') + cut('public/lit-tab.js', '/** The terminals, or the grid');

/** The page with the history of a session on screen. */
function boot({ tab = 'sessions', search = null } = {}) {
  const calls = [];
  let turn = 0;
  const box = (display) => ({ style: { display }, classList: { toggle() {}, remove() {} }, querySelectorAll: () => [], querySelector: () => null });
  const clicks = {};
  const tabs = ['sessions', 'projects', 'changes', 'memory', 'stats'].map((name) => ({
    dataset: { tab: name }, classList: { toggle() {} }, addEventListener: (_type, fn) => { clicks[name] = fn; },
  }));
  const globals = {
    placeholder: box('none'), terminalArea: box('none'), terminalHeader: box(''), planViewer: box('none'), statsViewer: box('none'),
    memoryViewer: box('none'), settingsViewer: box('none'), jsonlViewer: box('flex'), gridViewer: box('none'),
    sidebarContent: box(''), projectsContent: box('none'), statsContent: box('none'), memoryContent: box('none'),
    sessionFilters: box(''), searchBar: box(''), searchInput: { value: search ? 'foo' : '' }, searchTitlesToggle: { hidden: false },
    searchMatchIds: search, forgetSearch: () => { ctx.searchMatchIds = null; ctx.searchInput.value = ''; }, projectReload: { pending: () => ctx.changedWhileAway }, SidebarMotion: { seenAgain() {} },
    activeTab: tab, gridViewActive: false, activeTaskView: null, SessionRecent: { fill: () => { ctx.askedForLast = true; return ctx.last; } }, activeSessionId: null, openSessions: new Map(),
    currentPlanContent: '', currentPlanFilePath: '', currentPlanFilename: '', currentMemoryFilePath: '',
    document: { querySelectorAll: () => tabs, getElementById: () => box('') },
    CSS: { escape: String },
    needEditor: async () => '',
    takeViewTurn: () => { const mine = ++turn; return () => mine === turn; },
    alertDialog: async (text) => { calls.push(['said', text]); },
    window: { ChangesPage: { showTab: () => calls.push('changes shown'), hideTab: () => calls.push('changes away'), isOpen: () => calls.includes('changes shown') }, api: { readPlan: async () => ({ content: '# Plan', filePath: '/plans/p.md' }), readMemory: async () => 'text' } },
      showPaneAfterProject: () => calls.push('pane back'),
    showNoteGraphButton() {}, showNoteKinds() {}, closeNoteGraph() {}, noteReader: null, SEARCH_SESSIONS: '',
    planPanel: { open: () => calls.push('plan opened') }, memoryPanel: { open: () => calls.push('file opened') },
    loadMemories: () => calls.push('load files'), loadStats: () => calls.push('load stats'),
    loadProjects: async ({ resort = false } = {}) => { calls.push(['load projects', { resort }]); },
    showSessionsFound: () => {}, isViewShown: (el) => el.style.display !== 'none', openedNote: null,
    uncoverPage: (viewer) => { ctx.hideAllViewers(); ctx.placeholder.style.display = ctx.terminalArea.style.display = 'none'; viewer.style.display = 'flex'; },
    refreshSidebar: ({ resort = false } = {}) => calls.push(['repaint', { resort, matches: ctx.searchMatchIds }]),
  };
  const ctx = load([VIEWERS, MEMORY, TABS].join('\n'), { file: 'public/app.js', globals });
  const shown = () => ['terminalArea', 'planViewer', 'statsViewer', 'memoryViewer', 'jsonlViewer'].filter((name) => peek(ctx, name).style.display !== 'none');
  return { ctx, calls, shown, click: (name) => clicks[name]() };
}

test('a plan, an agent file and the Stats page take the place of the message history', async () => {
  const plan = boot({ tab: 'memory' });
  await plan.ctx.openPlan({ filename: 'p.md', title: 'P' });
  assert.deepEqual(plan.shown(), ['planViewer']);

  const file = boot({ tab: 'memory' });
  await file.ctx.openMemory({ filename: 'CLAUDE.md', filePath: '/work/CLAUDE.md' });
  assert.deepEqual(file.shown(), ['memoryViewer']);

  const stats = boot();
  stats.click('stats');
  assert.deepEqual(stats.shown(), ['statsViewer']);
});

test('a plan or an agent file whose editor comes late does not cover what the user went to since', async () => {
  for (const why of ['', 'It is not there.']) {
    for (const open of [(ctx) => ctx.openPlan({ filename: 'p.md', title: 'P' }), (ctx) => ctx.openMemory({ filename: 'CLAUDE.md', filePath: '/work/CLAUDE.md' })]) {
      const page = boot({ tab: 'memory' });
      let arrives;
      page.ctx.needEditor = () => new Promise((resolve) => { arrives = resolve; });
      const opened = open(page.ctx);
      page.ctx.takeViewTurn(); // a session, another tab
      arrives(why);
      await opened;
      assert.deepEqual([page.shown(), page.calls], [['jsonlViewer'], []]);
      assert.equal(peek(page.ctx, 'currentPlanFilename') || peek(page.ctx, 'currentMemoryFilePath'), '', 'nor is it taken for the one that is open');
    }
  }
});

test('the Notes page alone leaves the history on screen until something is opened', () => {
  const page = boot();
  page.click('memory');
  assert.deepEqual(page.shown(), ['jsonlViewer']);
});

test('the Changes tab has its page with it, and no switch for titles, which the other tabs have again', () => {
  const page = boot();
  page.click('changes');
  const { searchTitlesToggle, searchBar } = page.ctx;
  assert.deepEqual([page.calls, searchTitlesToggle.hidden, searchBar.style.display], [['changes shown'], true, '']);
  page.click('memory');
  assert.deepEqual([page.calls.slice(1), searchTitlesToggle.hidden], [['changes away', 'load files', 'pane back'], false]);
});

test('back on the Sessions tab, the list is no longer filtered by a search that is gone', () => {
  // A search also leaves the order of its hits behind, so the list is sorted anew, as on "clear search".
  const whole = ['repaint', { resort: true, matches: null }];
  const page = boot({ search: new Set(['s1']) });
  page.click('memory');
  assert.deepEqual(page.calls, ['load files'], 'not on the way out: a repaint gives the terminal the focus');
  page.click('stats');
  page.click('sessions');
  assert.equal(page.ctx.searchInput.value, '');
  assert.deepEqual(page.calls.slice(2), [whole]);
  page.click('memory');
  page.click('sessions');
  assert.deepEqual(page.calls.slice(2), [whole, 'load files'], 'without a search the list and its order are left alone');

  for (const search of [new Set(['s1']), null]) {
    const changed = boot({ search });
    changed.click('memory');
    changed.ctx.changedWhileAway = true;
    changed.click('sessions');
    assert.deepEqual(changed.calls, ['load files', ['load projects', { resort: search !== null }]], 'a reload repaints by itself');
  }
});

test('back on the Sessions tab without an active session: the last one comes back, but not over a task log', () => {
  for (const [last, task, asked, words] of [[true, null, true, 'none'], [false, null, true, ''], [true, { label: 'build' }, undefined, '']]) {
    const page = boot({ tab: 'memory' });
    Object.assign(page.ctx, { last, activeTaskView: task });
    page.click('sessions');
    assert.equal(page.ctx.askedForLast, asked);
    assert.equal(page.ctx.placeholder.style.display, words);
  }
});

test('a plan that was deleted meanwhile is not opened as an empty one', async () => {
  const { ctx, calls, shown } = boot({ tab: 'memory' });
  ctx.window.api.readPlan = async () => ({ content: '', filePath: '', error: 'This plan is not there any more.' });
  await ctx.openPlan({ filename: 'p.md', title: 'P' });
  assert.deepEqual(calls, [['said', 'This plan is not there any more.']]);
  assert.deepEqual(shown(), ['jsonlViewer'], 'what was on screen stays');
});

test('a click on the lit tab brings back what is covered, and does nothing else', () => {
  const p = boot();
  p.click('sessions');
  assert.deepEqual(p.shown(), ['terminalArea'], 'the message history lay over it');
  assert.deepEqual(p.calls, [], 'the list is not drawn again');
  p.ctx.askedForLast = false;
  p.click('sessions');
  assert.equal(p.ctx.askedForLast, false, 'nothing covers it: nothing happens');

  const stats = boot({ tab: 'stats' });
  stats.click('stats');
  assert.deepEqual([stats.shown(), stats.calls], [['statsViewer'], []]);

  const plans = boot({ tab: 'memory' });
  plans.ctx.openedNote = { kind: 'plan' };
  plans.click('memory');
  assert.deepEqual([plans.shown(), plans.calls], [['planViewer'], []]);
});

test('a tab with a page of its own puts the settings away, and only the notes leave them there', () => {
  for (const [name, left] of [['sessions', 'none'], ['stats', 'none'], ['memory', 'flex']]) {
    const page = boot();
    page.ctx.jsonlViewer.style.display = 'none';
    page.ctx.settingsViewer.style.display = 'flex'; // they cover all projects, beside the list of the sessions
    page.click(name);
    assert.equal(page.ctx.settingsViewer.style.display, left, name);
  }
});

test('the page of a project whose lists come late does not cover what the user went to since', async () => {
  // Another tab, whose click is heard in view-turn.js as well, a session of the list, and nothing.
  for (const goOn of [(page) => { page.ctx.takeViewTurn(); page.click('sessions'); }, (page) => page.ctx.takeViewTurn(), null]) {
    const page = boot();
    let arrive;
    Object.assign(page.ctx, { changedWhileAway: true, showProjectHome: () => page.calls.push('project page') });
    page.ctx.loadProjects = () => new Promise((resolve) => { arrive ??= resolve; });
    page.ctx.showTab('projects'); // the click on the tab opens the overview (projects-overview.js)
    goOn?.(page);
    arrive();
    await new Promise(setImmediate);
    assert.deepEqual(page.calls, goOn ? [] : ['project page']);
  }
});
