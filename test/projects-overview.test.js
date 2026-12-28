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

test('with the pointer over them the rows keep their places, and what is new comes last', () => {
  assert.deepEqual(keys(Model.inPlace([{ key: 'new' }, { key: 'b' }, { key: 'a' }], ['a', 'gone', 'b'])), ['a', 'b', 'new']);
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
      folderTextLook: async (of) => { h.asked.push(['look', of.folder, of.ids.join(), of.mayWrite]); return { ok: true, words: h.words[of.ids[0]] ? [{ id: of.ids[0], said: h.words[of.ids[0]] }] : [], isWriting: of.mayWrite }; },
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
    hover: (on) => { const list = h.find('.overview-rows'); const matches = Object.getPrototypeOf(list).matches; list.matches = (what) => (what === ':hover' ? on : matches.call(list, what)); h.dispatch(h.find('.overview-body'), { type: on ? 'pointermove' : 'pointerleave' }); },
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
  assert.ok(h.did.includes('close projects,folder'), 'opened first of all: to the terminals');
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
  const wrote = (one = h) => one.asked.filter(([what, , , mayWrite]) => what === 'look' && mayWrite).map(([, at]) => at);
  await h.open();
  assert.deepEqual(wrote(), []);
  await h.stay();
  assert.deepEqual(wrote(), ['/w/p0', '/w/p1', '/w/p2', '/w/p3', '/w/p4']);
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
