'use strict';

// The two menus above the Sessions list and the key for a Scratch session
// (public/view-menu.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../public/view-menu.js');

const OFF = { running: false, pinned: false, today: false, archived: false };
const NOW = 1800000000000;
const DAY = 86400000;
const TEXTS = { label: 'Descriptions by Haiku', isOn: true, hint: '$0.04 today', title: 'It says.', onRow() {} };
const labels = (items) => items.map((item) => item.label || (item.sep ? '-' : item.head));
const act = (calls) => new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args].join(' ')); } });

/** What stands behind an entry, by its label. */
const behind = (items, label) => items.find((item) => item.label === label).submenu;
/** With those behind other entries. */
const all = (items) => items.flatMap((item) => (item.submenu ? [item, ...all(item.submenu)] : [item]));

test('View menu: four checkboxes, how the list is put together, the grid and the windows, then what otherwise only a key opens', () => {
  const calls = [];
  const keys = { grid: 'Ctrl+Shift+G', window: 'Ctrl+Shift+N', switcher: 'Ctrl+Shift+P', answers: 'Ctrl+Shift+A', away: 'Ctrl+Shift+S', back: 'Alt+Left', forward: 'Alt+Right' };
  const items = V.items(OFF, act(calls), { keys });
  assert.deepEqual(labels(items), ['Running', 'Pinned', 'Today', 'Archived', 'Group and order', '-', 'Session grid', 'New window', 'Quick switcher', 'Needs you', 'Since you were away', 'More']);
  assert.deepEqual(items.filter((item) => item.hint).map((item) => item.hint), ['Folder, last used', 'Ctrl+Shift+G', 'Ctrl+Shift+N', 'Ctrl+Shift+P', 'Ctrl+Shift+A', 'Ctrl+Shift+S']);
  assert.deepEqual(V.items({ ...OFF, today: true }, act([])).slice(0, 6).map((item) => item.checked), [false, false, true, false, undefined, undefined]);
  assert.deepEqual(labels(behind(items, 'Group and order')), ['Active sessions on top', 'Group by', 'Folder', 'State', 'Nothing', 'Order', 'Last used', 'Name', 'By hand', '-', 'One row for work that goes on in a new session',
    '-', 'Sort the list now', 'Fold all groups', 'Unfold all groups']);
  const more = behind(items, 'More');
  assert.deepEqual(labels(more), ['Back', 'Forward', '-', 'Cloud sessions', 'Scheduled tasks', 'Tidy up sessions…']);
  assert.deepEqual(more.filter((item) => item.hint).map((item) => item.hint), ['Alt+Left', 'Alt+Right']);
  for (const item of all(items)) item.onClick?.();
  assert.deepEqual(calls, ['toggle running', 'toggle pinned', 'toggle today', 'toggle archived', 'onTop', 'choose group folder', 'choose group state', 'choose group none',
    'choose order used', 'choose order name', 'choose order hand', 'oneRow', 'resort', 'fold true', 'fold false', 'overview', 'newWindow', 'switcher', 'needsYou', 'away',
    'back', 'forward', 'cloud', 'schedules', 'tidy']);
  const disabled = (groups) => behind(V.items(OFF, {}, { groups }), 'Group and order').slice(-2).map((item) => item.disabled);
  assert.deepEqual([disabled({ open: true, folded: false }), disabled({ open: true, folded: true })], [[false, true], [false, false]]);
});

test('View menu: Shift turns a filter round, and its line says so in its place', () => {
  const calls = [];
  const items = V.items({ ...OFF, running: 'not', pinned: true }, act(calls), { hasScheduled: true });
  assert.deepEqual(items.slice(0, 4).map((item) => [item.label, item.checked, item.hint]), [['Not running', true, undefined], ['Pinned', true, 'Shift+click: not'], ['Today', false, undefined], ['Archived', false, undefined]]);
  assert.equal(new Set(items.slice(0, 3).map((item) => item.icon)).size, 3, 'on, off and turned round look different');
  const scheduled = behind(items, 'More')[0];
  assert.equal(scheduled.label, 'From a schedule');
  for (const item of [items[0], items[1], items[2], scheduled]) item.onShift();
  assert.deepEqual(calls, ['turn running', 'turn pinned', 'turn today', 'turn scheduled']);
  assert.equal(items[3].onShift, undefined, 'archived ones are left out without a filter');
  assert.equal(labels(all(V.items(OFF, {}))).includes('From a schedule'), false, 'nobody without a schedule has the line');
  assert.equal(behind(V.items({ ...OFF, scheduled: 'not' }, {}), 'More')[0].label, 'Not from a schedule');
});

test('a filter goes on, off and round, and only two that leave nothing together replace each other', () => {
  assert.deepEqual(V.turn(OFF, 'running'), { ...OFF, running: 'not' });
  assert.deepEqual(V.turn({ ...OFF, running: 'not' }, 'running'), { ...OFF, running: true });
  assert.deepEqual(V.turn({ ...OFF, running: 'not', pinned: true }, 'running'), { ...OFF, running: true, pinned: false });
  assert.deepEqual(V.toggle({ ...OFF, running: 'not' }, 'running'), OFF);
  assert.deepEqual(V.toggle({ ...OFF, running: 'not' }, 'pinned'), { ...OFF, running: 'not', pinned: true });
  assert.deepEqual(V.turn({ ...OFF, running: true }, 'pinned'), { ...OFF, running: true, pinned: 'not' });
});

test('View menu: the voice stands behind "More", ticked while it is on, and cannot be pressed where the computer has none', () => {
  const calls = [];
  const line = (voice) => behind(V.items(OFF, act(calls), { voice }), 'More').at(-1);
  assert.deepEqual([line({ on: true, available: true }).checked, line({ on: false, available: true }).checked], [true, false]);
  line({ on: false, available: true }).onClick();
  assert.deepEqual(calls, ['voice']);
  assert.equal(line({ on: false, available: false }).disabled, true);
  assert.equal(line(null).label, 'Tidy up sessions…');
});

test('View menu: no more than eleven entries come before "More", also with labels, scripted runs and the descriptions', () => {
  const items = V.items(OFF, {}, { scripted: { count: 3, shown: true }, labels: { names: ['later'], on: [] }, texts: TEXTS });
  assert.ok(labels(items).filter((label) => label !== '-').indexOf('More') <= 11);
});

test('View menu: the descriptions on the cards have a tick and what they cost, which goes on in the open menu; without cards no line', () => {
  const calls = [];
  let tell;
  const items = V.items(OFF, act(calls), { texts: { ...TEXTS, onRow: (write) => { tell = write; } } });
  assert.deepEqual(labels(items).slice(4, 7), ['Group and order', 'Descriptions by Haiku', '-']);
  const line = items[5];
  assert.deepEqual([line.checked, line.role, line.hint, line.title], [true, 'menuitemcheckbox', '$0.04 today', 'It says.']);
  line.onClick();
  assert.deepEqual(calls, ['texts Descriptions by Haiku']);
  const written = [];
  line.onRow((change) => written.push(change));
  tell({ ...TEXTS, isOn: false, hint: '$0.05 today' });
  assert.deepEqual([written[0].checked, written[0].hint], [false, '$0.05 today']);
  assert.notEqual(written[0].icon, line.icon);
  for (const more of [{ texts: null }, { texts: TEXTS, onTop: false }]) assert.ok(!labels(all(V.items(OFF, {}, more))).includes('Descriptions by Haiku'));
});

test('View menu: scripted runs have a line only when there are any, or while they are shown', () => {
  const calls = [];
  const items = (scripted) => behind(V.items(OFF, act(calls), { scripted }), 'More');
  assert.equal(labels(items({ count: 0, shown: false })).includes('Scripted runs'), false);
  const line = items({ count: 3, shown: false })[0];
  assert.deepEqual([line.label, line.hint], ['Scripted runs', '3']);
  line.onClick();
  assert.deepEqual(calls, ['scripted']);
  const shown = items({ count: 0, shown: true })[0];
  assert.equal(shown.label, 'Scripted runs');
  assert.notEqual(shown.icon, line.icon);
  assert.deepEqual([line.checked, shown.checked], [false, true]);
});

test('View menu: the labels in use are behind one line, ticked when the search has them', () => {
  const calls = [];
  const items = behind(V.items(OFF, act(calls), { labels: { names: ['later', 'review'], on: ['review'] } }), 'More');
  const line = items.find((item) => item.label === 'Labels');
  assert.equal(line.hint, 'review');
  assert.deepEqual(labels(line.submenu), ['later', 'review']);
  assert.notEqual(line.submenu[0].icon, line.submenu[1].icon);
  line.submenu[0].onClick();
  assert.deepEqual(calls, ['label later']);
  assert.equal(labels(all(V.items(OFF, act(calls)))).includes('Labels'), false);
});

test('View menu: one grouping and one order is chosen, to the eye and to a screen reader', () => {
  const chosen = (view) => all(V.items(OFF, {}, { view })).filter((item) => item.role === 'menuitemradio' && item.checked).map((item) => item.label);
  assert.deepEqual(chosen(), ['Folder', 'Last used'], 'as ever');
  assert.deepEqual(chosen({ group: 'state', order: 'hand' }), ['State', 'By hand']);
  const [folder, state] = all(V.items(OFF, {})).filter((item) => item.role === 'menuitemradio');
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

test('plus menu: a session with a first message, in a folder, a terminal; then a folder for the list, and a message to all', () => {
  const calls = [];
  const sets = [{ label: 'Save as a set…' }];
  const items = V.plusItems(act(calls), { keys: { start: 'Ctrl+Shift+B', messageAll: 'Ctrl+Shift+Y' }, sets });
  assert.equal(items.find((item) => item.label === 'Start sets').submenu, sets);
  assert.deepEqual(labels(items), ['New session with a first message…', 'New session in a folder…', 'Several attempts…', 'New cloud session…', 'New terminal', 'Start sets', '-', 'Add folder…', 'Message all sessions…']);
  assert.deepEqual([items[0].hint, items.at(-1).hint], ['Ctrl+Shift+B', 'Ctrl+Shift+Y']);
  for (const item of items) item.onClick?.();
  assert.deepEqual(calls, ['startField', 'pickFolder', 'attempts', 'cloudSession', 'terminal', 'addFolder', 'messageAll']);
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
