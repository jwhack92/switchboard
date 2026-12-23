'use strict';
// public/recent-files.js: which files a session had on screen last.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../public/recent-files');
const { cut, load } = require('../test-support/source-cut');

function make(options) {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
  return { kept, storage, store: createStore({ storage, ...options }) };
}

test('the last file is the first, each is in it once, and 30 are kept', () => {
  const { store } = make();
  for (let i = 1; i <= 40; i++) store.note('s', `/f${i}`);
  store.note('s', '/f20');
  const files = store.of('s');
  assert.equal(files.length, 30);
  assert.deepEqual(files.slice(0, 3), ['/f20', '/f40', '/f39']);
  assert.deepEqual(store.of('other'), []);
});

test('on Windows two spellings are one file, elsewhere two', () => {
  const win = make({ foldCase: true }).store;
  const posix = make().store;
  for (const store of [win, posix]) for (const file of ['C:\\W\\a.js', 'c:/w/A.js']) store.note('s', file);
  assert.deepEqual(win.of('s'), ['c:/w/A.js']);
  assert.equal(posix.of('s').length, 2);
});

test('the sessions used last are kept, a new id takes the files along', () => {
  const { store } = make();
  for (let i = 1; i <= 70; i++) store.note(`s${i}`, '/a');
  assert.deepEqual([store.of('s10'), store.of('s11')], [[], ['/a']]);
  store.rekey('s70', 'new');
  assert.deepEqual([store.of('s70'), store.of('new')], [[], ['/a']]);
});

test('a store that is broken, full or not allowed costs only the list', () => {
  const { kept, store } = make();
  for (const broken of ['{', '7', '[1, null, {"id": 3}]', '[{"id": "s", "files": [7, null]}]']) {
    kept.set('recentFiles', broken);
    assert.deepEqual(store.of('s'), [], broken);
  }
  store.note('s', '/a');
  assert.deepEqual(store.of('s'), ['/a']);
  const full = createStore({ storage: { getItem: () => null, setItem() { throw new Error('QuotaExceededError'); } } });
  full.note('s', '/a');
});

test('the file gets the keyboard, unless the user has gone to something else while it was read', async () => {
  for (const goesOn of [false, true]) {
    let arrives;
    let focused = 0;
    const page = load(cut('public/recent-files.js', 'async function go(index) {', "input.addEventListener('input', render);"), {
      file: 'public/recent-files.js',
      globals: {
        shown: [{ filePath: '/a' }], sessionId: 's', sessionOnScreen: () => 's', close() {}, document: { activeElement: 'body' },
        openFileInPanel: () => new Promise((resolve) => { arrives = resolve; }), focusPanel: () => { focused += 1; },
      },
    });
    const gone = page.go(0);
    if (goesOn) page.document.activeElement = 'terminal';
    arrives();
    await gone;
    assert.equal(focused, goesOn ? 0 : 1);
  }
});
