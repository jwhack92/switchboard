'use strict';
// A context menu closed before its listeners were added must not leave them
// behind: the key one stops every Escape in the window, and nothing would take
// it off. The block of public/projects-view.js runs against a fake document.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const MENUS = cut('public/projects-view.js', 'function closeContextMenu()', ' * Every folder a terminal can open in');

function boot() {
  const listeners = [];
  const timers = [];
  const element = () => ({
    style: {}, children: [], appendChild(child) { this.children.push(child); }, remove() {},
    contains: () => false, offsetWidth: 10, offsetHeight: 10,
  });
  const app = load('let openCtxMenu = null;\n' + MENUS + '*/', {
    file: 'public/projects-view.js',
    globals: {
      document: {
        createElement: element, body: element(),
        addEventListener: (type, cb) => { if (!listeners.some(l => l.type === type && l.cb === cb)) listeners.push({ type, cb }); },
        removeEventListener: (type, cb) => {
          const i = listeners.findIndex(l => l.type === type && l.cb === cb);
          if (i !== -1) listeners.splice(i, 1);
        },
      },
      window: { innerWidth: 800, innerHeight: 600 },
      setTimeout: cb => timers.push(cb),
    },
  });
  const runTimers = () => { for (const cb of timers.splice(0)) cb(); };
  const escape = () => {
    let stopped = false;
    for (const l of [...listeners]) if (l.type === 'keydown') l.cb({ key: 'Escape', stopPropagation() { stopped = true; } });
    return stopped;
  };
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
  assert.equal(listeners.length, 2);
  assert.equal(escape(), true);
  assert.deepEqual(listeners, []);
});
