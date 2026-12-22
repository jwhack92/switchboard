'use strict';
// How main.js drives session-restore.js: the text of main.js, cut out by
// markers (test-support/source-cut.js) and run against fakes. The registry,
// the controller and the pty guard are the real ones; Electron, the settings
// table and the terminals are not. What is asserted is what lands in the
// settings row.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { cut, load, peek } = require('../test-support/source-cut');
const { SNAPSHOT_DEBOUNCE_MS } = require('../session-restore');

const BLOCKS = {
  registry: ['window-registry.js', "const { BrowserWindow } = require('electron');", null],
  controller: ['main.js', "const { createRestoreController } = require('./session-restore');", 'function isOnSomeDisplay(x, y) {'],
  windowEvents: ['main.js', "win.on('resize', saveWindowLayout);", "registry.broadcast('windows-changed', registry.describeWindows());\n  return win;"],
  beforeQuit: ['main.js', "app.on('before-quit', () => {", "app.on('will-quit', () => {"],
  defaults: ['main.js', 'const SETTING_DEFAULTS = {', "// The settings panel needs the app's real defaults"],
  transitions: ['main.js', 'sessionTransitions.init({', 'log.info(`[clear-detect]'],
  exit: ['main.js', 'ptyProcess.onExit(({ exitCode, signal }) => {', 'if (sessionOptions?.forkFrom) {\n    log.info(`[fork-spawn]'],
  lock: ['main.js', 'const gotSingleInstanceLock = app.requestSingleInstanceLock();', '// Focus the existing window when a second launch is attempted.'],
};
const run = (name, globals, modules) => {
  const [file, start, end] = BLOCKS[name];
  return load(cut(file, start, end), { file, globals, modules });
};

const BOUNDS = { x: 5, y: 6, width: 1100, height: 800 };
const quiet = { info() {}, warn() {}, error() {} };

function boot({ platform = 'win32' } = {}) {
  let now = 0;
  let timers = [];
  const windows = [];
  const steps = []; // 'write' for a save, and what else a test notes, in order
  const writes = [];
  const files = new Set();
  const errors = [];
  const activeSessions = new Map();

  const registryModule = { exports: {} };
  run('registry', { module: registryModule }, {
    electron: {
      BrowserWindow: {
        // Newest first: the saved order must not lean on Electron's.
        getAllWindows: () => windows.filter((w) => !w.isDestroyed()).reverse(),
        fromId: (id) => windows.find((w) => w.id === id) || null,
      },
    },
  });
  const registry = registryModule.exports;
  registry.init({ log: quiet });

  const shared = {
    registry, activeSessions, path, console,
    log: { ...quiet, error: (...args) => { errors.push(args.map(String).join(' ')); } },
    fs: { existsSync: (p) => files.has(p) },
    PROJECTS_DIR: path.join('home', 'projects'),
    getSetting: () => null,
    setSetting: (key, value) => {
      steps.push('write');
      writes.push([key, JSON.parse(JSON.stringify(value))]);
    },
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    process: { platform },
    saveWindowLayout() {},
    flushWindowLayout() { steps.push('layout'); },
    releaseFileWatchers() {},
  };
  const controller = run('controller', shared, { './session-restore': null });
  shared.sessionRestore = peek(controller, 'sessionRestore');

  return {
    shared, registry, activeSessions, writes, steps, files, errors,
    controller: shared.sessionRestore,
    advance(ms) {
      now += ms;
      const due = timers.filter((t) => t.at <= now);
      timers = timers.filter((t) => t.at > now);
      for (const t of due) t.fn();
    },
    saved: () => writes[writes.length - 1][1],
    /** The ids in each saved window, in order. */
    savedIds() { return this.saved().windows.map((w) => w.sessions.map((e) => e.sessionId)); },
    /** An app window with main.js's own listeners on it. */
    window({ bounds = BOUNDS, minimized = false } = {}) {
      const listeners = {};
      let destroyed = false;
      const win = {
        id: windows.length + 1,
        isDestroyed: () => destroyed,
        isMinimized: () => minimized,
        isFocused: () => false,
        getBounds: () => (minimized ? { x: -32000, y: -32000, width: 160, height: 28 } : bounds),
        getNormalBounds: () => bounds,
        webContents: { send() {} },
        on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        fire(name) { for (const fn of listeners[name] || []) fn({}); },
        /** As Electron closes a window: 'close', gone, 'closed'. */
        shut() { win.fire('close'); destroyed = true; win.fire('closed'); },
      };
      windows.push(win);
      registry.register(win);
      run('windowEvents', { ...shared, win });
      return win;
    },
    session(id, owner, fields = {}) {
      const session = { projectPath: '/work/' + id, projectFolder: '-work-' + id, isPlainTerminal: false, exited: false, ...fields };
      activeSessions.set(id, session);
      if (owner) registry.setOwner(id, owner.id);
      return session;
    },
  };
}

test('closing the last window flushes the snapshot before ownership is released', () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  h.session('b', win);
  h.session('term', win, { isPlainTerminal: true });
  win.shut();
  assert.deepEqual(h.steps, ['write', 'layout']);
  assert.equal(h.writes[0][0], 'sessionRestore');
  assert.deepEqual(h.savedIds(), [['a', 'b']]);
  assert.deepEqual(h.saved().windows[0].bounds, BOUNDS);
  assert.deepEqual(h.saved().windows[0].sessions[0], { sessionId: 'a', projectPath: '/work/a', projectFolder: '-work-a' });
  assert.equal(h.controller.isFrozen(), true);
  assert.equal(h.registry.ownerId('a'), null, 'released afterwards');
  h.advance(60000);
  assert.equal(h.writes.length, 1);
});

test('closing one of two windows does not freeze, and its sessions stay in the record without a window', () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  h.session('b', second);
  first.shut();
  assert.equal(h.controller.isFrozen(), false);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['b']]);
  assert.deepEqual(h.saved().unowned.map((e) => e.sessionId), ['a']);
});

test('on a Mac the app outlives its last window, so closing it does not freeze', () => {
  const h = boot({ platform: 'darwin' });
  const win = h.window();
  h.session('a', win);
  win.shut();
  assert.equal(h.controller.isFrozen(), false);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.saved().unowned.map((e) => e.sessionId), ['a']);
});

test('before-quit flushes and freezes before the kill loop', () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  h.session('b', win);
  let quit = null;
  const noop = () => {};
  run('beforeQuit', {
    ...h.shared,
    app: { on: (_name, fn) => { quit = fn; } },
    mainFaults: { flush: noop },
    shutdownAllMcp: () => h.steps.push('mcp'),
    taskManager: { shutdown: noop },
    sessionMove: { dragCancel: noop },
    dragProxy: { destroy: noop },
    projectsWatcher: null,
    tokenUsageInitTimer: null,
    tokenUsage: { shutdown: noop },
    projects: { stopPlanWatchers: noop },
    scheduleTickerStop: null,
    custody: { reap: () => ({ degraded: false }) },
    driverStore: { releaseLock: noop },
    ptyGuard: {
      // A terminal can end while the loop runs: the exit takes its session off the books.
      kill(session, _tag, { sessionId }) {
        h.steps.push('kill ' + sessionId);
        session.exited = true;
        h.registry.clearOwner(sessionId);
      },
    },
  });
  quit({});
  h.advance(60000);
  assert.deepEqual(h.steps, ['write', 'mcp', 'kill a', 'kill b']);
  assert.deepEqual(h.savedIds(), [['a', 'b']]);
});

test('the Windows session ending (shutdown, log off) saves and freezes: no quit event follows it', () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  h.session('b', second);
  first.fire('session-end');
  h.activeSessions.get('a').exited = true;
  second.fire('session-end');
  h.advance(60000);
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.savedIds(), [['a'], ['b']]);
});

test('a crash or a kill, with no quit event at all, leaves the sessions, windows and places of half a second before', () => {
  const h = boot();
  const first = h.window();
  const moved = { x: 1300, y: 60, width: 900, height: 700 };
  const place = { ...BOUNDS };
  const second = h.window({ bounds: place });
  h.session('a', first);
  h.session('b', first);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a', 'b'], []]);

  h.registry.setOwner('b', second.id); // torn off into the other window
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a'], ['b']]);

  Object.assign(place, moved);
  second.fire('move');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.saved().windows[1].bounds, moved);

  place.width = 950;
  second.fire('resize');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.saved().windows[1].bounds.width, 950);
  assert.equal(h.controller.isFrozen(), false);
  assert.deepEqual(h.errors, []);
});

test('a minimized window keeps its sessions, at the place it restores to', () => {
  const h = boot();
  const win = h.window({ minimized: true });
  h.session('a', win);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a']]);
  assert.deepEqual(h.saved().windows[0].bounds, BOUNDS);
});

test('a re-key changes the saved id, also for a session no window shows', () => {
  const h = boot();
  const win = h.window();
  h.session('old', win);
  h.session('hidden-old', null);
  h.controller.flush();
  assert.deepEqual(h.savedIds(), [['old']]);

  let handed = null;
  run('transitions', {
    ...h.shared,
    sessionTransitions: { init: (ctx) => { handed = ctx; } },
    rekeyMcpServer() {}, copySessionAssignment() {}, rekeyPlanLinks() {}, dbModule: {},
  });
  // What rekey() of session-transitions.js does with it: the list first, then the owner.
  const rekey = (oldId, newId) => {
    h.activeSessions.set(newId, h.activeSessions.get(oldId));
    h.activeSessions.delete(oldId);
    handed.rekeyOwner(oldId, newId);
  };
  rekey('old', 'new');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['new']]);
  assert.equal(h.registry.ownerId('new'), win.id);

  const before = h.writes.length;
  rekey('hidden-old', 'hidden-new');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.writes.length, before + 1);
  assert.deepEqual(h.saved().unowned.map((e) => e.sessionId), ['hidden-new']);
});

test('a session that ends leaves the record, also one no window shows', () => {
  const h = boot();
  h.window();
  const session = h.session('a', null);
  h.controller.flush();
  assert.equal(h.saved().unowned.length, 1);

  let ended = null;
  run('exit', {
    ...h.shared,
    session, sessionId: 'a', sessionOptions: {},
    ptyProcess: { onExit: (fn) => { ended = fn; } },
    ptyGuard: { noteExit() {} },
    shutdownMcpServer() {},
    sessionTransitions: { keyOf: () => 'a' },
  });
  ended({ exitCode: 1 });
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.saved().unowned, []);
});

test('a second instance that quits at once never writes its empty list over the record', () => {
  const h = boot();
  const order = [];
  const src = cut(...BLOCKS.lock);
  load(src + '}', {
    file: 'main.js',
    globals: {
      app: { requestSingleInstanceLock: () => false, quit: () => { order.push('quit frozen=' + h.controller.isFrozen()); } },
      mainFaults: { noteExitPath() {} },
      sessionRestore: h.controller,
    },
  });
  assert.deepEqual(order, ['quit frozen=true']);
  h.controller.flush();
  assert.equal(h.writes.length, 0);
});

test("SETTING_DEFAULTS.restoreOnStartup is 'ask'", () => {
  const context = run('defaults', {});
  assert.equal(peek(context, 'SETTING_DEFAULTS.restoreOnStartup'), 'ask');
});
