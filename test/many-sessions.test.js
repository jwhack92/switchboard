'use strict';
// What a window keeps for a user with many sessions: the closed window that can
// be opened again, the session that follows a stopped one, the place in the
// list, and the title of the window.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { createFolds } = require('../public/list-stays');
const { createWindowReturn, CLOSED_MAX } = require('../window-return');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

function closedWindows() {
  const live = new Map(); // the id a session had -> the one it has
  const shown = new Set();
  let ids = 10;
  const made = [];
  const back = createWindowReturn({
    find: (id) => (live.has(id) ? { id: live.get(id), session: { exited: false } } : { id, session: null }),
    isShown: (id) => shown.has(id),
  });
  return { back, live, shown, made, open: () => back.reopen((bounds) => { made.push(bounds); return { id: ++ids }; }) };
}

test('a closed window comes back in its place, with the sessions that still run and that no window shows', () => {
  const h = closedWindows();
  for (const id of ['a', 'b', 'shown']) h.live.set(id, id);
  h.live.set('cleared', 'new id');
  h.shown.add('shown');
  h.back.closed(2, { sessions: ['a', 'b', 'shown', 'ended', 'cleared'], activeSessionId: 'cleared', bounds: { x: 1 } });
  assert.equal(h.back.last(), 3);
  assert.equal(h.open(), true);
  assert.deepEqual(h.made, [{ x: 1 }]);
  assert.deepEqual(h.back.take(11), { sessions: ['a', 'b', 'new id'], activeSessionId: 'new id' });
  assert.equal(h.back.take(11), null, 'once: a reload is another matter');
  assert.equal(h.back.last(), 0);
  assert.equal(h.open(), false);
});

test('the newest closed window comes first, one with nothing left is passed over, and only a few are kept', () => {
  const h = closedWindows();
  for (let i = 0; i < CLOSED_MAX + 2; i++) {
    h.live.set('s' + i, 's' + i);
    h.back.closed(i, { sessions: ['s' + i], activeSessionId: null, bounds: { i } });
  }
  h.back.closed(99, { sessions: [], activeSessionId: null, bounds: {} });
  h.live.delete('s' + (CLOSED_MAX + 1));
  while (h.open());
  assert.deepEqual(h.made.map((b) => b.i), [5, 4, 3, 2]);
});

test('an empty pane gets the session shown before, but not over another page, in the grid, or an ended one', () => {
  const boot = (more = {}) => {
    const shown = [];
    const openSessions = new Map([['a', { closed: false }], ['b', { closed: false }], ['dead', { closed: true }]]);
    const module = { exports: {} };
    const ctx = load(read('session-recent.js'), { file: 'public/session-recent.js', globals: {
      module, openSessions, activeSessionId: null, gridViewActive: false, activeTab: 'sessions', terminalArea: { style: { display: '' } },
      ignoreHeldKey: () => shown.push('keys held'), showSession: (id) => shown.push(id), ...more,
    } });
    const recent = ctx.module.exports;
    for (const id of ['b', 'a', 'dead', 'gone', 'c']) recent.note(id);
    return { recent, shown };
  };
  const h = boot();
  assert.equal(h.recent.fill('c'), true);
  assert.deepEqual(h.shown, ['keys held', 'a']);
  h.recent.rekey('a', 'z');
  assert.equal(h.recent.previous('c', new Map([['z', {}]])), 'z');
  for (const more of [{ gridViewActive: true }, { activeTab: 'projects' }, { activeSessionId: 'a' }, { terminalArea: { style: { display: 'none' } } }]) {
    const other = boot(more);
    assert.equal(other.recent.fill('c'), false);
    assert.deepEqual(other.shown, []);
  }
  // One that was told to stop can take a while to end, and what is typed into it is lost.
  const stopping = boot();
  stopping.recent.leave('a');
  stopping.recent.fill('c');
  assert.deepEqual(stopping.shown, ['keys held', 'b']);
  h.recent.leave('b');
  assert.deepEqual([h.recent.wasLeft('b'), h.recent.wasLeft('b')], [true, false]);
});

test('a session that was stopped and started again is shown again, and one that another window shows is not kept in mind', () => {
  const shown = [];
  const openSessions = new Map([['a', {}], ['b', {}]]);
  const module = { exports: {} };
  const ctx = load(read('session-recent.js'), { file: 'public/session-recent.js', globals: {
    module, openSessions, activeSessionId: null, gridViewActive: false, activeTab: 'sessions', terminalArea: { style: { display: '' } },
    ignoreHeldKey() {}, showSession: (id) => shown.push(id),
  } });
  const recent = ctx.module.exports;
  for (const id of ['b', 'a', 'c']) recent.note(id);
  recent.leave('a'); // its end is not told here: a second answer said that it does not run
  openSessions.set('a', {}); // started again
  recent.fill('c');
  assert.deepEqual(shown, ['a']);
  recent.leave('elsewhere');
  assert.equal(recent.wasLeft('elsewhere'), false);
});

/** A list of 100 rows of 50 px in a box of 500 px. */
function listPage({ store = new Map(), activeTab = 'sessions', typed = '' } = {}) {
  const searched = [];
  const searchInput = { value: typed };
  const list = { scrollTop: 0, clientHeight: 500, firstElementChild: {}, getBoundingClientRect: () => ({ top: 0, bottom: 500 }) };
  const header = { id: 'ph-x', on: false, classList: { contains: () => header.on, toggle: (_n, on) => { header.on = on; } } };
  list.querySelector = (selector) => {
    const n = Number(/"(\d+)"/.exec(selector)[1]);
    const at = () => ({ top: n * 50 - list.scrollTop, bottom: n * 50 + 50 - list.scrollTop });
    return n < 100 ? { getClientRects: () => [at()], getBoundingClientRect: at } : null;
  };
  list.querySelectorAll = (selector) => (selector.includes('.session-item') ? [] : [header]);
  const module = { exports: {} };
  const ListStays = createFolds();
  const heads = () => [{ id: header.id, isFolded: header.on, fold: (on) => { header.on = on; } }];
  const ctx = load(read('list-place.js'), { file: 'public/list-place.js', globals: {
    module, sidebarContent: list, openSessions: new Map(), activeSessionId: '1', ListStays: { folded: () => ListStays.state(heads()), refold: (states) => ListStays.restore(states, heads()) }, CSS: { escape: (s) => s },
    activeTab, searchInput, searchBar: { classList: { add() {} } }, runSearch: () => searched.push(searchInput.value),
    TypedDrafts: { isSecret: (_place, text) => text.startsWith('password') },
    showStarredOnly: false, showRunningOnly: true, showTodayOnly: false, showScheduledOnly: false, showArchived: false,
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
  } });
  return { ctx, list, header, searchInput, searched, store, place: ctx.module.exports };
}

test('the list goes to the row of the session on screen, and stays when it is in view or the same one is shown again', () => {
  const { list, place } = listPage();
  place.follow('3');
  assert.equal(list.scrollTop, 0);
  place.follow('60');
  assert.ok(list.scrollTop > 2550 && list.scrollTop < 3000);
  list.scrollTop = 0;
  place.follow('60');
  assert.equal(list.scrollTop, 0, 'the user scrolled away from it');
  place.follow('500');
  assert.equal(list.scrollTop, 0, 'a session without a row');
});

test('a search that is cleared gives the place back, or goes to what was opened from it', () => {
  const { ctx, list, place } = listPage();
  list.scrollTop = 1200;
  place.searchBegins();
  list.scrollTop = 0;
  place.searchBegins(); // the next letter
  place.searchEnded();
  assert.equal(list.scrollTop, 1200);
  place.searchBegins();
  list.scrollTop = 0;
  ctx.activeSessionId = '80';
  place.searchEnded();
  assert.ok(list.scrollTop > 3500);
  list.scrollTop = 7;
  place.searchEnded();
  assert.equal(list.scrollTop, 7, 'no search was on');
});

test('only what another text found begins at its top', () => {
  const { place } = listPage();
  assert.equal(place.searchBegins('pier'), true);
  assert.equal(place.searchBegins('pier'), false, 'the same search again, when all conversations are read');
  assert.equal(place.searchBegins('pier 2'), true);
  place.searchEnded();
  assert.equal(place.searchBegins('pier 2'), true);
});

test('a reload keeps the filters, the folded folders and the place, once', () => {
  const { list, header, place } = listPage();
  list.scrollTop = 900;
  header.on = true;
  place.save();
  assert.equal(place.filters().showRunningOnly, true);
  list.scrollTop = 0;
  header.on = false;
  place.restore();
  assert.deepEqual([list.scrollTop, header.on], [900, true]);
  assert.deepEqual({ ...place.filters() }, {}, 'a crash later does not bring it back');
});

test('a reload keeps what was searched, in the tab where it was', () => {
  const before = listPage({ typed: 'pier' });
  before.place.keepQuery('projects', 'harbor');
  before.place.save();
  const after = listPage({ store: before.store });
  after.place.restore();
  assert.deepEqual([after.searchInput.value, after.searched, after.place.queryOf('projects')], ['pier', ['pier'], 'harbor']);
  before.place.save();
  const typing = listPage({ store: before.store, typed: 'qu' });
  typing.place.restore();
  assert.deepEqual([typing.searchInput.value, typing.searched], ['qu', []], 'what is typed while the page loads counts');
  const secret = listPage({ typed: 'password: swordfish42' });
  secret.place.save();
  assert.ok(![...secret.store.values()].some((text) => text.includes('swordfish')));
});

test('the search text belongs to its tab', () => {
  const { place } = listPage();
  place.keepQuery('sessions', 'pier');
  place.keepQuery('projects', '  ');
  assert.deepEqual([place.queryOf('sessions'), place.queryOf('projects'), place.queryOf('plans')], ['pier', '', '']);
  place.keepQuery('sessions', '');
  assert.equal(place.queryOf('sessions'), '');
});

test('a window is called by its session, in its title and in the menu that moves sessions', () => {
  const { windowTitleOf, windowLabel } = load(read('window-title.js'), { file: 'public/window-title.js', globals: {
    cleanDisplayName: (name) => name, shortProjectPath: (p) => p.split('/').slice(-2).join('/'),
  } });
  const title = windowTitleOf({ name: 'Mend\n the gate', projectPath: '/home/work/harbor' });
  assert.equal(title, 'Mend the gate (work/harbor) \u2013 Switchboard');
  assert.equal(windowTitleOf(null), 'Switchboard');
  const colored = load(read('window-title.js'), { file: 'public/window-title.js', globals: { cleanDisplayName: (name) => name, shortProjectPath: (p) => p, PinColors: require('../public/pin-colors') } });
  assert.equal(colored.windowTitleOf({ name: 'Mend', starred: 1, color: 'blue' }), '\u{1F535} Mend \u2013 Switchboard', 'a color of its pin comes first');
  assert.equal(windowTitleOf(null, { name: ' Harbor\nworks ' }), 'Harbor works \u2013 Switchboard');
  assert.equal(windowLabel({ id: 3, title: 'Harbor \u2013 Switchboard (2)' }), 'Harbor');
  assert.ok(windowTitleOf({ summary: 'x'.repeat(500) }).length < 80);
  assert.equal(windowLabel({ id: 3, title }), 'Mend the gate (work/harbor)');
  assert.equal(windowLabel({ id: 3, title: `${title} \u2013 source in repo, abc1234` }), 'Mend the gate (work/harbor)', 'with what main adds');
  assert.equal(windowLabel({ id: 3, title: 'Switchboard' }), 'Window 3');
});

test('whatever takes the page of a project off the screen gives the window its title again', () => {
  // The session is made the active one first, while the page is still there: the title was the project's from then on.
  for (const name of ['projects-view.js', 'jsonl-viewer.js']) {
    const at = read(name).split('projectViewer.style.display = \'none\';').slice(1);
    assert.ok(at.length, name);
    for (const rest of at) assert.match(rest.slice(0, 120), /showWindowTitle\?\.\(\)/, `${name}: ${rest.slice(0, 80)}`);
  }
});

test('the line about a closed window counts its sessions', () => {
  const { noteText } = require('../public/closed-window');
  assert.equal(noteText(1), 'Window closed. Its session keeps running.');
  assert.equal(noteText(10), 'Window closed. Its 10 sessions keep running.');
});
