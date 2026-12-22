'use strict';
// The cards of the grid (public/grid-view.js): which session one stands for
// after it got a new id, and what may lie over the grid while the user goes
// from one to the next. Runs the shipped text on a small stand-in for the page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const CARDS = cut('public/grid-view.js', 'let gridCards = new Map();', 'function updateGridColumns() {');

function element() {
  const on = {};
  const classes = new Set();
  return {
    style: {}, dataset: {}, children: [],
    classList: { add: (...names) => names.forEach((n) => classes.add(n)), remove: (...names) => names.forEach((n) => classes.delete(n)), contains: (n) => classes.has(n) },
    appendChild(child) { this.children.push(child); },
    insertBefore(child) { this.children.push(child); },
    addEventListener: (type, fn) => { on[type] = fn; },
    fire: (type) => on[type]({ stopPropagation() {} }),
    querySelectorAll: () => [], scrollIntoView() {}, remove() {},
  };
}

function boot({ tab = 'sessions' } = {}) {
  const log = [];
  const open = (id) => [id, { closed: false, session: { sessionId: id, projectPath: '/p' }, element: element(), terminal: { focus() {} } }];
  const openSessions = new Map([open('a'), open('b')]);
  const page = load(CARDS, {
    file: 'public/grid-view.js',
    globals: {
      gridViewActive: true, activeSessionId: null, activeTab: tab, sortedOrder: [], cachedProjects: [], openSessions,
      sessionMap: new Map(), activePtyIds: new Set(['a', 'b']),
      cleanDisplayName: String, shortProjectPath: String, formatDate: String,
      terminalsEl: element(), placeholder: element(), terminalHeader: element(), gridViewer: element(),
      ...Object.fromEntries(['planViewer', 'statsViewer', 'memoryViewer', 'settingsViewer', 'jsonlViewer', 'terminalArea'].map((name) => [name, element()])),
      sidebarContent: { querySelectorAll: () => [...openSessions.keys()].map((sessionId) => ({ dataset: { sessionId } })) },
      document: { createElement: element, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
      sessionStorage: { setItem() {} }, requestAnimationFrame: (fn) => fn(),
      hideAllViewers: () => log.push('viewers away'), hideProjectChrome: () => log.push('project page away'),
      setActiveSession: (id) => log.push('active ' + id), clearNotifications: (id) => log.push('marks away ' + id),
      confirmAndStopSession: (id) => log.push('stop ' + id),
      updateRunningIndicators() {}, updateGridCount() {}, fitAndScroll() {},
    },
  });
  return { page, log, openSessions };
}

test('a card whose session got a new id selects and stops that one, not the id it was made with', () => {
  const { page, log, openSessions } = boot();
  page.wrapInGridCard('a');
  const { element: terminal } = openSessions.get('a');
  const card = page.terminalsEl.children.find((el) => el.children.includes(terminal));
  card.dataset.sessionId = 'a-new'; // rekeySessionMaps in app.js
  const [header, , footer] = card.children;
  header.fire('mousedown');
  footer.fire('mousedown');
  header.children.at(-1).onclick({ stopPropagation() {} });
  assert.deepEqual(log.filter((line) => /^(active|stop)/.test(line)), ['active a-new', 'active a-new', 'stop a-new']);
});

test('going to a card puts away what lies over the grid before the marks of its session go', () => {
  const { page, log } = boot();
  page.focusGridCard('a');
  assert.ok(log.indexOf('viewers away') !== -1 && log.indexOf('viewers away') < log.indexOf('marks away a'), log.join());
  assert.ok(!log.includes('project page away'), 'the other tabs have none');
});

test('the grid that opens on the Projects tab takes the page of the project away, also without a session', () => {
  const { page, log, openSessions } = boot({ tab: 'projects' });
  openSessions.clear();
  page.showGridView();
  assert.deepEqual(log, ['viewers away', 'project page away']);
});
