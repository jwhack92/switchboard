'use strict';
// The cards of the grid (public/grid-view.js): which session one stands for
// after it got a new id, and what may lie over the grid while the user goes
// from one to the next. Runs the shipped text on a small stand-in for the page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');

const CARDS = cut('public/grid-view.js', 'let gridCards = new Map();', 'function updateGridColumns() {')
  + '\nfunction gridCardIds() { return gridCards.keys(); }\n';

function element() {
  const on = {};
  const classes = new Set();
  return {
    style: {}, dataset: {}, children: [],
    classList: { add: (...names) => names.forEach((n) => classes.add(n)), remove: (...names) => names.forEach((n) => classes.delete(n)), contains: (n) => classes.has(n) },
    appendChild(child) { this.children.push(child); },
    insertBefore(child) { this.children.push(child); },
    attrs: {}, setAttribute(name, value) { this.attrs[name] = value; }, addEventListener: (type, fn) => { on[type] = fn; },
    fire: (type, target) => { const e = { target, stopPropagation() {}, preventDefault() { e.defaultPrevented = true; } }; on[type](e); return e; },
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
      window: {}, PICONS: { dots: () => '' }, openSessionMenu: (session) => log.push('menu ' + session.sessionId), gridViewActive: true, matchMedia: () => ({ matches: false }), activeSessionId: null, activeTab: tab, sortedOrder: [], cachedProjects: [], openSessions,
      sessionMap: new Map(), activePtyIds: new Set(['a', 'b']),
      SessionChains: require('../test-support/no-session-chains'), shortProjectPath: String, formatDate: String,
      terminalsEl: element(), placeholder: element(), terminalHeader: element(), gridViewer: element(),
      ...Object.fromEntries(['planViewer', 'statsViewer', 'memoryViewer', 'settingsViewer', 'jsonlViewer', 'terminalArea'].map((name) => [name, element()])),
      sidebarContent: { querySelectorAll: () => [...openSessions.keys()].map((sessionId) => ({ dataset: { sessionId } })) },
      document: { createElement: element, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
      sessionStorage: { setItem() {} }, requestAnimationFrame: (fn) => fn(),
      hideAllViewers: () => log.push('viewers away'), hideProjectChrome: () => log.push('project page away'),
      setActiveSession: (id) => log.push('active ' + id), clearNotifications: (id) => log.push('marks away ' + id),
      confirmAndStopSession: (id) => log.push('stop ' + id),
      updateRunningIndicators: () => log.push('marks of all cards'), updateGridCount() {}, gridWidth: () => 1000, setGridColumns: (width) => log.push('columns for ' + width), fitAllAndScroll: (entries) => entries.forEach((entry) => log.push('fit ' + entry.session.sessionId)), focusSessionView: (entry) => log.push('keyboard to the terminal of ' + entry.session.sessionId),
      takeViewTurn: () => () => true,
    },
  });
  return { page, log, openSessions };
}

test('back in the grid, the row of the active session is marked again', () => {
  const { page, log } = boot();
  const row = element();
  page.activeSessionId = 'a';
  page.document.querySelector = (selector) => (selector === '.session-item[data-session-id="a"]' ? row : null);
  page.markGridCardAgain();
  assert.ok(row.classList.contains('active'));
  assert.deepEqual(log, [], 'and the keyboard stays where it is');
});

test('a card says which session it is: it can have the keyboard itself, and its terminal is in it', () => {
  const { page, openSessions } = boot();
  Object.assign(openSessions.get('a').session, { name: 'Paint the gate' });
  page.wrapInGridCard('a');
  const { attrs } = peek(page, 'gridCards').get('a');
  assert.deepEqual([attrs.role, attrs['aria-label']], ['group', 'Paint the gate']);
});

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

test('a click on the header or the footer of a card leaves the keyboard in its terminal', () => {
  const { page, log } = boot();
  page.wrapInGridCard('a');
  const card = page.terminalsEl.children.find((el) => el.children.length === 3);
  const [header, , footer] = card.children;
  for (const bar of [header, footer]) {
    // Without this the browser gives the keyboard to what was pressed, after the handler, and that is the page.
    assert.equal(bar.fire('mousedown').defaultPrevented, true);
    assert.equal(log.at(-1), 'keyboard to the terminal of a');
  }
});

test('a card is up to date when it is made: what waited for the slow timer is written, half a synchronized update is not', () => {
  const { page } = boot();
  const written = [];
  page.terminalWriteBuffers = new Map([['a', { syncDepth: 0 }], ['b', { syncDepth: 1 }]]);
  page.flushTerminalBuffer = (id) => written.push(id);
  page.wrapInGridCard('a');
  page.wrapInGridCard('b');
  assert.deepEqual(written, ['a']);
});

test('the grid shows every open session, also one that a search or a filter leaves out of the list', () => {
  const { page, openSessions } = boot();
  page.sidebarContent.querySelectorAll = () => [{ dataset: { sessionId: 'b' } }];
  openSessions.set('ended', { ...openSessions.get('a'), closed: true });
  page.showGridView();
  assert.deepEqual([...page.gridCardIds()], ['b', 'a']);
});

test('a grid that opens is laid out and marked once, and not for each card', () => {
  const { page, log } = boot();
  const cards = () => page.terminalsEl.children.filter((el) => el.children.length === 3).length;
  let there = null;
  page.gridWidth = () => { there = cards(); return 1000; };
  page.showGridView();
  assert.equal(there, 0, 'the width is asked before the cards are in, or all their terminals are laid out for it');
  assert.equal(cards(), 2);
  assert.deepEqual(log.filter((line) => /^(marks of all cards|columns)/.test(line)), ['marks of all cards', 'columns for 1000']);
  page.wrapInGridCard('a');
  assert.equal(log.filter((line) => line === 'marks of all cards').length, 2, 'one that comes later is marked by itself');
});

test('a click in the find field of another card selects the card and leaves the keyboard in the field', () => {
  const { page, log, openSessions } = boot();
  page.wrapInGridCard('a');
  const { element: container, terminal } = openSessions.get('a');
  container.fire('focusin', { tagName: 'INPUT' });
  assert.ok(log.includes('active a'), log.join());
  assert.ok(!log.includes('keyboard to the terminal of a'), 'what is typed next is looked for, not sent to the session');
  page.focusGridCard('b');
  terminal.textarea = { tagName: 'TEXTAREA' };
  container.fire('focusin', terminal.textarea);
  assert.equal(log.filter((line) => line === 'active a').length, 2);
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
  assert.deepEqual(log.filter((line) => / away$/.test(line)), ['viewers away', 'project page away']);
});

test('the columns of the overview: as many as have room for a card, never more than there are cards', () => {
  const columns = (width, cards) => {
    const terminalsEl = { clientWidth: width, style: {}, children: [], classList: { toggle() {} }, querySelectorAll: () => ({ length: cards }) };
    load(cut('public/grid-view.js', 'function updateGridColumns() {', '// initGridObservers is called'), {
      file: 'public/grid-view.js',
      globals: { gridViewActive: true, gridCards: new Map(), gridFocusedSessionId: null, activeSessionId: null, terminalsEl, getComputedStyle: () => ({ paddingLeft: '14px', paddingRight: '20px' }) },
    }).updateGridColumns();
    return Number(/repeat\((\d+),/.exec(terminalsEl.style.gridTemplateColumns)[1]);
  };
  // 1043 px is what a 1400 px window has left at 125 % beside the sidebar.
  assert.deepEqual([400, 1007, 1008, 1043, 1501, 1502].map((width) => columns(width, 7)), [1, 1, 2, 2, 2, 3]);
  assert.deepEqual([0, 1, 2].map((cards) => columns(2600, cards)), [1, 1, 2]);
});

test('when the columns change the card with the keyboard stays in view, but only if it was', () => {
  const change = (top, { from = 'repeat(3, 1fr)', width = 700 } = {}) => {
    const moves = [];
    const card = { getBoundingClientRect: () => ({ top, bottom: top + 450 }), scrollIntoView: (how) => moves.push(how) };
    const terminalsEl = { clientWidth: width, style: { gridTemplateColumns: from }, children: [], classList: { toggle() {} }, querySelectorAll: () => ({ length: 7 }), getBoundingClientRect: () => ({ top: 100, bottom: 900 }) };
    load(cut('public/grid-view.js', 'function updateGridColumns() {', '// initGridObservers is called'), {
      file: 'public/grid-view.js',
      globals: { gridViewActive: true, gridCards: new Map([['a', card]]), gridFocusedSessionId: 'a', activeSessionId: null, terminalsEl, getComputedStyle: () => ({ paddingLeft: '14px', paddingRight: '20px' }) },
    }).updateGridColumns();
    return { moves: moves.length, columns: terminalsEl.style.gridTemplateColumns };
  };
  assert.deepEqual(change(300), { moves: 1, columns: 'repeat(1, 1fr)' });
  assert.deepEqual(change(300, { from: 'repeat(1, 1fr)' }), { moves: 0, columns: 'repeat(1, 1fr)' });
  assert.deepEqual(change(2000), { moves: 0, columns: 'repeat(1, 1fr)' }, 'the user has scrolled away from it');
  assert.deepEqual(change(300, { width: 0 }), { moves: 0, columns: 'repeat(3, 1fr)' }, 'another page is in front');
});

test('the headings of the projects are shown unless they cost a row of cards', () => {
  const { headingsFit } = load(cut('public/grid-view.js', 'function headingsFit(', '// initGridObservers is called'), { file: 'public/grid-view.js' });
  assert.equal(headingsFit([1, 1, 1], 2), false, 'one card in each row, and an empty column');
  assert.equal(headingsFit([1, 1, 1], 1), true);
  assert.equal(headingsFit([4, 2], 2), true);
  assert.equal(headingsFit([3, 3], 2), false);
  assert.equal(headingsFit([], 3), true);
});

test('the grid opens at the card with the keyboard, without a slide and before the terminals are fitted', () => {
  const { page, log } = boot();
  page.activeSessionId = 'b';
  page.document.createElement = () => {
    const el = element();
    el.scrollIntoView = ({ behavior }) => log.push(`${behavior} to ${el.dataset.sessionId}`);
    return el;
  };
  page.showGridView();
  assert.deepEqual(log.filter((entry) => /^(fit|instant|smooth)/.test(entry)), ['instant to b', 'fit a', 'fit b', 'smooth to b']);
});

test('a card gets the name of its session when the list is read again', () => {
  const { page } = boot();
  page.sessionMap.set('a', { sessionId: 'a', projectPath: '/p', summary: 'Terminal' }); // back after a restart
  page.wrapInGridCard('a');
  page.wrapInGridCard('b');
  const names = new Map(page.terminalsEl.children.filter((el) => el.className === 'grid-card').map((card) => {
    const [name, menu] = ['grid-card-name', 'grid-card-menu-btn'].map((cls) => card.children[0].children.find((el) => el.className === cls));
    menu.setAttribute = (_attribute, value) => { menu.label = value; };
    card.querySelector = (selector) => ({ '.grid-card-name': name, '.grid-card-menu-btn': menu }[selector] || null);
    return [card.dataset.sessionId, { name, menu }];
  }));
  assert.equal(names.get('a').name.textContent, 'Terminal');
  names.get('b').name.textContent = 'Ropes';
  page.sessionMap.set('a', { sessionId: 'a', projectPath: '/p', summary: 'Terminal', name: 'Tide log' });
  page.nameGridCards();
  assert.deepEqual([names.get('a').name.textContent, names.get('a').menu.label], ['Tide log', 'Menu of Tide log']);
  assert.deepEqual([names.get('b').name.textContent, names.get('b').menu.label], ['Ropes', undefined], 'one that is in no list keeps what it says');
});

test('a card is called what the row in the list is called: after the whole work, for a screen reader too', () => {
  const { page } = boot();
  const session = { sessionId: 'a', projectPath: '/p', name: 'Lamp 10' };
  page.sessionMap.set('a', session);
  page.SessionChains = { nameOf: () => 'Lamp' };
  page.wrapInGridCard('a');
  const card = page.terminalsEl.children.find((el) => el.className === 'grid-card');
  const name = card.children[0].children.find((el) => el.className === 'grid-card-name');
  const menu = card.children[0].children.find((el) => el.className === 'grid-card-menu-btn');
  assert.deepEqual([name.textContent, card.attrs['aria-label'], menu.attrs['aria-label']], ['Lamp', 'Lamp', 'Menu of Lamp']);
  card.querySelector = (selector) => ({ '.grid-card-name': name, '.grid-card-menu-btn': menu }[selector] || null);
  page.SessionChains = { nameOf: () => 'Ship' };
  page.nameGridCards();
  assert.deepEqual([name.textContent, card.attrs['aria-label'], menu.attrs['aria-label']], ['Ship', 'Ship', 'Menu of Ship']);
});

test('the cards are named again whenever the list is drawn: a row is called after the work or not by what stands behind it', () => {
  const order = [];
  load(cut('public/app.js', 'function refreshSidebar(', '// --- The filters this window had before a reload'), {
    file: 'public/app.js',
    globals: {
      searchMatchIds: null, showArchived: false, cachedProjects: [], cachedAllProjects: [], window: {},
      SessionChains: { fold: () => { order.push('fold'); return { projects: [] }; } },
      renderProjects: () => order.push('rows'), nameGridCards: () => order.push('cards'), showSessionsFound() {},
    },
  }).refreshSidebar();
  assert.deepEqual(order, ['fold', 'rows', 'cards']);
});

test('the grid opens with the marks of all cards brought up to date once, after the last of them', () => {
  const { page, log } = boot();
  page.showGridView();
  assert.deepEqual([...page.gridCardIds()], ['a', 'b']);
  assert.equal(log.filter((entry) => entry === 'marks of all cards').length, 1);
  page.unwrapGridCards();
  page.wrapInGridCard('a');
  assert.equal(log.filter((entry) => entry === 'marks of all cards').length, 2, 'one card by itself does it for itself');
});
