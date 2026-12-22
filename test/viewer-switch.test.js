'use strict';
// What the main area shows after a click on a sidebar tab, a plan or an agent
// file: public/plans-memory-view.js whole, and the tab handler of
// public/app.js. The viewers lie on top of each other, so the one that is
// left open can cover the one that was asked for.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');

const VIEWERS = cut('public/plans-memory-view.js', 'async function openPlan(plan) {', '// --- Memory ---');
const MEMORY = cut('public/plans-memory-view.js', 'async function openMemory(file) {');
const TABS = cut('public/app.js', '// --- Tab switching ---', '// Plans & viewer helpers');

/** The page with the history of a session on screen. */
function boot({ tab = 'sessions', search = null, changedWhileAway = false } = {}) {
  const calls = [];
  const box = (display) => ({ style: { display }, classList: { toggle() {}, remove() {} }, querySelectorAll: () => [], querySelector: () => null });
  const clicks = {};
  const tabs = ['projects', 'sessions', 'plans', 'memory', 'stats'].map((name) => ({
    dataset: { tab: name }, classList: { toggle() {} }, addEventListener: (_type, fn) => { clicks[name] = fn; },
  }));
  const globals = {
    placeholder: box('none'), terminalArea: box('none'), terminalHeader: box(''), planViewer: box('none'), statsViewer: box('none'),
    memoryViewer: box('none'), settingsViewer: box('none'), jsonlViewer: box('flex'), gridViewer: box('none'),
    sidebarContent: box(''), projectsContent: box('none'), plansContent: box('none'), statsContent: box('none'), memoryContent: box('none'),
    sessionFilters: box(''), searchBar: box(''), searchInput: { value: search ? 'foo' : '' },
    searchMatchIds: search, searchMatchProjectPaths: null, projectsChangedWhileAway: changedWhileAway,
    activeTab: tab, gridViewActive: false, activeSessionId: null, openSessions: new Map(),
    currentPlanContent: '', currentPlanFilePath: '', currentPlanFilename: '', currentMemoryFilePath: '', currentMemoryContent: '',
    document: { querySelectorAll: () => tabs },
    CSS: { escape: String },
    window: { api: { readPlan: async () => ({ content: '# Plan', filePath: '/plans/p.md' }), readMemory: async () => 'text' } },
    planPanel: { open: () => calls.push('plan opened') }, memoryPanel: { open: () => calls.push('file opened') },
    loadPlans: () => calls.push('load plans'), loadMemories: () => calls.push('load files'), loadStats: () => calls.push('load stats'),
    loadProjects: async () => { calls.push('load projects'); },
    refreshSidebar: () => calls.push(['repaint', ctx.searchMatchIds]),
  };
  const ctx = load([VIEWERS, MEMORY, TABS].join('\n'), { file: 'public/app.js', globals });
  const shown = () => ['terminalArea', 'planViewer', 'statsViewer', 'memoryViewer', 'jsonlViewer'].filter((name) => peek(ctx, name).style.display !== 'none');
  return { ctx, calls, shown, click: (name) => clicks[name]() };
}

test('a plan, an agent file and the Stats page take the place of the message history', async () => {
  const plan = boot({ tab: 'plans' });
  await plan.ctx.openPlan({ filename: 'p.md', title: 'P' });
  assert.deepEqual(plan.shown(), ['planViewer']);

  const file = boot({ tab: 'memory' });
  await file.ctx.openMemory({ filename: 'CLAUDE.md', filePath: '/work/CLAUDE.md' });
  assert.deepEqual(file.shown(), ['memoryViewer']);

  const stats = boot();
  stats.click('stats');
  assert.deepEqual(stats.shown(), ['statsViewer']);
});

test('the Plans and Agent Files tabs alone leave the history on screen until something is opened', () => {
  for (const name of ['plans', 'memory']) {
    const page = boot();
    page.click(name);
    assert.deepEqual(page.shown(), ['jsonlViewer'], name);
  }
});
