'use strict';
// What the pages beside the sessions leave out while it says nothing, and what is behind the
// "…" of the message history (public/history-more.js). The menus in the real app: scripts/smoke/calm.js.

const test = require('node:test');
require('../test-support/quick-timers').restingHere(400); // for an answer that has come
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { historyMoreItems } = require('../public/history-more');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const labels = (state) => historyMoreItems({}, state).filter((item) => !item.sep).map((item) => item.label);

test('behind the dots of the message history: the bookmarks only while they have no button, and none for an agent', () => {
  assert.deepEqual(labels(), ['Export…', 'Bookmarks', 'Copy session ID', 'Close']);
  assert.deepEqual(labels({ hasMarks: true }), ['Export…', 'Copy session ID', 'Close']);
  assert.deepEqual(labels({ isAgent: true }), ['Export…', 'Copy agent ID', 'Close']);
  assert.deepEqual(labels({ refresh: { label: 'Refresh' } })[0], 'Refresh');
  const did = [];
  const act = Object.fromEntries(['save', 'marks', 'copyId', 'close'].map((name) => [name, () => did.push(name)]));
  for (const item of historyMoreItems(act)) item.onClick?.();
  assert.deepEqual(did, ['save', 'marks', 'copyId', 'close']);
});

test('a place is named once: over the keys of Help, not under each of them', () => {
  const { NOT_OVER_A_DIALOG, keysFor } = require('../public/keyboard-keys');
  const same = keysFor('win32').flatMap((group) => group.keys).filter(({ where }) => where === NOT_OVER_A_DIALOG);
  assert.ok(same.length > 5, 'the text that Help leaves out is the one the table has');
  assert.match(read('help-view.js'), /where !== window\.KeyboardKeys\.NOT_OVER_A_DIALOG/);
});

test('"…" over a plan or a note has the text and the path to copy, as the two buttons before', async () => {
  const copied = [];
  const icons = new Proxy({}, { get: () => () => '' });
  const window = { ICONS: icons, FileBrowser: { breadcrumbFor: () => null }, api: { canOpenInDefaultProgram: async () => true, listEditors: async () => ({ editors: [], chosen: null }), platform: 'linux' } };
  const context = vm.createContext({ window, copyText: (text) => copied.push(text), showContextMenu: (items) => items.filter(Boolean), setTimeout, console });
  vm.runInContext(read('file-menu.js'), context);
  const panel = { filePath: '/w/note.md', getContent: () => 'the text', lineInView: () => 3, showsText: () => true };
  const items = await window.FileMenu.showTextMenu({ isConnected: true }, [{ label: 'Wrap lines' }], panel);
  assert.equal(items[0].label, 'Wrap lines');
  for (const label of ['Copy the text', 'Copy path']) items.find((item) => item.label === label).onClick();
  assert.deepEqual(copied, ['the text', '/w/note.md']);
  // A picture has none: the entry would empty the clipboard.
  const picture = { filePath: '/w/pier.png', getContent: () => '', lineInView: () => null, showsText: () => false };
  assert.deepEqual(Array.from(await window.FileMenu.showTextMenu({ isConnected: true }, [], picture), ({ label }) => label), ['Open in its usual program', 'Show in folder', undefined, 'Copy path']);
});

test('a place that was found is not said under a name that says it already', () => {
  const { buildSearchPassage, setSearchPassages } = require('../public/search-view');
  const { El } = require('../test-support/viewer-page');
  globalThis.document = { createElement: (tag) => new El(tag) };
  try {
    setSearchPassages({ a: { snippet: '\u2026the  payment retries\u2026' }, b: { snippet: 'Who painted the payment desk?' }, c: { note: 'In folder payments' } }, ['payment']);
    assert.equal(buildSearchPassage('a', 'Rework the Payment retries'), null);
    assert.equal(buildSearchPassage('a').textContent, '\u2026the  payment retries\u2026', 'that of an earlier part has another name');
    assert.equal(buildSearchPassage('b', 'Rework the payment retries').textContent, 'Who painted the payment desk?');
    assert.equal(buildSearchPassage('c', 'In folder payments').textContent, 'In folder payments', 'why it was found is always said');
  } finally { setSearchPassages(); delete globalThis.document; }
});

test('two files with one name are told apart, the others say no place', () => {
  const { twins } = require('../public/note-list');
  const files = [{ n: 'CLAUDE.md' }, { n: 'MEMORY.md' }, { n: 'CLAUDE.md' }];
  assert.deepEqual(files.map(twins(files, (file) => file.n)), [true, false, true]);
});

test('Refresh of a history: only what is new, and null when the last message is not on the page read', () => {
  const { newSince } = require('../public/page-refresh');
  const entries = [{ uuid: 'a' }, { uuid: 'b' }, { type: 'summary' }, { uuid: 'c' }];
  assert.deepEqual(newSince(entries, 'b'), [{ uuid: 'c' }]);
  assert.deepEqual(newSince(entries, 'c'), []);
  assert.equal(newSince(entries, 'gone'), null);
  assert.equal(newSince(entries, undefined), null);
});
