'use strict';
// A drag changes a pane's size on every frame, and each change of the column
// or row count is a SIGWINCH the CLI answers with a full redraw. One drag must
// reach the terminal as one resize.

const test = require('node:test');
const assert = require('node:assert/strict');

const { fitWhenSettled, safeFit, RESIZE_SETTLE_MS } = require('../public/terminal-manager');
const { HURRY_MS } = require('../session-output');
const { cut, load } = require('../test-support/source-cut');

function makeEntry() {
  const resizes = [];
  const container = { getBoundingClientRect: () => ({ top: 0, bottom: 800 }) };
  const screen = { getBoundingClientRect: () => ({ top: 0, height: 600 }) };
  const entry = {
    closed: false,
    cols: 100,
    fitAddon: { proposeDimensions: () => ({ cols: entry.cols, rows: 40 }), fit() {} },
    terminal: {
      rows: 40,
      element: { querySelector: () => screen, closest: () => container },
      resize(cols, rows) { resizes.push([cols, rows]); },
    },
  };
  return { entry, resizes };
}

test('main hears that a new size comes before it comes, all through a drag, and never more often than it needs', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e6 });
  const { entry, resizes } = makeEntry();
  const { entry: other } = makeEntry();
  const said = [];
  globalThis.window = { api: { sizesSoon: () => { assert.deepEqual(resizes, []); said.push(Date.now()); } } };
  t.after(() => { delete globalThis.window; });
  for (let i = 0; i < 60; i++) {
    entry.cols = 100 + i;
    fitWhenSettled(entry);
    fitWhenSettled(other);
    t.mock.timers.tick(16);
  }
  const last = Date.now() - 16;
  assert.equal(said[0], 1e6);
  assert.ok(said.length <= 10, `${said.length} times in a second`);
  said.forEach((at, i) => assert.ok((said[i + 1] ?? last + RESIZE_SETTLE_MS) - at < HURRY_MS, 'main holds nothing until the size is there'));
  t.mock.timers.tick(RESIZE_SETTLE_MS);
  assert.equal(resizes.length, 1);
});

test('a drag ends in one resize, to the final size', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { entry, resizes } = makeEntry();
  for (let i = 0; i < 60; i++) {
    entry.cols = 100 + i;
    fitWhenSettled(entry);
    t.mock.timers.tick(16);
  }
  assert.deepEqual(resizes, [], 'nothing while the size is still changing');
  t.mock.timers.tick(RESIZE_SETTLE_MS);
  assert.deepEqual(resizes, [[159, 40]]);
});

test('a dead session, still on screen behind its exit banner, is fitted as well', (t) => {
  // Its last lines are what the user is reading, and a pane that got lower
  // clips them until the fit.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { entry, resizes } = makeEntry();
  entry.closed = true;
  entry.cols = 80;
  fitWhenSettled(entry);
  t.mock.timers.tick(RESIZE_SETTLE_MS);
  assert.deepEqual(resizes, [[80, 40]]);
});

test('closing a session view drops its waiting fit', () => {
  const teardown = cut('public/terminal-manager.js', 'function teardownSessionView(', '// Did the user end this session');
  assert.match(teardown, /clearTimeout\(entry\._fitTimer\)/);
});

test('the pane observer waits too: one resize for a whole drag', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { entry, resizes } = makeEntry();
  let sizeChanged = null;
  const frames = [];
  load(cut('public/terminal-manager.js', "if (typeof ResizeObserver === 'function')", 'openSessions.set(sessionId, entry);'), {
    file: 'public/terminal-manager.js',
    globals: {
      ResizeObserver: class { constructor(cb) { sizeChanged = cb; } observe() {} },
      entry, container: {}, fitWhenSettled, safeFit,
      requestAnimationFrame: cb => frames.push(cb), cancelAnimationFrame() {},
    },
  });
  for (let i = 0; i < 60; i++) {
    entry.cols = 100 + i;
    sizeChanged();
    frames.splice(0).forEach(cb => cb());
    t.mock.timers.tick(16);
  }
  assert.deepEqual(resizes, [], 'nothing while the size is still changing');
  t.mock.timers.tick(RESIZE_SETTLE_MS);
  assert.deepEqual(resizes, [[159, 40]]);
});

test('a task log waits as well, then gets its own fit: scrolled and repainted', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const src = cut('public/task-runner.js', "window.addEventListener('resize'");
  const fitted = [];
  let handler = null;
  load(src, {
    file: 'public/task-runner.js',
    globals: {
      window: { addEventListener: (_type, cb) => { handler = cb; } },
      activeTaskView: { projectPath: 'p', label: 'l' },
      taskViewKey: (p, l) => p + l,
      taskLogViews: new Map([['pl', { name: 'the log' }]]),
      fitWhenSettled, fitTaskLog: entry => fitted.push(entry.name),
    },
  });
  handler(); handler();
  assert.deepEqual(fitted, []);
  t.mock.timers.tick(RESIZE_SETTLE_MS);
  assert.deepEqual(fitted, ['the log']);
});

test('the window resize handler waits too, for the pane or panes on screen', () => {
  const block = cut('public/app.js', "window.addEventListener('resize'", '// --- Tab switching ---');
  const run = (gridViewActive) => {
    const fitted = [];
    let handler = null;
    load(block, {
      file: 'public/app.js',
      globals: {
        window: { addEventListener: (_type, cb) => { handler = cb; } },
        openSessions: new Map([['a', 'entry a'], ['b', 'entry b']]),
        activeSessionId: 'b', gridViewActive,
        fitWhenSettled: entry => fitted.push(entry),
      },
    });
    handler();
    return fitted;
  };
  assert.deepEqual(run(false), ['entry b']);
  assert.deepEqual(run(true), ['entry a', 'entry b']);
});
