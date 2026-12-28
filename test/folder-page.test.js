'use strict';
// The page of a folder: its rules (folder-page-model.js), and what the page does with them (folder-page.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { load, cut } = require('../test-support/source-cut');
const Model = require('../public/folder-page-model');
const SidebarModel = require('../public/sidebar-model');
const ActiveModel = require('../public/active-model');

const NOW = Date.now();
const H = 3600000;
const session = (sessionId, projectPath, hoursAgo, more = {}) => ({ sessionId, projectPath, summary: `About ${sessionId}`, modified: new Date(NOW - hoursAgo * H).toISOString(), created: new Date(NOW - hoursAgo * H - H).toISOString(), ...more });
const folder = (projectPath, ...sessions) => ({ projectPath, sessions });
const ids = (list) => Array.from(list, (one) => one.sessionId);

test('worktrees belong to the folder, a folder inside it does not, and an earlier part of a work has no row', () => {
  const tree = 'C:/w/harbor/.claude/worktrees/red';
  const projects = [folder('C:\\w\\harbor', session('a', 'C:\\w\\harbor', 5), session('old', 'C:\\w\\harbor', 9)), folder(tree, session('t', tree, 1)),
    folder('C:/w/harbor/poc/x', session('x', 'C:/w/harbor/poc/x', 0)), folder('C:/w/harbor-two', session('y', 'C:/w/harbor-two', 0))];
  assert.deepEqual(ids(Model.sessionsOf(projects, 'c:/w/harbor', { rowOf: (id) => (id === 'old' ? 'a' : id) })), ['t', 'a']);
  assert.equal(Model.pageOf(tree), 'C:/w/harbor');
  assert.equal(Model.treeOf({ projectPath: tree }), 'red');
  assert.equal(Model.leafOf('C:\\w\\harbor\\'), 'harbor');
});

test('those that run stand first in the order they were begun, and one that writes does not jump', () => {
  const list = [session('writes', '/w', 0, { created: new Date(NOW - 9 * H).toISOString() }), session('rests', '/w', 1), session('new', '/w', 2, { created: new Date(NOW - 3 * H).toISOString() })];
  const { running, recent } = Model.arrange(list, (one) => one.sessionId !== 'rests');
  assert.deepEqual([ids(running), ids(recent)], [['new', 'writes'], ['rests']]);
});

test('the line under a name says what it was about, and never the name again, a command or what a program put there', () => {
  const about = (one, more) => Model.aboutOf(one, more);
  assert.equal(about({ summary: 'S' }, { where: ' The  gate\nis red. ', said: 'x' }), 'The gate is red.');
  assert.equal(about({ summary: 'S' }, { said: 'All tests pass.' }), 'All tests pass.');
  assert.equal(about({ summary: 'Fix the gate', firstPrompt: 'Fix the gate, it squeaks' }, { title: 'Fix the gate' }), '');
  assert.equal(about({ summary: 'Fix the gate', firstPrompt: 'It squeaks since Monday' }, { title: 'Fix the gate' }), 'It squeaks since Monday');
  for (const text of ['/clear', '<command-name>x', '$ ls', 'Caveat: The messages below', '[Request interrupted by user]', 'This session is being continued from']) assert.equal(about({ firstPrompt: text }), '', text);
  assert.ok(about({ summary: 'word '.repeat(100) }).endsWith('\u2026'));
});

test('a search finds every typed word in a name in any case and accent, and what main found in the text', () => {
  const list = [session('a', '/w', 1, { t: 'Größe of the Pier' }), session('b', '/w', 1, { t: 'Gate' }), session('c', '/w', 1, { t: 'Pier' })];
  const find = (query, found) => ids(Model.foundIn(list, query, { ids: found, titleOf: (one) => one.t }));
  assert.deepEqual(find('pier große'.replace('ß', 'ß')), ['a']);
  assert.deepEqual(find('PIER', new Set(['b'])), ['a', 'b', 'c']);
  assert.deepEqual(find('  '), ['a', 'b', 'c']);
});

test('beside "Where it stands" is from when it is, or what stands there instead', () => {
  const note = (facts) => Model.standingNote({ isOn: true, text: null, isWriting: false, hasWords: true, nowMs: NOW, ...facts });
  assert.equal(note({ text: { atMs: NOW - 2 * H } }), 'Written 2h ago');
  assert.equal(note({ text: { atMs: NOW }, isWriting: true }), 'Written just now, being brought up to date');
  assert.equal(note({ isWriting: true }), 'Being written. Until then, what was said last:');
  assert.equal(note({ isOn: false }), 'What was said last. Descriptions are turned off.');
  assert.equal(note({ hasWords: false }), '');
  assert.deepEqual(Model.standingParts({ done: ['A', ' '], open: [], next: 'x' }), [{ part: 'done', label: 'Done', lines: ['A'] }]);
});

// --- The page ---

const STYLE = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; }, getPropertyValue(name) { return this[name] || ''; } };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(setImmediate); };

function boot({ projects, running = [], said = {}, words = [], text = null, isOn = true, branch = null, changes = null, kept = new Map() } = {}) {
  const page = keyPage();
  const createElement = page.document.createElement.bind(page.document);
  page.document.createElement = (tag) => { const el = createElement(tag); Object.setPrototypeOf(el.style, STYLE); return el; };
  const { document, window } = page;
  const proto = Object.getPrototypeOf(page.make('div', { parent: null }));
  Object.defineProperty(proto, 'outerHTML', { get() { return JSON.stringify([this.className, this.dataset, this.textContent]); } });
  proto.onclick = null;
  document.getElementById = (id) => document.querySelector(`#${id}`);
  document.visibilityState = 'visible';
  const viewer = page.make('div', { id: 'folder-viewer' });
  viewer.style.display = 'none';
  const list = page.make('div', { id: 'sidebar-content' });
  const tab = page.make('button', { className: 'sidebar-tab' });
  tab.setAttribute('data-tab', 'projects');
  tab.hidden = true;
  const split = page.make('div', { id: 'terminal-split' });
  const [handle, panel] = [page.make('div', { parent: split }), page.make('div', { parent: split, id: 'file-panel' })];
  const h = { ...page, viewer, list, split, panel, did: [], sent: {}, asked: [], canGoBack: true, frames: [], state: { ok: true, isOn, text, cards: said, isWriting: false }, words };
  Object.assign(window, {
    SidebarModel, ActiveModel, FolderPageModel: Model, ChangesPageModel: require('../public/changes-page-model'), ChangesPage: { open: async (at) => h.did.push(['changes', at]) },
    getSelection: () => h.selected || '',
    StartBox: { forFolder: (at, name) => { const root = page.make('div', { parent: null }); const field = page.make('textarea', { parent: root, className: 'field' }); h.did.push(`field ${at} ${name}`); return { root, field, refresh() {}, leave: () => h.did.push(`field left ${at}`) }; } },
    api: {
      folderText: async (of) => { h.asked.push(['text', of]); return structuredClone(h.state); }, folderTextLook: async (of) => { h.asked.push(['look', of]); return { ok: true, words: h.words, isWriting: !!h.writes }; },
      onFolderText: (fn) => { h.sent.text = fn; }, onCardText: (fn) => { h.sent.card = fn; }, sessionBranch: async (id) => { h.asked.push(['branch', id]); return branch; },
      folderChanges: async (at) => { h.asked.push(['changes', at]); return changes; },
      searchSessionIds: async (query, all) => { h.asked.push(['search', query, all]); return h.hits || []; }, leaveSearch() {},
    },
  });
  const terminalArea = page.make('div');
  const ctx = vm.createContext({
    ...page.globals, window, document, console, Date, structuredClone, setTimeout: (fn) => { h.timer = fn; return 1; }, clearTimeout() {}, setInterval() {}, localStorage: { getItem: (key) => kept.get(key), setItem: (key, value) => kept.set(key, value) }, CSS: { escape: (text) => text },
    requestAnimationFrame: (fn) => h.frames.push(fn), cachedProjects: projects, cachedAllProjects: projects, activeSessionId: 'live', activeTab: 'sessions',
    sessionMap: new Map(projects.flatMap((one) => one.sessions).map((one) => [one.sessionId, one])), sessionSignals: new Map(running.map((id) => [id, { busySinceMs: NOW - 5 * 60000 }])),
    placeholder: page.make('div'), terminalArea, SessionChains: { nameOf: (one) => one.t || one.sessionId, rowOf: (id) => id }, SidebarModel,
    viewHistory: { can: () => h.canGoBack, changed: () => h.did.push('changed') }, goInViewHistory: (step) => { h.did.push(`go ${step}`); window.FolderPage.hide(); }, closeMessages: async (kinds) => { h.did.push(`close ${[...kinds]}`); window.FolderPage.hide(); },
    hideAllViewers: () => { terminalArea.style.display = ''; }, hideProjectChrome() {}, closeCoveringViews() {}, closeNoteGraph() {}, ignoreHeldKey() {}, showWindowTitle: () => h.did.push('title'),
    stateForSession: (one) => ({ state: running.includes(one.sessionId) ? 'running' : 'idle' }), isSessionRunning: (id) => running.includes(id),
    openFromRow: (one) => h.did.push(`open ${one.sessionId}`), openSessionMenu: (one) => h.did.push(`menu ${one.sessionId}`),
    openPanelOver: ({ title }) => h.did.push(title), createGitGraphView() {}, switchPanel: (id) => h.did.push(`panel ${id}`), openFileBrowser: (id, at, { root }) => { h.did.push(`files ${root}`); panel.classList.add('open'); },
    filePanelEl: panel, filePanelResizeHandle: handle, terminalSplitEl: split,
  });
  vm.runInContext(ELEMENTS + fs.readFileSync(path.join(__dirname, '../public/folder-page.js'), 'utf8'), ctx);
  Object.assign(h, {
    ctx, page: window.FolderPage, find: (selector) => viewer.querySelector(selector), all: (selector) => viewer.querySelectorAll(selector),
    rows: () => viewer.querySelectorAll('.folder-session').map((row) => row.dataset.sessionId), lines: () => viewer.querySelector('.folder-lines').textContent,
    open: async (at) => { window.FolderPage.open(at); await settle(); },
    button: (label) => viewer.querySelectorAll('button').find((one) => one.textContent.startsWith(label)),
  });
  return h;
}

const harbor = () => [folder('C:/w/harbor', session('live', 'C:/w/harbor', 0), ...Array.from({ length: 12 }, (_, i) => session(`s${i}`, 'C:/w/harbor', i + 1, { t: `Name ${i}` }))), folder('C:/w/pier', session('p', 'C:/w/pier', 0))];
const TEXT = { done: ['Painted.'], open: [], next: ['<b>The pier</b>'], atMs: NOW };

test('the name has the color that was chosen for the folder, a self-made one too, and loses it when it is taken away', async () => {
  const h = boot({ projects: harbor() });
  let color = '#c2185b';
  h.window.PinColors = { ofFolder: (at) => (at === 'C:/w/harbor' ? color : null), cssOf: (id) => `css of ${id}` };
  h.window.ActiveTop = { dye: (el, at) => { el.dataset.hue = `hue of ${at}`; } };
  await h.open('C:/w/harbor');
  const name = h.find('.folder-name');
  const now = () => [name.dataset.pinColor, name.style.getPropertyValue('--pin-color'), name.dataset.hue];
  assert.deepEqual(now(), ['#c2185b', 'css of #c2185b', 'hue of C:/w/harbor']);
  color = null;
  h.page.refresh();
  h.frames.splice(0).forEach((fn) => fn());
  assert.deepEqual(now(), [undefined, '', 'hue of C:/w/harbor']);
});

test('it stands in the place of the terminal with the keyboard in its field, and says first what is kept', async () => {
  const h = boot({ projects: harbor(), running: ['live'], text: TEXT, said: { live: { where: 'Half painted.', now: 'Painting', next: 'The pier', atMs: NOW } } });
  await h.open('C:/w/harbor');
  assert.deepEqual([h.page.folderNow(), h.viewer.style.display, h.ctx.terminalArea.style.display], ['C:/w/harbor', 'flex', 'none']);
  assert.equal(h.document.activeElement.className, 'field');
  assert.deepEqual(h.asked.slice(0, 1).map(([what, of]) => [what, of.folder, of.name]), [['text', 'C:/w/harbor', 'harbor']]);
  assert.equal(h.lines(), 'DonePainted.Next<b>The pier</b>', 'as text');
  assert.equal(h.rows().length, 9);
  assert.equal(h.rows()[0], 'live');
  assert.match(h.find('.folder-session').textContent, /^liveWorking 5mHalf painted\.NowPaintingNextThe pier$|^liveWorking 5mNowPaintingNextThe pierHalf painted\.$/);
  assert.equal(h.find('.folder-stands .folder-note').textContent, 'Written just now');
});

test('the look for something new asks with the sessions of the folder, terminals and schedules left out', async () => {
  const projects = [folder('/w/a', session('term', '/w/a', 0, { type: 'terminal' }), session('plan', '/w/a', 1, { scheduleId: 4 }), session('own', '/w/a', 2))];
  const h = boot({ projects });
  await h.open('/w/a');
  assert.deepEqual([...h.asked.find(([what]) => what === 'look')[1].ids], ['own']);
});

test('without a text the last words stand there, and are not said twice', async () => {
  const h = boot({ projects: harbor(), isOn: false, words: [{ id: 's0', said: 'It squeaks.' }, { id: 'gone', said: 'x' }] });
  await h.open('C:/w/harbor');
  assert.equal(h.lines(), 'Name 0It squeaks.');
  assert.doesNotMatch(h.find('.folder-sessions').textContent, /squeaks/);
});

test('a new text comes by itself, but waits while the pointer is over the sessions', async () => {
  const h = boot({ projects: harbor(), text: TEXT });
  await h.open('C:/w/harbor');
  const sessions = h.all('.folder-part')[1];
  sessions.matches = (what) => what === ':hover';
  h.sent.text({ folder: 'C:\\W\\harbor', how: 'written', text: { ...TEXT, done: ['Dry.'] } });
  assert.match(h.lines(), /Painted/);
  h.dispatch(sessions, { type: 'pointerleave' });
  assert.match(h.lines(), /Dry/);
  h.sent.text({ folder: 'C:/w/pier', text: { ...TEXT, done: ['Of another.'] } });
  assert.match(h.lines(), /Dry/);
});

test('Escape and the same way again lead back; opened first of all it closes', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  h.press('Escape');
  assert.ok(h.did.includes('go -1'));
  assert.equal(h.page.isOpen(), false);
  h.canGoBack = false;
  h.page.toggle('C:/w/harbor');
  h.page.toggle('C:/W/harbor/.claude/worktrees/x');
  assert.ok(h.did.includes('close folder'));
  assert.equal(h.page.folderNow(), null);
});

test('another folder takes the place of the first: the history is told, and each keeps its field', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  h.page.toggle('C:/w/pier');
  await settle();
  assert.equal(h.page.folderNow(), 'C:/w/pier');
  assert.ok(h.did.includes('changed') && h.did.includes('field left C:/w/harbor'));
  assert.deepEqual(h.rows(), ['p']);
});

test('a click opens the session, unless a text was marked; "Show more" shows the rest', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  h.find('.folder-session-name').click();
  assert.ok(h.did.includes('open live'));
  h.selected = 'some words';
  h.all('.folder-session')[2].click();
  assert.ok(!h.did.includes('open s1'));
  assert.equal(h.button('Show more').textContent, 'Show more (5)');
  h.button('Show more').click();
  assert.equal(h.rows().length, 13);
  assert.equal(h.find('.folder-more').hidden, true);
});

test('a search looks among the sessions of this folder alone, and Escape in it empties it first', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  h.hits = ['s7'];
  const field = h.find('.folder-search');
  field.focus();
  field.value = 'name 3';
  h.dispatch(field, { type: 'input' });
  h.timer();
  await settle();
  const [, query, asked] = h.asked.find(([what]) => what === 'search');
  assert.deepEqual([query, asked.length, asked.includes('p')], ['name 3', 13, false]);
  assert.deepEqual(h.rows(), ['s3', 's7']);
  assert.equal(h.all('.folder-note')[1].textContent, '2 found');
  h.press('Escape');
  assert.equal(h.page.isOpen(), true);
  assert.equal(h.rows().length, 8);
});

test('the files stand beside the page, and go back to the terminals with it', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  assert.equal(h.button('Git history').hidden, true, 'no repository');
  h.button('Files').click();
  assert.deepEqual([h.page.folderOfPanel('folder:C:/w/harbor'), h.page.folderOfPanel('live')], ['C:/w/harbor', '']);
  assert.ok(h.viewer.contains(h.panel) && h.did.includes('files C:/w/harbor'));
  h.did.length = 0;
  h.page.screenChanged();
  assert.deepEqual(h.did, ['panel folder:C:/w/harbor'], 'the active session changed under the page');
  h.page.hide();
  assert.equal(h.panel.parentElement, h.split);
  assert.ok(h.did.includes('panel live'));
});

test('the page of another folder has no files of the one before beside it', async () => {
  const h = boot({ projects: harbor() });
  await h.open('C:/w/harbor');
  h.button('Files').click();
  await h.open('C:/w/pier');
  assert.equal(h.panel.parentElement, h.split);
});

test('Git stands there for a repository, asked of a session of the folder itself', async () => {
  const tree = 'C:/w/harbor/.claude/worktrees/x';
  const h = boot({ projects: [folder(tree, session('t', tree, 0)), ...harbor()], branch: { branch: 'main' } });
  await h.open('C:/w/harbor');
  assert.deepEqual(h.asked.find(([what]) => what === 'branch'), ['branch', 'live']);
  assert.equal(h.button('Git history').hidden, false);
  h.button('Git history').click();
  assert.ok(h.did.includes('Git history of harbor'));
});

test('what is not committed stands there with its number, and leads to the page Changes; without any there is nothing', async () => {
  const h = boot({ projects: harbor(), changes: { id: 'folder:C:/w', path: 'C:/w', count: 3 } });
  await h.open('C:/w/harbor');
  assert.deepEqual(h.asked.find(([what]) => what === 'changes'), ['changes', 'C:/w/harbor']);
  assert.equal(h.button('Changes').textContent, 'Changes (3 files)');
  h.button('Changes').click();
  assert.deepEqual(structuredClone(h.did.find(([what]) => what === 'changes')), ['changes', { projectId: 'folder:C:/w', folderPath: 'C:/w' }]);
  for (const changes of [null, { id: 'folder:C:/w', path: 'C:/w', count: 0 }]) {
    const clean = boot({ projects: harbor(), changes });
    await clean.open('C:/w/harbor');
    assert.ok(clean.all('button').filter((one) => !one.textContent).every((one) => one.hidden));
    assert.equal(clean.button('Changes'), undefined);
  }
});

test('the name on a card leads to the page and opens no session; the band beside it is the card', async () => {
  const h = boot({ projects: harbor() });
  const card = h.make('div', { parent: h.list });
  card.onclick = () => h.did.push('card');
  const goes = h.make('button', { parent: card, className: 'card-project' });
  goes.dataset.project = 'C:/w/harbor';
  goes.click();
  assert.deepEqual([h.page.folderNow(), h.did.includes('card')], ['C:/w/harbor', false]);
  card.click();
  assert.ok(h.did.includes('card'));
});

test('a folder that was never used has its field and no search', async () => {
  const h = boot({ projects: [folder('/w/new')] });
  await h.open('/w/new');
  assert.equal(h.find('.folder-stands').hidden, true);
  assert.equal(h.find('.folder-search').hidden, true);
  assert.match(h.viewer.textContent, /None yet\. What you type above starts the first one\./);
});

test('the quick switcher has one page for each folder, not for its worktrees and not for the one on screen', async () => {
  const tree = 'C:/w/harbor/.claude/worktrees/x';
  const h = boot({ projects: [...harbor(), folder(tree, session('t', tree, 0))] });
  assert.deepEqual(Array.from(h.page.ways(), (one) => one.name), ['harbor', 'pier']);
  await h.open('C:/w/pier');
  assert.deepEqual(Array.from(h.page.ways(), (one) => one.name), ['harbor']);
});

// --- Around it ---

test('the tab Projects is there once a project was made by hand, and is not taken away from who looks at it', () => {
  const kept = new Map();
  const start = () => { const h = boot({ projects: harbor(), kept }); return { h, tab: h.document.querySelector('.sidebar-tab'), show: h.page.showProjectsTab }; };
  let { h, tab, show } = start();
  show(false);
  assert.equal(tab.hidden, true);
  show(true);
  assert.equal(tab.hidden, false);
  ({ h, tab, show } = start());
  assert.equal(tab.hidden, false, 'at once in the next window');
  h.ctx.activeTab = 'projects';
  show(false);
  assert.equal(tab.hidden, false);
  assert.equal(start().tab.hidden, true, 'the next window has it no more');
});

test('main says which folder is for temporary things, but not when its own data is in there', () => {
  const temp = path.join(path.sep, 'x', 'Temp');
  const source = cut('preload.js', '  tempFolder: ', '\n\n  // App version');
  const of = (env) => vm.runInNewContext(`({${source}}).tempFolder`, { process: { platform: 'win32', env: { TEMP: temp, ...env } } });
  assert.equal(of({}), temp);
  assert.equal(of({ SWITCHBOARD_DATA_DIR: path.join(temp, 'run', 'data') }), '');
});

test('the history of places and the title of the window know the page', () => {
  const FolderPage = { isOpen: () => true, folderNow: () => '/w/harbor' };
  const [on, off] = [{ style: { display: 'flex' } }, { style: { display: 'none' } }];
  const views = { noteGraph: null, settingsViewer: off, jsonlViewer: off, planViewer: off, memoryViewer: off, statsViewer: off, projectViewer: on, terminalArea: off };
  const place = load(cut('public/view-history.js', 'const isViewShown', '/** A note or a plan that was deleted'), { file: 'public/view-history.js', globals: { ...views, FolderPage, window: { FolderPage } } });
  assert.deepEqual({ ...place.viewOnScreen() }, { kind: 'folder', id: '/w/harbor' });
  const document = { title: '' };
  const title = load(cut('public/window-title.js', '/** \'Mend the gate', '/** What a window is called'), { file: 'public/window-title.js', globals: {
    document, FolderPage, WINDOW_NAME_MAX: 60, WINDOW_TITLE_END: ' \u2013 Switchboard', activeSessionId: null, listedFolderName: (folder) => folder.slice(1), isViewShown: () => false, projectViewer: off } });
  title.showWindowTitle();
  assert.equal(document.title, 'w/harbor \u2013 Switchboard');
});
