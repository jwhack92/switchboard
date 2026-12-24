'use strict';
// A window whose page crashes loads it again and attaches to the sessions it
// showed. The pieces of main.js and public/app.js are cut out of the source
// (test-support/source-cut.js) and run against fakes; the window registry and
// the restore controller are the real ones.
//
// Not covered here: that Electron really reports a crash this way, and that a
// page loads again in the same window. Those need the app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EventEmitter } = require('events');
const { ROOT, cut, load, peek } = require('../test-support/source-cut');
const { OPEN_FAILURE, panelElement } = require('../test-support/open-failure');
const { createRestoreController } = require('../session-restore');
const { runRestore } = require('../public/session-restore-runner');
const { createEndedUnheard } = require('../ended-unheard');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const plain = (value) => JSON.parse(JSON.stringify(value));
const CRASH = { reason: 'crashed', exitCode: 5 };

/** main.js with one or more windows; sessions are put in with h.session(). */
function boot() {
  const windows = [];
  const lines = [];
  const handlers = {};
  const activeSessions = new Map();
  const clock = { now: 1000000 };
  const writes = [];
  const reopened = new Map(); // window id -> what window-return.js has for it
  const log = { info() {}, warn: (...args) => lines.push(['warn', args.join(' ')]), error: (...args) => lines.push(['error', args.join(' ')]) };

  const registryModule = { exports: {} };
  load(cut('window-registry.js', "const { BrowserWindow } = require('electron');"), {
    file: 'window-registry.js', globals: { module: registryModule },
    modules: { './window-front': null, electron: { BrowserWindow: {
      getAllWindows: () => windows.filter((w) => !w.isDestroyed()),
      fromId: (id) => windows.find((w) => w.id === id) || null,
      fromWebContents: (contents) => windows.find((w) => w.webContents === contents) || null,
    } } },
  });
  const registry = registryModule.exports;
  registry.init({ log });

  const sessionRestore = createRestoreController({
    readSnapshot: () => null, writeSnapshot: (s) => writes.push(plain(s)), transcriptExists: () => true,
    collect: () => ({
      windows: registry.allWindows().map((w) => ({ id: w.id, bounds: null })),
      sessions: [...activeSessions].map(([id, s]) => ({ id, ...s, projectFolder: 'f', ownerWindowId: registry.ownerId(id) })),
    }),
    setTimeout: () => 1, clearTimeout() {}, nowIso: () => 'now', onError: (err) => { throw err; },
  });
  sessionRestore.startup('off');

  const endedUnheard = createEndedUnheard({ lastOf: (session) => ({ history: session.text }) });
  const context = load(cut('main.js', '// A window whose page crashed loads it again by itself.', '/**\n * Create an app window.\n')
    + cut('main.js', '// What a page that replaces a crashed one attaches to', "ipcMain.on('restore-note-active'")
    + cut('main.js', 'function scheduleHostWindow() {', 'function fireSchedules('), {
    file: 'main.js',
    globals: {
      path, log, registry, activeSessions, sessionRestore, endedUnheard, setImmediate, windowReturn: { take: (id) => reopened.get(id) || null }, keptReturn: { take: () => null, idNow: (id) => id }, __dirname: ROOT,
      Date: { now: () => clock.now },
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; }, on() {} },
    },
  });

  return {
    registry, sessionRestore, endedUnheard, clock, lines, writes, activeSessions, reopened,
    scheduleHost: () => context.scheduleHostWindow(),
    window() {
      const win = new EventEmitter();
      let destroyed = false;
      const id = windows.length + 1;
      Object.defineProperty(win, 'id', { get() { if (destroyed) throw new Error('Object has been destroyed'); return id; } });
      win.loaded = [];
      win.isDestroyed = () => destroyed;
      win.loadFile = async (file) => { win.loaded.push(path.basename(file)); };
      win.webContents = Object.assign(new EventEmitter(), { ipc: new EventEmitter(), send() {}, isDestroyed: () => destroyed, isCrashed: () => false, isLoading: () => false });
      win.crash = async (details = CRASH) => { win.webContents.emit('render-process-gone', {}, details); await settle(); };
      win.destroy = () => { destroyed = true; };
      windows.push(win);
      registry.register(win);
      context.recoverFromCrashes(win);
      return win;
    },
    session(id, win, fields = {}) {
      activeSessions.set(id, { projectPath: '/work/' + id, isPlainTerminal: false, exited: false, ...fields });
      registry.setOwner(id, win.id);
    },
    take: (win) => plain(handlers['restore-after-crash']({ sender: win.webContents })),
  };
}

test('createWindow watches every window for a crash', () => {
  const block = cut('main.js', 'function createWindow(opts = {}) {', 'function buildMenu() {');
  assert.equal(block.split('recoverFromCrashes(win);').length - 1, 1);
});

test('a crash loads the page again, once, and writes one line with the reason and the exit code', async () => {
  const h = boot();
  const win = h.window();
  win.webContents.emit('render-process-gone', {}, CRASH);
  assert.deepEqual(win.loaded, [], 'not from inside the event');
  await settle();
  assert.deepEqual(win.loaded, ['index.html']);
  assert.deepEqual(h.lines, [['error', '[window] the page of window 1 crashed: reason=crashed exitCode=5, reloading']]);
});

test('the sessions keep their window, and the new page is told which it showed and which was in front', async () => {
  const h = boot();
  const win = h.window();
  const other = h.window();
  h.session('a', win);
  h.session('b', win);
  h.session('ended', win, { exited: true });
  h.session('term', win, { isPlainTerminal: true });
  h.session('elsewhere', other);
  h.sessionRestore.noteActive(win.id, 'b');
  assert.equal(h.take(win), null, 'an ordinary page load is not told anything');
  await win.crash();
  assert.deepEqual(['a', 'b', 'term'].map((id) => h.registry.ownerId(id)), [1, 1, 1]);
  assert.equal(h.take(other), null, 'the other window did not crash');
  assert.deepEqual(h.take(win), {
    sessions: [
      { sessionId: 'a', projectPath: '/work/a', running: true },
      { sessionId: 'b', projectPath: '/work/b', running: true },
      { sessionId: 'term', projectPath: '/work/term', type: 'terminal', running: true },
    ],
    activeSessionId: 'b',
    crashed: true,
  });
  assert.equal(h.take(win), null, 'once');
});

test('the page after a reload gets the sessions of its window back; the first page of a window does not', () => {
  const h = boot();
  const win = h.window();
  win.webContents.emit('did-navigate');
  h.session('a', win);
  assert.equal(h.take(win), null);
  win.webContents.emit('did-navigate');
  assert.deepEqual(h.take(win).sessions.map((s) => s.sessionId), ['a']);
  h.registry.clearOwner('a');
  win.webContents.emit('did-navigate');
  assert.equal(h.take(win), null, 'with nothing running the page starts as always');
});

test('the page of a closed window that was opened again gets the sessions no window shows', () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  h.registry.clearOwner('a');
  h.reopened.set(win.id, { sessions: ['a'], activeSessionId: 'a' });
  assert.deepEqual(h.take(win), { sessions: [{ sessionId: 'a', projectPath: '/work/a', running: true }], activeSessionId: 'a' });
});

test('the saved record keeps the sessions of a crashed window, also while it stays down', async () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  h.session('b', win);
  h.sessionRestore.noteActive(win.id, 'b');
  for (let i = 0; i < 3; i++) await win.crash();
  h.sessionRestore.flush();
  const [saved] = h.writes.at(-1).windows;
  assert.deepEqual([saved.sessions.map((s) => s.sessionId), saved.activeSessionId], [['a', 'b'], 'b']);
});

test('the third crash within 2 minutes shows the message, and a crash of the message loads nothing', async () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  for (let i = 0; i < 3; i++) { await win.crash(); h.clock.now += 59000; }
  assert.deepEqual(win.loaded, ['index.html', 'index.html', 'window-down.html']);
  assert.match(h.lines[2][1], /reason=crashed exitCode=5, not reloaded, it crashes too often$/);
  h.clock.now += 600000;
  await win.crash();
  assert.equal(win.loaded.length, 3);
  assert.equal(h.lines.length, 4, 'logged all the same');
  assert.equal(h.registry.ownerId('a'), 1);
});

test('no due schedule goes to a window that is down or has not come back yet', async () => {
  const h = boot();
  const first = h.window(), second = h.window();
  assert.equal(h.scheduleHost(), first);
  for (let i = 0; i < 3; i++) await first.crash();
  assert.equal(h.scheduleHost(), second, 'the message page starts nothing');
  await second.crash();
  assert.equal(h.scheduleHost(), null, 'none is left: the run is tried again later');
  h.take(second);
  assert.equal(h.scheduleHost(), second, 'its new page is there');
});

test('crashes further apart, or of different windows, do not add up', async () => {
  const h = boot();
  const win = h.window();
  for (let i = 0; i < 5; i++) { await win.crash(); h.clock.now += 60000; }
  assert.deepEqual(win.loaded, Array(5).fill('index.html'), 'the third is 2 minutes after the first');
  const [one, two] = [h.window(), h.window()];
  for (const w of [one, two, one, two]) await w.crash();
  assert.deepEqual([one.loaded, two.loaded], [['index.html', 'index.html'], ['index.html', 'index.html']]);
});

test('the Reload button loads the app with its sessions, and the count starts again', async () => {
  const h = boot();
  const win = h.window();
  h.session('a', win);
  win.webContents.ipc.emit('reload-after-crash', {});
  assert.deepEqual(win.loaded, [], 'only the message can ask for it');
  for (let i = 0; i < 3; i++) await win.crash();
  win.webContents.ipc.emit('reload-after-crash', {});
  assert.equal(win.loaded.at(-1), 'index.html');
  assert.deepEqual(h.take(win).sessions.map((s) => s.sessionId), ['a']);
  await win.crash();
  assert.equal(win.loaded.at(-1), 'index.html');
});

test('nothing is loaded after a clean exit, during a quit, or in a window that closes', async () => {
  const clean = boot();
  const win = clean.window();
  await win.crash({ reason: 'clean-exit', exitCode: 0 });
  assert.deepEqual([win.loaded, clean.lines], [[], []]);

  const quit = boot();
  const quitting = quit.window();
  quit.sessionRestore.freeze(); // before-quit does this first
  await quitting.crash();
  assert.deepEqual(quitting.loaded, []);
  assert.deepEqual(quit.lines, [['error', '[window] the page of window 1 crashed: reason=crashed exitCode=5, left as it is']]);

  const h = boot();
  const closing = h.window();
  closing.emit('close');
  await closing.crash();
  assert.deepEqual(closing.loaded, []);
  const gone = h.window();
  gone.webContents.emit('render-process-gone', {}, CRASH);
  gone.destroy(); // between the crash and the reload
  await settle();
  assert.deepEqual(gone.loaded, []);
});

test('a window that does not respond is logged and left alone', async () => {
  const h = boot();
  const win = h.window();
  win.emit('unresponsive');
  await settle();
  assert.deepEqual(win.loaded, []);
  assert.deepEqual(h.lines, [['warn', '[window] window 1 does not respond']]);
});

test('activeIn: what the window shows, or showed last time while its restore is under way', () => {
  const entry = (sessionId) => ({ sessionId, projectPath: '/p', projectFolder: 'f' });
  const c = createRestoreController({
    readSnapshot: () => ({ version: 1, windows: [{ bounds: null, activeSessionId: 'b', sessions: [entry('a'), entry('b')] }] }),
    writeSnapshot() {}, transcriptExists: () => true, collect: () => ({ windows: [{ id: 7 }], sessions: [] }),
    setTimeout() {}, clearTimeout() {}, nowIso: () => '', onError: (err) => { throw err; },
  });
  c.startup('auto');
  c.accept(7);
  assert.equal(c.activeIn(7), 'b');
  assert.equal(c.activeIn(8), null);
  c.noteActive(7, 'a');
  assert.equal(c.activeIn(7), 'a');
  c.noteActive(7, null);
  assert.equal(c.activeIn(7), null);
});

// --- The page ---

/** app.js after a load: the first view, with openSession's own main side faked. */
async function page({ crashed, remembered = null, ended = [], unheard = [], adopts = null }) {
  const calls = [];
  Object.defineProperty(calls, 'texts', { value: [] }); // what is written into terminals
  Object.defineProperty(calls, 'heard', { value: [] }); // the ends that it has told of
  Object.defineProperty(calls, 'loads', { value: 0, writable: true }); // not a call to compare
  const openSessions = new Map();
  const ctx = load([
    OPEN_FAILURE,
    cut('public/app.js', '/** Takes away the terminal of a session main did not open.', '// Handle window resize'),
    cut('public/app.js', 'const OWN_SESSION_MS = 1000;', 'window.api.onWindowsChanged('),
    cut('public/app.js', '/** The banner an adopt shows', 'window.api.onAdoptSession(adoptSession);'),
    cut('public/app.js', 'const crashedView = ', '// The bar, and the list of what this window reopens'),
  ].join('\n'), {
    file: 'public/app.js',
    globals: {
      console: { warn() {} }, openSessions, runRestore,
      sessionMap: new Map(['a', 'b'].map((id) => [id, { sessionId: id, projectPath: '/work/' + id }])),
      StartOptions: require('../public/start-options'), RelaunchOptions: require('../public/relaunch-options'),
      activeSessionId: remembered, activeTaskView: null, gridViewActive: false,
      gridCards: new Map(), pendingSessions: new Map(),
      terminalArea: { style: { display: '' } }, document: { activeElement: null, createElement: panelElement },
      activePtyIds: new Set(), refreshSidebar() {}, SidebarMotion: { drawNow: () => { if (calls.some((c) => /^unread/.test(c))) calls.redrawn = 1; }, seenAgain() {} }, // a pointer on the list does not hold it
      sessionStorage: { getItem: () => null },
      encodeProjectPath: (p) => 'folder of ' + p,
      loadProjects: async () => { calls.loads++; }, windowIdentityReady: Promise.resolve(), updateRunningIndicators() {},
      isOwnedElsewhere: () => false, ownerOf: () => null, destroySession: (id) => openSessions.delete(id), terminalHeader: { style: {} }, placeholder: { style: {} }, resolveDefaultSessionOptions: async () => ({ resumes: true }),
      createTerminalEntry: (session) => { const made = { session, closed: false, element: panelElement(), terminal: { write: (text) => calls.texts.push(text) } }; openSessions.set(session.sessionId, made); return made; },
      showSession: (id) => { calls.push('show ' + id); ctx.activeSessionId = id; }, takeViewTurn: () => () => true,
      setActiveSession: (id) => { calls.push('active ' + id); ctx.activeSessionId = id; },
      sizeToStartWith: () => null, takeStartSize() {}, fitUnseen() {}, pollActiveSessions() {}, fitForHistory: (entry, size) => { if (size) calls.push(`${entry.session.sessionId} ${size.cols}x${size.rows}`); }, endHistory: (_entry, done) => done(), sessionOwners: new Map(), myWindowId: 1,
      markUnread: (id) => calls.push('unread ' + id), showStatusNote: ({ text }) => calls.push(text), SessionChains: require('../test-support/no-session-chains'),
      window: { api: {
        resizeTerminal() {},
        restoreAfterCrash: async () => crashed, endedUnheard: async () => unheard, endHeard: (id) => calls.heard.push(id),
        openTerminal: async (id, _path, _isNew, options) => {
          calls.push(['open', id, { ...options }]);
          return ended.includes(id) ? { ok: false, error: 'ended', exited: true } : { ok: true };
        },
      } },
    },
  });
  // Main sends it when the page has loaded, which is before the lists are there.
  if (adopts) ctx.adoptSession(adopts);
  await peek(ctx, 'initialViewReady');
  return { calls, openSessions, ctx };
}
const running = (sessionId) => ({ sessionId, projectPath: '/work/' + sessionId, running: true });

test('after a crash the page attaches to every session it showed, starts none, and the active one is there first', async () => {
  const h = await page({ crashed: { sessions: [running('a'), running('b'), { ...running('t'), type: 'terminal' }], activeSessionId: 'a' }, remembered: 'a' });
  assert.deepEqual(h.calls, [['open', 'a', { adopt: true }], 'show a', ['open', 'b', { adopt: true }], ['open', 't', { adopt: true }]]);
  assert.equal(h.openSessions.get('t').session.type, 'terminal');
});

test('a session on its way to a window whose page crashed is on screen in the new page, and is the active one', async () => {
  // It is among the sessions of the window, and main tells of the move once more.
  for (const activeSessionId of ['a', null]) {
    const h = await page({ crashed: { sessions: [running('a'), running('b')], activeSessionId }, adopts: { sessionId: 'b', projectPath: '/work/b' } });
    assert.equal(h.ctx.activeSessionId, 'b');
    assert.equal(h.calls.filter((c) => typeof c === 'string').at(-1), 'show b');
    assert.deepEqual(h.calls.filter((c) => c[0] === 'open').map((c) => c[1]).sort(), ['a', 'b'], 'each is opened once');
  }
});

test('at a start: what went on while the app was closed is opened at the size its lines were broken for', async () => {
  const h = await page({ crashed: { sessions: [{ ...running('a'), cols: 120, rows: 30 }], activeSessionId: 'a' } });
  assert.deepEqual(h.calls, ['a 120x30', ['open', 'a', { adopt: true }], 'show a']);
});

test('at a start: of what ended while the app was closed the one on screen is shown with its last text, the others are marked, and terminals named', async () => {
  const gone = (sessionId, more) => ({ sessionId, projectPath: '/work/' + sessionId, history: `text of ${sessionId}`, exitCode: 3, cols: 120, rows: 30, ...more });
  const h = await page({ crashed: { sessions: [], activeSessionId: 'a', ended: [gone('a'), gone('b'), gone('t', { type: 'terminal' })] } });
  assert.ok(!h.calls.some((c) => c[0] === 'open'), 'none is started');
  assert.deepEqual(h.calls.slice(0, 3), ['show a', 'a 120x30', 'unread b']);
  assert.equal(h.calls.redrawn, 1, 'the list is drawn with the mark: without it the row stays among the older ones');
  assert.equal(h.calls.find((c) => /^Ended/.test(c)), 'Ended while Switchboard was closed: Terminal in t');
  assert.equal(h.calls.texts[0], 'text of a');
  assert.match(h.calls.texts[1], /ended while Switchboard was closed \(code 3\)/);
  const other = await page({ crashed: { sessions: [running('a')], activeSessionId: 'a', ended: [gone('b')] } });
  assert.deepEqual(other.calls.filter((c) => /^show/.test(c)), ['show a'], 'it does not take the screen');
  assert.ok(!other.calls.some((c) => /^Ended/.test(c)), 'the line of while-away.js counts it, and a second one would cover that');
});

test('a session that ended while its window was down is told of once, in the line about the crash, and the one on screen has its text', async () => {
  const gone = (sessionId, more) => ({ sessionId, projectPath: '/work/' + sessionId, history: `text of ${sessionId}`, exitCode: 3, ...more });
  const crashed = { sessions: [running('b')], activeSessionId: 'a', crashed: true };
  const h = await page({ crashed, unheard: [gone('a'), gone('t', { type: 'terminal' })] });
  assert.deepEqual(h.calls.filter((c) => /ended|crashed/i.test(c)), ['This window crashed. Ended meanwhile: New session, Terminal in t']);
  assert.deepEqual(h.calls.heard, ['a', 't'], 'and main hears that it was told');
  assert.ok(h.calls.includes('show a'));
  assert.equal(h.calls.texts[0], 'text of a');
  assert.match(h.calls.texts[1], /ended while this window was down \(code 3\)/);
  const none = await page({ crashed });
  assert.deepEqual(none.calls.filter((c) => /crashed/.test(c)), ['This window crashed and was loaded again. Its sessions went on.']);
  const reload = await page({ crashed: { ...crashed, crashed: undefined }, unheard: [gone('a')] });
  assert.deepEqual(reload.calls.filter((c) => /ended|crashed/i.test(c)), ['Ended while this window was loading: New session']);
});

test('main keeps the end of a session until a page has it, and says once that a page has crashed', async () => {
  const h = boot();
  const win = h.window();
  h.session('b', win);
  await win.crash();
  const session = { projectPath: '/work/a', text: 'last words' };
  h.endedUnheard.note(win.id, ['a', 'old a'], session, { exitCode: 1 });
  assert.equal(h.take(win).crashed, true);
  assert.deepEqual(plain(h.endedUnheard.list(win.id)), [{ sessionId: 'a', projectPath: '/work/a', history: 'last words', exitCode: 1 }]);
  assert.equal(h.endedUnheard.list(win.id)[0].history, 'last words', 'the page that asked can have crashed before it said a word');
  h.endedUnheard.heard(win.id, 'a');
  assert.deepEqual(h.endedUnheard.list(win.id), []);
  assert.equal(h.take(win), null);
  h.endedUnheard.note(win.id, ['a', 'old a'], session, { exitCode: 1 });
  h.endedUnheard.heard(win.id + 1, 'a'); // that is another window
  assert.deepEqual(h.take(win).sessions.map((s) => s.sessionId), ['b'], 'also when only that is to be told');
  h.endedUnheard.heard(win.id, 'old a');
  assert.equal(h.endedUnheard.has(win.id), false, 'a page can know it by its earlier id');
  h.endedUnheard.note(win.id, ['a', 'old a'], session, { exitCode: 1 });
  h.endedUnheard.runs('old a');
  assert.equal(h.endedUnheard.has(win.id), true, 'another conversation has the earlier id by now');
  h.endedUnheard.runs('a');
  assert.equal(h.endedUnheard.has(win.id), false, 'it runs again: no page may say that it has ended');
  h.endedUnheard.note(win.id, ['a'], session, { exitCode: 1 });
  h.endedUnheard.windowGone(win.id);
  assert.equal(h.endedUnheard.has(win.id), false);
});

test('a session without a transcript yet gets its row back', async () => {
  // Started, nothing typed: only the page that crashed knew of it.
  const h = await page({ crashed: { sessions: [running('a'), running('new'), { ...running('t'), type: 'terminal' }], activeSessionId: 'a' } });
  const pending = [...h.ctx.pendingSessions];
  assert.equal(pending[0][1].session.summary, 'New session', 'and its row has words');
  assert.deepEqual(pending.map(([id, p]) => [id, p.session.sessionId, p.projectPath, p.folder]), [['new', 'new', '/work/new', 'folder of /work/new']]);
  const usual = await page({ crashed: { sessions: [running('a')], activeSessionId: 'a' } });
  assert.equal(usual.ctx.pendingSessions.size, 0);
  assert.equal(h.calls.loads, usual.calls.loads + 1, 'and the list is drawn with it');
});

test('a session that ended while the page was down is not started again, and is not remembered as the active one', async () => {
  const h = await page({ crashed: { sessions: [running('b')], activeSessionId: 'a' }, remembered: 'a' });
  assert.deepEqual(h.calls, [['open', 'b', { adopt: true }], 'active null']);
  const late = await page({ crashed: { sessions: [running('a'), running('b')], activeSessionId: 'a' }, ended: ['a'] });
  assert.deepEqual(late.calls, [['open', 'a', { adopt: true }], ['open', 'b', { adopt: true }], 'active null'], 'one that ends just before the attach does not stop the rest');
});

test('a session without a transcript that ends just before the attach leaves no row that says it runs', async () => {
  const h = await page({ crashed: { sessions: [running('new')], activeSessionId: null }, ended: ['new'] });
  assert.equal(h.ctx.pendingSessions.get('new').exited, true);
  assert.equal(h.openSessions.has('new'), false, 'nor a terminal that says it did not open: the window tells of its end');
  await h.ctx.openSession(h.ctx.sessionMap.get('new'));
  assert.deepEqual(h.calls.findLast((c) => c[0] === 'open'), ['open', 'new', { resumes: true }], 'a click starts it, it does not look for the one that ended');
});

test('a reload with nothing running: the remembered session comes back', async () => {
  const h = await page({ crashed: null, remembered: 'a' });
  assert.deepEqual(h.calls, ['show a', ['open', 'a', { resumes: true }]]);
});

test('the message says the sessions are running, and its button asks main for the reload', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'window-down.html'), 'utf8');
  assert.match(html, /sessions are still running/);
  assert.match(html, /<button type="button" id="reload">Reload<\/button>[^]*<script src="window-down\.js">/);
  const asked = [];
  let click = null;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'window-down.js'), 'utf8'), {
    document: { getElementById: (id) => ({ addEventListener: (type, fn) => { if (id === 'reload' && type === 'click') click = fn; } }) },
    window: { api: { reloadAfterCrash: () => asked.push('reload') } },
  });
  click();
  assert.deepEqual(asked, ['reload']);
  // the two channels in preload.js
  const calls = [];
  let api = null;
  load(cut('preload.js', 'const { contextBridge'), { file: 'preload.js', globals: {
    process: { platform: 'win32' },
    require: () => ({
      contextBridge: { exposeInMainWorld: (_name, value) => { api = value; } },
      ipcRenderer: { invoke: (...args) => calls.push(args), send: (...args) => calls.push(args), on() {} },
      webUtils: {}, webFrame: {},
    }),
  } });
  api.restoreAfterCrash();
  api.reloadAfterCrash();
  assert.deepEqual(calls, [['restore-after-crash'], ['reload-after-crash']]);
});
