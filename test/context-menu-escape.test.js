'use strict';
// A context menu closed before its listeners were added must not leave them
// behind: the key one would take every Escape in the window, and nothing would
// take it off. The blocks of public/projects-view.js and public/menu-keys.js
// run in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { layerKeys } = require('../test-support/layer-keys');

const KEYS = cut('public/menu-keys.js', 'function holdMenuKeys(');
const MENUS = cut('public/projects-view.js', 'function closeContextMenu()', '/**\n * Every folder a terminal can open in');

function boot() {
  const page = keyPage();
  const timers = [];
  const listeners = [];
  const { addEventListener, removeEventListener } = page.document;
  page.document.addEventListener = (type, cb, ...rest) => {
    if (!listeners.some(l => l.type === type && l.cb === cb)) listeners.push({ type, cb });
    addEventListener(type, cb, ...rest);
  };
  page.document.removeEventListener = (type, cb, ...rest) => {
    const i = listeners.findIndex(l => l.type === type && l.cb === cb);
    if (i !== -1) listeners.splice(i, 1);
    removeEventListener(type, cb, ...rest);
  };
  const app = load('let openCtxMenu = null, submenuTimer = 0;\n' + KEYS + MENUS, {
    file: 'public/projects-view.js',
    globals: { escapeHtml: (text) => text, ...page.globals, ...layerKeys(), setTimeout: cb => timers.push(cb), clearTimeout() {}, ignoreHeldKey() {}, restoreFocusAfterAppDialog() {} },
  });
  const runTimers = () => { for (const cb of timers.splice(0)) cb(); };
  /** Whether the menu took the key. */
  const escape = () => page.press('Escape').defaultPrevented;
  return { app, listeners, runTimers, escape };
}

test('a menu closed at once leaves Escape alone', () => {
  const { app, listeners, runTimers, escape } = boot();
  app.showContextMenu([]);
  app.closeContextMenu();
  runTimers();
  assert.deepEqual(listeners, []);
  assert.equal(escape(), false);
});

test('Escape closes an open menu, and only then is it taken', () => {
  const { app, runTimers, escape } = boot();
  app.showContextMenu([]);
  runTimers();
  assert.equal(escape(), true);
  assert.equal(escape(), false);
});

test('a menu that replaces another before the listeners were added still closes with Escape', () => {
  const { app, listeners, runTimers, escape } = boot();
  app.showContextMenu([]);
  app.showContextMenu([]);
  runTimers();
  assert.deepEqual(listeners.map(l => l.type).sort(), ['focusin', 'keydown', 'pointerdown'], 'those of one menu');
  assert.equal(escape(), true);
  assert.deepEqual(listeners, []);
});

test('a line that is known late is written into the open menu, and can be chosen only then', () => {
  const { app } = boot();
  let write;
  const did = [];
  const menu = app.showContextMenu([{ label: 'Bring in…', hint: 'looking…', disabled: true, onRow: (change) => { write = change; }, onClick: () => did.push('one') }, { label: 'Next' }]);
  const [row] = menu.children;
  row._press();
  assert.deepEqual([did, row.getAttribute('aria-disabled')], [[], 'true']);
  write({ label: 'Bring in main…', hint: '2 behind', disabled: false });
  assert.deepEqual([/Bring in main….*2 behind/.test(row.innerHTML), row.getAttribute('aria-disabled') ?? null, menu.children.length], [true, null, 2]);
  row._press();
  assert.deepEqual(did, ['one']);
});
