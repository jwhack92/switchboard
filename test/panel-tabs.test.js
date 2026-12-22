'use strict';
// public/panel-tabs.js: the tabs and history of one session's side panel.

const test = require('node:test');
const assert = require('node:assert/strict');

const { createPanelTabs } = require('../public/panel-tabs');

const names = model => model.tabs.map(tab => tab.filePath || tab.diffId || `folder:${tab.path}`);

test('the same path is one tab; case and separators fold on win32 only', () => {
  const posix = createPanelTabs();
  const first = posix.openFile('/work/a.js');
  assert.equal(posix.openFile('/work/a.js'), first);
  assert.notEqual(posix.openFile('/work/A.js'), first);
  assert.equal(posix.tabs.length, 2);

  const win = createPanelTabs({ foldCase: true });
  const one = win.openFile('C:\\work\\a.js');
  assert.equal(win.openFile('c:/work/A.js'), one);
  assert.equal(win.tabs.length, 1);
});

test('above 8 clean files the least recently shown one closes', () => {
  const removed = [];
  const model = createPanelTabs({ onRemove: tab => removed.push(tab.filePath) });
  for (let i = 1; i <= 8; i++) model.openFile(`/f${i}`);
  model.openFile('/f1');                 // shown again, so f2 is now the oldest
  model.openFile('/f9');
  assert.deepEqual(removed, ['/f2']);
  assert.equal(model.tabs.length, 8);
  assert.equal(model.active.filePath, '/f9');
});

test('a tab with edits, the active one and a diff never close by themselves', () => {
  const model = createPanelTabs();
  for (let i = 1; i <= 8; i++) model.openFile(`/f${i}`).dirty = true;
  model.openFile('/f9').dirty = true;
  assert.equal(model.tabs.length, 9);

  const mixed = createPanelTabs({ maxClean: 1 });
  mixed.openDiff({ diffId: 'd1' });
  mixed.openFile('/edited').dirty = true;
  mixed.openFile('/a');
  mixed.openFile('/b');
  assert.deepEqual(names(mixed), ['d1', '/edited', '/b']);
});

test('back and forward walk files and folders; something new drops the forward part', () => {
  const model = createPanelTabs();
  model.openFolder({ root: '/work', path: '' });
  model.openFile('/work/a');
  model.openFolder({ root: '/work', path: 'docs' });
  assert.equal(model.tabs.length, 2, 'one folder view');
  assert.equal(model.canBack(), true);
  assert.equal(model.canForward(), false);

  assert.equal(model.back().filePath, '/work/a');
  assert.equal(model.back().path, '');
  assert.equal(model.back(), null);
  assert.equal(model.forward().filePath, '/work/a');
  assert.equal(model.forward().path, 'docs');
  model.back();
  model.openFile('/work/b');
  assert.equal(model.canForward(), false);
  assert.equal(model.back().filePath, '/work/a');
});

test('back reaches a closed file and opens it again', () => {
  const model = createPanelTabs();
  model.openFile('/a');
  const b = model.openFile('/b');
  model.close(b);
  assert.equal(model.active.filePath, '/a');
  assert.equal(model.canBack(), true);
  assert.equal(model.back().filePath, '/b');
  assert.deepEqual(names(model), ['/a', '/b']);
  assert.equal(model.back().filePath, '/a');
});

test('the history is capped', () => {
  const model = createPanelTabs({ maxHistory: 3 });
  for (const name of ['/a', '/b', '/c', '/d']) model.openFile(name);
  assert.equal(model.back().filePath, '/c');
  assert.equal(model.back().filePath, '/b');
  assert.equal(model.back(), null);
});

test('closing a diff returns to what was on screen', () => {
  const hidden = createPanelTabs();
  const d = hidden.openDiff({ diffId: 'd1' });
  assert.equal(hidden.visible, true);
  hidden.closeDiff(d);
  assert.equal(hidden.visible, false);
  assert.equal(hidden.tabs.length, 0);

  const closedPanel = createPanelTabs();
  closedPanel.openFile('/a');
  closedPanel.hide();
  closedPanel.closeDiff(closedPanel.openDiff({ diffId: 'd1' }));
  assert.equal(closedPanel.visible, false);
  assert.equal(closedPanel.active.filePath, '/a', 'the file is still there to show again');

  const overFile = createPanelTabs();
  overFile.openFile('/a');
  overFile.openFile('/b');
  overFile.openDiff({ diffId: 'd1' });
  overFile.closeDiff(overFile.tabs.at(-1));
  assert.equal(overFile.visible, true);
  assert.equal(overFile.active.filePath, '/b');
});

test('a diff closed out of turn passes on what was behind it', () => {
  const model = createPanelTabs();
  model.openFile('/a');
  model.openFile('/b');
  model.activate(model.tabs[0]);
  const first = model.openDiff({ diffId: 'd1' });
  const second = model.openDiff({ diffId: 'd2' });
  model.closeDiff(first);
  assert.equal(model.active, second, 'the one on screen stays');
  model.closeDiff(second);
  assert.equal(model.active.filePath, '/a');
});

test('hiding drops the diffs and keeps the files; a new diff replaces the answered ones', () => {
  const model = createPanelTabs();
  model.openFile('/a');
  const done = model.openDiff({ diffId: 'd1' });
  done.resolved = true;
  model.openDiff({ diffId: 'd2' });
  assert.deepEqual(names(model), ['/a', 'd2']);
  model.closeDiff(model.active);
  assert.equal(model.active.filePath, '/a');

  model.openDiff({ diffId: 'd3' });
  model.openDiff({ diffId: 'd4' });
  model.hide();
  assert.equal(model.visible, false);
  assert.deepEqual(names(model), ['/a']);
});

test('a path that main resolved replaces the one asked for, and merges with an open tab', () => {
  const model = createPanelTabs({ foldCase: true });
  const real = model.openFile('C:\\real\\a.js');
  const linked = model.openFile('C:\\link\\a.js');
  assert.equal(model.settlePath(linked, 'C:\\real\\a.js'), real);
  assert.deepEqual(names(model), ['C:\\real\\a.js']);
  assert.equal(model.active, real);
  const b = model.openFile('C:\\link\\b.js');
  assert.equal(model.settlePath(b, 'C:\\real\\b.js'), b);
  assert.equal(b.filePath, 'C:\\real\\b.js');
  assert.equal(model.back(), real);
  assert.equal(model.forward(), b);
});

test('a rename moves the folder tab and the folders of the history, also when the root itself moves', () => {
  const moved = (from, to) => path => (path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path);
  const model = createPanelTabs();
  model.openFolder({ root: '/w', path: 'a/old' });
  model.openFolder({ root: '/w/', path: 'a/old/sub' });
  model.openFolder({ root: '/w', path: 'older' });
  assert.equal(model.rename(moved('/q', '/r')), false);
  assert.equal(model.rename(moved('/w/a/old', '/w/a/new')), false, 'only the history moved');
  assert.equal(model.back().path, 'a/new/sub');
  assert.equal(model.back().path, 'a/new');
  assert.equal(model.rename(moved('/w/a', '/w/b')), true);
  assert.deepEqual([model.active.root, model.active.path], ['/w', 'b/new']);
  assert.equal(model.rename(moved('/w', '/x')), true);
  assert.deepEqual([model.active.root, model.active.path], ['/x', 'b/new']);
  assert.equal(model.forward().root, '/x/');
});
