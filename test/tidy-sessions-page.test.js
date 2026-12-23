'use strict';
// The page "Tidy up sessions" (public/tidy-sessions.js) between its buttons and main: what is
// asked for, and what goes, when the sessions change behind it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Element } = require('../test-support/fake-page');

class Node extends Element {
  append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Node('text'), { textContent: node }) : node); }
  get lastChild() { return this.children.at(-1); }
  removeAttribute(name) { delete this.attributes[name]; }
  getBoundingClientRect() { return { top: 0 }; }
  get clientHeight() { return 320; }
}
const source = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const settled = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const USED = 1000;

/** sessions: main's, by their name; a test changes them while the page is open. */
async function openPage(names, { archived = true, ...more } = {}) {
  const sessions = new Map(names.map((name, i) => [name, { id: name, name, folder: '/w', used: i + 1, messages: 1, archived, byProgram: false, marks: [], fileMs: USED }]));
  const seen = { asked: [], deleted: [], archives: [], notes: [], confirm: async () => true };
  const api = {
    openTidySessions: async () => ({ sessions: [...sessions.values()].map((one) => ({ ...one })), running: [] }),
    measureSessions: async (ids) => ({ sizes: ids.map((id) => ({ id, bytes: 1, usedMs: USED, points: [] })) }),
    goneFolders: async () => ({ gone: [] }),
    sessionsNow: async (ids) => ({ sessions: ids.filter((id) => sessions.has(id)).map((id) => ({ id, archived: sessions.get(id).archived, marks: sessions.get(id).marks })) }),
    archiveSessions: async (ids, to) => { seen.archives.push([ids.length, to]); for (const id of ids) sessions.get(id).archived = to; return { done: ids, left: [] }; },
    deleteSession: async (id) => { seen.deleted.push(id); sessions.delete(id); return { ok: true, left: [] }; },
    closeTidySessions: async () => {},
    ...more,
  };
  const doc = Object.assign(new Node('document'), { hidden: false, activeElement: null, createElement: (tag) => new Node(tag) });
  const context = vm.createContext({
    window: { api }, sessionMap: { has: (id) => sessions.has(id), get: (id) => sessions.get(id) }, document: doc, console, Intl, historyPanel: null, isMac: false, KeyTitles: require('../test-support/key-titles').keyTitles(), openSessions: new Map(),
    makeEl(tag, className, text) { const el = new Node(tag); el.className = className || ''; if (text || text === 0) el.textContent = text; return el; },
    ResizeObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: (run) => setTimeout(run, 0),
    FileBrowser: { formatBytes: (n) => `${n} B` }, formatDate: String, shortProjectPath: (folder) => folder, cleanDisplayName: (name) => name,
    recycleBin: () => 'Trash', dismissAlarm() {}, dropUnopened() {}, closeOpenMenus() {}, closeCoveringViews() {},
    showStatusNote: (note) => seen.notes.push(note),
    confirmDialog: async (_text, { title }) => { seen.asked.push(title); return seen.confirm(); },
  });
  context.openPanelOver = ({ view }) => { context.view = view(); context.historyPanel = {}; context.view.mount(doc); };
  vm.runInContext(source('tidy-sessions-model.js'), context);
  vm.runInContext(source('tidy-sessions.js'), context);
  context.window.TidySessions.open();
  await settled();
  const [root] = doc.children;
  const button = (label) => root.all('.gg-btn').find((el) => el.textContent.startsWith(label));
  const press = async (label) => { button(label).click(); await settled(); };
  return { sessions, seen, api, root, button, press, close: () => context.view.destroy(), list: root.all('.ts-list')[0],
    result: () => root.all('.ts-result-text')[0].textContent, chosen: () => root.all('.ts-chosen')[0].textContent, why: () => root.all('.ts-left')[0].textContent };
}

test('the question counts those that go: not one that was pinned, taken out of the archive or started since the page opened', async () => {
  const page = await openPage(['a', 'b', 'c', 'd', 'e']);
  await page.press('Choose all');
  page.sessions.get('a').marks = ['pinned'];
  page.sessions.get('b').archived = false;
  page.sessions.delete('c');
  await page.press('Delete for good');
  assert.deepEqual(page.seen.asked, ['Delete 2 sessions?']);
  assert.deepEqual(page.seen.deleted, ['d', 'e']);
});

test('one that is pinned while the question is open, or while others go, stays, and the end says why', async () => {
  const page = await openPage(['a', 'b', 'c']);
  await page.press('Choose all');
  page.seen.confirm = async () => { page.sessions.get('b').marks = ['pinned']; return true; };
  await page.press('Delete for good');
  assert.deepEqual(page.seen.deleted, ['a', 'c']);
  assert.match(page.result(), /^Deleted 2 sessions, 2 B\..* 1 could not be deleted\.$/);
  assert.match(page.why(), /1: Since you chose it: It is pinned\.b/);
});

test('when main cannot say how they are now, nothing goes', async () => {
  const page = await openPage(['a'], { sessionsNow: async () => ({ error: 'database is locked' }) });
  await page.press('Choose all');
  await page.press('Delete for good');
  assert.deepEqual([page.seen.asked, page.seen.deleted, page.result()], [[], [], 'Nothing was changed. database is locked']);
});

test('two presses of Delete ask once', async () => {
  const page = await openPage(['a']);
  await page.press('Choose all');
  page.button('Delete for good').click();
  await page.press('Delete for good');
  assert.deepEqual([page.seen.asked.length, page.seen.deleted], [1, ['a']]);
});

test('one that got a label since is not archived, and is named', async () => {
  const page = await openPage(['a', 'b'], { archived: false });
  await page.press('Choose all');
  page.sessions.get('a').marks = ['label'];
  await page.press('Archive');
  assert.equal(page.sessions.get('a').archived, false);
  assert.equal(page.result(), 'Archived 1 session. 1 could not be archived.');
});

test('an Undo that is stopped, or closed over, can be gone on with', async () => {
  const page = await openPage(Array.from({ length: 120 }, (_, n) => `s${n}`), { archived: false });
  await page.press('Choose all');
  await page.press('Archive');
  assert.equal(page.result(), 'Archived 120 sessions.');
  const inTheArchive = () => [...page.sessions.values()].filter((one) => one.archived).length;
  const { archiveSessions } = page.api;
  page.api.archiveSessions = async (...args) => { page.button('Stop').click(); return archiveSessions(...args); };
  await page.press('Undo');
  assert.equal(page.result(), 'Unarchived 50 sessions. Stopped: 70 not tried.');
  page.api.archiveSessions = async (...args) => { page.close(); return archiveSessions(...args); };
  await page.press('Undo');
  assert.equal(inTheArchive(), 20);
  page.api.archiveSessions = archiveSessions;
  const { action } = page.seen.notes.at(-1);
  assert.equal(action.still(), true);
  await action.run();
  assert.equal(inTheArchive(), 0);
  assert.equal(action.still(), false, 'offered only while there is something left');
});

test('a click counts for the session the button went down on, and Shift starts at the session that was chosen', async () => {
  const page = await openPage(['a', 'b', 'c', 'd'], { archived: false });
  const click = (row, more = {}) => { const at = { clientY: row * 32 + 5, target: page.list.children[0], ...more }; page.list.emit('mousedown', at); page.list.emit('click', at); };
  page.list.emit('mousedown', { clientY: 5, target: page.list.children[0] });
  page.root.all('.ts-sort')[0].click(); // by name, then turned round: another row is under the pointer
  page.root.all('.ts-sort')[0].click();
  page.list.emit('click', { clientY: 5, target: page.list.children[0] });
  assert.equal(page.chosen(), 'Nothing chosen');
  // d c b a. c is archived and leaves the filter; Shift then starts beside it and not at another session.
  const state = page.root.all('.gg-ref')[0];
  state.value = 'listed';
  state.emit('change');
  click(1);
  assert.match(page.chosen(), /^1 session chosen/);
  await page.press('Archive');
  click(1);
  assert.match(page.chosen(), /^1 session chosen/);
  click(2, { shiftKey: true });
  assert.match(page.chosen(), /^2 sessions chosen/);
});
