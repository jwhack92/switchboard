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
    globals: { ...page.globals, ...layerKeys(), setTimeout: cb => timers.push(cb), clearTimeout() {}, ignoreHeldKey() {}, restoreFocusAfterAppDialog() {} },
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

test('a second press on the button that opened a menu closes it, and its click does not open it again', () => {
  const { app, listeners, runTimers } = boot();
  const inside = {};
  const button = { matches: (selector) => selector.startsWith('button'), contains: (el) => el === inside, getAttribute: () => null, getBoundingClientRect: () => ({ left: 0, top: 0, right: 10, bottom: 10 }), textContent: 'New' };
  const fire = (type, more) => {
    const e = { type, button: 0, target: inside, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; }, ...more };
    for (const l of [...listeners]) if (l.type === type) l.cb(e);
    return e.stopped;
  };
  const open = () => { app.showContextMenu([], { anchor: button }); runTimers(); };
  open();
  fire('pointerdown');
  assert.equal(fire('click', { detail: 1 }), true, 'the click of the press that closed it');
  assert.equal(fire('click', { detail: 1 }), false, 'the next one opens it');
  open();
  fire('pointerdown');
  assert.equal(fire('click', { detail: 0 }), false, 'a key is no such click');
  open();
  fire('pointerdown', { target: {} });
  assert.equal(fire('click', { detail: 1 }), false, 'nor is one after a press beside it');
  assert.deepEqual(listeners.filter((l) => l.type !== 'keydown'), []);
});
