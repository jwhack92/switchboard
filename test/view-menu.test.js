'use strict';

// The two menus above the Sessions list and the key for a Scratch session
// (public/view-menu.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../public/view-menu.js');

const OFF = { running: false, pinned: false, today: false, archived: false };
const NOW = 1800000000000;
const DAY = 86400000;
const labels = (items) => items.map((item) => item.label || (item.sep ? '-' : item.head));
const act = (calls) => new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args].join(' ')); } });

test('View menu: four checkboxes, how the list is grouped and ordered, one row for work with several sessions, then Session grid Ctrl+Shift+G, New window Ctrl+Shift+N, Re-sort now', () => {
  const calls = [];
  const items = V.items(OFF, act(calls), { keys: { grid: 'Ctrl+Shift+G', window: 'Ctrl+Shift+N' } });
  assert.deepEqual(labels(items), ['Running', 'Pinned', 'Today', 'Archived', 'Group by', 'Folder', 'State', 'Nothing',
    'Order', 'Last used', 'Name', 'By hand', '-', 'One row for work that goes on in a new session', '-', 'Session grid', 'New window', 'Re-sort now', 'Fold all groups', 'Unfold all groups']);
  assert.deepEqual(items.filter((item) => item.hint).map((item) => item.hint), ['Ctrl+Shift+G', 'Ctrl+Shift+N']);
  for (const item of items) item.onClick?.();
  assert.deepEqual(calls, ['toggle running', 'toggle pinned', 'toggle today', 'toggle archived', 'choose group folder', 'choose group state', 'choose group none',
    'choose order used', 'choose order name', 'choose order hand', 'oneRow', 'overview', 'newWindow', 'resort', 'fold true', 'fold false']);
  const disabled = (groups) => V.items(OFF, {}, { groups }).slice(-2).map((item) => item.disabled);
  assert.deepEqual([disabled({ open: true, folded: false }), disabled({ open: true, folded: true })], [[false, true], [false, false]]);
});

test('View menu: scripted runs have a line only when there are any, or while they are shown', () => {
  const calls = [];
  const items = (scripted) => V.items(OFF, act(calls), { scripted });
  assert.equal(labels(items({ count: 0, shown: false })).includes('Scripted runs'), false);
  const line = items({ count: 3, shown: false })[4];
  assert.deepEqual([line.label, line.hint], ['Scripted runs', '3']);
  line.onClick();
  assert.deepEqual(calls, ['scripted']);
  const shown = items({ count: 0, shown: true })[4];
  assert.equal(shown.label, 'Scripted runs');
  assert.notEqual(shown.icon, line.icon);
});

test('View menu: the labels in use are behind one line, ticked when the search has them', () => {
  const calls = [];
  const items = V.items(OFF, act(calls), { labels: { names: ['later', 'review'], on: ['review'] } });
  const line = items.find((item) => item.label === 'Labels');
  assert.equal(line.hint, 'review');
  assert.deepEqual(labels(line.submenu), ['later', 'review']);
  assert.notEqual(line.submenu[0].icon, line.submenu[1].icon);
  line.submenu[0].onClick();
  assert.deepEqual(calls, ['label later']);
  assert.equal(labels(V.items(OFF, act(calls))).includes('Labels'), false);
});

test('View menu: one grouping and one order is chosen, to the eye and to a screen reader', () => {
  const chosen = (view) => V.items(OFF, {}, { view }).filter((item) => item.role === 'menuitemradio' && item.checked).map((item) => item.label);
  assert.deepEqual(chosen(), ['Folder', 'Last used'], 'as ever');
  assert.deepEqual(chosen({ group: 'state', order: 'hand' }), ['State', 'By hand']);
  const [folder, state] = V.items(OFF, {}).filter((item) => item.role === 'menuitemradio');
  assert.notEqual(folder.icon, state.icon);
});

test('a checkbox that is on looks different from one that is off', () => {
  const [running, pinned, today] = V.items({ ...OFF, running: true }, {});
  assert.notEqual(running.icon, pinned.icon);
  assert.equal(pinned.icon, today.icon);
});

test('toggle combines as today', () => {
  assert.deepEqual(V.toggle({ running: false, pinned: true, today: true, archived: false }, 'running'), { running: true, pinned: false, today: true, archived: false });
  assert.deepEqual(V.toggle({ running: true, pinned: false, today: false, archived: true }, 'pinned'), { running: false, pinned: true, today: false, archived: true });
  assert.deepEqual(V.toggle({ ...OFF, running: true }, 'running'), OFF);
  assert.deepEqual(V.toggle({ ...OFF, running: true }, 'today'), { ...OFF, running: true, today: true });
});

test('plus menu: New session in a project…, New terminal, Add project…, and Message all sessions… with its key', () => {
  const calls = [];
  const items = V.plusItems(act(calls), { keys: { messageAll: 'Ctrl+Shift+Y' } });
  assert.deepEqual(labels(items), ['New session in a project…', 'New terminal', 'Add project…', '-', 'Message all sessions…']);
  assert.equal(items.at(-1).hint, 'Ctrl+Shift+Y');
  for (const item of items) item.onClick?.();
  assert.deepEqual(calls, ['pickFolder', 'terminal', 'addProject', 'messageAll']);
});

test('the folder list: the open ones in their order, the recent ones newest first, the rest behind "Other folders"', () => {
  const folder = (name, open, days) => ({ name, open, lastUsedMs: NOW - days * DAY });
  const picked = [];
  const items = V.folderItems([folder('old', false, 40), folder('b', true, 2), folder('week', false, 6), folder('a', true, 1),
    folder('older', false, 90), folder('yesterday', false, 1)], NOW, (f) => picked.push(f.name));
  assert.deepEqual(labels(items), ['b', 'a', '-', 'yesterday', 'week', '-', 'Other folders']);
  assert.deepEqual(labels(items.at(-1).submenu), ['old', 'older']);
  items[1].onClick();
  items.at(-1).submenu[0].onClick();
  assert.deepEqual(picked, ['a', 'old']);
});

test('the folder list with one kind of folder has no line around it, and an empty one says so', () => {
  assert.deepEqual(labels(V.folderItems([{ name: 'a', open: true, lastUsedMs: NOW }], NOW, () => {})), ['a']);
  const [none] = V.folderItems([], NOW, () => {});
  assert.equal(none.disabled, true);
});

test('a click on the menus while the page still loads does nothing: what they show comes with app.js', () => {
  const { cut, load } = require('../test-support/source-cut');
  const buttons = {}, listeners = {};
  const document = { getElementById: (id) => (buttons[id] ||= { classList: { toggle() {} } }), addEventListener: (type, run) => { listeners[type] = run; } };
  load(cut('public/view-menu.js', '(function () {'), { file: 'public/view-menu.js', globals: { window: { ListViews: require('../public/list-views') }, document, AppKeys: { onChange() {}, inBrackets: () => '', label: () => '' } } });
  for (const id of ['view-menu-btn', 'new-tmp-btn', 'new-menu-btn']) buttons[id].onclick?.({ detail: 1 });
  listeners.DOMContentLoaded();
  for (const id of ['view-menu-btn', 'new-tmp-btn', 'new-menu-btn']) assert.equal(typeof buttons[id].onclick, 'function', id);
});
