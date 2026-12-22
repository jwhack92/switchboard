'use strict';
// The session list makes no rows for what is folded away (public/folded-rows.js),
// and makes them when it is opened or a session in there needs one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { nestWorktrees, worktreeName } = require('../public/worktree-groups');
const { cut, load } = require('../test-support/source-cut');

const DAY = 86400000;
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'folded-rows.js'), 'utf8');
const RENDER = cut('public/sidebar.js', 'function renderProjects(projects, resort) {', '/**\n * What the two "archive all" buttons ask.');

class El {
  constructor() { this.classes = new Set(); this.children = []; this.style = {}; this.dataset = {}; }
  set className(names) { this.classes = new Set(names.split(' ')); }
  get classList() { return { add: (c) => this.classes.add(c), contains: (c) => this.classes.has(c) }; }
  appendChild(el) { this.children.push(el); return el; }
  setAttribute() {}
  querySelector() { return null; }
  find(id) { return this.id === id ? this : this.children.reduce((found, c) => found || c.find(id), null); }
  get rows() { return [...(this.row ? [this.row] : []), ...this.children.flatMap((c) => c.rows)]; }
  get text() { return [...(this.textContent ? [this.textContent] : []), ...this.children.flatMap((c) => c.text)]; }
}

/** The list of a window: draw() is one redraw, and what it drew is on screen for the next. */
function listOf(projects, globals = {}) {
  let page = new El();
  const state = {
    openSessions: new Map(), activeSessionId: null, isSessionRunning: () => false,
    refreshSidebar: ({ views }) => { assert.equal(views, false); state.redraws += 1; state.draw(); }, redraws: 0, ...globals,
  };
  state.sidebarContent = { querySelectorAll: () => state.unfilled || [] };
  const folded = load(SOURCE, { file: 'public/folded-rows.js', globals: { ...state, module: { exports: {} } } });
  state.FoldedRows = folded.module.exports;
  const ctx = load(RENDER, { file: 'public/sidebar.js', globals: {
    document: { createElement: () => new El(), activeElement: null, getElementById: (id) => page.find(id) },
    sortedOrder: [], searchMatchIds: null, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false,
    visibleSessionCount: 2, sessionMaxAgeDays: 3, activePtyIds: new Set(),
    ICONS: { schedule: () => '', gear: () => '', archive: () => '' }, escapeHtml: (s) => s, shortProjectPath: (p) => p, folderId: (p) => p,
    buildSessionItem: (s) => Object.assign(new El(), { id: 'si-' + s.sessionId, row: s.sessionId }),
    buildSlugGroup: (slug, sessions) => Object.assign(new El(), { id: 'slug-' + slug, children: sessions.map((s) => Object.assign(new El(), { row: s.sessionId })) }),
    stampHtml() {}, slugId: (slug) => 'slug-' + slug, nestWorktrees, worktreeName, rebindSidebarEvents() {},
    morphdom: (_from, to) => { page = to; }, ...state,
  } });
  state.draw = () => ctx.renderProjects(projects, false);
  state.draw();
  return { state, ctx, folded, rows: state.FoldedRows, page: () => page };
}

const session = (sessionId, daysAgo, more) => ({ sessionId, modified: new Date(Date.now() - daysAgo * DAY).toISOString(), ...more });
const harbor = () => ({ projectPath: 'harbor', sessions: [session('new', 0), session('old1', 9), session('old2', 10, { archived: 1 }), session('old3', 11)] });
const pier = () => ({ projectPath: 'pier', sessions: [session('p1', 20), session('p2', 21)] });

test('only what is on screen has a row, and the label counts all the same', () => {
  const { page, rows } = listOf([harbor(), pier()]);
  assert.deepEqual(page().rows, ['new']);
  assert.ok(page().text.includes('+ 2 older'), page().text.join());
  assert.deepEqual(Array.from(rows.olderOf('older-list-harbor'), (s) => s.sessionId), ['old1', 'old3'], 'what "archive all older" takes');
  assert.equal(page().find('older-list-harbor').dataset.unfilled, '1');
  assert.equal(page().find('sessions-harbor').dataset.unfilled, undefined);
});

test('an "older" list and a project that are open have all their rows at the next redraw, and none after they are closed', () => {
  const { page, state } = listOf([harbor(), pier()]);
  page().find('older-list-harbor').style.display = '';
  page().find('ph-pier').classes.delete('collapsed');
  state.draw();
  assert.deepEqual(page().rows, ['new', 'old1', 'old2', 'old3', 'p1', 'p2']);
  page().find('ph-pier').classes.add('collapsed');
  state.draw();
  assert.ok(!page().rows.includes('p1'));
});

test('a session that is open, runs or is on screen has its row wherever it is', () => {
  for (const globals of [{ openSessions: new Map([['p2', {}]]) }, { activeSessionId: 'p2' }]) {
    assert.deepEqual(listOf([harbor(), pier()], globals).page().rows, ['new', 'p2']);
  }
});

test('a search or a filter draws every hit', () => {
  assert.deepEqual(listOf([pier()], { searchMatchIds: new Set(['p1', 'p2']) }).page().rows, ['p1', 'p2']);
  const starred = { projectPath: 'pier', sessions: [session('p1', 20, { starred: 1 })] };
  assert.deepEqual(listOf([starred], { showStarredOnly: true }).page().rows, ['p1']);
});

test('two sessions of one plan in a closed part are one group without rows', () => {
  const project = harbor();
  project.sessions.push(session('g1', 12, { slug: 'plan' }), session('g2', 13, { slug: 'plan' }));
  const { page, rows } = listOf([project]);
  assert.deepEqual(page().rows, ['new']);
  assert.equal(rows.olderOf('older-list-harbor').length, 4);
});

test('a session that gets open is drawn once, and one that has its row draws nothing', () => {
  const { page, state, rows } = listOf([harbor(), pier()]);
  state.openSessions.set('new', {});
  rows.drawNeeded();
  assert.equal(state.redraws, 0);
  state.openSessions.set('p1', {});
  rows.drawNeeded();
  rows.drawNeeded();
  assert.equal(state.redraws, 1);
  assert.deepEqual(page().rows, ['new', 'p1']);
});

test('drawOpened draws only when a list on screen has rows missing', () => {
  const { state, rows } = listOf([harbor(), pier()]);
  const list = (display, closed) => ({ style: { display }, closest: () => (closed ? {} : null) });
  state.sidebarContent.querySelectorAll = () => [list('none', false), list('', true)];
  rows.drawOpened();
  assert.equal(state.redraws, 0);
  state.sidebarContent.querySelectorAll = () => [list('', false)];
  rows.drawOpened();
  assert.equal(state.redraws, 1);
});
