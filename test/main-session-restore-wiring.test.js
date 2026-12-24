'use strict';
// How main.js drives session-restore.js: the text of main.js, cut out by
// markers (test-support/source-cut.js) and run against fakes. The registry,
// the controller and the pty guard are the real ones; Electron, the settings
// table and the terminals are not. What is asserted is what lands in the
// settings row.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { cut, load, peek } = require('../test-support/source-cut');
const { SNAPSHOT_DEBOUNCE_MS } = require('../session-restore');
const { createSessionHandover } = require('../session-handover');
const { createEndedUnheard } = require('../ended-unheard');

const BLOCKS = {
  registry: ['window-registry.js', "const { BrowserWindow } = require('electron');", null],
  controller: ['main.js', "const { createRestoreController } = require('./session-restore');", 'function isOnSomeDisplay(x, y) {'],
  windowEvents: ['main.js', "win.on('resize', saveWindowLayout);", "registry.broadcast('windows-changed', registry.describeWindows());\n  return win;"],
  beforeQuit: ['main.js', "app.on('before-quit', (event) => {", "app.on('will-quit', () => {"],
  defaults: ['main.js', 'const SETTING_DEFAULTS = {', "// The settings panel needs the app's real defaults"],
  transitions: ['main.js', 'sessionTransitions.init({', 'log.info(`[clear-detect]'],
  exit: ['main.js', 'ptyProcess.onExit(({ exitCode, signal, lost }) => {', '}\n\nasync function openTerminal('],
  ipc: ['main.js', '/** createWindow options for a saved place.', '// Metadata a destination window needs to build a view'],
  startup: ['main.js', 'const restoreMode = ', "    require('./older-main')"],
  onDisplay: ['main.js', 'function isOnSomeDisplay(x, y) {', '/** Bounds for a window we are creating with no explicit position. */'],
  open: ['main.js', '// --- IPC: open-terminal ---', "ipcMain.handle('get-window-info', (event) => {"],
  lock: ['main.js', 'const gotSingleInstanceLock = app.requestSingleInstanceLock();', '// Focus the existing window when a second launch is attempted.'],
};
const run = (name, globals, modules) => {
  const [file, start, end] = BLOCKS[name];
  return load(cut(file, start, end), { file, globals, modules });
};

const BOUNDS = { x: 5, y: 6, width: 1100, height: 800 };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * record: the settings row the last run left. mode: the restoreOnStartup
 * setting. startup: false leaves the start to the test (h.launch()).
 */
function boot({ platform = 'win32', record = null, mode, startup = true, running = [], unsure = false } = {}) {
  const shown = []; // what each window is told to show of the sessions that never stopped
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
    './window-front': null,
    electron: {
      BrowserWindow: {
        // Newest first: the saved order must not lean on Electron's.
        getAllWindows: () => windows.filter((w) => !w.isDestroyed()).reverse(),
        fromId: (id) => windows.find((w) => w.id === id) || null,
        fromWebContents: (contents) => windows.find((w) => w.webContents === contents) || null,
      },
    },
  });
  const registry = registryModule.exports;
  registry.init({ log: quiet });

  const shared = {
    registry, activeSessions, path, console, startSizes: { windowGone() {} },
    log: { ...quiet, error: (...args) => { errors.push(args.map(String).join(' ')); } },
    fs: {
      existsSync: (p) => files.has(p),
      readdirSync: () => [...new Set([...files].map((p) => path.basename(path.dirname(p))))],
    },
    PROJECTS_DIR: path.join('home', 'projects'), getMeta: (id) => ({ name: id === 'named' ? 'Logs' : null }),
    getSetting: (key) => (key === 'sessionRestore' ? record : key === 'global' && mode ? { restoreOnStartup: mode } : null),
    setSetting: (key, value) => {
      steps.push('write');
      writes.push([key, JSON.parse(JSON.stringify(value))]);
    },
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x !== t); },
    process: { platform, on() {} },
    saveWindowLayout() {},
    flushWindowLayout() { steps.push('layout'); },
    releaseFileWatchers() {},
    dragProxy: { destroy() { steps.push('ghost'); } }, answerBox: { destroy() { steps.push('small window'); } },
    sessionHandover: createSessionHandover(), endedUnheard: createEndedUnheard({ lastOf: () => ({ history: '' }) }),
    sessionOutput: { printed() {}, flush() {}, flushAll() {}, drop() {} }, // test/session-output.test.js
    messageAll: { pageGone() {} }, pageTurns: { pageGone() {} },
    scheduleRuns: { quitting() { steps.push('runs'); } }, planUse: { shutdown() { steps.push('limits'); } }, nextMessages: { quitting() { steps.push('lists'); } }, isDbClosed: false,
    taskbar: { noteWindow() {} }, fromAnywhere: { start() {} },
    consoleLimitReason: () => null, keepFirstOutput() {},
    keptSessions: { isKept: (session) => !!session.isKept, isUnsure: () => unsure },
    keptReturn: { waitFor: () => null, outOfReach: () => null, isBusy: () => false, ids: () => running, show: (id, list) => shown.push([id, list]), take: () => null, idNow: (id) => id },
  };
  const controller = run('controller', { ...shared, resolveLiveSession: (id) => ({ id, session: activeSessions.get(id) || null }) }, { './session-restore': null, './session-restore-plan': null, './window-return': null });
  shared.windowReturn = peek(controller, 'windowReturn');
  shared.sessionRestore = peek(controller, 'sessionRestore');
  if (startup) {
    shared.sessionRestore.startup('off');
    shared.sessionRestore.flush();
    writes.length = steps.length = 0;
  }

  const handlers = {};
  const made = []; // the options of every createWindow call
  const h = {
    shown, shared, registry, activeSessions, writes, steps, files, errors,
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
        webContents: { send() {}, on: (name, fn) => win.on(name, fn) },
        on(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        fire(name) { for (const fn of listeners[name] || []) fn({}); },
        /** As Electron closes a window: 'close', gone, 'closed'. */
        shut() { win.fire('close'); win.gone(); },
        gone() { destroyed = true; win.fire('closed'); },
      };
      windows.push(win);
      registry.register(win);
      run('windowEvents', { ...shared, win });
      return win;
    },
    made,
    /** main.js's start: the real lines around the first window, and the restore channels. */
    launch() {
      Object.assign(shared, {
        SETTING_DEFAULTS: peek(run('defaults', {}), 'SETTING_DEFAULTS'),
        windowPlace: require('../window-place'), frontOf: require('../session-restore-plan').frontOf,
        screen: { getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
        ipcMain: { handle: (name, fn) => { handlers[name] = fn; }, on: (name, fn) => { handlers[name] = fn; } },
        createWindow: (opts) => { made.push(JSON.parse(JSON.stringify(opts))); return h.window(opts); },
      });
      Object.assign(shared, run('onDisplay', shared));
      Object.assign(shared, run('ipc', shared));
      run('startup', shared);
    },
    /** A message from a window; null is a sender that is no app window. */
    ask: (name, win, ...args) => {
      const answer = handlers[name]({ sender: win ? win.webContents : {} }, ...args);
      return answer === undefined ? undefined : JSON.parse(JSON.stringify(answer));
    },
    windows,
    session(id, owner, fields = {}) {
      const session = { projectPath: '/work/' + id, projectFolder: '-work-' + id, isPlainTerminal: false, exited: false, ...fields };
      activeSessions.set(id, session);
      if (owner) registry.setOwner(id, owner.id);
      return session;
    },
  };
  return h;
}

const entry = (id) => ({ sessionId: id, projectPath: '/work/' + id, projectFolder: '-work-' + id });
const transcript = (id, folder = '-work-' + id) => path.join('home', 'projects', folder, id + '.jsonl');
/** A last run with one window per list of ids, at the given places. */
const recordOf = (lists, places = []) => ({
  version: 1, savedAt: 'before', unowned: [],
  windows: lists.map((ids, i) => ({ bounds: places[i] || BOUNDS, activeSessionId: ids[0], sessions: ids.map(entry) })),
});
/** Boots with that run in the settings row, its transcripts on disk, and starts. */
function relaunch(lists, { places, ...options } = {}) {
  const h = boot({ record: recordOf(lists, places), startup: false, ...options });
  for (const id of lists.flat()) h.files.add(transcript(id));
  h.launch();
  return h;
}

test('closing the last window flushes the snapshot before ownership is released', () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  h.session('b', win);
  h.session('term', win, { isPlainTerminal: true });
  win.shut();
  assert.deepEqual(h.steps, ['write', 'ghost', 'layout', 'small window'], 'the drag ghost and the small window for answers go too: with them the app would not quit');
  assert.equal(h.writes[0][0], 'sessionRestore');
  assert.deepEqual(h.savedIds(), [['a', 'b']]);
  assert.deepEqual(h.saved().windows[0].bounds, BOUNDS);
  assert.deepEqual(h.saved().windows[0].sessions[0], { sessionId: 'a', projectPath: '/work/a', projectFolder: '-work-a' });
  assert.equal(h.controller.isFrozen(), true);
  assert.equal(h.registry.ownerId('a'), null, 'released afterwards');
  h.advance(60000);
  assert.equal(h.writes.length, 1);
});

test('closing one of two windows does not freeze, and it stays in the record with its place and its sessions', () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  h.session('b', second);
  first.shut();
  assert.equal(h.controller.isFrozen(), false);
  assert.deepEqual(h.steps, ['layout'], 'the drag ghost stays: the other window may be dragging');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['b'], ['a']]);
  assert.deepEqual(h.saved().windows[1].bounds, BOUNDS);
  assert.deepEqual(h.saved().unowned, []);
});

test('windows closed one after the other, as at night: each comes back with its sessions, but not one whose sessions another took', () => {
  const h = boot();
  const [first, second, third] = [h.window(), h.window(), h.window()];
  h.session('a', first);
  h.session('b', second);
  h.session('c', third);
  first.shut();
  h.registry.setOwner('a', third.id);
  h.advance(5000);
  second.shut();
  h.advance(5000);
  third.shut();
  assert.deepEqual(h.savedIds(), [['a', 'c'], ['b']]);
});

test('two windows closed together: both are still there at the second close, and each keeps its sessions', () => {
  // "Close all windows" of the Windows taskbar. A window outlives its 'close' event.
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  h.session('b', second);
  first.fire('close');
  assert.equal(h.controller.isFrozen(), false, 'the other one may stay');
  second.fire('close');
  assert.equal(h.controller.isFrozen(), true);
  first.gone();
  second.gone();
  h.controller.flush(); // as before-quit does
  h.advance(60000);
  assert.deepEqual(h.savedIds(), [['a'], ['b']]);
  assert.deepEqual(h.saved().unowned, []);
});

test('two of three windows closing do not freeze', () => {
  const h = boot();
  const [first, second, third] = [h.window(), h.window(), h.window()];
  h.session('a', first);
  h.session('c', third);
  first.fire('close');
  second.fire('close');
  first.gone();
  second.gone();
  assert.equal(h.controller.isFrozen(), false);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['c'], ['a']]);
});

test('a window whose page keeps it open is not closing: the record goes on', () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  first.fire('close');
  second.fire('close');
  first.fire('will-prevent-unload');
  second.gone();
  assert.equal(h.controller.isFrozen(), false);
  h.session('later', first);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a', 'later']]);
  first.shut();
  assert.equal(h.controller.isFrozen(), true, 'closed after all');
  assert.deepEqual(h.savedIds(), [['a', 'later']]);
});

test('a window made while all others close keeps the record going; a quit does not', () => {
  const h = boot();
  h.window().fire('close');
  assert.equal(h.controller.isFrozen(), true);
  h.controller.letGo(); // createWindow
  assert.equal(h.controller.isFrozen(), false);
  h.controller.freeze();
  h.controller.letGo();
  assert.equal(h.controller.isFrozen(), true);
  const block = cut('main.js', 'function createWindow(opts = {}) {', 'function buildMenu() {');
  assert.match(block, /registry\.register\(win\);\s+sessionRestore\.letGo\(\);/);
});

test('on a Mac the app outlives its last window, so closing it does not freeze', () => {
  const h = boot({ platform: 'darwin' });
  const win = h.window();
  h.session('a', win);
  win.shut();
  assert.equal(h.controller.isFrozen(), false);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a']]);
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
    app: { on: (name, fn) => { if (name === 'before-quit') quit = fn; } },
    mainFaults: { flush: noop }, quitQuestion: { endsAll: () => false }, keptSessions: { quit: () => () => false, isKept: () => false },
    shutdownAllMcp: () => h.steps.push('mcp'),
    taskManager: { shutdown: noop },
    sessionMove: { dragCancel: noop },
    dragProxy: { destroy: noop }, answerBox: { destroy: noop },
    projectsWatcher: null,
    ctxWatch: { close: noop }, slowLook: { stop: noop },
    memoryIndex: { close: noop },
    sessionCache: { close: noop }, sessionLinks: { close: noop },
    searchStore: { close: noop },
    knowledge: { close: noop },
    tokenUsageInitTimer: null,
    tokenUsage: { shutdown: noop },
    projects: { stopPlanWatchers: noop },
    scheduleRuns: { quitting: () => h.steps.push('runs') },
    scheduleTickerStop: null,
    runsAreOver: false, finishStarts: () => true, custody: { reap: () => ({ degraded: false }) },
    driverStore: { releaseLock: noop },
    pty: { closeAll: () => h.steps.push('close the rest') },
    quitWait: { begun: () => false },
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
  assert.deepEqual(h.steps, ['write', 'lists', 'runs', 'mcp', 'kill a', 'kill b', 'close the rest']);
  assert.deepEqual(h.savedIds(), [['a', 'b']]);
});

test('the Windows session ending (shutdown, log off) saves and freezes: no quit event follows it', () => {
  const h = boot();
  const first = h.window();
  const second = h.window();
  h.session('a', first);
  h.session('b', second);
  first.fire('session-end');
  assert.deepEqual(h.steps, ['write', 'runs', 'limits', 'lists'], 'the runs, the sessions that wait for a limit and the next messages are kept as they are too');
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

test('a session gets a new id while the page of its window is down: it is still the one on screen, for the new page and in the record', (t) => {
  const h = boot();
  const win = h.window();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-rekey-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const real = require('../session-transitions');
  run('transitions', {
    ...h.shared, PROJECTS_DIR: root,
    sessionTransitions: { init: real.init }, nextMessages: { rekey() {} }, messageAll: { ...h.shared.messageAll, rekeyed() {} },
    sessionSignals: { changed() {} }, keptSessions: { saveNote() {} }, readCtxJson: () => ({ value: null }), CTX_ID_RE: /^$/,
    claudeCtxDir: () => root,
    rekeyMcpServer() {}, copySessionAssignment() {}, rekeyPlanLinks() {}, dbModule: {},
  });
  h.session('old', win, { knownJsonlFiles: new Set(['old.jsonl']) });
  h.controller.noteActive(win.id, 'old'); // the page says so, and then crashes: it hears of no new id
  const folder = path.join(root, '-work-old');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'new.jsonl'), JSON.stringify({ type: 'user', sessionId: 'new', forkedFrom: { sessionId: 'old' }, message: { role: 'user', content: 'x' } }) + '\n');
  real.detectSessionTransitions('-work-old');
  assert.equal(h.registry.ownerId('new'), win.id, 'the id has changed');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['new']]);
  assert.equal(h.controller.activeIn(win.id), 'new');
  assert.equal(h.saved().windows[0].activeSessionId, 'new');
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
    cliStatus: { ended() {} },
    sessionSignals: { noteExit() {} }, scheduleRuns: { ended() {} }, messageAll: { ended() {} },
    shutdownMcpServer() {},
    sessionTransitions: { keyOf: () => 'a' },
  });
  ended({ exitCode: 1 });
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.saved().unowned, []);
});

test('a session that ends is shown by no window any more, and every window is told', () => {
  // Each window keeps a list of who shows what. Nobody took an ended session out of it.
  const h = boot();
  const shown = h.window();
  h.window();
  const session = h.session('b', shown, { realSessionId: 'b' });
  const told = [];
  let ended = null;
  run('exit', {
    ...h.shared,
    registry: { ...h.registry, broadcast: (...args) => told.push(args) },
    session, sessionId: 'a', sessionOptions: {},
    ptyProcess: { onExit: (fn) => { ended = fn; } },
    ptyGuard: { noteExit() {} },
    cliStatus: { ended() {} },
    sessionSignals: { noteExit() {} }, scheduleRuns: { ended() {} }, messageAll: { ended() {} },
    shutdownMcpServer() {},
    sessionTransitions: { keyOf: () => 'b' }, // it was started as a, and has gone on as b since
  });
  ended({ exitCode: 0 });
  assert.equal(h.registry.ownerId('b'), null);
  assert.equal(JSON.stringify(told.filter(([channel]) => channel === 'session-owner-changed')),
    JSON.stringify([['session-owner-changed', { sessionId: 'b', windowId: null }]]));
});

test('a closed window leaves nothing behind in the record of what each window shows', () => {
  const h = boot();
  h.window();
  const second = h.window();
  h.controller.noteActive(second.id, 'a');
  assert.equal(h.controller.activeIn(second.id), 'a');
  const { id } = second;
  second.shut();
  assert.equal(h.controller.activeIn(id), null);
});

test('a second instance that quits at once never writes its empty list over the record', () => {
  const h = boot({ record: recordOf([['a']]), startup: false });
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

// --- The next start ---

const FAR = { x: 5000, y: 40, width: 900, height: 700 }; // on a display that is not there now
const SECOND = { x: 700, y: 80, width: 900, height: 700 };

test('restore-accept creates the extra windows with createWindow({ bounds }) and assigns them in order', () => {
  const h = relaunch([['a', 'b'], ['c'], ['d']], { places: [BOUNDS, SECOND, FAR] });
  assert.deepEqual(h.made, [{ bounds: BOUNDS, isBehind: false }], 'the first window is where the last run had it');
  const [first] = h.windows;
  assert.deepEqual(h.ask('restore-status', first), { sessions: 4, windows: 3 });
  assert.equal(h.ask('restore-take', first), null);
  h.advance(60000);
  assert.equal(h.writes.length, 0, 'the question is open');

  h.ask('restore-accept', first);
  assert.deepEqual(h.made.slice(1), [{ bounds: SECOND, isBehind: true }, { isBehind: true }], 'the third would be on no display');
  assert.equal(h.ask('restore-status', first), null);
  assert.deepEqual(h.windows.map((w) => h.ask('restore-take', w)), [
    { sessions: [entry('a'), entry('b')], activeSessionId: 'a' },
    { sessions: [entry('c')], activeSessionId: 'c' },
    { sessions: [entry('d')], activeSessionId: 'd' },
  ]);
  for (const id of ['a', 'b', 'c', 'd']) h.controller.noteOpened(id);
  assert.deepEqual(h.windows.map((w) => h.ask('restore-take', w)), [null, null, null], 'a reload gets nothing');
  h.ask('restore-accept', first);
  assert.equal(h.made.length, 3);
});

test('a sender that is no app window gets nothing and starts nothing', () => {
  const h = relaunch([['a'], ['b']]);
  assert.equal(h.ask('restore-status', null), null);
  h.ask('restore-accept', null);
  h.ask('restore-dismiss', null);
  h.ask('restore-forget', null);
  h.ask('restore-note-active', null, 'a');
  assert.equal(h.ask('restore-take', null), null);
  assert.equal(h.made.length, 1);
  assert.deepEqual(h.ask('restore-status', h.windows[0]), { sessions: 2, windows: 2 }, 'still open');
});

test('only the window that is asked can answer', () => {
  const h = relaunch([['a'], ['b']]);
  const other = h.window();
  h.ask('restore-accept', other);
  h.ask('restore-dismiss', other);
  assert.equal(h.made.length, 1);
  assert.equal(h.ask('restore-take', other), null);
  assert.deepEqual(h.ask('restore-status', h.windows[0]), { sessions: 2, windows: 2 }, 'still open');
});

test('restore-forget: what did not reopen in that window leaves the record', () => {
  const h = relaunch([['a'], ['b']], { mode: 'auto' });
  h.ask('restore-forget', h.windows[1]);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.deepEqual(h.savedIds(), [['a'], []]);
});

test("with restoreOnStartup 'auto' the windows are made at once and nothing is asked", () => {
  const h = relaunch([['a'], ['b']], { places: [BOUNDS, SECOND], mode: 'auto' });
  assert.deepEqual(h.made, [{ bounds: BOUNDS, isBehind: false }, { bounds: SECOND, isBehind: true }]);
  assert.equal(h.ask('restore-status', h.windows[0]), null);
  assert.deepEqual(h.windows.map((w) => h.ask('restore-take', w).activeSessionId), ['a', 'b']);
});

test("with restoreOnStartup 'off', or with nothing saved, there is one window in the usual place", () => {
  for (const h of [relaunch([['a']], { mode: 'off' }), relaunch([])]) {
    assert.deepEqual(h.made, [{ isBehind: false }]);
    assert.equal(h.ask('restore-status', h.windows[0]), null);
    h.ask('restore-accept', h.windows[0]);
    assert.equal(h.made.length, 1);
    assert.deepEqual(h.errors, []);
  }
});

test('restore-dismiss: one window, and the record starts over', () => {
  const h = relaunch([['a'], ['b']]);
  h.ask('restore-dismiss', h.windows[0]);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.made.length, 1);
  assert.deepEqual(h.savedIds(), [[]]);
});

test('closing the last window with the question unanswered keeps the old record', () => {
  const h = relaunch([['a']]);
  h.windows[0].shut();
  h.advance(60000);
  assert.equal(h.writes.length, 0);
});

test('closing the last window with the question unanswered records the sessions opened meanwhile', () => {
  const h = relaunch([['a'], ['b']], { places: [BOUNDS, SECOND] });
  h.session('x', h.windows[0]);
  h.windows[0].shut();
  assert.deepEqual(h.savedIds(), [['x', 'a'], ['b']]);
  assert.deepEqual(h.saved().windows[1].bounds, SECOND);
});

test('restore-note-active: the window is the sender', () => {
  const h = relaunch([]);
  const [win] = h.windows;
  h.session('a', win);
  h.ask('restore-note-active', win, 'a');
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.saved().windows[0].activeSessionId, 'a');
  h.ask('restore-note-active', win, undefined);
  h.advance(SNAPSHOT_DEBOUNCE_MS);
  assert.equal(h.saved().windows[0].activeSessionId, null);
});

test('a session whose transcript moved to another project folder still comes back; one without a transcript does not', () => {
  const h = boot({ record: recordOf([['moved', 'gone']]), startup: false });
  h.files.add(transcript('moved', '-work-moved--claude-worktrees-x'));
  h.launch();
  h.ask('restore-accept', h.windows[0]);
  assert.deepEqual(h.ask('restore-take', h.windows[0]).sessions, [entry('moved')]);
});

test('at a start without the drive of the transcripts, the sessions of the last run are still offered', () => {
  const h = boot({ record: recordOf([['a', 'b']]), startup: false });
  h.shared.fs.readdirSync = () => { throw Object.assign(new Error('no such folder'), { code: 'ENOENT' }); };
  h.launch();
  assert.deepEqual(h.ask('restore-status', h.windows[0]), { sessions: 2, windows: 1 });
});

test('open-terminal takes a session it attaches to off the waiting list', async () => {
  const h = relaunch([['a', 'b']]);
  const [win] = h.windows;
  h.ask('restore-accept', win);
  h.session('a', null, { outputBuffer: [] });
  h.shared.resolveLiveSession = (id) => ({ id, session: h.activeSessions.get(id) || null });
  h.shared.setMcpWindow = () => {};
  h.shared.panelPaths = { watchWindow: (w) => w };
  let open = null;
  run('open', { ...h.shared, require: () => require('../launch-gate'), ipcMain: { handle: (_name, fn) => { open = fn; } } });
  const answer = await open({ sender: win.webContents }, 'a', '/work/a', false, undefined);
  assert.equal(answer.reattached, true);
  h.activeSessions.delete('a'); // it ends again
  h.controller.flush();
  assert.deepEqual(h.savedIds(), [['b']]);
});

test('open-terminal: a restore that waited for the start in another window leaves the session there; a click still moves it', async () => {
  const h = relaunch([['a', 'b']]);
  const [win] = h.windows;
  const other = h.window();
  h.ask('restore-accept', win);
  h.shared.setMcpWindow = () => {};
  h.shared.panelPaths = { watchWindow: (w) => w };
  let open = null;
  run('open', { ...h.shared, require: () => require('../launch-gate'), ipcMain: { handle: (_name, fn) => { open = fn; } } });
  h.session('a', other, { outputBuffer: [] });
  const ask = (options) => open({ sender: win.webContents }, 'a', '/work/a', false, options);
  const answer = await ask({ hasTranscript: true, unlessOpenElsewhere: true });
  assert.deepEqual([answer.ok, answer.openElsewhere], [false, true]);
  assert.equal(h.registry.ownerId('a'), other.id);
  assert.equal((await ask({ hasTranscript: true })).reattached, true);
  assert.equal(h.registry.ownerId('a'), win.id);
  assert.equal((await ask({ unlessOpenElsewhere: true })).reattached, true, 'a window that has reloaded gets its own back');
  h.registry.clearOwner('a');
  assert.equal((await ask({ unlessOpenElsewhere: true })).reattached, true, 'no window shows it');
});

test('preload hands the window the six restore calls, each on its own channel', () => {
  const calls = [];
  let api = null;
  load(cut('preload.js', "const { contextBridge", null), {
    file: 'preload.js',
    globals: {
      process: { platform: 'win32' },
      require: () => ({
        contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
        ipcRenderer: { invoke: (...args) => { calls.push(args); }, send: (...args) => { calls.push(['send', ...args]); }, on() {} },
        webUtils: {}, webFrame: {},
      }),
    },
  });
  api.restoreStatus();
  api.restoreAccept();
  api.restoreDismiss();
  api.restoreTake();
  api.restoreForget();
  api.noteActiveSession('a');
  assert.deepEqual(calls, [['restore-status'], ['restore-accept'], ['restore-dismiss'], ['restore-take'], ['restore-forget'], ['send', 'restore-note-active', 'a']]);
});

test('reopen-closed-window makes the window at its old place, and says what is left for the next one', () => {
  const h = relaunch([['x']], { mode: 'off' });
  const first = h.windows[0];
  const second = h.window({ bounds: { x: 50, y: 60, width: 900, height: 700 } });
  h.session('a', second);
  h.session('b', second);
  second.shut();
  const before = h.made.length;
  assert.deepEqual(h.ask('reopen-closed-window', first), { ok: true });
  assert.deepEqual(h.made.slice(before), [{ bounds: { x: 50, y: 60, width: 900, height: 700 } }]);
  assert.deepEqual(h.shared.windowReturn.take(h.windows.at(-1).id).sessions, ['a', 'b']);
  assert.deepEqual(h.ask('reopen-closed-window', first), { ok: false });
});

test('at a start only the window the user was in last takes the keyboard, whichever way its sessions come back', () => {
  const front = (record, index) => { record.windows[index].isFront = true; return record; };
  const behind = (record, options) => {
    const h = boot({ record, startup: false, ...options });
    for (const id of ['a', 'b', 'c']) h.files.add(transcript(id));
    h.launch();
    return h.made.map((made) => made.isBehind);
  };
  const wentOn = (index) => {
    const record = front(recordOf([['a'], ['b'], ['c']]), index);
    for (const w of record.windows) w.kept = [w.activeSessionId];
    return record;
  };
  assert.deepEqual(behind(wentOn(1), { running: ['a', 'b', 'c'] }), [true, false, true]);
  assert.deepEqual(behind(wentOn(0), { running: ['a', 'b', 'c'] }), [false, true, true]);
  assert.deepEqual(behind(wentOn(1), { running: ['a', 'c'], mode: 'off' }), [false, true], 'the one of last time is not made');
  assert.deepEqual(behind(front(recordOf([['a'], ['b'], ['c']]), 2), { mode: 'auto' }), [true, true, false]);
  const lost = front(recordOf([['a'], ['b']]), 1);
  lost.windows[1].sessions[0].sessionId = 'without a transcript';
  lost.windows[1].kept = ['without a transcript'];
  assert.deepEqual(behind(lost, { mode: 'auto', unsure: true }), [false], 'it may run out of reach, so its window is not made: the first one takes the keyboard');
  assert.deepEqual(behind(recordOf([['a'], ['b']]), { mode: 'auto' }), [false, true], 'an older version did not note it');
});
