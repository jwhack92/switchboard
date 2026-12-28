'use strict';
// The Notes page (public/plans-memory-view.js) on the small page of test-support/viewer-page.js: the
// kinds over the list, the rows, the ways that lead there, and that nothing of it touches an editor.
// What is listed is test/note-list.test.js; clicks and layout are checked in the real app (scripts/smoke).

const test = require('node:test');
const assert = require('node:assert/strict');
const { viewerPage, type } = require('../test-support/viewer-page');
const { createTypedDrafts } = require('../public/typed-drafts');
const { pageStore } = require('../test-support/page-store');

const day = (n) => `2026-01-${String(n).padStart(2, '0')}T00:00:00.000Z`;
const A = '/m/a.md';
const PLAN = '/p/calm-red-boat.md';

/** computer: what outlives the page, { storage, drafts }. */
function setup({ stored = {}, handoffs = 1, computer = null } = {}) {
  const leaving = [];
  const page = viewerPage({ disk: new Map([[A, '# A']]), globals: {
    filePanelState: new Map(), showStatusNote() {}, addEventListener: (event, fn) => leaving.push(fn),
    ...(computer ? { localStorage: computer.storage, TypedDrafts: computer.drafts } : {}),
  } });
  const { El, window, body, api } = page;
  for (const [key, value] of Object.entries(stored)) window.localStorage.setItem(key, value);
  // The selectors of the list, which the small page does not read.
  const simple = El.prototype.matches;
  El.prototype.matches = function matches(sel) {
    if (sel.startsWith('[data-row]:not(')) return 'row' in this.dataset;
    if (sel === '[data-row][tabindex="0"]') return 'row' in this.dataset && this.tabIndex === 0;
    if (sel === '[data-row]') return 'row' in this.dataset;
    if (sel === '#note-kinds button') return this.parentElement?.id === 'note-kinds';
    return simple.call(this, sel);
  };
  El.prototype.prepend = function prepend(child) { this.insertBefore(child, this.children[0]); };
  El.prototype.focus = function focus() { window.document.activeElement = this; };
  window.document.querySelectorAll = (sel) => body.querySelectorAll(sel);
  const box = (id) => body.appendChild(Object.assign(new El(), { id }));
  const kinds = box('note-kinds');
  const list = box('memory-content');
  list.contains = (el) => !!el && El.prototype.contains.call(list, el);
  const viewer = () => { const el = box(''); el.style.display = 'none'; return el; };
  const said = [];
  const h = { page, list, kinds, said, opened: [], first: 0, tabs: [], found: [] };
  Object.assign(api, {
    getMemories: async () => h.memory,
    getPlans: async () => h.plans,
    getNotes: async () => h.notes,
    searchNotes: async (query) => ({ ids: h.found, lines: {}, words: [query] }),
    readPlan: async () => ({ content: '# Build a pier', filePath: PLAN }),
    readMemory: async (file) => ({ content: page.disk.get(file) }),
    onNotesChanged: (fn) => { h.changed = fn; },
  });
  h.memory = { global: { files: [] }, projects: [{ folder: '-w-app', shortName: 'w/app', files: [{ filePath: A, filename: 'a.md', modified: day(2) }] }] };
  h.plans = [{ filename: 'calm-red-boat.md', path: PLAN, title: 'Build a pier', modified: day(1) }];
  h.notes = { reading: false, dead: [], folders: [], handoffs: { state: 'ok', error: '', older: 0, large: 0,
    files: Array.from({ length: handoffs }, (_, i) => ({ path: `/h/${i}.md`, rel: `${i}.md`, title: `Paint ${i}`, project: 'w/app', modified: day(3) })) } };
  Object.assign(window, {
    memoryContent: list, activeTab: 'memory', cachedPlans: [], openedNote: null, noteReader: null, sessionMap: new Map(),
    placeholder: viewer(), terminalArea: viewer(), planViewer: viewer(), statsViewer: viewer(), memoryViewer: viewer(), settingsViewer: viewer(), jsonlViewer: viewer(),
    formatDate: (date) => date.toISOString().slice(0, 10), shortProjectPath: (path) => path.split('/').slice(-2).join('/'),
    closeNoteGraph() {}, takeViewTurn: () => () => true, needEditor: async () => '', alertDialog: async (text) => said.push(text),
    openNote: (note) => h.opened.push([note.kind, note.path, note.title]), refreshOpenNote() {},
    searchAlsoWithList: async () => {}, showSearchStatus: (text) => { h.status = text; }, searchStatusText: ({ found }) => `${found} found.`, withSearchLine: (item) => item,
    clickTab: (name) => { h.tabs.push(name); window.activeTab = name; }, FirstStart: { show: () => { h.first++; } },
  });
  page.run('unsaved-reload.js', 'note-markup.js', 'note-list.js', 'plans-memory-view.js');
  window.planPanel = page.panel(page.eval('notePanelOpts')('plan'));
  window.memoryPanel = page.panel(page.eval('notePanelOpts')('memory'));
  h.leave = () => { for (const fn of leaving) fn(); };
  window.memoryPanel.links = { refresh() {} };
  h.titles = () => list.querySelectorAll('.memory-item').map((el) => el.querySelector('.session-summary').textContent);
  h.metas = () => list.querySelectorAll('.memory-item').map((el) => el.querySelector('.session-meta').textContent);
  h.choose = (kind) => kinds.children.find((b) => b.dataset.kind === kind).click();
  h.lit = () => kinds.children.filter((b) => b.attributes['aria-pressed'] === 'true').map((b) => b.textContent);
  h.load = () => page.eval('loadMemories')();
  h.search = (query) => page.eval('searchMemories')(query, false, () => true);
  return h;
}

test('the page opens with all kinds, the newest first; a row says its kind and its project', async () => {
  const h = setup();
  h.page.window.sessionMap.set('s', { slug: 'calm-red-boat', projectPath: '/w/pier', modified: day(1) });
  await h.load();
  assert.deepEqual(h.titles(), ['Paint 0', 'a.md', 'Build a pier']);
  assert.deepEqual(h.list.querySelectorAll('.session-meta').map((el) => el.children.map((c) => c.textContent).join() + ' ' + el.own), ['Handoff w/app', 'Memory w/app', 'Plan w/pier']);
  assert.deepEqual(h.lit(), ['All']);
  h.list.querySelectorAll('.memory-item').at(-1).click();
  assert.deepEqual(h.opened, [['plan', PLAN, 'Build a pier']]);
});

test('a kind is chosen with one click and is there again in the next window; an odd one in the store is All', async () => {
  const h = setup();
  await h.load();
  h.list.scrollTop = 70;
  h.choose('plan');
  assert.deepEqual([h.titles(), h.lit(), h.list.scrollTop], [['Build a pier'], ['Plans'], 0]);
  assert.equal(h.page.window.localStorage.getItem('noteKind'), 'plan');
  const next = setup({ stored: { noteKind: 'plan' } });
  await next.load();
  assert.deepEqual([next.titles(), next.lit()], [['Build a pier'], ['Plans']]);
  assert.equal(setup({ stored: { noteKind: 'nonsense' } }).page.eval('noteKind'), 'all');
});

test('a way that leads to a kind opens the page with it, and does not change what is remembered', async () => {
  const h = setup();
  await h.load();
  h.page.window.activeTab = 'sessions';
  h.page.eval('showNotes')('plan');
  assert.deepEqual([h.tabs, h.titles(), h.lit()], [['memory'], ['Build a pier'], ['Plans']]);
  assert.equal(h.page.window.localStorage.getItem('noteKind'), null);
  h.page.eval('showNotes')(undefined);
  assert.deepEqual(h.lit(), ['Plans'], 'a view that knows no kind leaves it');
});

test('a search begins with all kinds, whichever was chosen; what is chosen in it is for it alone', async () => {
  const h = setup({ stored: { noteKind: 'plan' } });
  await h.load();
  h.found = [A, PLAN];
  await h.search('pier');
  assert.deepEqual([h.lit(), h.titles()], [['All'], ['a.md', 'Build a pier']]);
  h.choose('memory');
  assert.deepEqual([h.lit(), h.titles()], [['Memory'], ['a.md']]);
  await h.search('pier b');
  assert.deepEqual(h.lit(), ['Memory'], 'more is typed: it stays');
  h.choose('handoff');
  assert.match(h.list.textContent, /Nothing found in Handoffs.*Show 2 notes of the other kinds/);
  h.list.children.at(-1).click();
  assert.deepEqual(h.lit(), ['All']);
  h.page.eval('renderMemories')();
  assert.deepEqual([h.lit(), h.titles()], [['Plans'], ['Build a pier']], 'after the search it is as before');
  assert.equal(h.page.window.localStorage.getItem('noteKind'), 'plan');
});

test('a long list is drawn in pieces', async () => {
  const h = setup({ handoffs: 200 });
  await h.load();
  assert.equal(h.titles().length, 50);
  const more = () => h.list.children.at(-1);
  assert.equal(more().textContent, 'Show more (152)');
  more().click();
  assert.equal(h.titles().length, 150);
  assert.equal(more().textContent, 'Show more (52)');
  more().click();
  assert.equal(h.titles().length, 202);
  assert.ok(more().classList.contains('memory-item'), 'nothing is left');
  h.choose('handoff');
  assert.equal(h.titles().length, 50, 'another kind begins with its first rows');
});

test('a note that is written while one reads the list comes on top, and the rows that were there are the same ones', async () => {
  const h = setup();
  await h.load();
  const before = [...h.list.children];
  h.notes = { ...h.notes, handoffs: { ...h.notes.handoffs, files: [{ path: '/h/new.md', rel: 'new.md', title: 'New', project: 'w/app', modified: day(9) }, ...h.notes.handoffs.files] } };
  h.changed({ memory: false });
  await h.page.settle();
  assert.deepEqual(h.titles(), ['New', 'Paint 0', 'a.md', 'Build a pier']);
  before.forEach((el, i) => assert.equal(h.list.children[i + 1], el));
  h.plans = [];
  await h.load();
  assert.deepEqual(h.titles(), ['New', 'Paint 0', 'a.md']);
  assert.equal(h.list.children[2], before[1]);
});

test('text that is not saved in a plan and in a memory file outlives every kind, a search and a look at the list again', async () => {
  const h = setup();
  await h.load();
  const { window, eval: run } = h.page;
  await run('openPlan')({ filename: 'calm-red-boat.md', title: 'Build a pier' });
  type(window.planPanel, ' PLAN');
  await run('openMemory')({ filePath: A, filename: 'a.md' });
  type(window.memoryPanel, ' FILE');
  const editors = [window.planPanel.editorView, window.memoryPanel.editorView];
  for (const kind of ['plan', 'handoff', 'kb', 'memory', 'all']) h.choose(kind);
  h.found = [PLAN];
  await h.search('pier');
  h.choose('plan');
  run('renderMemories')();
  run('showNotes')('plan');
  await h.load();
  h.changed({ memory: true });
  await h.page.settle();
  // Each is opened again as from its row, and the file is what it was.
  await run('openPlan')({ filename: 'calm-red-boat.md', title: 'Build a pier' });
  await run('openMemory')({ filePath: A, filename: 'a.md' });
  assert.deepEqual([window.planPanel.getContent(), window.memoryPanel.getContent()], ['# Build a pier PLAN', '# A FILE']);
  assert.deepEqual([window.planPanel.isDirty(), window.memoryPanel.isDirty()], [true, true]);
  assert.deepEqual([window.planPanel.editorView, window.memoryPanel.editorView], editors, 'with their undo');
  assert.deepEqual([h.page.saves, h.said], [[], []]);
});

test('a source that fails is said, and the others are listed', async () => {
  const h = setup();
  h.page.api.getPlans = async () => { throw new Error('no'); };
  await h.load();
  assert.match(h.list.textContent, /The plans could not be read/);
  assert.deepEqual(h.titles(), ['Paint 0', 'a.md']);
});

test('a plan that comes, changes or goes is on the open page as soon as main tells of it', async () => {
  const h = setup();
  await h.load();
  h.plans = [{ filename: 'new.md', path: '/p/new.md', title: 'New plan', modified: day(9) }];
  h.changed({ memory: false, plans: true });
  await h.page.settle();
  assert.deepEqual(h.titles(), ['New plan', 'Paint 0', 'a.md']);
});

test('a search made while notes are still being read says so, and is made again when all are read', async () => {
  const h = setup();
  await h.load();
  const asked = [];
  let answer = { ids: [], lines: {}, words: ['x'], reading: true };
  h.page.api.searchNotes = async (query) => { asked.push(query); return answer; };
  h.notes = { ...h.notes, reading: true };
  await h.search('x');
  assert.match(h.list.textContent, /Nothing found for \u201cx\u201d yet\./);
  assert.match(h.status, /still being read/);
  h.choose('handoff');
  h.changed({ memory: false });
  await h.page.settle();
  assert.deepEqual(asked, ['x'], 'not all are read');
  answer = { ids: ['/h/0.md'], lines: {}, words: ['x'], reading: false };
  h.notes = { ...h.notes, reading: false };
  h.changed({ memory: false });
  await h.page.settle();
  assert.deepEqual([asked, h.titles(), h.lit(), h.status], [['x', 'x'], ['Paint 0'], ['Handoffs'], '1 found.']);
  h.changed({ memory: false });
  await h.page.settle();
  assert.equal(asked.length, 2, 'nothing more is to come');
});

test('the end of the reading is not missed when it is told while the search is on its way', async () => {
  const h = setup();
  h.notes = { ...h.notes, reading: true };
  await h.load();
  let go;
  h.page.api.searchNotes = () => new Promise((resolve) => { go = resolve; });
  const search = h.search('x');
  h.notes = { ...h.notes, reading: false };
  h.changed({ memory: false });
  await h.page.settle();
  h.page.api.searchNotes = async () => ({ ids: ['/h/0.md'], lines: {}, words: ['x'] });
  go({ ids: [], lines: {}, words: ['x'], reading: true });
  await search;
  assert.deepEqual([h.titles(), h.status], [['Paint 0'], '1 found.']);
});

test('a new search begins at the top, more letters too; after it the list is where it was', async () => {
  const h = setup({ handoffs: 200 });
  await h.load();
  h.list.children.at(-1).click();
  h.list.scrollTop = 2400;
  h.found = Array.from({ length: 200 }, (_, i) => `/h/${i}.md`);
  await h.search('paint');
  assert.equal(h.list.scrollTop, 0);
  h.list.scrollTop = 300;
  await h.search('paint');
  assert.equal(h.list.scrollTop, 300, 'the same one, read again');
  await h.search('paint 1');
  assert.equal(h.list.scrollTop, 0);
  h.choose('handoff');
  h.page.eval('renderMemories')();
  assert.deepEqual([h.list.scrollTop, h.titles().length], [2400, 150]);
  h.list.scrollTop = 70;
  await h.load();
  assert.equal(h.list.scrollTop, 70, 'without a search nothing moves');
});

test('a kind that is clicked while a search is on its way holds for its answer, and is not remembered', async () => {
  const h = setup();
  await h.load();
  let go;
  h.page.api.searchNotes = () => new Promise((resolve) => { go = () => resolve({ ids: [A, PLAN], lines: {}, words: ['pier'] }); });
  let search = h.search('pier');
  h.choose('plan');
  assert.deepEqual(h.lit(), ['Plans']);
  go();
  await search;
  assert.deepEqual([h.lit(), h.titles(), h.page.window.localStorage.getItem('noteKind')], [['Plans'], ['Build a pier'], null]);
  search = h.search('pier b');
  h.choose('memory');
  go();
  await search;
  assert.deepEqual([h.lit(), h.titles()], [['Memory'], ['a.md']]);
  h.page.eval('renderMemories')();
  assert.deepEqual(h.lit(), ['All']);
  search = h.search('pier');
  h.choose('plan');
  h.page.eval('renderMemories')();
  assert.deepEqual(h.lit(), ['All'], 'the search was given up before its answer');
});

test('plans with one title are told apart by their files, in every list', async () => {
  const h = setup();
  h.plans = [1, 2].map((i) => ({ filename: `p${i}.md`, path: `/p/p${i}.md`, title: 'Fix the login', modified: day(i) }));
  await h.load();
  const names = () => h.list.querySelectorAll('.session-summary').filter((el) => /login/.test(el.textContent)).map((el) => el.attributes['aria-label']);
  assert.deepEqual(names(), ['Fix the login, Plan, p2.md', 'Fix the login, Plan, p1.md']);
  h.choose('plan');
  assert.deepEqual(names(), ['Fix the login, p2.md', 'Fix the login, p1.md']);
  h.found = ['/p/p1.md', '/p/p2.md'];
  await h.search('login');
  assert.deepEqual(names(), ['Fix the login, Plan, p1.md', 'Fix the login, Plan, p2.md']);
});

test('a hit that the page has not listed yet is listed; the count is that of the list', async () => {
  const h = setup();
  await h.load();
  h.plans = [{ filename: 'new.md', path: '/p/new.md', title: 'New plan', modified: day(9) }];
  h.found = ['/p/new.md', '/p/gone.md'];
  await h.search('new');
  assert.deepEqual([h.titles(), h.status], [['New plan'], '1 found.']);
});

test('the list drawn anew leaves the keyboard on Show more, and a group closed in a search closed', async () => {
  const h = setup({ handoffs: 200 });
  await h.load();
  h.list.children.at(-1).focus();
  h.changed({ memory: false });
  await h.page.settle();
  assert.equal(h.page.window.document.activeElement, h.list.children.at(-1));
  h.found = [A, PLAN];
  await h.search('a');
  const closed = () => h.list.querySelectorAll('.project-group').map((el) => el.classList.contains('collapsed'));
  h.list.querySelectorAll('.project-header')[0].click();
  await h.search('a');
  assert.deepEqual(closed(), [true, false]);
  await h.search('ab');
  assert.deepEqual(closed(), [false, false]);
});

test('typed text of a plan or a memory file that was deleted is there when it is opened again', async () => {
  const h = setup();
  await h.load();
  const { window, eval: run, api } = h.page;
  const plan = { filename: 'calm-red-boat.md', path: PLAN, title: 'Build a pier' };
  await run('openPlan')(plan);
  type(window.planPanel, ' TYPED');
  api.readPlan = async () => ({ content: '', filePath: '', missing: true, error: 'This plan is not there any more.' });
  assert.equal(await run('openPlan')(plan), true);
  assert.deepEqual([window.planPanel.getContent(), window.planPanel.filePath, window.planPanel.isDirty(), h.said], ['# Build a pier TYPED', PLAN, true, []]);
  assert.equal(await run('openPlan')({ filename: 'other.md', path: '/p/other.md', title: 'x' }), false, 'without typed text it is gone');
});

test('F5 in a search reads the lists first, and then searches again', async () => {
  const h = setup();
  await h.load();
  const { window, api } = h.page;
  const asked = [];
  const getPlans = api.getPlans;
  api.getPlans = async () => { asked.push('plans'); return getPlans(); };
  Object.assign(window, {
    isDialogOpen: () => false, isViewShown: (el) => el.style.display !== 'none', historyAgents: {}, GitPageMenu: { refresh: (run) => run },
    searchInput: { value: 'pier' }, runSearch: () => asked.push('search'),
  });
  h.page.run('page-refresh.js');
  window.PageRefresh.actions()[0].run();
  await h.page.settle();
  assert.deepEqual(asked, ['plans', 'search']);
  window.searchInput.value = '';
  window.PageRefresh.actions()[0].run();
  await h.page.settle();
  assert.deepEqual(asked, ['plans', 'search', 'plans']);
});

test('the plans that could not be read are not said to be none', async () => {
  const h = setup();
  h.plans = [];
  await h.load();
  h.page.api.getPlans = async () => { throw new Error('no'); };
  h.changed({ memory: false, plans: true });
  await h.page.settle();
  h.choose('plan');
  assert.match(h.list.textContent, /The plans could not be read/);
});

// --- Typed text of a note that was deleted ---

const GONE = { content: '', filePath: '', missing: true, error: 'This plan is not there any more.' };
const planRow = { filename: 'calm-red-boat.md', path: PLAN, title: 'Build a pier' };
const memoryRow = { filePath: A, filename: 'a.md' };
const newComputer = () => ({ storage: pageStore(), drafts: createTypedDrafts({ disk: pageStore(), here: pageStore(), windows: () => ({ own: 'w', open: ['w'] }), later() {} }) });

/** Types in a plan and in a memory file, and deletes both. */
async function deleteTyped(h) {
  const { window, eval: run } = h.page;
  await h.load();
  await run('openPlan')(planRow);
  type(window.planPanel, ' PLAN');
  await run('openMemory')(memoryRow);
  type(window.memoryPanel, ' FILE');
  isGone(h);
}
function isGone(h) {
  h.page.api.readPlan = async () => GONE;
  h.page.api.readMemory = async () => ({ content: '', missing: true });
  h.page.api.readFileForPanel = async () => ({ ok: false, error: 'ENOENT' });
  h.plans = [];
  h.memory = { global: { files: [] }, projects: [] };
}

test('a deleted plan or memory file with typed text stays in the list, at its place, until the text is saved or thrown away', async () => {
  const h = setup();
  h.plans.push({ filename: 'b.md', path: '/p/b.md', title: 'Other', modified: day(1) });
  await deleteTyped(h);
  h.changed({ memory: true, plans: true });
  await h.page.settle();
  assert.deepEqual(h.titles(), ['Paint 0', 'a.md', 'Build a pier'], 'the one without typed text is gone');
  assert.deepEqual(h.metas(), ['w/appHandoff', 'w/app, unsaved textMemory', 'unsaved textPlan']); // the small page reads the badge last
  h.choose('memory');
  assert.deepEqual([h.titles(), h.list.querySelectorAll('.project-name').map((el) => el.textContent)], [['a.md'], ['w/app']]);
  h.choose('plan');
  assert.deepEqual(h.titles(), ['Build a pier']);
  h.choose('all');
  h.list.querySelectorAll('.memory-item').at(-1).click();
  assert.deepEqual(h.opened, [['plan', PLAN, 'Build a pier']]);

  const { window, eval: run } = h.page;
  await run('openPlan')(planRow);
  await window.planPanel._save(); // it is there again
  h.plans = [{ ...planRow, modified: day(9) }];
  h.changed({ memory: false, plans: true });
  await h.page.settle();
  assert.deepEqual([h.titles(), h.metas()[0]], [['Build a pier', 'Paint 0', 'a.md'], 'Plan']);

  window.confirmDialog = async () => true;
  await run('openMemory')(memoryRow);
  await window.memoryPanel._throwAway();
  assert.deepEqual(h.titles(), ['Build a pier', 'Paint 0']);
  assert.deepEqual(h.opened.at(-1), ['memory', A, 'a.md'], 'its place says that the file is gone');
});

test('typed text of a memory file the list does not hold any more is shown, and another such file is refused with words', async () => {
  const h = setup();
  await deleteTyped(h);
  const { window, eval: run } = h.page;
  h.page.api.readMemory = async () => ({ content: '', unlisted: true, error: 'Not in the list.' });
  assert.equal(await run('openMemory')(memoryRow), true);
  assert.deepEqual([window.memoryPanel.getContent(), window.memoryPanel.isDirty(), window.memoryPanel.notice.kind, h.said], ['# A FILE', true, 'unread', []]);
  assert.equal(await run('openMemory')({ ...memoryRow, filePath: '/m/other.md' }), undefined);
  assert.equal(h.said.length, 1);
});

test('with a full store the row is not kept, and the text still is', async () => {
  const h = setup();
  const { window, eval: run } = h.page;
  await run('openPlan')(planRow);
  let kept = 0;
  window.unsavedTextChanged = () => { kept += 1; };
  run('localStorage').setItem = () => { throw new Error('QuotaExceededError'); };
  assert.doesNotThrow(() => run('noteTyped')('plan', { filePath: PLAN, title: 'Build a pier' }, true));
  window.planPanel._dirtyChanged();
  assert.equal(kept, 1);
});

test('after a restart the typed text of deleted notes is in the list and opens, and nothing over it can empty it', async () => {
  const computer = newComputer();
  const before = setup({ computer });
  await deleteTyped(before);
  before.leave();

  const h = setup({ computer });
  isGone(h);
  await h.load();
  assert.deepEqual(h.titles(), ['Paint 0', 'a.md', 'Build a pier']);
  const { window, eval: run } = h.page;
  assert.equal(await run('openPlan')(planRow), true);
  assert.equal(await run('openMemory')(memoryRow), true);
  for (const [panel, text] of [[window.planPanel, '# Build a pier PLAN'], [window.memoryPanel, '# A FILE']]) {
    assert.deepEqual([panel.getContent(), panel.isDirty(), panel.notice.kind], [text, true, 'goneTyped']);
  }
  assert.deepEqual([h.page.saves, h.said], [[], []]);
  h.changed({ memory: true, plans: true });
  await h.page.settle();
  assert.deepEqual(h.titles(), ['Paint 0', 'a.md', 'Build a pier']);
});

test('a search that is made again does not write over another tab', async () => {
  const h = setup();
  await h.load();
  h.notes = { ...h.notes, reading: true };
  h.page.api.searchNotes = async () => ({ ids: [], lines: {}, words: ['x'], reading: true });
  await h.search('x');
  let go;
  h.page.api.searchNotes = () => new Promise((resolve) => { go = resolve; });
  h.notes = { ...h.notes, reading: false };
  h.changed({ memory: false });
  await h.page.settle();
  h.page.window.activeTab = 'sessions';
  h.status = 'of the sessions';
  go({ ids: ['/h/0.md'], lines: {}, words: ['x'] });
  await h.page.settle();
  assert.equal(h.status, 'of the sessions');
});
