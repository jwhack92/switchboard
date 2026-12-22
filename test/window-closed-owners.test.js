'use strict';
// A window closes: the other windows stop showing its sessions as open in
// another window. The two halves, main.js and public/app.js, are cut out of
// the source (test-support/source-cut.js) and run against fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');

test('main: closing a window tells the others of each session it showed, then of the windows', () => {
  const sent = [];
  let closed;
  const released = [];
  const gone = [];
  load(cut('main.js', "win.on('closed', () => {", "registry.broadcast('windows-changed', registry.describeWindows());\n  return win;"), {
    file: 'main.js',
    globals: {
      win: { id: 2, on: (_event, fn) => { closed = fn; } },
      releaseFileWatchers() {},
      sessionHandover: { windowGone: (id) => { gone.push(id); } },
      sessionRestore: { windowGone: (id) => { gone.push(id); } },
      registry: {
        releaseWindow: (id) => { released.push(id); return ['a', 'b']; },
        broadcast: (channel, payload) => { sent.push([channel, { ...payload }]); },
        describeWindows: () => ({}),
      },
    },
  });
  closed();
  assert.deepEqual(released, [2]);
  assert.deepEqual(gone, [2, 2], 'no move to this window is waited for, and what it showed is forgotten');
  assert.deepEqual(sent, [
    ['session-owner-changed', { sessionId: 'a', windowId: null }],
    ['session-owner-changed', { sessionId: 'b', windowId: null }],
    ['windows-changed', {}],
  ]);
});

test('page: the sidebar is drawn again, once, when sessions come to or leave another window, and not for this one', () => {
  const draws = [];
  const timers = new Map();
  let ids = 0;
  let owner;
  const page = load(
    cut('public/app.js', 'let myWindowId = null;', '// Bridge functions for settings-panel.js')
    + cut('public/app.js', 'window.api.onSessionOwnerChanged(', 'window.api.onWindowsChanged('), {
      file: 'public/app.js',
      globals: {
        window: { api: { onSessionOwnerChanged: (fn) => { owner = fn; } } },
        setTimeout: (fn) => { timers.set(++ids, fn); return ids; },
        clearTimeout: (id) => { timers.delete(id); },
        projectsLoadedOnce: true, updateRunningIndicators() {}, clearNotifications() {}, sessionRestore: { check() {} },
        refreshSidebar: (how) => { draws.push({ ...how }); },
      },
    });
  peek(page, 'myWindowId = 1');
  const elsewhere = page.window._isOwnedElsewhere;
  const pass = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } return draws.splice(0).length; };

  owner({ sessionId: 'a', windowId: 2 });
  owner({ sessionId: 'b', windowId: 2 });
  assert.equal(elsewhere('a'), true);
  assert.equal(draws.length, 0);
  assert.equal(pass(), 1, 'one draw for both');

  owner({ sessionId: 'a', windowId: null });
  owner({ sessionId: 'b', windowId: null });
  assert.equal(elsewhere('a'), false);
  assert.equal(elsewhere('b'), false);
  // The project page is only patched, so nothing being typed there is lost.
  for (const fn of timers.values()) fn();
  assert.deepEqual(draws.splice(0), [{ reason: 'sessions' }]);
  timers.clear();

  owner({ sessionId: 'a', windowId: 1 });
  owner({ sessionId: 'a', windowId: null });
  assert.equal(pass(), 0, 'its own sessions carry no mark');

  page.projectsLoadedOnce = false;
  owner({ sessionId: 'a', windowId: 2 });
  assert.equal(pass(), 0, 'before the first load there is only an empty list to draw');
});
