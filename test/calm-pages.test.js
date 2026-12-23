'use strict';
// What the pages beside the sessions leave out while it says nothing, and what is behind the
// "…" of the message history (public/history-more.js). The menus in the real app: scripts/smoke/calm.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { historyMoreItems } = require('../public/history-more');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const labels = (state) => historyMoreItems({}, state).map((item) => item.label);

test('behind the dots of the message history: the bookmarks only while they have no button, and none for an agent', () => {
  assert.deepEqual(labels(), ['Export…', 'Bookmarks', 'Copy session ID']);
  assert.deepEqual(labels({ hasMarks: true }), ['Export…', 'Copy session ID']);
  assert.deepEqual(labels({ isAgent: true }), ['Export…', 'Copy agent ID']);
  const did = [];
  for (const item of historyMoreItems({ save: () => did.push('save'), marks: () => did.push('marks'), copyId: () => did.push('id') })) item.onClick();
  assert.deepEqual(did, ['save', 'marks', 'id']);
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
