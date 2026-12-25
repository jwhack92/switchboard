'use strict';
// The cards of the grid (public/grid-view.js): which session one stands for
// after it got a new id, and what may lie over the grid while the user goes
// from one to the next. Runs the shipped text on a small stand-in for the page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');

const { layoutOf } = require('../public/grid-cards');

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
    attrs: {}, setAttribute(name, value) { this.attrs[name] = value; }, addEventListener: (type, fn) => { (on[type] ||= []).push(fn); },
    fire: (type, target, detail) => { const e = { target, detail, stopPropagation() {}, preventDefault() { e.defaultPrevented = true; } }; for (const fn of on[type]) fn(e); return e; },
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
      updateRunningIndicators: () => log.push('marks of all cards'), updateGridCount() {}, offerGrid() {}, showCardAlone: (id) => log.push('alone ' + id), gridRoom: () => ({ width: 1000 }), setGridColumns: ({ width }) => log.push('columns for ' + width), fitAllAndScroll: (entries) => entries.forEach((entry) => log.push('fit ' + entry.session.sessionId)), focusSessionView: (entry) => log.push('keyboard to the terminal of ' + entry.session.sessionId),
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

test('a card whose session got a new id selects that one and shows it alone, not the id it was made with', () => {
  const { page, log, openSessions } = boot();
  page.wrapInGridCard('a');
  const { element: terminal } = openSessions.get('a');
  const card = page.terminalsEl.children.find((el) => el.children.includes(terminal));
  card.dataset.sessionId = 'a-new'; // rekeySessionMaps in app.js
  const [header] = card.children;
  header.fire('mousedown');
  header.children.at(-1).onclick({ stopPropagation() {} });
  assert.deepEqual(log.filter((line) => /^(active|alone)/.test(line)), ['active a-new', 'alone a-new']);
});

test('a click on the header of a card leaves the keyboard in its terminal', () => {
  const { page, log } = boot();
  page.wrapInGridCard('a');
  const [header] = page.terminalsEl.children.find((el) => el.className === 'grid-card').children;
  // Without this the browser gives the keyboard to what was pressed, after the handler, and that is the page.
  assert.equal(header.fire('mousedown').defaultPrevented, true);
  assert.equal(log.at(-1), 'keyboard to the terminal of a');
});

test('a press on a button of a card slides nothing away from under the pointer; one on its name brings the card into view', () => {
  const { page, log } = boot();
  page.wrapInGridCard('a');
  const card = page.terminalsEl.children.find((el) => el.className === 'grid-card');
  let slides = 0;
  card.scrollIntoView = () => { slides += 1; };
  const [header] = card.children;
  header.fire('mousedown', { closest: (selector) => (selector === 'button' ? {} : null) });
  assert.equal(slides, 0, 'let go somewhere else, the button is not clicked');
  assert.ok(log.includes('active a'), 'it is the chosen one all the same');
  header.fire('mousedown', { closest: () => null });
  assert.equal(slides, 1);
});

test('a double click on the header shows the card alone; one that began on an answer, which is gone by the second press, does not', () => {
  const { page, log } = boot();
  page.wrapInGridCard('a');
  const [header] = page.terminalsEl.children.find((el) => el.className === 'grid-card').children;
  const plain = { closest: () => null }, answer = { closest: (selector) => (/button/.test(selector) ? answer : null) };
  const twice = (first, then) => { header.fire('mousedown', first, 1); header.fire('mousedown', then, 2); header.fire('dblclick', then); return log.filter((line) => line === 'alone a').length; };
  assert.equal(twice(answer, plain), 0);
  assert.equal(twice(plain, plain), 1);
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

test('without an open session the grid gives the keyboard to its own button when the one that was pressed is gone, and takes it from nothing else', () => {
  const opened = (at) => {
    const { page, openSessions } = boot();
    openSessions.clear();
    const focused = [];
    const find = { focus: () => focused.push('open a session') };
    Object.assign(page.document, { body: {}, querySelector: (selector) => (selector === '#grid-empty button' ? find : null) });
    page.document.activeElement = at === 'body' ? page.document.body : at;
    page.showGridView();
    return focused;
  };
  assert.deepEqual(opened('body'), ['open a session']);
  assert.deepEqual(opened({ checkVisibility: () => false }), ['open a session']);
  assert.deepEqual(opened({ checkVisibility: () => true }), [], 'a field in the list keeps it');
});

test('a grid that opens is laid out and marked once, and not for each card', () => {
  const { page, log } = boot();
  const cards = () => page.terminalsEl.children.filter((el) => el.className === 'grid-card').length;
  let there = null;
  page.gridRoom = () => { there = cards(); return { width: 1000 }; };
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

test('a press into the terminal of a card moves it only when the pointer has let go, and no second press has begun', async () => {
  const { page, openSessions } = boot();
  page.wrapInGridCard('b');
  const { element: container, terminal } = openSessions.get('b');
  let slides = 0, isDown = true, letGo;
  peek(page, 'gridCards').get('b').scrollIntoView = () => { slides += 1; };
  terminal.textarea = {};
  container.matches = (selector) => selector === ':active' && isDown;
  page.pressOver = () => new Promise((resolve) => { letGo = resolve; });
  const waits = [];
  page.setTimeout = (fn) => waits.push(fn);
  const turn = () => new Promise(setImmediate);
  container.fire('focusin', terminal.textarea);
  assert.equal(slides, 0, 'what is marked would be other lines');
  letGo(); await turn();
  waits.shift()(); await turn(); // pressed again: a double click
  assert.equal(slides, 0);
  letGo(); isDown = false; await turn();
  waits.shift()(); await turn();
  assert.equal(slides, 1);
  page.focusGridCard('a');
  slides = 0;
  container.fire('focusin', terminal.textarea);
  assert.equal(slides, 1, 'with a key it comes at once');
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

const fits = (sizes, cols) => sizes.every((n) => n % cols === 0);
const layout = (width, height, ...sizes) => { const { cols, height: each, headings } = layoutOf({ width, height, sizes, headingsFit: fits }); return [cols, each, headings]; };

test('cards that scroll have as many columns as have room for 60 characters, and so many whole rows as fit', () => {
  // 1104 by 777 px is what a window of 1536 by 864 has left beside the sidebar.
  assert.deepEqual([400, 973, 974, 1104, 1467, 1468].map((width) => layout(width, 600, 40)[0]), [1, 1, 2, 2, 2, 3]);
  assert.deepEqual(layout(1104, 777, 9), [2, 381, false]);
  assert.equal(2 * 381 + 14 <= 777, true, 'two rows, and none is cut');
  assert.deepEqual(layout(914, 612, 9), [1, 450, false], 'with room for one only, the next one is seen to follow');
});

test('few cards fill the window: the columns are those that give them the best size', () => {
  assert.deepEqual(layout(2248, 1212, 1), [1, 1212, false], 'no heading over a single project');
  assert.deepEqual(layout(2248, 1212, 4).slice(0, 2), [2, 599], 'two by two, not four in a row over an empty half');
  assert.deepEqual(layout(1104, 776, 2).slice(0, 2), [2, 776]);
  for (const cards of [2, 3, 4, 6, 9]) {
    const [cols, height] = layout(2248, 1212, cards);
    assert.ok(Math.ceil(cards / cols) * (height + 14) - 14 <= 1212, `${cards} cards are all in view`);
  }
});

test('the headings of the projects are taken off the height', () => {
  const [cols, height, headings] = layout(2248, 1212, 2, 2);
  assert.deepEqual([cols, headings], [2, true]);
  assert.ok(2 * height + 14 + 2 * 69 <= 1212);
});

test('when the columns change the card with the keyboard stays in view, but only if it was', () => {
  const change = (top, { from = 'repeat(3, minmax(0, 1fr))', width = 700 } = {}) => {
    const moves = [], height = 450;
    const card = { getBoundingClientRect: () => ({ top, bottom: top + 450 }), scrollIntoView: (how) => moves.push(how) };
    const terminalsEl = { clientWidth: width, style: { gridTemplateColumns: from, setProperty() {} }, children: [], classList: { toggle() {} }, querySelectorAll: () => ({ length: 7 }), getBoundingClientRect: () => ({ top: 100, bottom: 900 }) };
    const page = load(cut('public/grid-view.js', 'function updateGridColumns() {', '// initGridObservers is called'), {
      file: 'public/grid-view.js',
      globals: { gridViewActive: true, gridCards: new Map([['a', card]]), gridFocusedSessionId: 'a', activeSessionId: null, terminalsEl, GridCards: { layoutOf: () => ({ cols: 1, height, headings: true }) }, getComputedStyle: () => ({ paddingLeft: '14px', paddingRight: '20px', paddingTop: '14px', paddingBottom: '14px' }) },
    });
    page.updateGridColumns();
    const first = moves.length;
    page.updateGridColumns(); // nothing has changed since
    return { moves: moves.length === first ? first : 'again', columns: terminalsEl.style.gridTemplateColumns };
  };
  const one = 'repeat(1, minmax(0, 1fr))';
  assert.deepEqual(change(300), { moves: 1, columns: one });
  assert.deepEqual(change(2000), { moves: 0, columns: one }, 'the user has scrolled away from it');
  assert.deepEqual(change(300, { width: 0 }), { moves: 0, columns: 'repeat(3, minmax(0, 1fr))' }, 'another page is in front');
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
