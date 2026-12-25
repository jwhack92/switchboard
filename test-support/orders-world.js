'use strict';
// test-support/orders-world.js: the main process and the pages of several windows without Electron, for
// tests that send what they tell each other in every order (test/orders-*.test.js).
//
// The code is the one that ships: blocks of main.js and of the page scripts, cut by markers
// (source-cut.js), the real modules, the real preload.js. Faked are what is around them: windows, the
// terminal (it keeps its text), the lists, the database (Maps), and claude (test-support/orders-claude.js).
//
//   const world = createWorld({ windows: 2 });    one at a time: it has the clock and the timers of the process
//   world.main                 what main.js has: activeSessions, registry, nextMessages, ...
//   world.windows              { id, page }; page is what a page script sees, page.window.api the preload's
//   world.run(id, (page) => …) something the user does there. What throws or rejects is in world.errors
//   world.let(name, count)     so many of the messages on one way arrive, the oldest first. The ways:
//                              'p1' from page 1 to main, 'm1' from main to page 1, 'i1' the keys to program 1, 'o1' what it prints
//   world.pass(ms)             the clock goes on, and its timers run
//   world.rest(ms)             all arrives, for so long
//   world.reload(id), world.close(id)
//   world.end()                gives the clock back
//
// Messages of one way keep their order, as in Electron. Between two ways there is none.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, cut } = require('./source-cut');
const { pageStore } = require('./page-store');
const { readLabels } = require('../public/session-labels');
const { createProgram, screenIn } = require('./orders-claude');

const MAIN = 'main.js';
const APP = 'public/app.js';
const TERMINALS = 'public/terminal-manager.js';
const PROJECT = '/orders/proj';
const FOLDER = '-orders-proj';

const real = { setTimeout, clearTimeout, setImmediate, now: Date.now };
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
/** What a page is sent is a copy. */
const copy = (value) => (value === null || typeof value !== 'object' ? value : structuredClone(value));

// --- The code, compiled once ---

/**
 * The texts as one function: they share one scope, as the scripts of a page do, and take every other
 * name from `outside`, where a name that is missing throws. `gives` are the names it answers with.
 */
function compile(name, texts, gives) {
  const live = gives.map((one) => `${one}: { enumerable: true, get: () => ${one}, set: (value) => { ${one} = value; } }`);
  return new Function('outside', `with (outside) {\n${texts.join('\n;\n')}\n;return Object.defineProperties({}, { ${live.join(', ')} });\n}\n//# sourceURL=orders-${name}.js`);
}

/** As a const can't be set, what sets one is left out of the setters by its error at the call, not here. */
const fromMain = () => [
  cut(MAIN, 'function resolveLiveSession(sessionId) {', 'registry.init({ log });'),
  cut(MAIN, '// Sessions set aside until later.\n', 'const settingsNow = () =>'),
  cut(MAIN, '// Only one part of the app types into a session at a time:', '// --- The question before a quit that would stop work'),
  cut(MAIN, '// What a session prints, on its way to the window that shows it.', '// Dark, light, or as the system is.'),
  cut(MAIN, "const whyAskFirst = require('./stop-rest')", '// Sessions that run in another program: their mark'),
  cut(MAIN, '// "Message all sessions" (message-all.js).', '// The model and the effort of a session, shown and changed'),
  cut(MAIN, '// --- IPC: message all sessions ---', '// --- IPC: get-active-terminals ---'),
  cut(MAIN, '// --- IPC: stop-session ---', '// --- IPC: transcripts, read from the end'),
  cut(MAIN, '// --- IPC: archive-session ---', "// --- IPC: the conversations of a session's agents"),
  `const oneLaunchPerSession = require('./launch-gate').createLaunchGate();`,
  cut(MAIN, "ipcMain.handle('open-terminal', async (event, sessionId, ...rest) => {", '// Go to a session another window is showing'),
  cut(MAIN, 'const CRASH_LIMIT = 3;', '/**\n * Create an app window.'),
  // What createWindow() listens for, of all that it does.
  `function listenToWindow(win) {
    recoverFromCrashes(win);
    let lastPlace = null;
    ${cut(MAIN, "  const pageId = win.webContents.id;   // 'closed'", "  win.on('closed', () => conversationSearch.leave(pageId));")}
    ${cut(MAIN, "  win.on('closed', () => {\n    // Sessions this window was showing", "  registry.broadcast('windows-changed', registry.describeWindows());\n  return win;")}
  }`,
  cut(MAIN, '// What a page that replaces a crashed one attaches to:', '// The drag gesture. HTML5'),
  cut(MAIN, '// --- IPC: terminal-input (fire-and-forget) ---', '// The sessions that went on while the app was closed.'),
];

const fromPage = () => [
  read('public/session-state.js'), read('public/prompt-text.js'), read('public/prompt-screen.js'),
  read('public/project-reload.js'), read('public/session-check.js'), read('public/session-marks.js'), read('public/session-activity.js'),
  read('public/released-sessions.js'), read('public/signals-client.js'), read('public/archive-undo.js'), read('public/change-undo.js'),
  read('public/undo-list.js'),
  cut(APP, 'const openSessions = new Map();', '// Persist slug group expand state across reloads'),
  cut(APP, 'let activePtyIds = new Set();', '// Bridge functions for settings-panel.js'),
  cut(TERMINALS, '/** All of the text is in, or none comes.', '/** The size of the terminal the text was in'),
  cut(TERMINALS, '/**\n * After main\'s answer. `done` runs', '/**\n * Gives a terminal that has just been shown'),
  cut(TERMINALS, 'function teardownSessionView(sessionId, { notifyMain }) {', '// Make a session visible in the current view mode'),
  read('public/session-snapshot.js'), read('public/typing-turn.js'), read('public/prompt-typing.js'), read('public/next-messages-send.js'), read('public/next-messages.js'),
  read('public/message-all-delivery.js'), read('public/take-back.js'),
  cut('public/sidebar.js', 'async function archiveSessionList(sessions) {', '/** The buttons at the right end of the row.'),
  cut('public/sidebar.js', '/** The automatic title typed as a name is no name.', 'function startRename(summaryEl, session) {'),
  cut('public/projects-view.js', 'async function toggleArchiveSession(session) {', '/** The J row: title over one meta line'),
  cut(APP, '// --- IPC listeners from main process ---', 'window.api.onWindowsChanged((windows) => {'),
  cut(APP, 'async function stopSessionPlain(', '// --- Terminal header controls ---'),
  cut(APP, '// --- Poll for active PTY sessions ---', 'function updateGridCardDots() {'),
  cut(APP, '// Shared session map so all caches reference the same objects', '// Sidebar rendering (slugId, folderId'),
  cut(APP, 'function markUnread(sessionId) {', 'function clearNotifications(sessionId) {'),
  cut(APP, '/** Takes away the terminal of a session main did not open.', '// Handle window resize.'),
  cut(APP, '// Learn our own window id before anything', 'initSessionDrag();'),
  cut(APP, 'const crashedView = window.api.restoreAfterCrash()', '// The bar, and the list of what this window reopens'),
  cut(APP, '// Live-reload sidebar when filesystem changes are detected', '// Status bar\n'),
];

/** Settings and lists (test-support/orders-lists.js), besides all of the above. */
const LISTS = {
  main: () => [
    cut(MAIN, "ipcMain.handle('get-setting', (_event, key) => {", '// --- IPC: Scratch folder ---'),
    cut(MAIN, '// --- IPC: groups of folders ---', '// --- IPC: global stop'),
    cut(MAIN, '// --- IPC: remove-project ---', '// --- IPC: projects ---'),
    cut(MAIN, "require('./session-labels-ipc').registerSessionLabels(", '// --- Bookmarks in the message history ---'),
  ],
  page: () => [
    read('public/settings-rows.js'), read('public/settings-save.js'), read('public/folder-groups.js'), read('public/project-stars.js'), read('public/pin-colors.js'), read('public/hide-undo.js'),
    cut('public/list-hand.js', '  const MOVED_UNDO_MS = 10000;', '  function sayMovedRow(id, before) {'),
    cut('public/list-hand.js', "  const sayNotBack = () =>", '  // --- The keys ---'),
    cut('public/list-hand.js', "  const isGroup = (el) =>", '  /** Those with a star stand first'),
    cut('public/list-hand.js', '  /** Moves a folder or a group beside another one', "  list.addEventListener('keydown', (e) => {"),
  ],
  pageGives: ['FolderGroups', 'projectOrder', 'dropFolder', 'hideFolder', 'noteLabels'],
};

const MAIN_GIVES = ['resolveLiveSession', 'typingTurns', 'pageTurns', 'messageAll', 'sessionTransitions', 'sessionOutput', 'listenToWindow'];
const PAGE_GIVES = ['openSessions', 'activeSessionId', 'setActiveSession', 'sessionOwners', 'activePtyIds', 'pendingSessions', 'sessionMap', 'sessionSignals', 'cachedAllProjects', 'cachedProjects',
  'messageAllList', 'moveSessionTo', 'openSession', 'saveSessionName', 'toggleArchiveSession', 'stopSessionPlain', 'loadProjects', 'pollActiveSessions', 'isOwnedElsewhere',
  'ownerOf', 'destroySession', 'snapshotSession', 'movingSessions'];

const codes = new Map(); // hasLists -> all of it
function compiled(hasLists) {
  const asModule = (file) => new Function('module', 'exports', 'require', `${read(file)}\n//# sourceURL=orders/${file}`);
  const { main, page, pageGives } = hasLists ? { ...LISTS, main: LISTS.main(), page: LISTS.page() } : { main: [], page: [], pageGives: [] };
  if (!codes.has(hasLists)) codes.set(hasLists, {
    main: compile('main', [...fromMain(), ...main], MAIN_GIVES), page: compile('page', [...fromPage(), ...page], [...PAGE_GIVES, ...pageGives]),
    preload: new Function('require', 'process', 'globalThis', `${read('preload.js')}\n//# sourceURL=orders/preload.js`),
    registry: asModule('window-registry.js'), move: asModule('session-move.js'),
  });
  return codes.get(hasLists);
}

/** Any name is here, so none is taken from the process by mistake; one that has no value throws, but for typeof. */
function scopeOf(names, name) {
  const usual = { Object, Array, Map, Set, WeakMap, Promise, Date, Math, JSON, String, Number, Boolean, Error, RegExp, Symbol, Infinity, undefined, NaN, parseInt, isNaN, structuredClone, queueMicrotask, process, Buffer, performance: { now: () => Date.now() },
    setTimeout: (...args) => setTimeout(...args), clearTimeout: (id) => clearTimeout(id) };
  for (const key of Object.keys(usual)) if (!(key in names)) names[key] = usual[key];
  const isKnown = (key) => typeof key === 'string' && key in names;
  return new Proxy(names, {
    has: (_names, key) => isKnown(key) || !(key in globalThis) ? isKnown(key) : true,
    get(_names, key) {
      if (key === Symbol.unscopables) return undefined;
      if (isKnown(key)) return names[key];
      throw new ReferenceError(`${name}: ${String(key)} has no stand-in`);
    },
  });
}

// --- The world ---

/** The transcripts of a world are real files: session-transitions.js reads them. */
let places = null;
let lastPlace = 0;
function folderFor() {
  if (!places) {
    places = fs.mkdtempSync(path.join(os.tmpdir(), 'orders-'));
    process.on('exit', () => fs.rmSync(places, { recursive: true, force: true }));
  }
  const dir = path.join(places, String(++lastPlace));
  fs.mkdirSync(path.join(dir, FOLDER), { recursive: true });
  return dir;
}

// Later than any file of this computer: when a transcript was made tells a /resume from a /clear.
const NOW = new Date(2100, 0, 1, 9, 0).getTime();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const nothing = () => {};

/** folders: with settings and lists, and more folders than the one of the sessions. */
function createWorld({ windows: count = 2, sessions = 2, folders = null, onPage = nothing, tell = nothing } = {}) {
  const world = {
    tell, errors: [], windows: [], programs: [], settings: new Map(), meta: new Map(), transcripts: new Set(),
    ways: new Map(), sent: 0, intoKnownQuestion: [], dir: folderFor(),
  };
  const { ways } = world;

  // First, for a marker that is gone throws, and the clock is still the one of the process.
  const { main: runMain, page: runPage, preload: runPreload, registry: runRegistry, move: runMove } = compiled(!!folders);

  // --- The clock ---

  let now = NOW;
  let lastTimer = 0;
  const timers = new Map(); // id -> { id, at, fn }
  globalThis.setTimeout = (fn, ms = 0, ...args) => { const id = ++lastTimer; timers.set(id, { id, at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return { id, unref: nothing, ref: nothing }; };
  globalThis.clearTimeout = (timer) => { timers.delete(timer?.id); };
  Date.now = () => now;
  world.now = () => now;
  world.end = () => { globalThis.setTimeout = real.setTimeout; globalThis.clearTimeout = real.clearTimeout; Date.now = real.now; process.off('unhandledRejection', unhandled); for (const one of others) process.on('unhandledRejection', one); };
  const unhandled = (err) => world.errors.push(err);
  // That of node:test would end the test there, with the clock of this world still in the process for the next one.
  const others = process.listeners('unhandledRejection');
  for (const one of others) process.off('unhandledRejection', one);
  process.on('unhandledRejection', unhandled);

  /** All that follows from the last thing without a message or a timer. */
  const settled = () => new Promise((resolve) => { real.setImmediate(resolve); });
  const attempt = (does) => { try { return does(); } catch (err) { world.errors.push(err); return undefined; } };

  // --- The ways ---

  const wayOf = (name) => { if (!ways.has(name)) ways.set(name, []); return ways.get(name); };
  const post = (name, what, arrives) => { world.sent++; wayOf(name).push({ what, arrives }); };
  async function arrive(name) {
    const next = ways.get(name)?.shift();
    if (!next) return false;
    tell(name, next.what);
    attempt(next.arrives);
    await settled();
    return true;
  }
  world.let = async (name, most) => { for (let i = 0; i < most && await arrive(name); i++); };

  async function runTimer(until) {
    let due = null;
    for (const timer of timers.values()) if (timer.at <= until && (!due || timer.at < due.at || (timer.at === due.at && timer.id < due.id))) due = timer;
    if (!due) return false;
    timers.delete(due.id);
    now = Math.max(now, due.at);
    attempt(due.fn);
    await settled();
    return true;
  }
  world.pass = async (ms) => {
    const until = now + ms;
    while (await runTimer(until));
    now = until;
  };
  /** All that was sent arrives, one after the other from each way, and time goes on for `ms`. */
  world.rest = async (ms) => {
    const until = now + ms;
    while (await round(until, Infinity));
    now = until;
  };
  /** The same, but it stops after so many messages. False: there were not so many. */
  world.first = async (many) => {
    const until = now + 4000;
    let left = many;
    while (left > 0) {
      const done = await round(until, left);
      if (!done) return false;
      left -= done;
    }
    return true;
  };
  /** One message of each way, or when there is none a timer. How many things that were. */
  async function round(until, most) {
    let done = 0;
    for (const name of [...ways.keys()]) if (done < most && await arrive(name)) done++;
    return done || (await runTimer(until) ? 1 : 0);
  }

  // --- Main ---

  const all = []; // the BrowserWindows
  const electron = {
    BrowserWindow: {
      getAllWindows: () => all.filter((win) => !win.isGone),
      fromId: (id) => all.find((win) => win.id === id && !win.isGone) || null,
      fromWebContents: (contents) => all.find((win) => win.webContents === contents && !win.isGone) || null,
    },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1900, height: 1000 } }) },
  };
  /** What main has to wait for: in that time the page can go, and the session too. */
  const soon = (value, ms = 30) => new Promise((resolve) => { setTimeout(resolve, ms, value); });
  const log = { info: nothing, debug: nothing, warn: nothing, error: (...args) => { if (/^\[window\] the page of window \d+ crashed/.test(args[0])) return; world.errors.push(args.find((one) => one instanceof Error) || new Error(args.join(' '))); } };
  const requireHere = (name) => {
    if (name === 'electron') return electron;
    if (name === './next-messages-turn') return { transcriptOf: async (_dir, _folder, id) => id, lastTurnEnd: async (id) => world.programOf(id)?.lastTurn(id) ?? null };
    if (name === './session-start-options') return {};
    return name.startsWith('./') ? require(path.join(ROOT, name)) : require(name);
  };
  const asModule = (run) => { const module = { exports: {} }; run(module, module.exports, requireHere); return module.exports; };
  const registry = asModule(runRegistry);
  registry.init({ log });

  const handlers = new Map();
  const listeners = new Map();
  const ipcMain = {
    handle: (channel, fn) => { if (handlers.has(channel)) throw new Error(`a second handler for ${channel}`); handlers.set(channel, fn); },
    on: (channel, fn) => { listeners.set(channel, [...(listeners.get(channel) || []), fn]); },
  };

  const activeSessions = new Map();
  const { settings, meta } = world;
  const metaOf = (id) => { if (!meta.has(id)) meta.set(id, { name: null, starred: 0, archived: 0 }); return meta.get(id); };
  const changed = (reason) => registry.broadcast('projects-changed', reason);
  const handover = require('../session-handover').createSessionHandover({ platform: 'linux' });
  const endedUnheard = require('../ended-unheard').createEndedUnheard(handover);
  // The ends that a window has to tell of, kept apart from the module: what that lets go of too early is seen.
  world.untold = []; // { windowId, ids }
  const keep = (isIt) => { world.untold = world.untold.filter(isIt); };
  const { note, runs, windowGone } = endedUnheard;
  Object.assign(endedUnheard, {
    note(windowId, ids, ...how) { if (windowId !== null) world.untold.push({ windowId, ids }); note(windowId, ids, ...how); },
    runs(id) { keep(({ ids }) => ids[0] !== id); runs(id); },
    windowGone(id) { keep(({ windowId }) => windowId !== id); windowGone(id); },
  });
  const move = asModule(runMove);
  const ptyGuard = require('../pty-guard').createPtyGuard({ log, setTimer: (...args) => setTimeout(...args), clearTimer: (timer) => clearTimeout(timer), onStall: nothing });
  const cliStatus = { watch: nothing, ended: nothing, titleSaid: nothing, knows: () => false, look: nothing, weigh: (_session, notice) => notice, statusNow: () => null, wordNow: () => soon(null) };
  const outside = {
    require: requireHere, noteLinkTry: nothing, onLostChange: nothing, ipcMain, registry, log, activeSessions, ptyGuard, cliStatus, path, os: { homedir: () => '/nobody' }, console: { log: nothing, warn: nothing, error: log.error },
    sessionAside: null, nextMessages: null, keptReturn: { waitFor: () => null, outOfReach: () => null, take: () => null, idNow: (id) => id }, planUse: null, isDbClosed: false, sessionWork: { readNow: async () => true, goesOn: () => false },
    getSetting: (key) => (settings.has(key) ? JSON.parse(settings.get(key)) : null), setSetting: (key, value) => { settings.set(key, JSON.stringify(value)); }, deleteSetting: (key) => { settings.delete(key); },
    getMeta: (id) => meta.get(id) || null, setName: (id, name) => { metaOf(id).name = name; }, setArchived: (id, on) => { metaOf(id).archived = on; },
    toggleStar: (id) => { const one = metaOf(id); one.starred = one.starred ? 0 : 1; return one.starred; },
    getCachedSession: (id) => (world.transcripts.has(id) ? { sessionId: id, summary: id, slug: null } : null), updateSearchTitle: nothing,
    notifyRendererProjectsChanged: changed, isOneRow: () => false, sessionKeep: { choiceChanged: nothing, isKept: () => false }, sessionLinks: { pinnedBehind: () => [], archiveWith: () => [], moved: nothing, started: nothing },
    sessionRestore: { schedule: nothing, isFrozen: () => false, noteOpened: () => nothing, noteLost: nothing, waits: () => false, noteRekeyed: nothing, activeIn: (id) => world.windows.find((win) => win.id === id)?.active ?? null, noteActive: (id, active) => { const win = world.windows.find((one) => one.id === id); if (win) win.active = active; }, windowGone: nothing },
    keptSessions: { isUnsure: () => false, goesOn: () => false, saveNote: nothing, touch: nothing, isOn: () => false, onStarted: (_pty, then) => then(true) },
    sessionHandover: handover, endedUnheard, sessionMove: move, scheduleRuns: { typed: nothing, ended: nothing, claim: () => null, notStarted: nothing, started: nothing }, startSizes: require('../start-size').createStartSizes(), setImmediate: (fn) => setTimeout(fn, 0), __dirname: ROOT,
    conversationSearch: { leave: nothing }, releaseFileWatchers: nothing, answerBox: { destroy: nothing }, whileAway: { told: (ids) => { for (const id of ids) if (activeSessions.has(id)) world.errors.push(new Error(`${id} is told of as ended, and runs`)); } },
    mainFaults: { report: (kind, err) => world.errors.push(err instanceof Error ? err : new Error(`${kind} ${err}`)), list: () => [] }, sessionAnswer: { output: nothing }, remoteLink: { registerRemoteLink: nothing }, shell: {}, cloudSessions: {}, windowReturn: { placeOf: () => null, take: () => null, closed: nothing, last: () => null }, inRecord: () => ({}),
    folderAccess: { answers: () => soon(true), mayLook: () => true, whatIsWrong: () => null, whyNot: () => '' }, sessionElsewhere: { check: () => soon(null), attachId: () => null },
    panelPaths: { watchWindow: (win) => win }, setMcpWindow: nothing, rekeyMcpServer: nothing, shutdownMcpServer: nothing, startMcpServer: () => soon(null), consoleLimitReason: () => null, keepFirstOutput: nothing,
    ...require('../resize-redraw'), ...require('../osc-text'), ...require('../screen-switch'), ...require('../launch-plan'), MAX_BUFFER_SIZE: 256 * 1024, MOVING_MAX: 4 * 1024 * 1024,
    cleanPtyEnv: {}, ...require('../pty-env'), LAUNCH_HOST: { platform: 'linux', fs: null, gitBash: null }, PROJECTS_DIR: world.dir, projects: { sessionGoesOn: nothing, launchContext: () => null },
    effectiveShellProfileId: () => 'auto', resolveShell: () => ({ id: 'auto', path: '/bin/sh', args: [] }), isWslShell: () => false, canHaveWorktree: () => true, encodeProjectPath: () => FOLDER, sessionPaste: require('../session-paste'),
    sessionRelaunch: { hasTranscript: (id) => world.transcripts.has(id), noteWorktrees: nothing }, copySessionAssignment: nothing, rekeyPlanLinks: nothing, startSets: { rekey: nothing }, CTX_ID_RE: /^none$/, readCtxJson: () => ({ value: null }),
    dbModule: { rekeyScheduleSession: nothing, copyStar: (from, to) => { metaOf(to).starred = metaOf(from).starred; }, copyKeepCopy: nothing, copyLabels: nothing, copyStartOptions: nothing, getMeta: (id) => meta.get(id) || null },
    fs,
    pty: {
      spawn(_file, [id]) {
        const program = createProgram({ world, no: world.programs.length + 1, post });
        world.programs.push(program);
        program.start(id);
        return program.pty;
      },
    },
    claudeHarness: { ...require('../harnesses/claude'), binary: 'claude', buildLaunchArgs: ({ sessionId }) => [sessionId] }, ...require('../harnesses'), planLaunch: ({ args }) => ({ how: 'exec', file: 'claude', args }), launchLogLine: () => '',
  };
  const told = { settingsSaved: nothing, update: nothing, keepReady: nothing, tidy: nothing, pageGone: nothing };
  if (folders) Object.assign(outside, {
    SETTING_DEFAULTS: {}, KNOWLEDGE_FOLDERS: 'knowledgeFolders', ASK_NOTES: 'askNotes', scratchPath: () => '/orders/scratch', sessionOutside: told, taskbar: told, keepAwake: told, appLook: told, fromAnywhere: told, planUse: told, pullChecks: told, answerBox: told, cardTexts: told,
    sessionKeep: { ...outside.sessionKeep, ...told }, keptSessions: { ...outside.keptSessions, ...told },
    mergeSetting(key, patch, unset) { const all = { ...outside.getSetting(key), ...patch }; for (const name of unset) delete all[name]; outside.setSetting(key, all); return all; },
  });
  Object.assign(outside.dbModule, { getSetting: outside.getSetting, setSetting: outside.setSetting, setLabels: (id, labels) => { metaOf(id).labels = JSON.stringify(labels); }, setColor: (id, color) => { metaOf(id).color = color; } });
  // As main.js names them: made here, for its own block takes its files along.
  outside.TERMINAL_REPLY = require('../public/prompt-text').TERMINAL_REPLY;
  outside.sessionSignals = require('../session-signals').createSessionSignals({
    activeSessions, stopStateOf: (session) => ptyGuard.stopState(session), faults: () => [], statusFile: cliStatus,
    aside: { of: (id) => outside.sessionAside?.of(id) ?? null, ids: () => outside.sessionAside?.ids() ?? [], news: (id, kind) => !!outside.sessionAside?.news(id, kind), began: (id) => outside.sessionAside?.began(id) },
    onChange: (id, entry) => { registry.broadcast('session-signals', id, entry); outside.nextMessages?.changed(id, entry); },
  });
  handlers.set('get-project-lists', async () => { const lists = world.lists(); await soon(null, 10); return lists; });
  if (!folders) handlers.set('sync-project-order', (_event, all) => all);
  ipcMain.on('text-wanted', (event) => { event.returnValue = registry.sessionsOwnedBy(registry.windowIdOf(event)).filter((id) => activeSessions.has(id) && handover.isShown(activeSessions.get(id))); });
  const main = runMain(scopeOf(outside, 'main'));
  world.main = Object.assign(main, { handlers, registry, activeSessions, handover, signals: outside.sessionSignals, meta: metaOf, changed, outside, get nextMessages() { return outside.nextMessages; } });
  move.init({ registry, log, handover, dragProxy: {}, getLiveSession: (id) => activeSessions.get(id) || null, createWindow: () => openWindow() });

  const rowsNow = () => [...world.transcripts].map((id) => ({ sessionId: id, projectPath: PROJECT, summary: `about ${id.slice(-2)}`, aiTitle: null, modified: new Date(NOW).toISOString(), ...metaOf(id), labels: readLabels(metaOf(id).labels), pulls: null }));
  world.lists = () => {
    const rows = rowsNow();
    const hidden = outside.getSetting('global')?.hiddenProjects || [];
    const all = [PROJECT, ...folders || []].filter((one) => !hidden.includes(one));
    const lists = (sessions) => all.map((projectPath) => ({ folder: encodeURIComponent(projectPath), projectPath, sessions: projectPath === PROJECT ? sessions : [] }));
    return { projects: lists(rows.filter((row) => !row.archived)), allProjects: lists(rows), tree: { projects: [] }, treeAll: { projects: [] }, oneRow: false };
  };

  // --- Windows and their pages ---

  function openWindow() {
    const id = all.length + 1;
    const events = new Map(); // what main listens for at this window
    const listensTo = (where) => ({ on: (name, fn) => { const key = `${where} ${name}`; events.set(key, [...(events.get(key) || []), fn]); } });
    const happens = (what, ...args) => { for (const fn of events.get(what) || []) attempt(() => fn(...args)); };
    const win = {
      id, isGone: false, isDestroyed: () => win.isGone, isMinimized: () => false, isFocused: () => world.focused === id, focus: () => { world.focused = id; }, restore: nothing, show: nothing, moveTop: nothing, ...listensTo('win'),
      loadFile: (file) => { navigate(seat, path.basename(file)); return Promise.resolve(); }, // as Electron does it: the page is there once it has loaded
      getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }), getTitle: () => '', setAlwaysOnTop: nothing, isVisible: () => true,
      webContents: {
        id, ...listensTo('contents'), ipc: listensTo('ipc'),
        send(channel, ...args) {
          const { page } = seat;
          const sent = args.map(copy);
          post(`m${id}`, [channel, ...sent], () => { if (seat.page === page) page.hears(channel, sent); });
        },
      },
    };
    all.push(win);
    registry.register(win);
    const seat = { id, win, page: null, active: null, store: pageStore(), happens };
    world.windows.push(seat);
    main.listenToWindow(win);
    navigate(seat);
    return win;
  }

  const NO_PAGE = () => ({ isRunning: false, hears: nothing });
  /** Another page comes into the window. That of one that crashes too often has one button, and the user presses it. */
  function navigate(seat, file = 'index.html') {
    if (seat.win.isGone) return;
    seat.page = NO_PAGE();
    ways.set(`m${seat.id}`, []);
    ways.set(`p${seat.id}`, []); // what had not arrived by then does not come from a page that is gone
    seat.happens('contents did-navigate');
    if (file === 'index.html') load(seat);
    else setTimeout(() => seat.happens('ipc reload-after-crash'), 1000);
  }

  /** The page of a window, new or loaded again. Its scripts run when 'm…' brings that to it: what main sends until then waits, as in preload.js. */
  function load(seat) {
    const { win } = seat;
    const early = [];
    const heard = new Map();
    const event = () => ({ sender: win.webContents, returnValue: undefined });
    const page = { isRunning: false, notes: [], failures: [], asked: [], shownNotes: [] };
    seat.page = page;
    page.hears = (channel, args) => {
      if (!page.isRunning) { early.push([channel, args]); return; }
      for (const listener of heard.get(channel) || []) attempt(() => listener({}, ...args));
    };
    const isHere = () => seat.page === page && !win.isGone;
    const ipcRenderer = {
      on: (channel, listener) => { heard.set(channel, [...(heard.get(channel) || []), listener]); },
      send(channel, ...args) {
        const sent = args.map(copy);
        if (isHere()) post(`p${seat.id}`, [channel, ...sent], () => { for (const fn of listeners.get(channel) || []) attempt(() => fn(event(), ...sent)); });
      },
      invoke(channel, ...args) {
        const sent = args.map(copy);
        return new Promise((resolve, reject) => {
          if (!isHere()) return;
          post(`p${seat.id}`, [channel, ...sent], () => {
            const answer = (how) => (value) => { if (isHere()) { const it = copy(value); post(`m${seat.id}`, [`answer to ${channel}`, it], () => { if (seat.page === page) how(it); }); } };
            const handler = handlers.get(channel);
            if (!handler) { answer(reject)(new Error(`no handler for ${channel}`)); return; }
            // Asked in this very step, as ipcMain does.
            new Promise((done) => { done(handler(event(), ...sent)); }).then(answer(resolve), answer(reject));
          });
        });
      },
      sendSync(channel, ...args) { const asked = event(); for (const fn of listeners.get(channel) || []) fn(asked, ...args.map(copy)); return asked.returnValue; },
    };
    let api = null;
    runPreload(() => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (name, value) => { if (name === 'api') api = value; } }, webFrame: {}, webUtils: {} }), process, { document: { readyState: 'complete' } });
    /** What a page says to have shown is closed there, or gone. */
    const { endHeard } = api;
    api.endHeard = (id) => {
      endHeard(id);
      queueMicrotask(() => {
        const entry = page.scope.openSessions.get(id);
        if (entry && (!entry.closed || entry.adopting)) world.errors.push(new Error(`window ${seat.id} says that it shows the end of ${id}, and does not`));
        world.untold = world.untold.filter(({ windowId, ids }) => windowId !== seat.id || !ids.includes(id));
      });
    };
    page.api = api;
    page.ipc = ipcRenderer;
    post(`m${seat.id}`, ['the page has loaded'], () => {
      if (seat.page !== page) return;
      page.isRunning = true;
      startPage(seat, page, api);
      for (const [channel, args] of early.splice(0)) page.hears(channel, args);
      for (const adopt of handover.pageLoaded(seat.id)) win.webContents.send('adopt-session', adopt);
    });
  }

  function startPage(seat, page, api) {
    const element = () => ({ style: {}, dataset: {}, textContent: '', className: '', classList: { add: nothing, remove: nothing, toggle: nothing, contains: () => false }, remove: nothing, append: nothing, addEventListener: nothing, setAttribute: nothing });
    const document = { hidden: false, body: element(), activeElement: null, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: element, addEventListener: nothing };
    const loaded = [];
    page.whys = new Map(); // session -> why its list of next messages is paused, as this window knows it
    api.onNextMessagesChanged(({ id, why }) => { page.whys.set(id, why); });
    api.nextMessages('all').then((all) => { for (const [id, { why }] of Object.entries(all)) if (!page.whys.has(id)) page.whys.set(id, why); });
    const names = { // window: what a script puts there is a name for the others
      setTimeout: (fn, ms, ...args) => setTimeout(() => { if (seat.page === page && !seat.win.isGone) fn(...args); }, ms),
      api, addEventListener: (name, fn) => { if (name === 'load') loaded.push(fn); }, document, sessionStorage: seat.store, console: { log: nothing, info: nothing, warn: nothing, error: nothing },
      gridViewActive: false, gridCards: new Map(), gridFocusedSessionId: null, activeTab: 'sessions', activeTaskView: null, webglPool: null, taskLogViews: new Map(),
      cachedProjects: [], cachedAllProjects: [], cachedProjectTree: { projects: [] }, cachedProjectTreeAll: { projects: [] }, sessionEventTimes: new Map(),
      attentionSessions: new Set(), responseReadySessions: new Set(), finishedAway: new Set(), unreadByHand: new Set(), sessionBusyState: new Map(),
      terminalHeader: element(), terminalHeaderId: element(), terminalArea: element(), placeholder: element(), loadingStatus: element(), sidebarContent: element(),
      terminalWriteBuffers: new Map(), SENT_LIMIT_MS: 10000, UNSEEN_FIT_MS: 300, SYNC_BUFFER_TIMEOUT: 500,
      SessionChains: { setOn: nothing, titleOf: (row) => row.name || row.aiTitle || row.summary, partText: () => '', nameOf: (row) => row.name || row.summary, ownRows: () => [] },
      scriptedRuns: { leaveOut: nothing, leftOut: [] }, StopWords: { ofOne: () => '', loses: () => false, isOnlyView: () => false }, sessionRestore: { check: nothing }, initSessionDrag: nothing,
      WORKTREE_PATH: require('../public/worktree-groups').WORKTREE_PATH, encodeProjectPath: () => FOLDER, cleanDisplayName: (text) => text || '', formatDate: String, whereName: () => '', getTerminalTheme: () => ({}),
      sessionStartOptions: async (_id, _path, options) => options || {}, resolveDefaultSessionOptions: async () => ({}),
      isPaneShown: () => true, safeFit: nothing, fitForHistory: nothing, fitAndScroll: nothing, fitUnseen: nothing, keepSizeUnseen: nothing, wrapInGridCard: nothing, updateGridCount: nothing, whenRead: (_terminal, then) => then(), readBeforeSize: nothing,
      takeRowsIn: nothing, recordRaw: nothing, noteQuestion: nothing, applySyncMarkers: nothing, cancelScheduledFlush: nothing, maxPending: () => Infinity,
      takeViewTurn: nothing, showJsonlViewer: nothing, forgetActivity: nothing, clearNotifications: nothing, dropFinishedAlert: () => null, announceFinishedSoon: nothing, rekeySessionEventTime: nothing, isSessionRunning: () => false,
      updateTerminalHeader: nothing, updateRunningIndicators: nothing, updateGridCardDots: nothing, refreshSidebar: nothing, syncTerminalHeaderName: nothing, focusSessionView: nothing, hidePlanViewer: nothing, showTerminalHeader: nothing, showTaskPopover: nothing, showGridView: nothing,
      wasIntentionalExit: ({ exitCode, signal, userStopped }) => !!userStopped || (exitCode === 0 && !signal), sessionNotStarted: nothing, sessionNameOf: (id) => names.pageOf().sessionMap.get(id)?.name || id,
      askForTerminal: (...args) => api.openTerminal(...args), handoffLookAgain: async () => {}, ignoreHeldKey: nothing,
      runRestore: async ({ sessions: list, activeSessionId: active }, { openOne, showActive }) => { for (const one of list) { try { await openOne(one); } catch (err) { page.failures.push(['not reopened', String(err)]); } } if (list.some((one) => one.sessionId === active)) showActive(active); },
      PICONS: { list: nothing }, ICONS: { star: nothing }, SidebarMotion: { letGo: nothing, drawNow: nothing, drawMoved: nothing, drawSoon: nothing }, SidebarModel: require('../public/sidebar-model'),
      ListViews: { now: () => ({ order: 'hand', group: 'folder' }), choose: nothing, knowWindow: nothing, screenChanged: nothing }, FolderGroupsView: { pair: (over, dropped) => scope.FolderGroups.put([over, dropped], { name: `with ${over.slice(-1)}` }) }, listedFolderName: (one) => one,
      samePathKey: (one) => one, repositoryOf: (one) => one, StopTurn: { works: () => false, send: async () => '' }, SessionRecent: undefined, copyText: async (text) => { page.asked.push(['clipboard', text]); return true; }, showCopyNote: (text) => { page.shownNotes.push(text); },
      confirmDialog: async (_text, { title } = {}) => { page.asked.push(['confirm', title]); return true; }, alertDialog: async (text, { title } = {}) => { page.asked.push(['alert', title, text]); },
      sayFailure: (what, err, next) => { page.failures.push([what, String(err?.message || err || ''), next]); },
      showStatusNote: (note) => { page.notes = [...page.notes.filter((one) => !note.key || one.key !== note.key), note].slice(-6); },
      sessionOpenFailed: (entry, error) => { page.failures.push(['not opened', String(error)]); entry.openFailure = { error }; entry.closed = true; }, openFailureReason: String,
      showOpenFailure: async (entry) => { names.pageOf().destroySession(entry.session.sessionId); }, retryOpen: async () => {},
      launchTerminalSession: nothing, SessionLookup: undefined, whileVisible: nothing, typingGate: require('../public/ctx-handoff').typingGate,
      pageOf: () => scope,
    };
    delete names.SessionRecent; delete names.SessionLookup;
    names.window = names.globalThis = names.self = names;
    names.ExitAdvice = { follow: nothing };
    names.goToSession = async ({ session }) => { if (scope.isOwnedElsewhere(session.sessionId)) await api.focusSession(session.sessionId); else await scope.openSession(session); };
    names.openSessionHere = (session) => scope.openSession(session);
    names.showSession = (id) => names.pageShows(id);
    names.createTerminalEntry = (session) => {
      const entry = { session, closed: false, element: element(), terminal: createTerminal(names), fitted: true, serializeAddon: { serialize: () => entry.terminal.text } };
      const before = scope.openSessions.get(session.sessionId);
      if (before && !before.closed) world.errors.push(new Error(`a second terminal for ${session.sessionId} in window ${seat.id}`));
      scope.openSessions.set(session.sessionId, entry);
      return entry;
    };
    names.flushTerminalBuffer = (id) => {
      const buf = names.terminalWriteBuffers.get(id);
      if (!buf) return;
      clearTimeout(buf.timerId);
      names.terminalWriteBuffers.delete(id);
      scope.openSessions.get(id)?.terminal.write(buf.chunks.join(''));
    };
    names.scheduleFlush = (id, buf) => { buf.timerId = setTimeout(() => names.flushTerminalBuffer(id), 16); };
    names.catchUpTerminal = (id) => { names.flushTerminalBuffer(id); return !scope.openSessions.get(id)?.terminal.isBehind(); };
    names.handoffScreenRead = (id) => screenIn(scope.openSessions.get(id)?.terminal.text || '');
    names.handoffInputs = (id) => ({ running: true, busy: !!scope.sessionSignals.get(id)?.busy, screen: names.PromptScreen.promptScreen(names.handoffScreenRead(id)), request: { phase: 'idle', atMs: 0 } });
    let scope = null;
    names.pageShows = (id) => { scope.setActiveSession(id); };
    // Its blocks run now, and what they do needs the page that comes of them.
    const holder = {};
    names.pageOf = () => holder.scope;
    scope = new Proxy({}, { get: (_none, key) => holder.scope[key] });
    holder.scope = runPage(scopeOf(names, `page ${seat.id}`));
    names.sessionOnScreen = () => holder.scope.activeSessionId;
    page.names = names;
    page.scope = holder.scope;
    for (const fn of loaded) attempt(fn);
    attempt(() => onPage(world, seat));
  }

  /** The text of a terminal. As with xterm, what is written is there a moment later. */
  function createTerminal(names) {
    const parsed = new Set();
    let isDisposed = false;
    const waiting = []; // read in one go, one after the other
    const parse = () => {
      while (waiting.length && !isDisposed) {
        const { text, done } = waiting.shift();
        terminal.text = (terminal.text + text).split('\x1bc').at(-1);
        if (text) for (const fn of [...parsed]) fn();
        done?.();
      }
    };
    const terminal = {
      text: '', cols: 80, rows: 24, buffer: { active: { type: 'normal', cursorX: 0, cursorY: 0, baseY: 0, getLine: () => null } }, resize: nothing, dispose: () => { isDisposed = true; },
      write(text, done) {
        waiting.push({ text, done });
        if (waiting.length === 1) names.setTimeout(parse, 1); // whoever waits for it hears of it then
      },
      readAll: parse,
      isBehind: () => waiting.length > 0,
      onWriteParsed: (fn) => { parsed.add(fn); return { dispose: () => parsed.delete(fn) }; },
    };
    return terminal;
  }

  world.run = async (id, does) => {
    const seat = world.windows.find((win) => win.id === id);
    if (!seat || seat.win.isGone || !seat.page.isRunning) return;
    attempt(() => Promise.resolve(does(seat.page.scope, seat.page, seat)).catch((err) => { world.errors.push(err); }));
    await settled();
  };

  /** What leave-text.js does before a page goes. */
  function leaveText(seat) {
    if (!seat.page.isRunning) return;
    const { page } = seat;
    for (const id of page.ipc.sendSync('text-wanted')) {
      const entry = page.scope.openSessions.get(id);
      if (!entry || entry.closed || !entry.outputMark) continue;
      page.names.flushTerminalBuffer(id);
      entry.terminal.readAll();
      page.ipc.sendSync('leave-text', id, { text: entry.terminal.text, isHalf: false, mark: entry.outputMark });
    }
  }
  /** isCrash: without a word. Else what it has sent arrives first: the page asks main and waits for the answer. */
  world.reload = async (id, { isCrash = false } = {}) => {
    const seat = world.windows.find((win) => win.id === id);
    if (!seat || seat.win.isGone) return;
    if (!isCrash) {
      await world.let(`p${id}`, Infinity);
      leaveText(seat);
      navigate(seat);
    } else if (seat.page.api) { // one that is down can't crash
      seat.page = NO_PAGE();
      ways.set(`m${id}`, []);
      ways.set(`p${id}`, []);
      seat.happens('contents render-process-gone', {}, { reason: 'crashed', exitCode: 5 });
    }
    await settled();
  };
  world.close = async (id) => {
    const seat = world.windows.find((win) => win.id === id);
    if (!seat || seat.win.isGone || electron.BrowserWindow.getAllWindows().length < 2) return;
    await world.let(`p${id}`, Infinity);
    leaveText(seat);
    seat.page = NO_PAGE();
    seat.win.isGone = true;
    ways.set(`m${id}`, []);
    seat.happens('win closed');
    await settled();
  };

  // --- Sessions ---

  let lastId = 0;
  world.writes = (id, head, at = NOW - 60000) => {
    const file = path.join(world.dir, FOLDER, `${id}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({ type: 'user', sessionId: id, timestamp: new Date(at).toISOString(), ...head })}\n`);
    world.transcripts.add(id);
  };
  world.newId = () => uuid(++lastId);
  /** The program that is, or was last, in the terminal of this session. */
  world.programOf = (id) => world.programs.findLast((program) => program.ids.includes(id)) || null;
  world.sessions = Array.from({ length: sessions }, () => { const id = world.newId(); world.writes(id, {}); return id; });
  for (let i = 0; i < count; i++) openWindow();
  return world;
}

module.exports = { createWorld, PROJECT };
