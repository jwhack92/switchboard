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

test('View menu: four checkboxes, the grid and the windows, then what otherwise only a key opens', () => {
  const calls = [];
  const items = V.items(OFF, act(calls));
  assert.deepEqual(labels(items), ['Running', 'Pinned', 'Today', 'Archived', '-', 'Session grid', 'New window', '-', 'Quick switcher', 'Needs you', 'Since you were away', 'More']);
  assert.deepEqual(items.filter((item) => item.hint).map((item) => item.hint), ['Ctrl+Shift+G', 'Ctrl+Shift+N', 'Ctrl+Shift+P', 'Ctrl+Shift+A', 'Ctrl+Shift+S']);
  assert.deepEqual(V.items({ ...OFF, today: true }, act([])).slice(0, 6).map((item) => item.checked), [false, false, true, false, undefined, undefined]);
  const more = items.at(-1).submenu;
  assert.deepEqual(labels(more), ['Back', 'Forward', '-', 'Scheduled tasks', 'Sort the list now']);
  for (const item of [...items, ...more]) item.onClick?.();
  assert.deepEqual(calls, ['toggle running', 'toggle pinned', 'toggle today', 'toggle archived', 'overview', 'newWindow', 'switcher', 'needsYou', 'away',
    'back', 'forward', 'schedules', 'resort']);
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
  assert.deepEqual([line.checked, shown.checked], [false, true]);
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

test('plus menu: a session with a first message, in a folder, a terminal; then a folder for the list', () => {
  const calls = [];
  const items = V.plusItems(act(calls));
  assert.deepEqual(labels(items), ['New session with a first message…', 'New session in a folder…', 'New terminal', '-', 'Add folder…']);
  assert.equal(items[0].hint, 'Ctrl+Shift+B');
  for (const item of items) item.onClick?.();
  assert.deepEqual(calls, ['startField', 'pickFolder', 'terminal', 'addFolder']);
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

test('isScratchKey: Ctrl+Shift+T yes; Ctrl+T no; Ctrl+Shift+Alt+T no; Cmd+Shift+T on mac', () => {
  const key = (more) => ({ code: 'KeyT', key: 'T', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more });
  assert.equal(V.isScratchKey(key({ ctrlKey: true, shiftKey: true }), false), true);
  assert.equal(V.isScratchKey(key({ ctrlKey: true }), false), false);
  assert.equal(V.isScratchKey(key({ ctrlKey: true, shiftKey: true, altKey: true }), false), false);
  assert.equal(V.isScratchKey(key({ metaKey: true, shiftKey: true }), true), true);
  assert.equal(V.isScratchKey(key({ ctrlKey: true, shiftKey: true }), true), false);
  assert.equal(V.isScratchKey(key({ code: 'KeyG', ctrlKey: true, shiftKey: true }), false), false);
});
