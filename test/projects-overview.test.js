'use strict';
// The overview of all projects: its rules (projects-overview-model.js), and what the page does with them (projects-overview.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { load, cut } = require('../test-support/source-cut');
const Model = require('../public/projects-overview-model');
const FolderPageModel = require('../public/folder-page-model');
const SidebarModel = require('../public/sidebar-model');
const ActiveModel = require('../public/active-model');
const { createCardTexts, MOST_IN_AN_HOUR } = require('../card-texts');
const { createFolderTexts } = require('../folder-texts');

const NOW = Date.now();
const MIN = 60000;
const H = 60 * MIN;
const DAY = 24 * H;
const session = (sessionId, projectPath, hoursAgo, more = {}) => ({ sessionId, projectPath, summary: `About ${sessionId}`, modified: new Date(NOW - hoursAgo * H).toISOString(), created: new Date(NOW - hoursAgo * H - H).toISOString(), ...more });
const folder = (projectPath, ...sessions) => ({ projectPath, sessions });
const STATES = { asks: { state: 'attention' }, broke: { state: 'error', errorText: 'x' }, works: { state: 'running' }, waits: { state: 'idle', waiting: true }, ready: { state: 'ready' }, idle: { state: 'idle' } };
const rowsOf = (folders, { states = {}, ...more } = {}) => Model.rowsOf({
  folders, nowMs: NOW, stateOf: ({ sessionId }) => STATES[states[sessionId]] || { state: '' }, isRunning: (id) => !!states[id] && states[id] !== 'ready', ...more,
});
const keys = (rows) => rows.map(({ key }) => key);

test('a project is one row with its worktrees, and only what is of the last 30 days stands above the fold', () => {
  const tree = '/w/harbor/.claude/worktrees/red';
  const { rows, older } = rowsOf([folder('/w/harbor', session('a', '/w/harbor', 50)), folder(tree, session('t', tree, 1)), folder('/w/atlas', session('o', '/w/atlas', 24 * 40)),
    folder('/w/x/tmp', session('m', '/w/x/tmp', 0)), folder('/w/empty')]);
  assert.deepEqual([keys(rows), keys(older)], [['/w/harbor'], ['/w/x/tmp', '/w/atlas', '/w/empty']]);
  assert.deepEqual([rows[0].name, rows[0].sessions.length, rows[0].newest.sessionId], ['harbor', 2, 't']);
});

test('a star or something that is open keeps a project above the fold, a temporary one too', () => {
  const list = [folder('/w/old', session('o', '/w/old', 24 * 90)), folder('/w/starred', session('s', '/w/starred', 24 * 90)), folder('/w/tmp', session('m', '/w/tmp', 0))];
  const { rows, older } = rowsOf(list, { states: { m: 'idle' }, isStarred: (at) => at === '/w/starred' });
  assert.deepEqual([keys(rows), keys(older)], [['/w/tmp', '/w/starred'], ['/w/old']]);
});

test('what waits for you comes first, then what runs, then by last use; what runs does not jump when it writes', () => {
  const list = [folder('/w/new', session('n', '/w/new', 0)), folder('/w/old', session('x', '/w/old', 9)), folder('/w/writes', session('w', '/w/writes', 0, { created: new Date(NOW - 9 * H).toISOString() })),
    folder('/w/runs', session('r', '/w/runs', 1, { created: new Date(NOW - 3 * H).toISOString() })), folder('/w/asks', session('q', '/w/asks', 20)), folder('/w/broke', session('b', '/w/broke', 22)), folder('/w/done', session('d', '/w/done', 2))];
  const { rows } = rowsOf(list, { states: { w: 'works', r: 'waits', q: 'asks', b: 'broke', d: 'ready' } });
  assert.deepEqual(keys(rows), ['/w/asks', '/w/broke', '/w/runs', '/w/writes', '/w/new', '/w/done', '/w/old']);
});

test('in a row the sessions stand by what they want, and only those that run are counted', () => {
  const at = '/w/a';
  const [row] = rowsOf([folder(at, session('idle', at, 0), session('ready', at, 1), session('works', at, 2), session('asks', at, 3), session('over', at, 4))], { states: { idle: 'idle', ready: 'ready', works: 'works', asks: 'asks' } }).rows;
  assert.deepEqual([row.live.map(({ session: { sessionId }, kind }) => [sessionId, kind]), row.works], [[['asks', 'waits'], ['works', 'works'], ['ready', 'ready'], ['idle', 'open']], 1]);
  const many = (n) => Array.from({ length: n }, (_, i) => i);
  assert.deepEqual([Model.shownLive(many(5)).more, Model.shownLive(many(6))], [0, { shown: [0, 1, 2, 3], more: 2 }]);
});

test('a project made by hand is a row of its own, and its folders are not there twice', () => {
  const own = session('p', '/w/pier', 1);
  const other = session('x', '/w/site', 2);
  const made = [{ id: 7, name: 'Harbor 2026', root: '/w/pier', folders: ['/w/site', '/w/quay'], sessions: [own] }, { id: 8, name: 'Old', root: '/w/o', folders: [], sessions: [], away: 'Done' }];
  const { rows, older } = rowsOf([folder('/w/pier', own), folder('/w/site', other), folder('/w/quay')], { made });
  assert.deepEqual([keys(rows), keys(older)], [['made:7', '/w/site'], ['made:8']]);
  assert.deepEqual([rows[0].kind, rows[0].name, rows[0].path, rows[1].sessions.length], ['made', 'Harbor 2026', '/w/pier', 1]);
});

test('an earlier part of a work has no row, and two folders of one name say where they are', () => {
  const { rows } = rowsOf([folder('C:\\w\\src', session('a', 'C:\\w\\src', 0), session('old', 'C:\\w\\src', 1)), folder('C:/w/x/src', session('b', 'C:/w/x/src', 2)), folder('C:/w/pier', session('c', 'C:/w/pier', 3))], { rowOf: (id) => (id === 'old' ? 'a' : id) });
  assert.deepEqual(rows.map(({ parent, name, sessions }) => [parent, name, sessions.length]), [['w', 'src', 1], ['x', 'src', 1], ['', 'pier', 1]]);
});

test('there is a place for the number of changed files, and none until somebody says it', () => {
  const list = [folder('/w/a', session('a', '/w/a', 0))];
  assert.equal(rowsOf(list).rows[0].changes, null);
  assert.equal(rowsOf(list, { changesOf: (at) => (at === '/w/a' ? 3 : null) }).rows[0].changes, 3);
});

test('two projects of one name say as much of their place as tells them apart', () => {
  const at = (...paths) => rowsOf(paths.map((path, i) => folder(path, session(`s${i}`, path, i)))).rows.map(({ parent }) => parent);
  assert.deepEqual(at('/a/w/src', '/b/w/src', '/c/x/src'), ['a/w', 'b/w', 'c/x']);
  assert.deepEqual(at('/w/src', '/b/w/src'), ['w', 'b/w'], 'one of them has no more to say');
  const made = [1, 2].map((id) => ({ id, name: 'Pier', root: `/p/pier-${id}`, folders: [], sessions: [session(`m${id}`, '/p', id)] }));
  assert.deepEqual(rowsOf([], { made }).rows.map(({ parent }) => parent), ['pier-1', 'pier-2'], 'the names of their folders, which are not their own');
  const harbor = [{ id: 1, name: 'Harbor', root: '/p/harbor', folders: [], sessions: [session('m', '/p/harbor', 2)] }];
  assert.deepEqual(rowsOf([folder('/b/harbor', session('a', '/b/harbor', 1))], { made: harbor }).rows.map(({ parent }) => parent), ['b', 'p'], 'and not its own folder where the ones above tell them apart');
});

test('a folder that is gone is said to be gone, for a project made by hand and one with worktrees only too', () => {
  const tree = '/w/quay/.claude/worktrees/red';
  const gone = (path, ...more) => ({ ...folder(path, ...more), missing: true });
  const made = [{ id: 7, name: 'Harbor', root: '/w/pier', folders: [], sessions: [session('p', '/w/pier', 1)] }];
  const isMissing = (list, more) => rowsOf(list, more).rows.map((row) => row.isMissing);
  assert.deepEqual(isMissing([gone('/w/pier', session('p', '/w/pier', 1))], { made }), [true]);
  assert.deepEqual(isMissing([gone(tree, session('t', tree, 1))]), [true]);
  assert.deepEqual(isMissing([gone(tree, session('t', tree, 1)), folder(`${tree}-2`, session('u', `${tree}-2`, 1))]), [false], 'one of them is there');
  assert.deepEqual(isMissing([gone(tree, session('t', tree, 1)), folder('/w/quay', session('q', '/w/quay', 1))]), [false], 'the project is there');
});

test('one line says where it stands: what is open, else what is next, else what was done', () => {
  const [row] = rowsOf([folder('/w/a', session('a', '/w/a', 1))]).rows;
  const text = (more) => ({ done: ['D.'], open: [], next: [], atMs: NOW, ...more });
  assert.deepEqual(Model.lineOf(row, { text: text({ open: ['O.', 'P.'], next: ['N.'] }) }), { part: 'open', label: 'Open', text: 'O.' });
  assert.equal(Model.lineOf(row, { text: text({ next: ['N.'] }) }).label, 'Next');
  assert.equal(Model.lineOf(row, { text: text() }).label, 'Done');
});

test('a text from before the last use gives way to what was said since, and stands there when nothing was', () => {
  const [row] = rowsOf([folder('/w/a', session('a', '/w/a', 1))]).rows;
  const text = { done: ['D.'], open: [], next: [], atMs: NOW - 5 * H };
  const said = (facts) => { const line = Model.lineOf(row, facts); return [line.session?.sessionId, line.text]; };
  assert.deepEqual(said({ text, card: { where: 'Card.', atMs: NOW }, said: 'Words.' }), ['a', 'Card.']);
  assert.deepEqual(said({ text, card: { where: 'Card.', atMs: NOW - 5 * H }, said: 'Words.' }), ['a', 'Words.']);
  assert.deepEqual(said({ text }), [undefined, 'D.']);
  assert.deepEqual(said({}), ['a', 'About a']);
  assert.deepEqual([Model.isBehind(row, text), Model.isBehind(row, { atMs: NOW }), Model.isBehind(row, null)], [true, false, true]);
  assert.equal(Model.lineOf(rowsOf([folder('/w/none')]).older[0]), null);
});

// --- The page ---

const STYLE = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(setImmediate); };
const plain = (value) => JSON.parse(JSON.stringify(value));

function boot({ folders, states = {}, texts = {}, cards = {}, words = {}, isOn = true, projects = [], activeTab = 'sessions' }) {
  const page = keyPage();
  const createElement = page.document.createElement.bind(page.document);
  page.document.createElement = (tag) => { const one = createElement(tag); Object.setPrototypeOf(one.style, STYLE); return one; };
  const { document, window } = page;
  const proto = Object.getPrototypeOf(page.make('div', { parent: null }));
  proto.onclick = null;
  proto.replaceChild = function replaceChild(next, was) { this.insertBefore(next, was); was.remove(); };
  proto.getBoundingClientRect = function box() { return h.unseen?.(this) ? { top: 5000, bottom: 5010 } : { top: 0, bottom: 10 }; };
  document.getElementById = (id) => document.querySelector(`#${id}`);
  document.visibilityState = 'visible';
  const viewer = page.make('div', { id: 'overview-viewer' });
  const folderViewer = page.make('div', { id: 'folder-viewer' });
  for (const one of [viewer, folderViewer]) one.style.display = 'none';
  const tabs = Object.fromEntries(['sessions', 'projects', 'memory'].map((name) => { const tab = page.make('button', { className: 'sidebar-tab' }); tab.dataset.tab = name; return [name, tab]; }));
  const h = { ...page, viewer, tabs, did: [], asked: [], timers: [], frames: [], sent: {}, clock: NOW, canGoBack: true, states, texts, cards, words };
  class Clock extends Date { static now() { return h.clock; } }
  const terminalArea = page.make('div');
  const all = folders.flatMap((one) => one.sessions);
  Object.assign(window, {
    ProjectsOverviewModel: Model, FolderPageModel, SidebarModel, ActiveModel, getSelection: () => h.selected || '',
    FolderPage: { open: (at) => { h.did.push(`page ${at}`); window.ProjectsOverview.hide(); folderViewer.style.display = 'flex'; }, isOpen: () => folderViewer.style.display !== 'none', paint: (mark, at) => { mark.dataset.hue = `of ${at}`; } },
    api: {
      folderTexts: async (of) => { h.asked.push(['texts', of.folders.length]); return structuredClone({ ok: true, isOn, folders: of.folders.map((one) => ({ text: (isOn && h.texts[one.folder]) || null, cards: Object.fromEntries(one.ids.filter((id) => h.cards[id]).map((id) => [id, h.cards[id]])), isWriting: false })) }); },
      folderTextLook: async (of) => { h.asked.push(['look', of.folder, of.ids.join(), of.mayWrite]); return { ok: true, words: h.words[of.ids[0]] ? [{ id: of.ids[0], said: h.words[of.ids[0]] }] : [], isWriting: !!of.mayWrite, ...(of.mayWrite && h.few?.()) }; },
      onFolderText: (fn) => { h.sent.text = fn; }, onCardText: (fn) => { h.sent.card = fn; },
    },
  });
  const ctx = vm.createContext({
    ...page.globals, window, document, console, Date: Clock, FolderPage: window.FolderPage, setTimeout: (fn, ms) => h.timers.push([fn, ms]), clearTimeout() {}, requestAnimationFrame: (fn) => h.frames.push(fn),
    MutationObserver: class { constructor(fn) { h.styled = fn; } observe() {} }, cachedProjects: folders, cachedProjectTree: { projects }, activeTab, projectsLoadedOnce: true,
    placeholder: page.make('div'), terminalArea, sessionMap: new Map(all.map((one) => [one.sessionId, one])), sessionSignals: new Map(),
    SessionChains: { nameOf: (one) => one.t || one.sessionId, rowOf: (id) => id }, SidebarModel, ProjectStars: { has: () => false }, PICONS: { plus: () => '+' },
    stateForSession: ({ sessionId }) => STATES[h.states[sessionId]] || { state: '' }, isSessionRunning: (id) => !!h.states[id], samePathKey: (at) => at.toLowerCase(),
    projectSessionsAll: (one) => one.sessions, isProjectSnoozed: () => false, findTreeProject: (id) => projects.find((one) => one.id === id),
    viewHistory: { during: async (open) => { h.did.push('step'); return open(); }, can: () => h.canGoBack }, goInViewHistory: (step) => { h.did.push(`go ${step}`); window.ProjectsOverview.hide(); }, closeMessages: async (kinds) => { h.did.push(`close ${[...kinds]}`); },
    showTab: (name, how) => { h.did.push(`tab ${name} ${!!how?.isUnder}`); ctx.activeTab = name; }, clickTab: (name) => { h.did.push(`list ${name}`); ctx.activeTab = name; }, selectProject: (id, { tab }) => h.did.push(`project ${id} ${tab}`),
    hideAllViewers: () => { terminalArea.style.display = ''; }, closeCoveringViews() {}, closeNoteGraph() {}, ignoreHeldKey() {}, showWindowTitle: () => h.did.push('title'),
    openFromRow: (one) => h.did.push(`open ${one.sessionId}`), openSessionMenu: (one) => h.did.push(`menu ${one.sessionId}`), openHeaderMenu: (one) => h.did.push(`folder menu ${one.projectPath}`), showProjectMenu: (one) => h.did.push(`project menu ${one.id}`),
    showContextMenu: (items) => { h.items = items; }, showNewProjectDialog: () => h.did.push('new project'), showAddProjectDialog: () => h.did.push('add folder'),
    switcherProjects: () => [{ key: 'folder:/w/harbor', target: { projectPath: '/w/harbor' }, run: async () => h.did.push('start harbor') }, { key: 'project:7', target: { projectPath: '/w/quay' }, run: async () => h.did.push('start 7') }],
    launchInView: async (run) => run(), openFirstSession: async (target) => h.did.push(`first in ${target.projectPath}`), snoozeWakeDescription: String,
  });
  vm.runInContext(ELEMENTS + fs.readFileSync(path.join(__dirname, '../public/projects-overview.js'), 'utf8'), ctx);
  Object.assign(h, {
    ctx, page: window.ProjectsOverview, find: (selector) => viewer.querySelector(selector), all: (selector) => viewer.querySelectorAll(selector),
    rows: () => viewer.querySelectorAll('.overview-row').map((one) => one.dataset.key), row: (key) => viewer.querySelectorAll('.overview-row').find((one) => one.dataset.key === key),
    open: async () => { window.ProjectsOverview.open(); await settle(); },
    news: async () => { window.ProjectsOverview.refresh(); for (const fn of h.frames.splice(0)) fn(); await settle(); },
    stay: async () => { h.clock += 3000; for (const [fn] of h.timers.splice(0)) fn(); await settle(); },
    hover: (on, at = 0) => { const list = h.all('.overview-rows')[at]; const matches = Object.getPrototypeOf(list).matches; list.matches = (what) => (what === ':hover' ? on : matches.call(list, what)); h.dispatch(h.find('.overview-body'), { type: on ? 'pointermove' : 'pointerleave' }); },
  });
  return h;
}
const three = () => [folder('/w/pier', session('p', '/w/pier', 3)), folder('/w/harbor', session('h', '/w/harbor', 1, { t: '<b>Gate</b>' })), folder('/w/old', session('o', '/w/old', 24 * 80))];

test('it stands in the place of the terminal beside the sessions, with one row for each project and the old ones behind a fold', async () => {
  const h = boot({ folders: three(), states: { p: 'asks' }, activeTab: 'memory' });
  await h.open();
  assert.deepEqual([h.did[0], h.viewer.style.display, h.ctx.terminalArea.style.display, h.ctx.placeholder.style.display], ['tab sessions true', 'flex', 'none', 'none']);
  assert.deepEqual(h.rows(), ['/w/pier', '/w/harbor']);
  assert.match(h.row('/w/pier').textContent, /^pier3h agoNeeds youp/);
  assert.match(h.row('/w/harbor').textContent, /^harbor1h agoLast<b>Gate<\/b>About h$/, 'as text');
  const fold = h.find('.overview-fold');
  assert.equal(fold.textContent, 'Older \u00b7 1 project');
  fold.click();
  assert.deepEqual(h.rows(), ['/w/pier', '/w/harbor', '/w/old']);
  assert.equal(h.document.activeElement.className, 'overview-body');
});

test('the tab is lit for the overview and for the page of a project, and not beside another list', async () => {
  const h = boot({ folders: three() });
  const lit = () => Object.keys(h.tabs).filter((name) => h.tabs[name].classList.contains('active'));
  await h.open();
  assert.deepEqual(lit(), ['projects']);
  h.row('/w/harbor').click();
  h.styled();
  assert.deepEqual(lit(), ['projects'], 'its page belongs to it');
  h.ctx.activeTab = 'memory';
  h.styled();
  assert.deepEqual(lit(), ['memory']);
  assert.equal(h.tabs.projects.ariaCurrent, null);
});

test('a click leads to the page of the project, to a session, or starts one without a question', async () => {
  const h = boot({ folders: three(), states: { p: 'works' }, projects: [{ id: 7, name: 'Quay', root: '/w/quay', folders: [], sessions: [session('q', '/w/quay', 5)] }] });
  await h.open();
  const did = async (run) => { h.did.length = 0; run(); await settle(); return h.did.filter((one) => one !== 'title'); };
  assert.deepEqual(await did(() => h.row('/w/pier').querySelector('.overview-session').click()), ['open p']);
  assert.deepEqual(await did(() => h.row('/w/harbor').querySelector('.overview-start').click()), ['start harbor']);
  assert.deepEqual(await did(() => h.row('/w/pier').querySelector('.overview-start').click()), ['first in /w/pier']);
  assert.deepEqual(await did(() => h.row('made:7').querySelector('.overview-start').click()), ['start 7']);
  assert.deepEqual(await did(() => h.dispatch(h.row('/w/pier'), { type: 'contextmenu' })), ['folder menu /w/pier']);
  assert.deepEqual(await did(() => h.dispatch(h.row('made:7'), { type: 'contextmenu' })), ['project menu 7']);
  h.selected = 'marked';
  assert.deepEqual(await did(() => h.row('/w/pier').click()), []);
  h.selected = '';
  assert.deepEqual(await did(() => h.row('made:7').querySelector('.overview-name').click()), ['step', 'list projects', 'project 7 overview'], 'the page it always had, with the list of them on the left');
  assert.deepEqual(await did(() => h.row('/w/pier').querySelector('.overview-name').click()), ['step', 'page /w/pier']);
});

test('back from a page the keyboard is at its row, and a new opening begins at the top', async () => {
  const h = boot({ folders: three() });
  await h.open();
  h.row('/w/pier').querySelector('.overview-name').click();
  await settle();
  h.document.activeElement = h.document.body;
  h.page.show();
  assert.equal(h.document.activeElement, h.row('/w/pier').querySelector('.overview-name'));
  h.page.hide();
  h.document.activeElement = h.document.body;
  h.page.open();
  assert.equal(h.document.activeElement.className, 'overview-body');
  h.press('ArrowDown');
  assert.equal(h.document.activeElement, h.row('/w/harbor').querySelector('.overview-name'));
  h.press('Escape');
  assert.ok(h.did.includes('go -1'));
  h.canGoBack = false;
  h.page.open();
  h.press('Escape');
  await settle();
  assert.ok(h.did.includes('close projects,folder,project'), 'opened first of all: to the terminals');
});

test('only a row with something new is made anew', async () => {
  const h = boot({ folders: three(), states: { p: 'works' } });
  await h.open();
  const [pier, harbor] = [h.row('/w/pier'), h.row('/w/harbor')];
  await h.news();
  assert.ok(h.row('/w/pier') === pier && h.row('/w/harbor') === harbor);
  harbor.querySelector('.overview-name').focus();
  h.states.h = 'asks';
  await h.news();
  assert.deepEqual([h.rows(), h.row('/w/pier') === pier, h.row('/w/harbor') === harbor], [['/w/harbor', '/w/pier'], true, false]);
  assert.equal(h.document.activeElement, h.row('/w/harbor').querySelector('.overview-name'), 'the keyboard stays at it');
});

test('under the pointer no row moves; it is drawn when the pointer goes, or was left there', async () => {
  const h = boot({ folders: three(), states: { p: 'works' } });
  await h.open();
  h.hover(true);
  Object.assign(h.states, { h: 'asks', p: 'asks' });
  await h.news();
  assert.deepEqual(h.rows(), ['/w/pier', '/w/harbor']);
  assert.match(h.row('/w/pier').textContent, /Needs you/, 'what needs no more room is there at once');
  assert.doesNotMatch(h.row('/w/harbor').textContent, /Needs you/);
  h.hover(false);
  assert.deepEqual(h.rows(), ['/w/harbor', '/w/pier']);
  h.hover(true);
  h.states.h = '';
  h.clock += 9000;
  await h.news();
  assert.deepEqual(h.rows(), ['/w/pier', '/w/harbor']);
});

test('under the pointer the sessions of a row keep their lines', async () => {
  const h = boot({ folders: [folder('/w/a', session('one', '/w/a', 1), session('two', '/w/a', 2), session('three', '/w/a', 3))], states: { one: 'works', two: 'works', three: 'works' } });
  await h.open();
  const live = () => h.all('.overview-live').map((one) => one.textContent);
  h.hover(true);
  h.states.three = 'asks';
  await h.news();
  assert.deepEqual(live().map((text) => text.replace(/^(Working|Needs you).*?(one|two|three)$/, '$1 $2')), ['Working one', 'Working two', 'Needs you three']);
  h.states.two = '';
  h.ctx.cachedProjects[0].sessions.push(session('four', '/w/a', 0));
  h.states.four = 'asks';
  await h.news();
  assert.match(live().join(), /one.*two.*three$/, 'another one waits, also in place of one that ended');
  h.hover(false);
  assert.deepEqual(live().map((text) => /(one|four|three)$/.exec(text)[0]), ['four', 'three', 'one']);
});

test('under the pointer a project stays that begins to run, that is gone, or that a new one would push down', async () => {
  const [n, a, b] = [folder('/w/new', session('n', '/w/new', 1)), folder('/w/a', session('a', '/w/a', 24 * 40)), folder('/w/b', session('b', '/w/b', 24 * 50))];
  const list = [n, a, b];
  const h = boot({ folders: list });
  await h.open();
  h.find('.overview-fold').click();
  await settle();
  h.hover(true, 1);
  h.states.a = 'works';
  await h.news();
  assert.deepEqual([h.rows(), h.find('.overview-fold').textContent], [['/w/new', '/w/a', '/w/b'], 'Older \u00b7 2 projects']);
  list.push(folder('/w/fresh', session('f', '/w/fresh', 0)));
  list.splice(list.indexOf(b), 1);
  await h.news();
  assert.deepEqual(h.rows(), ['/w/new', '/w/a', '/w/b']);
  h.row('/w/b').querySelector('.overview-name').click();
  assert.ok(h.did.includes('page /w/b'), 'what is there can be pressed');
  h.hover(false, 1);
  h.page.show();
  await settle();
  assert.deepEqual(h.rows(), ['/w/a', '/w/fresh', '/w/new']);

  h.hover(true);
  list.splice(list.indexOf(a), 1);
  list.push(folder('/w/last', session('l', '/w/last', 0)));
  await h.news();
  assert.deepEqual(h.rows(), ['/w/a', '/w/fresh', '/w/new', '/w/last'], 'over the upper rows a new one comes below them');
});

test('between press and release no row is made anew: the click would be lost', async () => {
  const h = boot({ folders: three(), states: { p: 'works' } });
  await h.open();
  const row = h.row('/w/pier');
  h.dispatch(row, { type: 'pointerdown' });
  h.states.p = 'asks';
  await h.news();
  assert.equal(h.row('/w/pier'), row);
  h.dispatch(h.document.body, { type: 'pointerup' });
  assert.equal(h.row('/w/pier'), row, 'the click comes after it');
  for (const [fn] of h.timers.splice(0)) fn();
  assert.match(h.row('/w/pier').textContent, /Needs you/);
});

test('the keyboard stays at the session, or the row, it was at', async () => {
  const old = session('o', '/w/old', 24 * 50);
  const h = boot({ folders: [folder('/w/a', session('one', '/w/a', 1), session('two', '/w/a', 2)), folder('/w/old', old)], states: { one: 'works', two: 'works' } });
  await h.open();
  h.find('.overview-fold').click();
  await settle();
  const at = () => [h.document.activeElement.closest?.('.overview-row')?.dataset.key, h.document.activeElement.textContent];
  h.all('.overview-live .overview-session')[1].focus();
  h.states.one = 'asks';
  await h.news();
  assert.deepEqual(at(), ['/w/a', 'two']);
  h.states.two = '';
  await h.news();
  assert.deepEqual(at(), ['/w/a', 'a'], 'its line is gone');
  h.row('/w/old').querySelector('.overview-name').focus();
  h.states.o = 'works';
  await h.news();
  assert.deepEqual(at(), ['/w/old', 'old'], 'out of the older ones');
  h.states.o = '';
  await h.news();
  assert.deepEqual(at(), ['/w/old', 'old'], 'and back');
  h.find('.overview-fold').click();
  h.row('/w/a').querySelector('.overview-start').focus();
  h.states.one = 'works';
  await h.news();
  assert.equal(h.document.activeElement, h.row('/w/a').querySelector('.overview-start'));
});

test('+ on a folder starts a session of the folder, also when a project made by hand starts there', async () => {
  const h = boot({ folders: [folder('/w/quay', session('q', '/w/quay', 1))], projects: [{ id: 7, name: 'Quay', root: '/p/quay', folders: [{ path: '/w/quay' }], sessions: [session('m', '/w/quay', 2)] }] });
  let target;
  h.ctx.openFirstSession = async (at) => { target = at; };
  await h.open();
  h.did.length = 0;
  h.row('/w/quay').querySelector('.overview-start').click();
  await settle();
  assert.deepEqual([h.did, target === h.ctx.cachedProjects[0]], [[], true]);
});

test('main is asked once for a row it has no answer for', async () => {
  const h = boot({ folders: three() });
  const { folderTexts } = h.window.api;
  h.window.api.folderTexts = async (of) => { const answer = await folderTexts(of); answer.folders.length = 1; return answer; };
  await h.open();
  await h.news();
  await h.news();
  assert.equal(h.asked.filter(([what]) => what === 'texts').length, 1);
});

test('the kept text stands there, and last words are read only for rows that are seen and have none', async () => {
  const text = { done: [], open: ['The gate is red.'], next: [], atMs: NOW };
  const h = boot({ folders: three(), texts: { '/w/harbor': text }, words: { p: 'The pier is dry.' } });
  await h.open();
  assert.match(h.row('/w/harbor').textContent, /OpenThe gate is red\.$/);
  assert.match(h.row('/w/pier').textContent, /LastpThe pier is dry\.$/);
  assert.deepEqual(plain(h.asked), [['texts', 2], ['look', '/w/pier', 'p', false]]);
  await h.news();
  assert.equal(h.asked.length, 2, 'nothing newer was said');
  const far = boot({ folders: three(), words: { p: 'x' } });
  far.unseen = (one) => one.dataset.key === '/w/pier';
  await far.open();
  assert.deepEqual(plain(far.asked).filter(([what]) => what === 'look').map(([, at]) => at), ['/w/harbor']);
});

test('a new text is asked for only by who stays, for few projects, and for none with the texts turned off', async () => {
  const many = Array.from({ length: 9 }, (_, i) => folder(`/w/p${i}`, session(`s${i}`, `/w/p${i}`, i + 1)));
  const h = boot({ folders: many });
  let begun = 0; // main counts them for all windows (folder-texts.js)
  h.few = () => ({ fullTillMs: ++begun % 5 ? 0 : h.clock + 10 * MIN });
  const wrote = (one = h) => one.asked.filter(([what, , , mayWrite]) => what === 'look' && mayWrite).map(([, at]) => at);
  await h.open();
  assert.deepEqual(wrote(), []);
  await h.stay();
  assert.deepEqual(wrote(), ['/w/p0', '/w/p1', '/w/p2', '/w/p3', '/w/p4']);
  assert.ok(h.asked.every(([what, , , mayWrite]) => what !== 'look' || [false, 'few'].includes(mayWrite)), 'main is told who asks');
  h.page.hide();
  h.page.open();
  await h.stay();
  assert.equal(wrote().length, 5, 'opened again there are no more');
  h.clock += 10 * MIN;
  await h.news();
  assert.deepEqual(wrote().slice(5), ['/w/p5', '/w/p6', '/w/p7', '/w/p8']);
  h.sent.text({ folder: '/w/p8', text: { done: ['Dry.'], open: [], next: [], atMs: h.clock } });
  await h.news();
  assert.match(h.row('/w/p8').textContent, /DoneDry\.$/);
  const off = boot({ folders: many, isOn: false });
  await off.open();
  await off.stay();
  assert.deepEqual(wrote(off), []);
  assert.equal(off.asked.filter(([what]) => what === 'look').length, 9);
});

/** Main as it is, for some windows: folder-texts.js and card-texts.js with its queue. ask: what stands in for Claude. */
function realMain(windows, { ask = async () => ({ text: '{"done":["Painted."],"open":[],"next":[]}' }), starts = null } = {}) {
  const slowly = async (one) => { for (let i = 0; i < 15; i++) await new Promise(setImmediate); return ask(one); }; // the pages ask for more meanwhile
  const [{ clock }] = windows;
  const m = { runs: [], ends: [], looks: [], isLimited: false };
  const now = () => windows[0].clock;
  const log = { warn() {}, error() {} };
  const registry = { broadcast: (name, of) => { if (name !== 'folder-text') return; m.ends.push([of.folder, of.how]); for (const h of windows) h.sent.text(structuredClone(of)); }, windowIdOf: () => 1 };
  const cards = createCardTexts({
    registry, log, now, entryOf: () => null, standing: async () => null, titleOf: String, isLimited: () => m.isLimited, haltedNow: () => false, settings: () => ({}),
    load: () => null, save() {}, loadStarts: () => starts, once: { ask: (one) => { m.runs.push(now()); return slowly(one); }, stop() {} }, setTimer: () => 0, clearTimer() {},
  });
  const main = createFolderTexts({ registry, log, now, askOther: cards.askOther, isOn: cards.isOn, kept: cards.kept, standing: async () => ({ pieces: [{ who: 'claude', text: 'Said.' }], wordsMs: clock - H }), titleOf: String, slugOf: () => '', load: () => null, save() {} });
  for (const h of windows) Object.assign(h.window.api, { folderTexts: async (of) => main.states(of), folderTextLook: async (of) => { if (of.mayWrite) m.looks.push(of.folder); return main.look(of); } });
  m.minutes = async (count) => {
    for (let i = 0; i < count; i++) {
      for (const h of windows) h.clock += MIN;
      for (let again = 0; again < 8; again++) for (const h of windows) await h.news();
    }
  };
  m.begin = async () => { for (const h of windows) await h.open(); for (const h of windows) h.clock += 3000; for (const h of windows) { h.clock -= 3000; await h.stay(); } for (let i = 0; i < 8; i++) for (const h of windows) await h.news(); };
  /** The most that went to Claude within any ten minutes. */
  m.most = () => Math.max(...m.runs.map((from) => m.runs.filter((ms) => ms >= from && ms < from + 10 * MIN).length));
  return m;
}
const manyFolders = (count) => Array.from({ length: count }, (_, i) => folder(`/w/p${i}`, session(`s${i}`, `/w/p${i}`, i + 1)));

test('with the real way to Claude five texts are written one after another, and the next ones ten minutes later', async () => {
  for (const count of [1, 3]) {
    const windows = Array.from({ length: count }, () => boot({ folders: manyFolders(9) }));
    const m = realMain(windows);
    await m.begin();
    assert.deepEqual(m.ends, [0, 1, 2, 3, 4].map((i) => [`/w/p${i}`, 'written']), `${count} windows`);
    for (const h of windows) assert.match(h.row('/w/p4').textContent, /DonePainted\.$/);
    await m.minutes(9);
    assert.equal(m.runs.length, 5);
    await m.minutes(2);
    assert.deepEqual([m.runs.length, m.most()], [9, 5]);
    await m.minutes(60);
    assert.equal(m.runs.length, 9, 'nothing new was said');
  }
});

test('at a usage limit nothing is used up: the first rows come when it is over', async () => {
  const windows = [boot({ folders: manyFolders(9) }), boot({ folders: manyFolders(9) })];
  const m = realMain(windows);
  m.isLimited = true;
  await m.begin();
  await m.minutes(5);
  assert.equal(m.runs.length, 0);
  assert.ok(m.looks.length <= 2 * 6, `${m.looks.length} looks, at most one in a minute for each window`);
  m.isLimited = false;
  await m.minutes(2);
  assert.deepEqual(m.ends.filter(([, how]) => how === 'written').map(([at]) => at), ['/w/p0', '/w/p1', '/w/p2', '/w/p3', '/w/p4']);
});

test('answers that are no use, and an hour that is nearly full, bring no more than allowed', async () => {
  const bad = [boot({ folders: manyFolders(40) }), boot({ folders: manyFolders(40) })];
  const m = realMain(bad, { ask: async () => ({ error: 'died' }) });
  await m.begin();
  await m.minutes(120);
  assert.ok(m.runs.length > 5 && m.most() <= 5, `${m.runs.length} in two hours, ${m.most()} in ten minutes`);
  const full = [boot({ folders: manyFolders(9) })];
  const near = realMain(full, { starts: Array.from({ length: MOST_IN_AN_HOUR - 2 }, () => NOW - 1000) });
  await near.begin();
  await near.minutes(30);
  assert.equal(near.runs.length, 2);
  await near.minutes(31);
  assert.equal(near.runs.length, 7);
});

test('a clock that is set back does not keep the texts away', async () => {
  const h = boot({ folders: manyFolders(9) });
  const m = realMain([h]);
  await m.begin();
  h.clock -= 24 * H;
  await m.minutes(11);
  assert.equal(m.runs.length, 9);
});

test('a click on the fold reads what is kept for the older ones, in the order of a real click', async () => {
  const h = boot({ folders: three(), texts: { '/w/old': { done: [], open: ['Kept.'], next: [], atMs: NOW } } });
  await h.open();
  const fold = h.find('.overview-fold');
  h.dispatch(fold, { type: 'pointerdown' });
  h.dispatch(fold, { type: 'pointerup' });
  h.dispatch(fold, { type: 'click' });
  assert.deepEqual(h.rows(), ['/w/harbor', '/w/pier', '/w/old']);
  await settle();
  assert.match(h.row('/w/old').textContent, /OpenKept\.$/);
});

test('a project made by hand that was deleted while its row is held does nothing any more', async () => {
  const projects = [{ id: 7, name: 'Quay', root: '/w/quay', folders: [], sessions: [session('q', '/w/quay', 1)] }];
  const h = boot({ folders: three(), projects });
  await h.open();
  h.hover(true);
  projects.pop();
  await h.news();
  h.did.length = 0;
  h.dispatch(h.row('made:7'), { type: 'contextmenu' });
  h.row('made:7').querySelector('.overview-name').click();
  h.row('made:7').querySelector('.overview-start').click();
  await settle();
  assert.deepEqual(h.did, []);
});

test('a session that ended while its row is held says so on its line', async () => {
  const h = boot({ folders: [folder('/w/a', session('one', '/w/a', 1), session('two', '/w/a', 2))], states: { one: 'works', two: 'works' } });
  await h.open();
  h.hover(true);
  h.states.one = '';
  await h.news();
  const live = () => h.all('.overview-live').map((one) => [one.dataset.state, one.textContent]);
  assert.deepEqual([live()[0], live()[1][0]], [['ended', 'Endedone'], 'running']);
  h.hover(false);
  assert.equal(live().length, 1);
});

test('left with the pointer on a row, it is opened again in the order of now', async () => {
  const h = boot({ folders: three() });
  await h.open();
  h.hover(true);
  h.page.hide();
  h.states.p = 'asks';
  h.page.open();
  assert.deepEqual(h.rows(), ['/w/pier', '/w/harbor']);
});

test('given back by the settings it takes no turn: a session that is being started still comes to the front', async () => {
  const h = boot({ folders: three() });
  let turns = 0;
  h.ctx.takeViewTurn = () => { turns += 1; };
  await h.open();
  assert.equal(turns, 1);
  h.document.activeElement = h.document.body;
  h.page.showAgain();
  assert.deepEqual([turns, h.document.activeElement.className], [1, 'overview-body']);
});

test('a new project is made from the menu of the page, and without any folder there is only a way to add one', async () => {
  const h = boot({ folders: [] });
  await h.open();
  assert.deepEqual([h.find('.overview-empty').textContent, h.find('.overview-fold').hidden], ['No projects yetAdd folder\u2026', true]);
  h.find('.overview-menu').click();
  assert.deepEqual(plain(h.items.map(({ label }) => label)), ['Add folder\u2026', 'New project\u2026']);
  h.items[1].onClick();
  assert.equal(h.did.at(-1), 'new project');
});

// --- Around it ---

test('the history of places and the title of the window know the overview', () => {
  const [on, off] = [{ style: { display: 'flex' } }, { style: { display: 'none' } }];
  const ProjectsOverview = { isOpen: () => true };
  const views = { noteGraph: null, settingsViewer: off, jsonlViewer: off, planViewer: off, memoryViewer: off, statsViewer: off, projectViewer: on, terminalArea: off };
  const place = load(cut('public/view-history.js', 'const isViewShown', '/** A note or a plan that was deleted'), { file: 'public/view-history.js', globals: { ...views, ProjectsOverview, window: {} } });
  assert.deepEqual({ ...place.viewOnScreen() }, { kind: 'projects', id: '' });
});

test('the way to the list of the projects made by hand is no click on the tab, and counts as one', () => {
  const did = [];
  const at = load(cut('public/view-history.js', 'function clickTab(name) {', '/** A page that still holds'), { file: 'public/view-history.js', globals: { activeTab: 'sessions', takeViewTurn: () => did.push('turn'), showTab: (name) => did.push(`show ${name}`), document: { querySelector: () => ({ click: () => did.push('click') }) } } });
  at.clickTab('sessions');
  at.clickTab('projects');
  at.clickTab('memory');
  assert.deepEqual(did, ['turn', 'show projects', 'click']);
});
