const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const P = require('../project-order');

test('mergeFolders: seeds an empty order, puts new folders in front in the order given, leaves known ones where they are', () => {
  assert.deepEqual(P.mergeFolders([], ['a', 'b']), { order: ['a', 'b'], changed: true });
  assert.deepEqual(P.mergeFolders(['a', 'b'], ['b', 'c', 'd', 'a']), { order: ['c', 'd', 'a', 'b'], changed: true });
  assert.deepEqual(P.mergeFolders(['a', 'b'], ['b', 'a']), { order: ['a', 'b'], changed: false });
});

test('mergeFolders: Scratch (a lastPaths folder) first appears at the end, then stays where it was dragged', () => {
  assert.deepEqual(P.mergeFolders(['a', 'b'], ['a', 'b', 'S', 'c'], { lastPaths: ['S'] }).order, ['c', 'a', 'b', 'S']);
  assert.deepEqual(P.mergeFolders(['S', 'a', 'b'], ['a', 'b', 'S'], { lastPaths: ['S'] }).order, ['S', 'a', 'b']);
});

test('mergeFolders: a folder listed twice is added once, anything that is not a path is ignored, a folder not listed stays', () => {
  assert.deepEqual(P.mergeFolders(['a'], ['b', 'b', '', null, 7, 'a']), { order: ['b', 'a'], changed: true });
  assert.deepEqual(P.mergeFolders([], ['a', 'a']), { order: ['a'], changed: true });
  assert.deepEqual(P.mergeFolders(['a', 'gone'], ['a']), { order: ['a', 'gone'], changed: false });
  assert.deepEqual(P.mergeFolders(['a'], undefined), { order: ['a'], changed: false });
  assert.deepEqual(P.mergeFolders([], []), { order: [], changed: false });
});

test('moveFolder: before another, to the end, an unknown path changes nothing', () => {
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'x', 'a'), ['a', 'b', 'c']);
});

test('moveFolder: a target that is not in the order, or is the folder itself, changes nothing; no target means the end', () => {
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'a', 'x'), ['a', 'b', 'c']);
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'b', 'b'), ['a', 'b', 'c']);
  assert.deepEqual(P.moveFolder(['a', 'b', 'c'], 'a', undefined), ['b', 'c', 'a']);
});

test('the store saves and broadcasts only on a change; a broken stored value reads as empty', () => {
  const saved = []; const sent = []; let stored = 'not an object';
  const st = P.createProjectOrder({ getSetting: () => stored, setSetting: (k, v) => { stored = v; saved.push([k, v]); }, broadcast: (...a) => sent.push(a) });
  assert.deepEqual(st.get(), []);
  st.sync(['a', 'b']); st.sync(['a', 'b']); st.move('b', 'a');
  assert.deepEqual(saved, [['sidebarProjectOrder', { v: 1, order: ['a', 'b'] }], ['sidebarProjectOrder', { v: 1, order: ['b', 'a'] }]]);
  assert.deepEqual(sent, [['project-order', ['a', 'b']], ['project-order', ['b', 'a']]]);
});

test('the store reads any other shape of stored value as empty', () => {
  for (const stored of [null, undefined, ['a'], { v: 2, order: ['a'] }, { v: 1, order: 'a' }, { v: 1, order: ['a', 3] }]) {
    const st = P.createProjectOrder({ getSetting: () => stored, setSetting: () => {}, broadcast: () => {} });
    assert.deepEqual(st.get(), [], JSON.stringify(stored));
  }
});

test('main.js: the three channels read, sync and move the stored order, and Scratch joins at the end', () => {
  const block = cut('main.js', '// --- IPC: project order ---', '// --- IPC: global stop');
  const handlers = {}; const rows = {}; const sent = [];
  load(block, {
    file: 'main.js',
    globals: {
      os, path,
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
      getSetting: (k) => (k in rows ? rows[k] : null),
      setSetting: (k, v) => { rows[k] = v; },
      registry: { broadcast: (...a) => sent.push(a) },
    },
    modules: { './project-order': null },
  });
  const scratch = path.join(os.homedir(), 'claude-tmp');
  assert.deepEqual(Object.keys(handlers).sort(), ['get-project-order', 'move-project', 'sync-project-order']);
  assert.deepEqual(handlers['get-project-order']({}), []);
  handlers['sync-project-order']({}, ['a']);
  assert.deepEqual(handlers['sync-project-order']({}, [scratch, 'a', 'b']), ['b', 'a', scratch]);
  assert.deepEqual(handlers['move-project']({}, scratch, 'b'), [scratch, 'b', 'a']);
  assert.deepEqual(handlers['get-project-order']({}), [scratch, 'b', 'a']);
  assert.deepEqual(rows.sidebarProjectOrder, { v: 1, order: [scratch, 'b', 'a'] });
  assert.equal(sent.length, 3);
});
