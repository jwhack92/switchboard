'use strict';
// The Notes page (public/plans-memory-view.js) on the small page of test-support/viewer-page.js: the
// kinds over the list, the rows, the ways that lead there, and that nothing of it touches an editor.
// What is listed is test/note-list.test.js; clicks and layout are checked in the real app (scripts/smoke).

const test = require('node:test');
const assert = require('node:assert/strict');
const { viewerPage, type } = require('../test-support/viewer-page');

const day = (n) => `2026-01-${String(n).padStart(2, '0')}T00:00:00.000Z`;
const A = '/m/a.md';
const PLAN = '/p/calm-red-boat.md';

function setup({ stored = {}, handoffs = 1 } = {}) {
  const page = viewerPage({ disk: new Map([[A, '# A']]) });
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
    searchAlsoWithList: async () => {}, showSearchStatus() {}, searchStatusText: () => '', withSearchLine: (item) => item,
    clickTab: (name) => { h.tabs.push(name); window.activeTab = name; }, FirstStart: { show: () => { h.first++; } },
  });
  page.run('note-markup.js', 'note-list.js', 'plans-memory-view.js');
  window.planPanel = page.panel();
  window.memoryPanel = page.panel();
  window.memoryPanel.links = { refresh() {} };
  h.titles = () => list.querySelectorAll('.memory-item').map((el) => el.querySelector('.session-summary').textContent);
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
