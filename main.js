const { app, BrowserWindow, clipboard: electronClipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerSaveBlocker, protocol, screen, shell, Tray } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const endEarlyWatch = require('./missing-package').watchTheStart({ app, dialog });

// SWITCHBOARD_DATA_DIR isolates a dev/test instance from the installed app:
// db.js puts switchboard.db under it, and pointing userData there gives the
// instance its own single-instance lock (requestSingleInstanceLock keys on
// userData), so both can run side by side. A start from a git worktree gets a
// folder of its own when none is named (worktree-data-dir.js).
const worktreeData = require('./worktree-data-dir').useOwnDataDir({ appDir: __dirname });
if (process.env.SWITCHBOARD_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.SWITCHBOARD_DATA_DIR, 'electron'));
}
// Before the other files are loaded, and after the place of the data is known.
require('./compile-cache').useCompileCache(app.getPath('userData'));

const log = require('electron-log');
// getFolderIndexMtimeMs moved to session-cache.js
const { startMcpServer, takeBackMcpServer, shutdownMcpServer, shutdownAll: shutdownAllMcp, resolvePendingDiff, keepDiffDraft, moveDiffFiles, rekeyMcpServer, setMcpWindow, onLostChange, noteLinkTry } = require('./mcp-bridge');
const { transformUsageResponse } = require('./claude-auth');
const { runStatsCommand, refreshStatsCache } = require('./stats-refresh');
const usageSource = require('./usage-source');
const driverStore = require('./driver-store');
const custody = require('./driver-custody');
const { finishStarts } = require('./spawn-off-main');
let runsAreOver = false; // the quit has begun: no scheduled run is started any more
const registry = require('./window-registry');
const clipboard = require('./clipboard-write').checkedClipboard(electronClipboard);
const dragProxy = require('./drag-proxy');
const sessionMove = require('./session-move');
const windowPlace = require('./window-place');
const { createSessionHandover, MOVING_MAX } = require('./session-handover');
const sessionHandover = createSessionHandover();
const keysFirst = require('./keys-first').createKeysFirst({ log });
ipcMain.on('page-in-sight', (event) => keysFirst.page(event.sender)); // each new page, and one that comes back into sight
const endedUnheard = require('./ended-unheard').createEndedUnheard(sessionHandover);
require('./typed-owners').createTypedOwners({ ipcMain, registry }); // what was typed and not sent (public/typed-drafts.js)

// Each part of the app listens for the quit and for the end of a page by itself, and by now
// they are more than the 10 at which Node says that something leaks. A leak still passes 30.
app.setMaxListeners(30);
app.on('web-contents-created', (_event, contents) => contents.setMaxListeners(30));

log.transports.file.level = app.isPackaged ? 'info' : 'debug';
log.transports.console.level = app.isPackaged ? 'info' : 'debug';
// Its size, what is kept out of it, and more detail when the user wants it. One older file
// is kept: at electron-log's 1 MiB the two held about 9 days of a busy week.
const { createLogDetail, fromPage } = require('./log-detail');
const logDetail = createLogDetail({ log });
if (worktreeData) log.warn(`[startup] started from a git worktree without SWITCHBOARD_DATA_DIR: using ${worktreeData}, not the real data folder`);

// Windows taskbar identity. Without this an unpackaged Electron app is grouped
// and iconed as "Electron", so a pinned shortcut shows Electron's icon and a
// separate taskbar button from the running window. electron-builder sets this
// for packaged builds from build.appId; dev runs need it explicitly.
if (process.platform === 'win32') {
  app.setAppUserModelId('ai.doctly.switchboard');
  // What Windows starts at a click on a notification. Electron makes an id up
  // where the Start menu entry has none, and leaves it in the registry. A run
  // from source has its own: the installed app's clicks are not for it.
  app.setToastActivatorCLSID(app.isPackaged ? '{56CC9DC0-4CC2-4B11-A18C-8288093B24EA}' : '{EE771590-3B60-41FB-8E75-39980CF86831}');
}

// A dead stdout must never kill the app.
//
// electron-log's console transport writes to stdout/stderr on every log call. If
// whatever launched us handed Electron a pipe and then exited, that write fails
// with EPIPE — and with no 'error' listener Node re-throws it as an uncaught
// exception in the main process. That used to raise Electron's modal
// "A JavaScript error occurred in the main process" box (the app did not die:
// it ran on behind the box); since the crash guard, main-faults.js logs it and
// shows the corner notice instead. Either way it would be triggered by
// something as ordinary as clicking a session.
//
// The file transport is the log that matters (%APPDATA%/switchboard/logs);
// console output is a convenience. Losing it must be silent.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err) => {
    if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED')) return;
    // Anything else is worth knowing about, but still must not throw.
    try { log.transports.file.level && log.error('[stdio]', err && err.message); } catch {}
  });
}

if (process.env.SWITCHBOARD_HOT_RELOAD === '1') { try { require('electron-reloader')(module, { watchRenderer: true }); } catch {} }
// Hot reload is opt-in: without SWITCHBOARD_HOT_RELOAD=1 a save, merge or checkout
// in this folder does not relaunch the app (a relaunch kills every session).
log.info(process.env.SWITCHBOARD_HOT_RELOAD === '1' ? '[hot-reload] on' : '[hot-reload] off');

// The crash guard's fault list (main-faults.js): what the main process does
// with an error nobody caught, the fault file beside the log, and a line for
// every way the app can exit. Loaded on this side of the reloader line on
// purpose, so a change to it needs an app restart (the reloader itself runs
// only when hot reload is on, SWITCHBOARD_HOT_RELOAD=1). The app can run without it:
// hence the guarded require and a stand-in with the same method names. From here
// on an uncaught error and an unhandled rejection are handled by main-faults,
// and Electron's own box no longer shows for them; errors raised by the
// requires above the reloader line are told by missing-package.js.
const MAIN_FAULTS_METHODS = ['report', 'list', 'dismiss', 'clear', 'noteWindow', 'noteMainLoaded', 'noteExitPath', 'flush',
  'installBreadcrumbs', 'installListeners', 'logFile'];
let mainFaults;
try {
  mainFaults = require('./main-faults').createMainFaults({ log, app, dialog, broadcast: registry.broadcast });
  for (const name of MAIN_FAULTS_METHODS) {
    if (typeof mainFaults[name] !== 'function') throw new Error('main-faults.js has no ' + name + '()');
  }
} catch (err) {
  try { log.error('[main-fault] load failed', err); } catch {}
  mainFaults = {};
  for (const name of MAIN_FAULTS_METHODS) mainFaults[name] = () => undefined;
  mainFaults.list = () => [];
}
mainFaults.installBreadcrumbs(process, app);
mainFaults.installListeners(process);

// Environment for PTY children — Electron internals stripped, inherited Claude
// Code session markers stripped, and a UTF-8 LC_CTYPE guaranteed when the
// parent handed us no locale. See pty-env.js for why each of those matters;
// the Claude-marker strip in particular is ours and has no upstream equivalent.
endEarlyWatch(); // main-faults.js listens now
const { buildPtyEnv, TERMINAL_IDENTITY_ENV, statsPtyEnv } = require('./pty-env');

const { windowsEnvFacts } = require('./shell-profiles');
const launchFacts = windowsEnvFacts();
const cleanPtyEnv = buildPtyEnv(process.env, process.platform, launchFacts);
if (launchFacts) {
  const lang = cleanPtyEnv.LANG;
  const from = lang === process.env.LANG ? 'inherited' : lang === launchFacts.locale ? 'git' : lang === 'C.UTF-8' ? 'default' : 'intl';
  log.info(`[launch-env] lang=${lang} from=${from} ms=${launchFacts.ms}`);
}

// The pty guard: the one gate for every terminal write, resize and kill
// (pty-guard.js). Nothing else in this file calls a session's pty. Required
// after the electron-reloader line: a change in pty-guard.js needs an app restart.
const { createPtyGuard } = require('./pty-guard');
const { closePty, releasePty } = require('./pty-close');
const { consoleLimitReason, keepFirstOutput } = require('./console-limit');
const ptyGuard = createPtyGuard({
  log,
  setTimer: setTimeout,
  clearTimer: clearTimeout,
  // node-pty's own kill() freezes this thread about 1 s per terminal on Windows
  // ConPTY (a synchronous fork; 21 s at a 14-session quit); closePty does not.
  killPty: (p) => closePty(p),
  shape: require('./paste-lines').pasteLines,
  // A stop that has not ended its terminal after 8 s. The id is asked at that
  // moment: a re-key may have moved the record since the kill.
  onStall: (session) => mainFaults.report('stop-stalled', null, { sessionId: sessionTransitions.keyOf(session) }),
});

// Shell profiles → shell-profiles.js
const { resolveEffectiveSettings } = require('./resolve-effective-settings');
const { refreshShellProfiles, resolveShell, isWslShell, windowsToWslPath } = require('./shell-profiles');
const { planLaunch, planTerminal, markAutoPick, launchLogLine } = require('./launch-plan');
const { renewLocaleAfterStart } = require('./launch-locale');
const LAUNCH_HOST = { platform: process.platform, fs, gitBash: launchFacts && launchFacts.git };
// Every terminal of the app is started through this, so that a quit reaches all of them.
// Under it, pty-spawn.js creates the programs off this thread.
const ptyLaunches = require('./pty-spawn').createPtySpawner({ pty: require('node-pty'), log, mode: process.env.SWITCHBOARD_PTY_CONNECT, copiesDir: path.join(app.getPath('userData'), 'pty-native') });
// A login shell that is stopped before it is ready starts nothing any more (late-start.js).
const lateStart = require('./late-start').createLateStart({ pty: ptyLaunches, closePty, dir: path.join(app.getPath('userData'), 'stopped-starts'), log });
const pty = require('./pty-quit').createPtyKeeper({ pty: lateStart, closePty: lateStart.closePty, releasePty, log });
// Off Windows nothing is started off this thread, and the terminals themselves are waited for.
const quitPrograms = process.platform === 'win32' ? { launches: ptyLaunches } : { launches: pty.launches, endLeftMs: require('./pty-quit').QUIT_WAIT_MS };
// Not in a second launch, which quits at once: the app that runs has the database open, and could not write meanwhile.
const quitWait = require('./quit-wait').holdQuitForTerminals({ app, ...quitPrograms, log, leaving: () => leaving(), last: () => (gotSingleInstanceLock ? dataFolder.packLists() : null) });
/** What a quit waits for besides the terminals: a promise, or null. The second is a process that has the token store open. */
function leaving() {
  const all = [keptSessions.leaving(), tokenUsage.leaving?.()].filter(Boolean);
  return all.length ? Promise.all(all) : null;
}
// With "Keep sessions running when Switchboard closes" the terminals of sessions are started by another process.
const keptSessions = require('./kept-sessions').createKeptSessions({
  dir: path.join(app.getPath('userData'), 'terminals'), stopsDir: path.join(app.getPath('userData'), 'stopped-starts'), log,
  pty, onStarted: ptyLaunches.onStarted,
  isOn: () => (getSetting('global')?.keepSessionsRunning ?? SETTING_DEFAULTS.keepSessionsRunning) === true,
  isEnding: () => sessionRestore.isFrozen(),
  sessions: () => activeSessions, idOf: (session) => sessionTransitions.keyOf(session), // made further down
  onTrouble: () => keptNotice.changed(),
  onHolder: keysFirst.program,
});
const keptNotice = require('./kept-notice').createKeptNotice({ ipcMain, registry, kept: keptSessions, held: () => sessionRestore.unreached().length });
// projects.js owns scheduling. `scanSchedules` reads the older schedule-*.md files: it feeds
// projects.importLegacySchedules once per launch, which turns each file into
// a folder schedule in the DB. schedule-ipc.js reads them too (see its init
// below) — it has no timer of its own, only the user-pressed "run now" and
// the /create-schedule slash command, so it cannot double-fire anything.
const { scanSchedules } = require('./schedule-runner');
const { encodeProjectPath } = require('./encode-project-path');

// Which CLI drives a session, and what its output and its launch flags mean.
// This fork is Claude-only, so the one harness is resolved once here instead of
// per session — see harnesses/index.js for the shape.
//
// Required AFTER the electron-reloader line above, deliberately. The reloader
// freezes module.children at that instant, so a module required BEFORE it
// relaunches the app on every save (only when hot reload is on,
// SWITCHBOARD_HOT_RELOAD=1) — and a relaunch kills every PTY and every
// Claude session running in one. harnesses/ therefore sits on the same side as
// db.js, session-cache.js, shell-profiles.js and pty-env.js: the cost is that
// an edit under harnesses/ needs a manual restart before it is in effect (its
// unit tests still run without the app), which is the trade this file already
// makes for every other module of its kind.
const { getHarness, DEFAULT_HARNESS, allHarnesses, progressBusyState, titleLogDue } = require('./harnesses');
const claudeHarness = getHarness(DEFAULT_HARNESS);
const { isOsc9Command, takeOscText } = require('./osc-text');
const { noteScreen } = require('./screen-switch');
const { keepPiece, noteSize } = require('./resize-redraw');
const startSizes = require('./start-size').createStartSizes();

// Ported-feature modules, all deliberately on THIS side of the reloader line
// for the same reason harnesses/ is (see the comment above). task-manager owns
// live task PTYs and preview-assets owns the token→folder map behind every open
// preview: an auto-relaunch triggered by editing one of them (only when hot
// reload is on, SWITCHBOARD_HOT_RELOAD=1) would kill running
// tasks and dead-link every preview URL already handed to the renderer. The
// cost is the usual one — editing any of these needs a manual restart before it
// is in effect.
const { needsFolders, resolveFileReferences } = require('./terminal-file-links');
const { createSessionFolders } = require('./session-folders');
const { createFileNameIndex } = require('./file-name-index');
const { rendererLogLevel } = require('./renderer-log');
const { readProjectFile, readPreviewFile, isViewableFile, isLongText, resolveProjectEntry } = require('./project-files');
const { PREVIEW_SCHEME, PREVIEW_SCHEMES, handlePreviewAssetRequest } = require('./preview-assets');
const { createTaskManager } = require('./task-manager');
const { createPanelPathGuard } = require('./save-containment');
const { readMemoryFile } = require('./memory-read');
const { readTextFile, saveTextFile } = require('./text-file');
const folderAccess = require('./folder-access');
// For exports and imports: they begin in the folder of the last one (file-dialogs.js).
const rememberingDialogs = require('./file-dialogs').fileDialogs({
  dialog, log, answers: folderAccess.answers, lastFolder: () => getSetting('global')?.lastFileFolder,
  keep: (folder) => mergeSetting('global', { lastFileFolder: folder }),
});
const { createFileWatchers } = require('./file-watch');
const { registerOpenOutside, openFolder } = require('./open-outside');

// The stall log (main-stall.js): what held this thread when it stood still.
// Every IPC handler registered below is timed under its channel; other calls
// known to take long are named where their module is loaded.
const mainStall = require('./main-stall').createMainStall({ log });
mainStall.watchQuit(app, process);
mainStall.wrapIpc(ipcMain);
require('./ipc-named').wrapIpc(ipcMain);
logDetail.wrapIpc(ipcMain);
logDetail.watch({ app, proc: process });
logDetail.register({ ipcMain, shell, broadcast: registry.broadcast });
mainStall.nameMethods(pty, { spawn: 'pty.spawn' });
mainStall.nameMethods(custody, { reap: 'custody.reap' });

// Token analytics (the Stats > Tokens tab). The store is derived data and must
// never be able to stop the app: a syntax error, a missing file or a missing
// export in any of its modules costs the Tokens tab, nothing else. Hence the
// guarded require and a stand-in with the same method names. On this side of
// the reloader line for the same reason as the block above.
const TOKEN_USAGE_METHODS = ['init', 'noteChanged', 'catchUp', 'flush', 'rescan', 'disable', 'enable', 'shutdown', 'close',
  'status', 'summary', 'models', 'daily', 'sessions', 'context', 'recent', 'limit', 'noteLimits', 'ofSessions'];
let tokenUsage;
let tokenUsageInitTimer = null;
try {
  tokenUsage = require('./token-usage');
  for (const name of TOKEN_USAGE_METHODS) {
    if (typeof tokenUsage[name] !== 'function') throw new Error('token-usage.js has no ' + name + '()');
  }
} catch (err) {
  try { log.error('[token-usage] load failed', err); } catch {}
  tokenUsage = {};
  for (const name of TOKEN_USAGE_METHODS) {
    tokenUsage[name] = () => ({ error: 'Token store unavailable: load failed' });
  }
}

// MUST run at module scope, before the app is ready: registering the scheme
// inside whenReady is too late and it silently loses standard/secure/fetch/CORS
// privileges, which is the difference between an HTML preview that renders and
// one that is blank. protocol.handle() for the same scheme is in whenReady.
protocol.registerSchemesAsPrivileged(PREVIEW_SCHEMES);

// The file panel writes back only what main itself surfaced. See
// save-containment.js — `panelPaths.watchWindow` is why the MCP bridge's own
// pushes count as surfaced.
const panelPaths = createPanelPathGuard({ log });

// The same containment for the memory editor, which has the same hole:
// `save-memory` used to write ANY .md that existed anywhere on disk, and a .md
// is exactly the kind of file an agent reads as instructions -- a CLAUDE.md, an
// agents.md, a slash command. S3 closed this for `save-file-for-panel` and left
// its sibling open.
//
// A SEPARATE set, deliberately: previewing a .md in the file browser must not
// make it a memory file, and a memory file must not become panel-savable. The
// only seeder is memory-index.js -- main's own scan of the memory
// locations -- so "savable" means "the Memory tab listed this", which is
// precisely the set of files the editor can open.
//
// NOT seeded from `read-memory`: that handler only reads what this set already
// holds (memory-read.js). Recording its reads would let the renderer launder a
// path of its choosing into the set, which is the hole, not the fix.
//
// The limit is far above any plausible memory-file count and deliberately not
// the default 4096: one scan seeds the whole set in one go, and a scan that
// overflowed the cache would evict its own earliest entries -- the global
// ~/.claude files, which are surfaced first -- leaving the user unable to save
// a file the list had just offered them.
const memoryPaths = createPanelPathGuard({ log, limit: 50000 });


// --- Auto-updater (only in packaged builds) ---
const { isSecondCopy, nameOf } = require('./app-build');
let autoUpdater = null;
if (app.isPackaged || process.env.FORCE_UPDATER) {
  autoUpdater = require('electron-updater').autoUpdater;
  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  // The installer ends every Switchboard of the same program: the quit of a second copy would take the sessions of the first.
  autoUpdater.autoInstallOnAppQuit = !isSecondCopy();
  if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true;

  function sendUpdaterEvent(type, data) {
    log.info(`[updater] ${type}`, data || '');
    // Every window shows the update toast.
    registry.broadcast('updater-event', type, data);
  }
  autoUpdater.on('checking-for-update', () => sendUpdaterEvent('checking'));
  autoUpdater.on('update-available', (info) => sendUpdaterEvent('update-available', info));
  autoUpdater.on('update-not-available', (info) => sendUpdaterEvent('update-not-available', info));
  autoUpdater.on('download-progress', (progress) => sendUpdaterEvent('download-progress', progress));
  autoUpdater.on('update-downloaded', (info) => sendUpdaterEvent('update-downloaded', info));
  autoUpdater.on('error', (err) => {
    log.error('[updater] Error:', err?.message || String(err));
    registry.broadcast('updater-event', 'error', { message: err?.message || String(err) });
  });
}
// The module object as well as the names: the project handlers below reach
// for db functions that are only needed in one place (getTrack,
// setSessionAssignment, rekeyScheduleSession), and projects.init wants the
// whole module.
//
// A database that is in use, on a full disk or not writable is waited for: this
// start then only says so, and the app starts anew when it is over.
const dbTrouble = require('./db-trouble');
const DB_DIR = process.env.SWITCHBOARD_DATA_DIR ? path.resolve(process.env.SWITCHBOARD_DATA_DIR) : path.join(os.homedir(), '.switchboard');
const loadDb = () => require('./db');
let dbModule;
try { dbModule = loadDb(); } catch (err) {
  if (!dbTrouble.waitForDatabase(err, { app, dialog, log, mainFaults, dbPath: path.join(DB_DIR, 'switchboard.db'), load: loadDb })) throw err;
  return;
}
dbModule.onFault((meaning, err) => mainFaults.report('db-not-saved', dbTrouble.faultText(meaning, err, DB_DIR)));
mainStall.nameMethods(dbModule, { upsertSearchEntries: 'search index write', keepSearchEntries: 'search index write', closeDb: 'close database' });
const {
  getMeta, getAllMeta, toggleStar, setName, setArchived,
  isCachePopulated, getAllCached, getCachedByFolder, getCachedFolder, getCachedSession, upsertCachedSessions,
  deleteCachedSession, deleteCachedFolder,
  getFolderMeta, getAllFolderMeta, setFolderMeta,
  upsertSearchEntries, updateSearchTitle, deleteSearchSession, deleteSearchFolder, syncSearchType,
  searchByType, isSearchIndexPopulated, searchFtsRecreated,
  getSetting, setSetting, mergeSetting, deleteSetting, getWriteCount,
  getProjectPathsBySlug,
  // A session whose id changes (fork, plan-accept, /clear) has to take its filing
  // with it. Upstream also destructures `moveSessionAssignment`, for the
  // temp-id launch of a harness that only learns its id from its
  // transcript; this fork is Claude-only and passes --session-id, so the
  // id is real from the first byte and that path does not exist here.
  // These two and dbModule.rekeyScheduleSession are handed to
  // session-transitions.js, which owns the one rekey point we do have.
  copySessionAssignment, rekeyPlanLinks,
  closeDb,
} = dbModule;
const dataFolder = require('./data-folder').createDataFolder({ dir: DB_DIR, db: dbModule, log });
ipcMain.handle('data-folder', () => dataFolder.state());

const PROJECTS_DIR = path.join(os.homedir(), '.claude', 'projects');
const PLANS_DIR = path.join(os.homedir(), '.claude', 'plans');
const CLAUDE_DIR = path.join(os.homedir(), '.claude');
const STATS_CACHE_PATH = path.join(CLAUDE_DIR, 'stats-cache.json');
const MAX_BUFFER_SIZE = 256 * 1024;

// Active PTY sessions
const activeSessions = new Map();
// Busy, waiting and idle from Claude Code's own files; the terminal's output is the second source.
const { createCliStatus, createStatusEffects } = require('./cli-status');
const { pidsInTerminal } = require('./terminal-pids');
const cliStatus = createCliStatus({
  dir: path.join(CLAUDE_DIR, 'sessions'), sessions: activeSessions, log,
  idOf: (session) => sessionTransitions.keyOf(session),
  onRemote: (id, session, remote) => sessionSignals.noteRemote(session, id, remoteLink.remoteOfFile(remote)), // both made further down
  onOutsiders: () => sessionElsewhere.changed(), // made further down
  onMoved: (session, id, sinceMs) => sessionTransitions.followProgram(session, id, sinceMs),
  onId: (id, session, said) => cloudSessions.idSaid(id, session, said), // too
  onProgram: keysFirst.program, // also of a session that came back, and behind a shell
  pidsInTerminal,
  onStatus: createStatusEffects({
    signals: { // made further down
      noteBusy: (...args) => sessionSignals.noteBusy(...args),
      noteNeedsYou: (...args) => sessionSignals.noteNeedsYou(...args),
      noteAnswered: (...args) => sessionSignals.noteAnswered(...args),
    },
    send: (id, ...args) => registry.sendToOwner(id, ...args),
  }),
});

/**
 * Find a live session by an id that may be STALE.
 *
 * A fork or a plan-accept re-keys a live session and deletes its old key
 * (session-transitions.js), so `activeSessions.get(oldId)` returning nothing
 * does NOT mean the session died — it may be alive, still billing, under a new
 * id. Anything that reads a missing key as death gets this wrong, and the
 * expensive version of getting it wrong is telling a window its session ended
 * and then resuming the old id alongside the process that is still running.
 *
 * Returns { id, session } with the id the session actually lives under now, or
 * { id, session: null } when it really is gone. Direct hit first; the scan is
 * over live sessions only, which is a handful.
 *
 * This lookup follows ANY earlier id with no time limit, until another
 * terminal is started under that id (then forgetPriorId of
 * session-transitions.js, which open-terminal calls when it starts a terminal,
 * has taken the id out of the list). It is for the callers that must never
 * take a moved session for a dead one: tear-off adopt, the busy flag for the
 * meter, session meta, and stop-session's "it moved" answer. Typed input and
 * resize do not come here: they use sessionTransitions.resolveInputSession,
 * which follows only the newest earlier id and only for 5 seconds, so that a
 * key addressed to a long-dead id can never reach a terminal.
 */
function resolveLiveSession(sessionId) {
  const direct = activeSessions.get(sessionId);
  if (direct) return { id: sessionId, session: direct };
  for (const [liveId, session] of activeSessions) {
    if (session.priorIds && session.priorIds.includes(sessionId)) {
      return { id: liveId, session };
    }
  }
  return { id: sessionId, session: null };
}

registry.init({ log });

// Each session's signals for every window (session-signals.js). CTX_ID_RE is
// declared further down, so it is named only inside the arrow.
const { createSessionSignals, readTurnMarkerFile } = require('./session-signals');
const { createWorkflowScanner } = require('./workflow-scanner');
let workflowScanner = null;
let sessionFiles = null;
let sessionWork = null;
let sessionTasks = null;
let agentsPage = null;
let scheduleRuns = null; // made further down
let whileAway = null;    // too
let planUse = null;      // too
let pullChecks = null;   // too
let sessionAside = null; // too
let keptReturn = null;   // too
let nextMessages = null; // too
let startSets = null;    // too
let cardTexts = null;    // too
const sessionSignals = createSessionSignals({
  activeSessions,
  stopStateOf: (session) => ptyGuard.stopState(session),
  faults: () => mainFaults.list(),
  readTurnMarker: (id) => readTurnMarkerFile(claudeCtxDir(), id, { idRe: CTX_ID_RE }),
  workflowsOf: (key, session) => (workflowScanner ? workflowScanner.countsFor(key, session) : null),
  workOf: (key, session) => (sessionWork ? sessionWork.workOf(key, session) : null),
  tasksOf: (key, session) => (sessionTasks ? sessionTasks.tasksOf(key, session) : null),
  turnEndedMs: (session) => (sessionWork ? sessionWork.turnEndedMs(session) : null),
  nameOf: (id) => getMeta(id)?.name || '',
  statusFile: cliStatus,
  aside: { // made below
    of: (id) => sessionAside?.of(id) ?? null,
    ids: () => sessionAside?.ids() ?? [],
    news: (id, kind) => !!sessionAside?.news(id, kind),
    began: (id) => sessionAside?.began(id),
  },
  onChange: (id, entry) => {
    registry.broadcast('session-signals', id, entry);
    taskbar.update(sessionSignals.snapshot());
    sessionOutside.changed();
    keepAwake.changed();
    if (sessionFiles) sessionFiles.runningChanged();
    if (agentsPage) agentsPage.runningChanged();
    if (scheduleRuns) scheduleRuns.changed(id, entry);
    if (whileAway) whileAway.changed(id, entry);
    keptSessions.touch(activeSessions.get(id));
    if (planUse) planUse.signals(id, entry);
    if (nextMessages) nextMessages.changed(id, entry);
    if (pullChecks) pullChecks.signals(id, entry);
    if (cardTexts) cardTexts.signals(id, entry);
  },
});
// Sessions set aside until later.
const { isSetAside, errorWord } = require('./public/session-state');
const { TERMINAL_REPLY } = require('./public/prompt-text');
sessionAside = require('./session-aside').createSessionAside({
  ipcMain, registry, log, findSession: resolveLiveSession,
  load: () => getSetting('sessionsAside'), save: (list) => setSetting('sessionsAside', list),
  isArchived: (id) => !!getMeta(id)?.archived,
  errorOf: (id) => errorWord(sessionSignals.entry(id)),
  // At a quit it only seems to have ended, and one that may still run out of reach has not.
  comesBack: (id) => sessionRestore.isFrozen() || sessionRestore.waits(id) || keptSessions.isUnsure(),
  changed: (id) => sessionSignals.changed(id),
});
const settingsNow = () => ({ ...SETTING_DEFAULTS, ...getSetting('global') });
const isAside = (id) => isSetAside({ aside: sessionAside.of(id) });
const runningIds = () => [...activeSessions].filter(([, session]) => !session.exited && !session.isPlainTerminal).map(([key, session]) => session.realSessionId || key);
const workNames = require('./work-names').createWorkNames({ ipcMain, givenOf: (id) => getMeta(id)?.name || getCachedSession(id)?.customTitle || '' });
const titleOf = (id) => {
  const work = workNames.of(id);
  if (work) return work;
  const cached = getCachedSession(id);
  return getMeta(id)?.name || cached?.customTitle || cached?.aiTitle || cached?.summary || '';
};
// Only one part of the app types into a session at a time: next messages, "continue" after a limit, a message to all, an answer, a button in a window.
const typingTurns = require('./typing-turns').createTypingTurns({
  onFree: (session) => { const id = sessionTransitions.keyOf(session); if (id) nextMessages.free(id); },
});
const pageTurns = require('./typing-turns-page').createPageTurns({ ipcMain, registry, findSession: resolveLiveSession, turns: typingTurns, alsoGone: (windowId) => { if (planUse) planUse.pageGone(windowId); } });
// A list of messages for one session, each sent when the turn before it has ended.
nextMessages = require('./next-messages').createNextMessages({
  ipcMain, registry, log, getSetting, setSetting, deleteSetting, findSession: resolveLiveSession,
  signalsOf: (id) => sessionSignals.entry(id), turns: typingTurns,
  turnEnd: async (id, session) => {
    if (!session?.projectFolder) return null;
    const { lastTurnEnd, transcriptOf } = require('./next-messages-turn');
    return lastTurnEnd(await transcriptOf(PROJECTS_DIR, session.projectFolder, session.realSessionId || id));
  },
});
// --- The question before a quit that would stop work (quit-question.js) ---
// Before every other handler of 'before-quit', and before the first window.
const quitQuestion = require('./quit-wiring').askBeforeQuit({
  app, dialog, ipcMain, registry, log, sessions: activeSessions,
  signals: () => sessionSignals.snapshot(),
  tasks: () => [...taskManager.running(), ...gitLand.running(), ...pullMake.running()],
  custody,
  titleOf,
  settings: settingsNow,
  ending: () => sessionRestore.isFrozen(),
  openSession: (id) => sessionOutside.open(id),
  goesOn: keptSessions.goesOn,
  prepare: () => keptScreens.take(),
});
const keptScreens = require('./kept-screens').createKeptScreens({
  ipcMain, registry, log, sessions: activeSessions, goesOn: keptSessions.goesOn, handover: sessionHandover,
  activeIn: (windowId) => sessionRestore.activeIn(windowId),
});
// What a session prints, on its way to the window that shows it.
const sessionOutput = require('./session-output').createSessionOutput({
  send: (id, data, mark) => registry.sendToOwner(id, 'terminal-data', id, data, mark),
  isActive: (id) => {
    const active = sessionRestore.activeIn(registry.ownerId(id));
    return !active || active === id;
  },
});
registry.onBeforeSend(sessionOutput.flushAll);
// Dark, light, or as the system is.
const { createAppLook, showWhenDrawn } = require('./app-look');
const appLook = createAppLook({ nativeTheme, settings: () => getSetting('global'), windows: registry.allWindows });
// Notifications of the system.
const sessionOutside = require('./session-outside').createSessionOutside({
  electron: { app, ipcMain, Notification }, registry, log,
  findSession: resolveLiveSession,
  waitingIds: () => sessionSignals.waitingIds(),
  isAside,
  settings: () => resolveEffectiveSettings(SETTING_DEFAULTS, getSetting('global') || {}),
});
// The computer stays awake while a session works, if the user wants that.
const keepAwake = require('./keep-awake').createKeepAwake({
  electron: { app, ipcMain, powerSaveBlocker }, registry, log,
  signals: () => sessionSignals.snapshot(),
  settings: settingsNow,
});
// "Needs you": the open questions, and an answer from any window.
const sessionAnswer = require('./session-answer').createSessionAnswer({
  ipcMain, registry, log, findSession: resolveLiveSession, signals: sessionSignals, versionOf: cliStatus.versionOf, turns: typingTurns,
  write(session, data) {
    if (!ptyGuard.write(session, data)) return false;
    sessionSignals.noteInput(session, sessionTransitions.keyOf(session), data); // as for a key in the terminal
    messageAll.typed(session, data);
    return true;
  },
});

// --- IPC: stop-turn --- One Esc for "Only this turn" (stop-turn.js).
require('./stop-turn').createStopTurn({
  ipcMain, registry, findSession: resolveLiveSession, signalsOf: (id) => sessionSignals.entry(id), statusNow: cliStatus.statusNow, type: typeAsUser, log, turns: typingTurns,
});
const whyAskFirst = require('./stop-rest').createStopRest({
  findSession: resolveLiveSession, signalsOf: (id) => sessionSignals.entry(id), wordNow: cliStatus.wordNow, hasNext: (id) => nextMessages.goesOn(id) || messageAll.goesTo(id), turns: typingTurns, log,
  work: { readNow: (key, session) => sessionWork.readNow(key, session), goesOn: (key, session) => sessionWork.goesOn(key, session) },
});
// Sessions that run in another program: their mark, and the question before one is opened here too.
const { createSessionElsewhere, askClaude } = require('./session-elsewhere');
const sessionElsewhere = createSessionElsewhere({
  dir: path.join(CLAUDE_DIR, 'sessions'), log, outsiders: cliStatus.outsiders, wasHere: cliStatus.wasOurs,
  runsHere: (id) => activeSessions.has(id) && !activeSessions.get(id).exited,
  askAgents: () => askClaude(planLaunch({
    ...LAUNCH_HOST, binary: 'claude', args: ['agents', '--json'], env: cleanPtyEnv, target: 'child',
    profile: resolveShell('auto'), // the chosen one may be a WSL, which has a Claude Code of its own
  }), { env: cleanPtyEnv, cwd: os.homedir() }),
  onChange: (list) => { registry.broadcast('sessions-elsewhere', list); if (agentsPage) agentsPage.runningChanged(); },
});
ipcMain.handle('get-sessions-elsewhere', () => {
  cliStatus.watch(); // the files are read once then, and after that when one changes
  return sessionElsewhere.snapshot();
});
const { createTaskbar, overlayBitmap, pictureOf } = require('./taskbar');
const makeImage = (mark) => (mark === 'error' ? nativeImage.createFromBitmap(overlayBitmap(), { width: 16, height: 16 }) : nativeImage.createFromPath(pictureOf(mark)));
// A key that works everywhere, and the icon in the notification area.
const fromAnywhere = require('./from-anywhere').createFromAnywhere({
  electron: { app, ipcMain, globalShortcut, Menu, nativeImage, Tray }, registry, log, titleOf, makeImage,
  findSession: resolveLiveSession,
  snapshot: () => sessionSignals.snapshot(),
  settings: settingsNow,
  ending: () => sessionRestore.isFrozen(),
  newWindow: () => createWindow(),
  answerBox: { toggle: () => answerBox.toggle(), open: () => answerBox.open() },
  name: nameOf(isSecondCopy()),
});
// The small window with what waits for the user, made when it is first opened.
const answerBox = require('./answer-box').createAnswerBox({
  electron: { BrowserWindow, screen }, log, titleOf, findSession: resolveLiveSession,
  waitingIds: () => sessionSignals.waitingIds(),
  finished: () => whileAway.rows().filter((row) => row.state === 'done'),
  questions: sessionAnswer.list, answer: sessionAnswer.answer,
  send: (id, text) => nextMessages.sendAlone(id, text),
  lastWords: async (id, since) => (await sessionFiles.away(id, since))?.text || '',
  seen: (id) => whileAway.mark([id], Date.now()),
  show: (id) => fromAnywhere.show(id),
  hasKey: () => !!settingsNow().answerKey,
  ground: () => appLook.ground(), textSize: () => settingsNow().uiScale,
  ending: () => sessionRestore.isFrozen(),
});
const taskbar = createTaskbar({
  allWindows: () => registry.allWindows(),
  ownerWindow: (id) => registry.ownerWindow(id),
  counts: () => sessionOutside.isOn('taskbarCount'),
  setBadge: (count) => app.setBadgeCount(count),
  makeImage,
  onCount: (mark) => { fromAnywhere.changed(mark); answerBox.changed(); },
});
// The tokens of the workflows at work, read by a thread.
const workflowTokens = require('./workflow-tokens').createWorkflowTokens({
  log, isSeen: () => registry.allWindows().some((win) => win.isVisible() && !win.isMinimized()),
});
app.on('before-quit', (e) => { if (!e.defaultPrevented) workflowTokens.shutdown(); });
// Its tick is also where main reads the hook's turn markers, and where a fault
// or a stop that hangs reaches the taskbar: neither is a change of the signals.
workflowScanner = createWorkflowScanner({
  projectsDir: PROJECTS_DIR,
  activeSessions,
  onChange: (key) => sessionSignals.changed(key),
  onTick: () => {
    if (ctxWatch.blind()) sessionSignals.refreshTurns(); else sessionSignals.refreshDueTurns();
    if (!keptReturn?.isBusy()) sessionAside.look();
    keptSessions.touchAll();
    taskbar.update(sessionSignals.snapshot());
  },
  changesKnown: () => !!projectsWatcher && projectsWatcher.running(),
  nameOf: (session, id) => sessionWork?.workflowName(session, id) || '',
  plannedOf: (session, id) => sessionWork?.workflowPlan(session, id) || 0,
  tokens: workflowTokens,
});
workflowScanner.start();

// The files of the context-handoff hook are read when it has written them, or
// on a clock while their folder cannot be watched.
const ctxWatch = require('./ctx-watch').createCtxWatch({
  dir: claudeCtxDir(), log,
  onChange: (change) => {
    if (change.all || change.states.length) sessionSignals.noteMarkers(change.all ? null : change.states);
    registry.broadcast('ctx-changed', change);
  },
});

// The agents and background shells of the running sessions, told of a transcript by the watch further down.
sessionWork = require('./session-work').createSessionWork({
  projectsDir: PROJECTS_DIR, activeSessions, log,
  onChange(key) {
    sessionSignals.noteWork(key);
    sessionModel.noteTranscript(key); // a /model typed by hand is no turn, and that is known only now
  },
});

// "Message all sessions" (message-all.js). It types through the same gate as the keyboard.
const messageAll = require('./message-all').createMessageAll({
  resolve: (id) => resolveLiveSession(id).session,
  idOf: (session) => sessionTransitions.keyOf(session),
  ownerOf: (id) => registry.ownerId(id),
  stopStateOf: (session) => ptyGuard.stopState(session),
  write(session, data) {
    session._typedAt = Date.now(); // session-answer.js
    return ptyGuard.write(session, data);
  },
  onChange(list, look) {
    registry.broadcast('message-all-changed', list, look);
    linkAgain.listChanged(list);
  },
  onEnter(session, id) { // as for an Enter in the terminal
    sessionSignals.noteInput(session, id, '\r');
    scheduleRuns.typed(session, '\r');
  },
  answerTo: (session, what, sentAtMs) => sessionModel.answerTo(session, what, sentAtMs),
  onAnswer: (session, ...answer) => sessionModel.answered(session, ...answer),
  turnEnd: (session) => sessionSignals.turnEnd(sessionTransitions.keyOf(session), session),
  turns: typingTurns, log,
});
// A session whose Claude Code did not connect to the app again after a restart.
const linkAgain = require('./link-again').createLinkAgain({
  isAuto: () => settingsNow().connectAgain === true, choose: (choice, ids) => messageAll.choose(choice, ids),
  list: () => messageAll.snapshot(), cancel: (messageId, copyId) => messageAll.cancel(messageId, copyId),
  findSession: resolveLiveSession, idOf: (session) => sessionTransitions.keyOf(session), noteTry: noteLinkTry,
});
onLostChange(linkAgain.lostChanged);
// The model and the effort of a session, shown and changed with a click.
const sessionModel = require('./session-model').createSessionModel({
  ipcMain, projectsDir: PROJECTS_DIR, claudeFile: `${CLAUDE_DIR}.json`, log, findSession: resolveLiveSession,
  idOf: (session) => sessionTransitions.keyOf(session),
  usedModels: async () => ((await tokenUsage.models({}))?.models || []).map(({ model }) => model),
  choose: (choice, ids) => messageAll.choose(choice, ids),
  tell: (id) => registry.sendToOwner(id, 'session-model-changed', id),
  inTurn: (session) => sessionSignals.inTurn(sessionTransitions.keyOf(session), session),
});
// The list of tasks each of them keeps for itself, told of a transcript by the same watch.
sessionTasks = require('./session-tasks').createSessionTasks({
  projectsDir: PROJECTS_DIR, activeSessions, log, onChange: (key) => sessionSignals.changed(key),
  isSeen: () => registry.allWindows().some((win) => win.isVisible() && !win.isMinimized()),
});
// Windows says only 'maximize' of a minimized window that was maximized before.
app.on('browser-window-created', (_event, win) => { for (const name of ['show', 'restore', 'maximize', 'focus']) win.on(name, sessionTasks.seen); });

// What no watch told of is found by a look at the files of the running sessions.
const slowLook = require('./slow-look').createSlowLook({
  projectsDir: PROJECTS_DIR, activeSessions, log,
  readStatuses: () => { cliStatus.readAgain(); sessionTasks.seen(); },
  tell: (filename) => projectsWatcher?.missed(filename),
});

// --- The files of a session, and those two sessions changed (session-files.js) ---
sessionFiles = require('./session-files').createSessionFiles({
  projectsDir: PROJECTS_DIR, registry, log, folderOf: getCachedFolder,
  runningSessions: () => [...activeSessions].filter(([, session]) => !session.exited && !session.isPlainTerminal)
    .map(([key, session]) => ({ id: session.realSessionId || key, folder: session.projectFolder })),
});
sessionFiles.registerIpc(ipcMain);
app.on('before-quit', (e) => { if (!e.defaultPrevented) sessionFiles.shutdown(); });

// --- The Agents page of a session (agents-page.js) ---
agentsPage = require('./agents-page').createAgentsPage({
  projectsDir: PROJECTS_DIR, registry, log,
  folderOf: (id) => getCachedFolder(id) || resolveLiveSession(id).session?.projectFolder || null,
  aliveSince: (id) => {
    const { session } = resolveLiveSession(id);
    if (session && !session.exited) return session._openedAt ?? 0;
    return sessionElsewhere.snapshot()[id] ? 0 : null;
  },
});
agentsPage.registerIpc(ipcMain);
app.on('before-quit', (e) => { if (!e.defaultPrevented) agentsPage.shutdown(); });

// --- "Since you were away": what each session did since the user last looked at it ---
whileAway = require('./while-away').createWhileAway({
  activeSessions, registry, findSession: resolveLiveSession, waitingIds: () => sessionSignals.waitingIds(),
  isAside,
  readAway: (id, since) => sessionFiles.away(id, since), readAnswer: (id, since) => sessionFiles.awayAnswer(id, since),
});
whileAway.registerIpc(ipcMain);

// --- "Plan usage": how long the limits last, who used them, and who goes on after one ---
planUse = require('./plan-use').createPlanUse({
  activeSessions, registry, log, findSession: resolveLiveSession, turns: typingTurns,
  load: () => getSetting('planUse'), save: (value) => setSetting('planUse', value),
  noteLimit: (session, id, limit) => sessionSignals.noteLimit(session, id, limit),
  noteFailed: (session, id, text) => sessionSignals.noteFailed(session, id, text),
  readLimit: (id) => sessionFiles.limit(id),
  lastDone: (id) => sessionFiles.lastDone(id),
  isAside: (id) => isAside(id) || !!getMeta(id)?.archived, // put away for good
  autoOn: () => settingsNow().goOnAfterLimit === true,
  lastUsage: () => usageSource.lastKnown(),
  recent: (q) => tokenUsage.recent(q), limit: (q) => tokenUsage.limit(q), noteLimits: (parts, atMs) => tokenUsage.noteLimits(parts, atMs),
  titleOf,
  noticeOn: () => settingsNow().planNotice === true, riseNoticeOn: () => settingsNow().riseNotice === true,
  programId: (session) => cliStatus.idInProgram(session),
  inTurn: (session) => sessionSignals.inTurn(sessionTransitions.keyOf(session), session),
  halted: () => { const stop = driverStore.isHalted(); return stop.halted ? stop.reason || 'the global stop is on' : ''; },
});
planUse.registerIpc(ipcMain);
app.on('before-quit', (e) => { if (!e.defaultPrevented) planUse.shutdown(); });

// Those that were made in the app (pulls-made.js), between the ones the index kept.
const pullsMade = require('./pulls-made').createPullsMade({ log, load: () => getSetting('pullsMade'), save: (list) => setSetting('pullsMade', list) });
const keptPulls = (id) => pullsMade.within(id, getCachedSession(id)?.pulls);
// --- How the pull requests of the sessions stand, asked of the user's own gh ---
pullChecks = require('./pull-checks').createPullChecks({
  ipcMain, registry, log, home: os.homedir(),
  isOn: () => settingsNow().pullChecks,
  pullsOf: (id) => require('./public/pull-requests').linksOf(keptPulls(id)).map(({ url }) => url),
  pushedSince: (id, ms) => sessionFiles.pushed(id, ms),
  load: () => getSetting('pullChecksSeen'), save: (list) => setSetting('pullChecksSeen', list),
});
app.on('will-quit', () => pullChecks.shutdown());

// Window geometry is persisted as a LIST, written by one debounced snapshotter
// for all windows at once. Per-window writes to the shared `global` settings row
// would race: every writer does read → mutate → write-whole-blob, so two windows
// saving bounds at the same moment lose one of the updates.
let layoutTimer = null;
// From a timer and while a window closes, where nobody can catch it: db.js has
// told the user already, and the next move or the quit writes it again.
function storeWindowLayout(layout) {
  if (!layout.length) return;
  try { mergeSetting('global', { windowLayout: layout }); } catch {}
}

function saveWindowLayout() {
  if (layoutTimer) clearTimeout(layoutTimer);
  layoutTimer = setTimeout(flushWindowLayout, 500);
}

function flushWindowLayout() {
  if (layoutTimer) { clearTimeout(layoutTimer); layoutTimer = null; }
  const layout = registry.allWindows()
    .filter(w => !w.isMinimized())
    .map(w => {
      const b = w.getBounds();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    });
  storeWindowLayout(layout);
}

// The record of the open sessions, for the next start (session-restore.js).
const { createRestoreController } = require('./session-restore');
const { isKeptTerminal, frontOf } = require('./session-restore-plan');

// Claude Code moves the transcript along when a session enters a worktree or
// changes its directory, so it can be under another project than the one the
// terminal was started in. --resume finds it there by its id, and so must this.
function sessionHasTranscript(projectFolder, sessionId) {
  const isIn = (folder) => fs.existsSync(path.join(PROJECTS_DIR, folder, sessionId + '.jsonl'));
  if (isIn(projectFolder)) return true;
  // Not readable: on a drive that is not there. They stay on offer until it is back.
  try { return fs.readdirSync(PROJECTS_DIR).some(isIn); } catch { return true; }
}

/** What the record is made from, of one session. */
const inRecord = (id, session) => ({
  id,
  projectPath: session.projectPath,
  projectFolder: session.projectFolder,
  cols: session.pty?.cols, rows: session.pty?.rows,
  ownerWindowId: registry.ownerId(id),
  isPlainTerminal: session.isPlainTerminal,
  keptTerminal: session.isPlainTerminal && isKeptTerminal(session, getMeta(id)),
  exited: session.exited,
  stopRequested: session.stopRequested,
  isKept: keptSessions.isKept(session),
});

const sessionRestore = createRestoreController({
  readSnapshot: () => getSetting('sessionRestore'),
  writeSnapshot: (snapshot) => setSetting('sessionRestore', snapshot),
  transcriptExists: sessionHasTranscript,
  collect: () => ({
    // Ids count up, so this is the order the windows were made in. A minimized
    // window is kept (its sessions are open), at the place it restores to.
    windows: registry.allWindows().sort((a, b) => a.id - b.id)
      .map((w) => ({ id: w.id, bounds: w.isMinimized() ? w.getNormalBounds() : w.getBounds(), isFront: w === registry.lastUsed() })),
    sessions: [...activeSessions].map(([id, session]) => inRecord(id, session)),
    closed: windowReturn.all(),
  }),
  isArchived: (id) => !!getMeta(id)?.archived,
  setTimeout, clearTimeout,
  nowIso: () => new Date().toISOString(),
  onError: (err) => log.error('[restore] the record of the open sessions could not be read or saved:', err),
});
registry.onOwnersChanged(sessionRestore.schedule);
const windowReturn = require('./window-return').createWindowReturn({
  find: (sessionId) => resolveLiveSession(sessionId), isShown: (id) => registry.ownerId(id) != null,
});

function isOnSomeDisplay(x, y) {
  return screen.getAllDisplays().some(d => {
    const b = d.bounds;
    return x >= b.x - 100 && x < b.x + b.width && y >= b.y - 100 && y < b.y + b.height;
  });
}

function workAreas() { return screen.getAllDisplays().map((display) => display.workArea); }

/** Bounds for a window we are creating with no explicit position. */
function nextWindowBounds() {
  const global = getSetting('global') || {};
  const layout = Array.isArray(global.windowLayout) ? global.windowLayout : [];
  // Legacy single-slot key from before multi-window.
  const legacy = global.windowBounds ? [global.windowBounds] : [];
  const saved = (layout.length ? layout : legacy)[registry.windowCount()];
  const open = registry.allWindows().map(w => w.isMinimized() ? w.getNormalBounds() : w.getBounds());

  // The layout is saved while a closing window is still there, so after a close
  // this slot can be where the window that stayed is.
  if (saved && saved.width && saved.height && !windowPlace.isTaken(saved, open)) {
    const { x, y, width, height } = saved;
    if (x != null && y != null && isOnSomeDisplay(x, y)) return windowPlace.savedOn({ x, y, width, height }, workAreas());
    return windowPlace.sizeOn(saved, screen.getPrimaryDisplay().workArea);
  }

  // No free saved slot for this index: cascade off the focused window so a new
  // window never lands exactly on top of an existing one.
  const anchor = open[Math.max(0, registry.allWindows().findIndex(w => w.isFocused()))];
  if (anchor) return windowPlace.cascade(anchor, screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y }).workArea, open);
  return windowPlace.sizeOn(windowPlace.FIRST, screen.getPrimaryDisplay().workArea);
}

// A window whose page crashed loads it again by itself. The sessions live in
// this process and the window stays their owner, so the new page only has to
// attach to them (restore-after-crash).
const CRASH_LIMIT = 3;
const CRASH_SPAN_MS = 2 * 60 * 1000;
const crashedWindows = new Set(); // ids of windows whose new page, after a crash or a reload, has not asked for its sessions yet
const crashUntold = new Set();    // those whose user has not been told of the crash yet

function recoverFromCrashes(win) {
  const id = win.id; // cannot be read any more once the window is destroyed
  let crashes = [];  // when, within the last CRASH_SPAN_MS
  let gaveUp = false;
  let closing = false;
  // Frozen: the app is quitting, or the computer is shutting down.
  const isEnding = () => closing || win.isDestroyed() || sessionRestore.isFrozen();
  const show = (page) => win.loadFile(path.join(__dirname, 'public', page))
    .catch((err) => log.error(`[window] window ${id} could not load ${page}:`, err));

  // A page after the first one is a reload: it gets the sessions of the window back, as after a crash.
  let hadPage = false;
  win.webContents.on('did-navigate', () => {
    if (hadPage && registry.sessionsOwnedBy(id).length) crashedWindows.add(id); // with none it starts as always
    hadPage = true;
  });
  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit') return;
    const now = Date.now();
    crashes = [...crashes.filter((at) => now - at < CRASH_SPAN_MS), now];
    // The message itself crashed: loading it again could go on for ever.
    const leave = isEnding() || gaveUp;
    gaveUp = gaveUp || crashes.length >= CRASH_LIMIT;
    const next = leave ? 'left as it is' : gaveUp ? 'not reloaded, it crashes too often' : 'reloading';
    log.error(`[window] the page of window ${id} crashed: reason=${reason} exitCode=${exitCode}, ${next}`);
    if (leave) return;
    crashedWindows.add(id);
    if (gaveUp) crashUntold.delete(id); else crashUntold.add(id); // window-down.html says it itself
    // Not from inside the event: Electron is still clearing the old page away.
    setImmediate(() => { if (!isEnding()) show(gaveUp ? 'window-down.html' : 'index.html'); });
  });
  // The Reload button of window-down.html.
  win.webContents.ipc.on('reload-after-crash', () => {
    if (!gaveUp) return;
    gaveUp = false;
    crashes = [];
    show('index.html');
  });
  // It may only be busy, and a reload would lose what is typed in it.
  win.on('unresponsive', () => log.warn(`[window] window ${id} does not respond`));
  win.on('close', (event) => { closing = !event?.defaultPrevented; });
  win.webContents.on('will-prevent-unload', () => { closing = false; });
  win.on('closed', () => crashedWindows.delete(id));
  win.on('closed', () => crashUntold.delete(id));
}

/**
 * Create an app window.
 *
 * Every handler below closes over the local `win`, never a module-level
 * singleton. That was a latent bug even with one window: `will-navigate`,
 * `did-finish-load` and the bounds handlers all read `mainWindow`, so the moment
 * a second window existed, window A's handlers operated on window B.
 *
 * @param {object} [opts]
 * @param {object} [opts.bounds] explicit geometry (a tear-off drop point)
 * @param {boolean} [opts.isBehind] it does not take the keyboard (the start with several windows)
 */
function createWindow(opts = {}) {
  const bounds = opts.bounds || nextWindowBounds();
  const hasPosition = bounds.x != null && bounds.y != null;

  const win = new BrowserWindow({
    width: bounds.width || 1400,
    height: bounds.height || 900,
    minWidth: 800,
    minHeight: 500,
    title: 'Switchboard',
    backgroundColor: appLook.ground(), // until the page has drawn
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  showWhenDrawn(win, { isBehind: opts.isBehind, focused: () => BrowserWindow.getFocusedWindow() });
  registry.register(win);
  sessionRestore.letGo(); // the others may all be closing, but this one stays

  // Set position after creation to prevent macOS from clamping size
  if (hasPosition) {
    win.setBounds({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  }

  win.loadFile(path.join(__dirname, 'public', 'index.html'));

  // Open external links in the system browser instead of a child BrowserWindow
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  // The crash guard needs to know when a window has finished loading, and when Windows ends the session.
  mainFaults.noteWindow(win);
  recoverFromCrashes(win);
  // The page this window had is gone: it crashed, or another one took its place
  // (a reload). did-navigate and not did-start-navigation, which also comes for
  // a link click that will-navigate above refuses.
  const pageId = win.webContents.id;   // 'closed' cannot ask for it any more
  const pageGone = () => {
    conversationSearch.leave(pageId);
    sessionMove.cancelFrom(win.id);
    // The next page counts its viewers from the start, and would never end these watches.
    releaseFileWatchers(win.id);
    messageAll.pageGone(win.id);
    pageTurns.pageGone(win.id);
    sessionHandover.pageGone(win.id, registry.sessionsOwnedBy(win.id).map(id => activeSessions.get(id)));
  };
  win.webContents.on('render-process-gone', pageGone);
  win.webContents.on('did-navigate', pageGone);
  win.on('closed', () => conversationSearch.leave(pageId));
  // Override window.open so xterm WebLinksAddon's default handler (which does
  // window.open() then sets location.href) routes through our IPC instead of
  // creating a child BrowserWindow.
  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(`
      window.open = function(url) {
        if (url && /^https?:\\/\\//i.test(url)) { window.api.openExternal(url); return null; }
        const proxy = {};
        Object.defineProperty(proxy, 'location', { get() {
          const loc = {};
          Object.defineProperty(loc, 'href', {
            set(u) { if (/^https?:\\/\\//i.test(u)) window.api.openExternal(u); }
          });
          return loc;
        }});
        return proxy;
      };
      void 0;
    `).catch(() => {});

    // A session that was moved to this window is told to its page only now: a
    // page that is still loading has no listener. The session can have ended or
    // been re-keyed since. The page takes it over with `adopt`, and
    // open-terminal answers that, so it never becomes a new process.
    for (const adopt of sessionHandover.pageLoaded(win.id)) win.webContents.send('adopt-session', adopt);
  });

  // Surface renderer errors in the main log. In an installed app only with more detail (log-detail.js). Renderer console output otherwise
  // goes nowhere you can see without DevTools, which makes a multi-window bug
  // (where the interesting window is not the focused one) very hard to chase.
  win.webContents.on('console-message', (...args) => {
    if (app.isPackaged && !logDetail.isOn()) return;
    // Electron changed this signature: older builds pass
    // (event, level, message, line, sourceId); newer ones pass one event
    // object with string levels. Handle both.
    const first = args[0];
    let level, message, line, sourceId;
    if (first && typeof first === 'object' && 'message' in first) {
      level = first.level; message = first.message;
      line = first.lineNumber; sourceId = first.sourceId;
    } else {
      [, level, message, line, sourceId] = args;
    }
    const logLevel = rendererLogLevel(level, message, sourceId);
    const said = `[renderer:${win.id}] ${fromPage(message)} (${sourceId}:${line})`;
    if (logLevel) log[logLevel](said);
    else logDetail.trace(said);
  });

  // Prevent Cmd+R / Ctrl+Shift+R from reloading the page (Chromium built-in).
  // Ctrl+R alone on macOS is NOT a reload shortcut and must pass through to xterm
  // for reverse-i-search.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (key === 'r' && input.meta) event.preventDefault();
    if (key === 'r' && input.control && input.shift) event.preventDefault();
  });
  frameKeys.attach(win.webContents);

  // The side buttons of the mouse, and the Back and Forward keys of some keyboards.
  win.on('app-command', (_event, command) => {
    const step = { 'browser-backward': -1, 'browser-forward': 1 }[command];
    if (step) win.webContents.send('view-history', step);
  });

  win.on('resize', saveWindowLayout);
  win.on('move', saveWindowLayout);
  win.on('resize', sessionRestore.schedule);
  win.on('move', sessionRestore.schedule);
  win.on('focus', sessionRestore.schedule); // the next start gives the keyboard to the one that had it last
  taskbar.noteWindow(win);
  let lastPlace = null; // can't be asked any more once it is closed
  win.on('close', (event) => {
    if (event?.defaultPrevented) return; // the question before a quit (quit-question.js)
    // Closing the last window quits the app (window-all-closed). The record is
    // made here, because 'closed' below takes this window's sessions from it.
    // Several can be closing at once ("Close all windows" of the taskbar), and
    // then none of them is alone at its 'close': the last one asked makes it.
    registry.noteClosing(win.id);
    if (process.platform !== 'darwin' && registry.allClosing()) {
      sessionRestore.flush();
      sessionRestore.hold();
      // The drag ghost is a window too, hidden but alive after the first drag.
      // With it window-all-closed never comes, and the app would live on with
      // no window and a frozen record.
      dragProxy.destroy();
    }
    flushWindowLayout();
    lastPlace = win.isMinimized() ? win.getNormalBounds() : win.getBounds();
  });
  // Its page keeps it open after all.
  win.webContents.on('will-prevent-unload', () => {
    registry.cancelClosing(win.id);
    sessionRestore.letGo();
  });
  // Windows is shutting down or logging off: no quit event follows.
  win.on('session-end', () => {
    sessionRestore.flush();
    sessionRestore.freeze();
    // The programs may end before the app does, and that is no news about them.
    scheduleRuns.quitting();
    planUse.shutdown();
    nextMessages.quitting();
  });

  win.on('closed', () => {
    // Sessions this window was showing keep running with no view; any window can
    // adopt them by clicking them. PTYs are killed only in 'before-quit' — the
    // old code killed every session in the app here, which with more than one
    // window would destroy the other windows' work.
    const released = registry.releaseWindow(win.id);
    // The small window for answers may be there still, hidden: with it window-all-closed would not come.
    if (process.platform !== 'darwin' && !registry.windowCount()) answerBox.destroy();
    windowReturn.closed(win.id, { sessions: released, activeSessionId: sessionRestore.activeIn(win.id), bounds: lastPlace });
    sessionHandover.windowGone(win.id, released.map((id) => activeSessions.get(id)));
    endedUnheard.windowGone(win.id);
    sessionRestore.windowGone(win.id, lastPlace);
    startSizes.windowGone(win.id);
    releaseFileWatchers(win.id);
    messageAll.pageGone(win.id);
    pageTurns.pageGone(win.id);
    // Tell the survivors, so their sidebars stop showing this window as a
    // "move to" target and re-render the released sessions as unowned.
    for (const sessionId of released) registry.broadcast('session-owner-changed', { sessionId, windowId: null });
    registry.broadcast('windows-changed', registry.describeWindows());
    if (released.length) registry.broadcast('closed-window', windowReturn.last(), true);
  });

  registry.broadcast('windows-changed', registry.describeWindows());
  return win;
}

function buildMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        // Reload the renderer without restarting the app. PTYs live in the main
        // process, so sessions survive this and re-attach with their scrollback
        // — which is what makes it safe to offer as a normal menu item.
        //
        // Worth having explicitly: electron-reloader hot-reloads renderer files
        // in dev (only when hot reload is on, SWITCHBOARD_HOT_RELOAD=1), but
        // there was no way to reload by hand, and Ctrl+R is not
        // bound on its own once a custom application menu replaces the default.
        { role: 'reload' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        // Not the role: its key would act beside that of the page (public/full-screen-key.js).
        { label: 'Toggle Full Screen', click: (_item, win) => toggleFullScreen(win) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// --- Session cache helpers ---

const { deriveProjectPath } = require('./derive-project-path');
const { folderHasProject } = require('./folder-projects');
const { worktreeTranscripts } = require('./worktree-folder');
const sessionRelaunch = require('./session-relaunch');
const { scratchPath, ensureScratchFolder, visibleHiddenSet } = require('./scratch-folder');
const { canHaveWorktree } = require('./worktree-possible');

// Session cache → session-cache.js
const sessionCache = require('./session-cache');
// Copies of the sessions that matter, before Claude Code deletes them.
const sessionKeep = require('./session-keep').createSessionKeep({
  db: dbModule, log, claudeDir: CLAUDE_DIR, dir: path.join(DB_DIR, 'kept-sessions'),
  limitGb: () => getSetting('global')?.keepCopiesGb ?? SETTING_DEFAULTS.keepCopiesGb,
  changed: () => sessionCache.notifyRendererProjectsChanged('sessions'),
  indexed: (folder, id) => { searchStore.changed(folder, [id]); sessionCache.refreshFolder(folder, [id]); },
  isOpen: (id) => runsInTerminal(id), openAnywhere: () => sessionElsewhere.maybeOpen(),
  tell: () => registry.sendToOne('kept-copies-note'),
  isTold: () => getSetting('keptCopiesTold') === true, setTold: () => setSetting('keptCopiesTold', true),
});
sessionKeep.registerIpc(ipcMain);
app.on('will-quit', sessionKeep.close);
sessionCache.init({
  keptRows: sessionKeep.goneRows,
  onScanned: sessionKeep.start,
  withMade: pullsMade.within,
  PROJECTS_DIR,
  activeSessions,
  broadcast: registry.broadcast,
  log,
  db: {
    deleteCachedFolder, getCachedByFolder, getCachedSession, upsertCachedSessions, deleteCachedSession,
    deleteSearchFolder, deleteSearchSession, upsertSearchEntries, keepSearchEntries: dbModule.keepSearchEntries,
    setFolderMeta, getFolderMeta, getAllFolderMeta, getAllMeta, getAllCached, getSetting, setSetting, getMeta, setName, getWriteCount,
    listSessionLinks: dbModule.listSessionLinks,
  },
});
mainStall.nameMethods(sessionCache, { refreshFolder: 'refresh folder', reconcileCacheFromFilesystem: 'reconcile sessions', buildProjectLists: 'build session list' });
const { refreshFolder,
        notifyRendererProjectsChanged, populateCacheViaWorker } = sessionCache;
folderAccess.onAnswer((_root, { known }) => notifyRendererProjectsChanged(known ? 'sessions' : 'project'));

// --- Projects (a piece of work with a folder on disk) ---
//
// Deliberately required HERE, below the electron-reloader line at the top of
// this file, for the same reason db.js / harnesses/ / task-manager are: the
// reloader froze module.children at that point, so anything required ABOVE it
// relaunches the whole app when it is saved (only when hot reload is on,
// SWITCHBOARD_HOT_RELOAD=1) — and a relaunch kills every PTY,
// every running Claude session and every task. projects.js is exactly the
// wrong module to have that property: it holds fs.watch handles for each
// project's plan tracker AND the in-memory half of the schedule double-fire
// guard (projects.js `firedSlots` / `lastTickMs`), which a relaunch would
// silently empty mid-hour. The cost is the usual one this file already pays
// everywhere else: editing projects.js needs a manual restart to take effect.
const projects = require('./projects');
projects.init({
  db: dbModule,
  log,
  notifyRendererProjectsChanged,
  // The whole of decision D5 (Claude only) inside projects.js is this one
  // function. It must come from the harness registry, never `() => true`:
  // that default is for tests, and here it would let a track name any CLI id
  // and then fail at launch with nothing to run it.
  isHarnessId: (id) => allHarnesses().some(h => h.id === id),
  onScheduleSkipped: (id, at) => scheduleRuns.skipped(id, at),
  onScheduleHeldBack: (id, at) => scheduleRuns.heldBack(id, at),
  isScheduleStarting: (id) => scheduleRuns.isStarting(id),
  readyToGo: (dir) => gitWorktrees.worktrees.readyToGo(dir), // both made below
  withoutWatches: (top, act) => withoutWatches(top, act),
});
// What became of each run of a schedule.
scheduleRuns = require('./schedule-runs-wiring').wireScheduleRuns({
  ipcMain, registry, db: dbModule, projects, sessions: activeSessions, projectsDir: PROJECTS_DIR, guarded, mustAnswer: folderAccess.mustAnswer, log,
  idOf: (session) => sessionTransitions.keyOf(session),
  report: (text) => mainFaults.report('schedule', text),
});
// An upgrade can change the working rules in the brief. Bring every project's
// managed blocks up to date once at startup; unchanged files are not written.
projects.syncAllProjectBriefs().catch(err => log.error('[projects] brief sync failed:', err?.message || String(err)));
// Watch every project's plan-tracker.md and todos.md so a tick made by a
// session is credited to it and the page refreshes. `project-plan-changed` is
// state every window renders, so it broadcasts — upstream sends it at its
// single mainWindow, which this fork does not have.
projects.initPlanWatch({
  activeSessions,
  send: (channel, ...args) => registry.broadcast(channel, ...args),
});

// --- Saved prompts ---
require('./saved-prompts').registerSavedPromptsIpc({
  ipcMain, dialog: rememberingDialogs, registry, log, db: dbModule, readClipboard: () => electronClipboard.readText(),
});

// --- What can be typed into a session: commands, skills, agents ---
require('./session-commands').registerSessionCommands({ ipcMain, log, folderOf: (id) => resolveLiveSession(id).session?.projectPath });

// --- The keys of the app ---
const { actionOf } = require('./app-keys-ipc').registerAppKeys({ ipcMain, getSetting, setSetting, broadcast: registry.broadcast, log });
// Those of them that work in a preview too, which is a page of its own.
const frameKeys = require('./frame-keys').createFrameKeys({ actionOf, toggleFullScreen: (contents) => toggleFullScreen(BrowserWindow.fromWebContents(contents)) });

// --- Pictures and files pasted into a session ---
const sessionPaste = require('./session-paste');
const pastedPictures = sessionPaste.registerSessionPasteIpc({
  ipcMain, log, dir: path.join(app.getPath('userData'), 'pasted-pictures'), findSession: (id) => resolveLiveSession(id).session, settingsOf: (folder) => effectiveSettings(folder),
});
app.whenReady().then(pastedPictures.clean).then((n) => { if (n) log.info(`[paste] removed ${n} old pictures`); });

// --- Which session changed which file of a repository, and in its last turn (changed-by.js) ---
const changedBy = require('./changed-by').createChangedBy({
  projectsDir: PROJECTS_DIR, registry, log, sessionFiles, git: require('./git'), allSessions: getAllCached,
  projectFolder: (id, folderPath) => projects.attachedFolder(id, folderPath).path,
  runningIds,
  projectOf: (id) => getMeta(id)?.projectId || null,
  allFolders: () => dbModule.listAllProjectFolders(),
  admit: (top, sessionId) => changedFolders.admit(top, sessionId),
});
changedBy.registerIpc(ipcMain);

// --- The page Changes: every folder with changes that are not committed (changed-folders.js) ---
const changedFolders = require('./changed-folders').createChangedFolders({
  registry, log, git: require('./git'), access: folderAccess, known: require('./known-folders'), sessions: getAllCached,
  // As in preload.js: '' where the data of the app itself is in it, for a trial has all its folders there.
  tempFolder: (process.env.SWITCHBOARD_DATA_DIR || '').toLowerCase().startsWith(os.tmpdir().toLowerCase()) ? '' : os.tmpdir(),
  whoChanged: changedBy.whoChanged, changedIn: changedBy.changedIn, setRepoView: sessionFiles.setRepoView,
});
changedFolders.registerIpc(ipcMain);

// --- What the running sessions still have open, for Processes (session-left.js) ---
require('./session-left').createSessionLeft({
  sessionFiles, git: require('./git'), log,
  runningSessions: () => [...activeSessions].filter(([, session]) => !session.exited && !session.isPlainTerminal)
    .map(([key, session]) => ({ key, id: session.realSessionId || key })),
  allSessions: getAllCached, elsewhereIds: () => Object.keys(sessionElsewhere.snapshot()), reaches: async (file) => (await folderAccess.reachable([file])).length > 0,
}).registerIpc(ipcMain);

// --- "Work of this session" (work-page.js) ---
require('./work-page').createWorkPage({
  projectsDir: PROJECTS_DIR, log, sessionFiles, folderOf: getCachedFolder, allSessions: getAllCached,
  cachedPath: (id) => getCachedSession(id)?.projectPath, livePath: (id) => resolveLiveSession(id).session?.projectPath,
  runningIds, withMade: pullsMade.among,
}).registerIpc(ipcMain);

// --- Branches with work that is not merged, for a project's page ---
require('./project-branches').registerProjectBranches({
  ipcMain, log, foldersOf: (id) => {
    if (!dbModule.getProject(id)) throw new Error('Project not found');
    return dbModule.listProjectFolders(id).map((folder) => folder.path);
  },
});

// --- The branch of a session's folder, for its details (session-branch.js) ---
require('./session-branch').registerSessionBranch({
  ipcMain, log, branchOf: require('./git').folderBranch,
  cachedFolder: (id) => getCachedSession(id)?.projectPath, liveFolder: (id) => resolveLiveSession(id).session?.projectPath,
});

// --- The labels of a session ---
require('./session-labels-ipc').registerSessionLabels({ ipcMain, log, db: dbModule, changed: () => notifyRendererProjectsChanged('sessions'),
  partsBehind: (id) => (isOneRow() ? sessionLinks.partsBehind(id) : []) });

// --- Bookmarks in the message history ---
require('./session-bookmarks').registerBookmarks({ ipcMain, log, db: dbModule, changed: () => registry.broadcast('bookmarks-changed') });

// What one window changed in a folder, the others read again (folder-told.js).
const folderTold = require('./folder-told').createFolderTold({ registry });

// --- The worktrees of a repository (git-worktrees.js) ---
const gitHistory = require('./git-graph-service').createGitGraphService();
const { doingOf } = require('./quit-work');
const gitWorktrees = require('./git-worktrees-ipc').registerGitWorktreesIpc({
  ipcMain, log, projects, allFolders: () => dbModule.listAllProjectFolders(), projectName: (id) => dbModule.getProject(id)?.name || '',
  allSessions: getAllCached, elsewhereIds: () => Object.keys(sessionElsewhere.snapshot()), tasks: () => [...taskManager.running(), ...custody.running()],
  schedules: () => dbModule.listSchedules().filter((one) => one.enabled).map(({ id, name }) => ({ label: name, projectPath: projects.scheduleFolder(id) })), // one of a project starts in the folder of that
  unsaved: async () => (await replaceInFiles.unsavedTexts()).map(({ filePath }) => filePath), // made below
  liveSessions: () => [...activeSessions].filter(([, session]) => !session.exited).map(([key, session]) => ({ id: session.realSessionId || key, folder: session.projectPath, working: !!doingOf(session, sessionSignals.entry(key)) })),
  withoutWatches: (top, act) => withoutWatches(top, act), // made below
  listedFolders: () => [...getAllFolderMeta().values()].flatMap(({ projectPath, emptyPaths }) => [projectPath, ...emptyPaths]),
  gone: (place) => sessionAttempts.removed(place), // made below
  told: folderTold.tell,
  pulls: (folder, entries) => worktreePulls.of(folder, entries),
});
// Which pull request each of them has, from what is known already (worktree-pulls.js).
const worktreePulls = require('./worktree-pulls').createWorktreePulls({
  seen: () => pullChecks.seen(), made: () => pullsMade.branches(),
  sessions: () => getAllCached().filter(({ pulls }) => pulls).map(({ projectPath, pulls }) => ({ folder: projectPath, urls: require('./public/pull-requests').linksOf(pulls).map(({ url }) => url) })),
});

// --- One task for several sessions, each in a worktree of its own (session-attempts.js) ---
const sessionAttempts = require('./session-attempts').registerSessionAttempts({
  ipcMain, log, ...gitWorktrees, history: gitHistory,
  load: () => getSetting('sessionAttempts'), save: (value) => setSetting('sessionAttempts', value),
  changed: (tasks) => registry.broadcast('session-attempts', tasks),
  sessionsIn: (folder) => require('./session-attempts-in').sessionsIn(folder, getAllCached(), activeSessions),
  readSession: (id) => sessionFiles.attempt(id),
  tokensOf: (ids) => require('./session-links').tokensOfParts(ids, tokenUsage.ofSessions),
});

// --- A branch is merged into another one (git-land.js) ---
const gitLand = require('./git-land-ipc').registerGitLandIpc({
  ipcMain, log, projects, worktrees: gitWorktrees.worktrees,
  sessionFolders: () => [...getAllCached(), ...activeSessions.values()].map((session) => session.projectPath),
  cachedFolder: (id) => getCachedSession(id)?.projectPath, liveFolder: (id) => resolveLiveSession(id).session?.projectPath,
  told: folderTold.tell,
});

// --- A pull request is made of a branch, and the log of a failed check (pull-make.js, pull-log.js) ---
const pullMake = require('./pull-make-ipc').registerPullMakeIpc({
  ipcMain, log, projects, made: pullsMade, keptOf: keptPulls,
  cachedFolder: (id) => getCachedSession(id)?.projectPath, liveFolder: (id) => resolveLiveSession(id).session?.projectPath,
  isSession: (id) => !!getCachedSession(id) || !!resolveLiveSession(id).session,
  changed: () => notifyRendererProjectsChanged('sessions'), told: folderTold.tell,
});

// --- Git history (read only) ---
// A session's folder: where its transcript was written (its worktree, if it
// has one), else where it was started.
require('./git-graph-ipc').registerGitGraphIpc({
  ipcMain, log, registry, service: gitHistory,
  projectFolder: (id, folderPath) => gitWorktrees.folderOf(id, folderPath),
  sessionFolders: (id) => [getCachedSession(id), resolveLiveSession(id).session].map(s => s && s.projectPath).filter(Boolean),
});

// --- IPC: browse-folder ---
ipcMain.handle('browse-folder', async (event) => {
  const global = getSetting('global') || {};
  // Explicit setting wins; otherwise fall back to wherever a project was last
  // added from, which makes the picker self-tuning with no configuration.
  const candidates = [global.projectBaseDir, global.lastProjectBrowseDir, os.homedir()];
  let defaultPath;
  for (const c of candidates) {
    if (c && await folderAccess.answers(c) && fs.existsSync(c)) { defaultPath = c; break; }
  }

  // Parent the dialog to the window that asked, not to whichever window a
  // singleton happened to point at.
  const result = await dialog.showOpenDialog(registry.windowOf(event), {
    properties: ['openDirectory', 'createDirectory'],
    title: 'Select Project Folder',
    ...(defaultPath ? { defaultPath } : {}),
  });
  if (result.canceled || !result.filePaths.length) return null;

  // Remember the PARENT: after adding tools/my-thing, the useful place to land
  // next time is tools, not my-thing. Only when no explicit base is configured,
  // so an explicit setting is never quietly overwritten.
  if (!global.projectBaseDir) {
    const parent = path.dirname(result.filePaths[0]);
    if (parent && parent !== result.filePaths[0]) {
      mergeSetting('global', { lastProjectBrowseDir: parent });
    }
  }
  return result.filePaths[0];
});

// --- IPC: add-project ---
ipcMain.handle('add-project', async (_event, typedPath) => {
  try {
    await folderAccess.mustAnswer(typedPath);
    // One spelling for everything below. A typed path can end in a separator or
    // use the other slash, and each spelling encodes to its own folder name: a
    // trailing "\" used to seed a second folder for a project that was already
    // here. path.resolve('') is the app's own folder, so an empty path is
    // refused before it gets there.
    if (typeof typedPath !== 'string' || !typedPath.trim()) return { error: 'Enter the full path of the folder.' };
    // A path that is not a full one is refused as well. path.resolve('foo') is
    // foo inside the app's own working folder, so a bare name that happened to
    // be a folder there was added as a project. Found in review; Jason: "Fix
    // both now". The Add dialog shows this text as it is.
    if (!path.isAbsolute(typedPath)) return { error: 'Enter the full path of the folder.' };
    const projectPath = path.resolve(typedPath);

    const wrong = folderAccess.whatIsWrong(projectPath, { typed: true });
    if (wrong) return { error: wrong };

    // Unhide if previously hidden. Matched on the resolved path, and without
    // regard to case on Windows, where C:\Work and c:\work are one folder: an
    // exact string match left a project hidden when it was typed any other way.
    const global = getSetting('global') || {};
    const spelling = (p) => {
      const resolved = path.resolve(p);
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    const isThisProject = (p) => typeof p === 'string' && !!p && spelling(p) === spelling(projectPath);
    const wasHidden = Array.isArray(global.hiddenProjects) && global.hiddenProjects.some(isThisProject);
    if (wasHidden) {
      global.hiddenProjects = global.hiddenProjects.filter(p => !isThisProject(p));
      setSetting('global', global);
    }

    // Create the corresponding folder in ~/.claude/projects/ so it persists
    const folder = encodeProjectPath(projectPath);
    const folderPath = path.join(PROJECTS_DIR, folder);
    if (!fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true });
    }

    // Seed a minimal .jsonl so deriveProjectPath can read the cwd. The folder
    // name is a lossy slug of the path, so this file is the only durable record
    // of which directory the folder belongs to - cache_meta holds the same
    // mapping but is wiped by schema migrations.
    //
    // It must NOT contain a user message. The Claude harness parser takes the first
    // user message as the session title, so a seed shaped like one appeared in
    // the sidebar as a session called "New project"; clicking it resumed that
    // id, so the real conversation was appended to the seed file and kept the
    // fabricated title for good. Carrying only `cwd` keeps deriveProjectPath
    // working while readSessionFile correctly yields no session.
    let seeded = false;
    if (!folderHasProject(folderPath, isThisProject)) {
      seeded = true;
      const seedFile = path.join(folderPath, require('crypto').randomUUID() + '.jsonl');
      const line = JSON.stringify({
        type: 'project-seed',
        cwd: projectPath,
        timestamp: new Date().toISOString(),
      });
      fs.writeFileSync(seedFile, line + '\n');
    }

    // Immediately index the new folder so it's in cache before frontend renders
    refreshFolder(folder);
    notifyRendererProjectsChanged();

    // `created` is what the Add dialog opens a session on (public/dialogs.js).
    // Jason, asked whether adding a folder Switchboard already knows (listed or
    // hidden) but that has no sessions should open one: "No session". So it is
    // true only when this call made the project entry: the seed was written,
    // and the path was not a hidden project being shown again. Main decides it
    // because the renderer can only guess from the project list.
    return { ok: true, folder, projectPath, created: seeded && !wasHidden };
  } catch (err) {
    return { error: err.message };
  }
});

// --- IPC: remove-project ---
ipcMain.handle('remove-project', (_event, projectPath) => {
  try {
    // Add to hidden projects list
    const global = getSetting('global') || {};
    const hidden = global.hiddenProjects || [];
    if (!hidden.includes(projectPath)) hidden.push(projectPath);
    global.hiddenProjects = hidden;
    setSetting('global', global);

    // The cached rows stay. The list leaves hidden projects out, and the folder
    // can hold another project whose name encodes the same. The settings of the
    // folder stay too: nobody was asked whether they may go (public/hide-undo.js).
    notifyRendererProjectsChanged();
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// Undo of the above (public/hide-undo.js). No failure when it is back already: added again, or by Undo in another window.
ipcMain.handle('unhide-project', (_event, projectPath) => {
  try {
    const global = getSetting('global') || {};
    global.hiddenProjects = (global.hiddenProjects || []).filter((folder) => folder !== projectPath);
    setSetting('global', global);
    notifyRendererProjectsChanged();
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// --- IPC: projects ---
// Every mutating handler notifies the renderer itself (projects.js calls
// notifyRendererProjectsChanged, which broadcasts), so both the Sessions and
// the Projects tab refresh from one event.
//
// `guarded` is not decoration: several of these THROW rather than returning
// { error } -- folderGitStatus, projectGitInfo and projectGitDiff all throw on
// a missing project -- and an uncaught throw inside an ipcMain.handle rejects
// the renderer's promise with a stringified stack, which is what the project
// page would then render in place of the tab.
function guarded(fn) {
  return async (_event, ...args) => {
    try { return await fn(...args); } catch (err) {
      log.error('[projects]', err);
      return { error: err.message };
    }
  };
}
// The same for what looks at a folder: the drive or share of each path that folders(...args) gives has to answer first.
const thereFirst = (folders, fn) => guarded(async (...args) => {
  await folderAccess.mustAnswer(...[].concat(folders(...args)));
  return fn(...args);
});
const rootOf = (id) => dbModule.getProject(id)?.root;
const cwdIn = (_id, spec) => spec?.cwd;
ipcMain.handle('create-project', guarded((spec) => projects.createProject(spec || {})));
ipcMain.handle('update-project', thereFirst((_id, patch) => patch?.defaultCwd, (id, patch) => projects.updateProject(id, patch || {})));
ipcMain.handle('delete-project', guarded((id) => projects.deleteProject(id)));
ipcMain.handle('attach-project-folder', guarded((id, spec) => projects.attachFolder(id, spec || {})));
ipcMain.handle('detach-project-folder', guarded((id, folderPath, opts) => projects.detachFolder(id, folderPath, opts || {})));
ipcMain.handle('set-session-assignment', guarded((sessionId, projectId, trackId) => {
  const cleanProjectId = projectId || null;
  const cleanTrackId = trackId || null;
  const result = projects.assignSession(sessionId, cleanProjectId, cleanTrackId);
  // Raw terminals have no transcript to rehydrate this relationship from.
  // Keep the live PTY metadata aligned with the durable row so a renderer
  // reload cannot put a moved terminal back in its old location.
  if (!result?.error) {
    const session = activeSessions.get(sessionId);
    if (session?.isPlainTerminal) {
      session.projectId = cleanProjectId;
      session.trackId = cleanProjectId ? cleanTrackId : null;
    }
  }
  return result;
}));
ipcMain.handle('create-track', thereFirst(cwdIn, (projectId, spec) => projects.createTrack(projectId, spec || {})));
ipcMain.handle('update-track', thereFirst(cwdIn, (id, patch) => projects.updateTrack(id, patch || {})));
ipcMain.handle('delete-track', guarded((id, options = {}) => {
  const track = dbModule.getTrack(id);
  if (!track) return { error: 'This track is not there any more. It may have been deleted in another window.' };
  const archiveSessions = options.archiveSessions === true;
  // Raw terminals have no transcript row, but participate in track deletion.
  for (const [sid, session] of activeSessions) {
    if (session.trackId === id && session.isPlainTerminal) dbModule.setSessionAssignment(sid, track.projectId, id);
  }
  const result = projects.deleteTrack(id, { archiveSessions });
  if (result.error) return result;
  const affected = new Set(result.sessionIds);
  if (archiveSessions) for (const sid of affected) sessionAside.archived(sid); // as in archive-session
  for (const [sid, session] of activeSessions) {
    if (session.trackId !== id && !affected.has(sid)) continue;
    session.trackId = null;
    session.formerTrackName = track.name;
    if (archiveSessions && !session.exited) {
      session.stopRequested = true;
      const sent = ptyGuard.kill(session, '[delete-track]', { sessionId: sid });
      // A kill that threw is news like a failed Stop: the notice and "Did not stop" show for it.
      if (!sent.ok) mainFaults.report('stop-failed', sent.cause, { sessionId: sid });
    }
  }
  return result;
}));
ipcMain.handle('undo-project-removal', guarded(async (undo) => {
  const result = await projects.undoRemoval(undo);
  // Those that run have their track here as well.
  for (const id of result.trackId ? result.sessionIds : []) {
    const session = activeSessions.get(id);
    if (session) Object.assign(session, { trackId: result.trackId, formerTrackName: null });
    if (!getMeta(id)?.archived) sessionAside.unarchived(id);
  }
  return result;
}));
ipcMain.handle('get-projects-root', guarded(() => projects.projectsRoot()));
ipcMain.handle('get-project-git-status', guarded((id, opts) => projects.folderGitStatus(id, opts || {})));
ipcMain.handle('get-project-git-info', guarded((id) => projects.projectGitInfo(id)));
ipcMain.handle('get-project-git-diff', guarded((id, folderPath, filePath) => projects.projectGitDiff(id, folderPath, filePath)));
ipcMain.handle('get-project-git-pictures', guarded((id, folderPath, filePath, oldPath) => projects.projectGitPictures(id, folderPath, filePath, oldPath)));
ipcMain.handle('set-project-git-reviewed', folderTold.after(guarded((id, folderPath, filePath, mark) => projects.setProjectGitReviewed(id, folderPath, filePath, mark))));
ipcMain.handle('project-git-ignore', folderTold.after(guarded((id, folderPath, filePath) => projects.projectGitIgnore(id, folderPath, filePath))));
ipcMain.handle('project-git-stage', folderTold.after(guarded((id, folderPath, files, on) => projects.projectGitStage(id, folderPath, files, on))));
ipcMain.handle('project-git-commit', folderTold.after(guarded((id, folderPath, request) => projects.projectGitCommit(id, folderPath, request)), { wide: true }));
ipcMain.handle('project-git-commit-stop', guarded((id, folderPath) => projects.projectGitCommitStop(id, folderPath)));
ipcMain.handle('project-git-last-commit', guarded((id, folderPath) => projects.projectGitLastCommit(id, folderPath)));
ipcMain.handle('project-git-discard', folderTold.after(guarded((id, folderPath, files) => projects.projectGitDiscard(id, folderPath, files,
  (file) => fileWatchers.without(file, () => shell.trashItem(file))))));
ipcMain.handle('get-folder-git-status', guarded((folderPath) => projects.folderGitBranch(String(folderPath || ''))));
// The .env files a folder has, and the ones the dialog ticks by default,
// so a new worktree can be offered its repository's local environment.
ipcMain.handle('list-env-files', thereFirst((folderPath) => folderPath, (folderPath) => ({
  ok: true,
  files: projects.listEnvFiles(String(folderPath || '')),
  defaults: projects.defaultEnvSelection(String(folderPath || '')),
})));
ipcMain.handle('save-project-brief', thereFirst(rootOf, (id, content, from) => projects.saveBrief(id, content, from)));
ipcMain.handle('create-project-file', thereFirst(rootOf, (id, name, content) => projects.createProjectFile(id, name, content)));
ipcMain.handle('add-project-files', thereFirst((id, sourcePaths) => [rootOf(id)].concat(sourcePaths), (id, sourcePaths) => projects.addProjectFiles(id, sourcePaths)));
ipcMain.handle('list-recent-project-files', thereFirst(rootOf, (id) => projects.listRecentProjectFiles(id)));
ipcMain.handle('get-project-plan', thereFirst(rootOf, (id) => projects.readProjectPlan(id)));
ipcMain.handle('read-project-side-file', thereFirst(rootOf, (id, name) => projects.readProjectSideFile(id, name)));
ipcMain.handle('set-plan-item', thereFirst(rootOf, (id, kind, line, done, key) => projects.setPlanItem(id, kind, line, done, key)));
ipcMain.handle('append-plan-item', thereFirst(rootOf, (id, kind, text) => projects.appendPlanItem(id, kind, text)));
ipcMain.handle('edit-plan-item', thereFirst(rootOf, (id, kind, line, text, key) => projects.editPlanItem(id, kind, line, text, key)));

// --- IPC: scheduled tasks ---
// The rows only; the tick that fires them is startScheduleTicker, further down.
ipcMain.handle('list-schedules', guarded(() => projects.listSchedules()));
/** One was made or turned on: this app may need the lock now. */
const schedulesChanged = (answer) => { scheduleLock?.look(); return answer; };
ipcMain.handle('create-schedule', thereFirst((spec) => spec?.cwd, (spec) => schedulesChanged(projects.createSchedule(spec || {}))));
ipcMain.handle('update-schedule', guarded((id, patch) => schedulesChanged(projects.updateSchedule(id, patch || {}))));
ipcMain.handle('delete-schedule', guarded((id) => projects.deleteSchedule(id)));
// A due run that the page could not start: nobody asked for it, so the corner notice says it.
ipcMain.on('schedule-not-started', (_event, name, error, runId, isTold) => {
  scheduleRuns.notStarted(runId, error);
  if (!isTold) mainFaults.report('schedule', `${name}: ${error}`);
});
// Takes a DIALOG SPEC (what the user has picked so far), not a saved row.
ipcMain.handle('get-schedule-context', guarded((spec) => projects.resolveScheduleContext(spec || {})));

// --- IPC: harnesses --- (which CLIs this build can drive)
// `enabled` is always true here: upstream reads a global `disabledHarnesses`
// setting, which this fork does not have because it registers exactly one
// harness (D5) and switching that one off would leave nothing to run.
// public/schedules.js treats a row without `enabled` as on, so the shape is
// upstream's either way.
ipcMain.handle('get-harnesses', () => allHarnesses()
  .filter(h => h.buildLaunchArgs)
  .map(h => ({ id: h.id, label: h.label, enabled: true })));

// Reveal a folder in the OS file manager. Only existing directories, so a
// renderer value can never launch a file. On macOS a folder can be a program:
// openFolder (open-outside.js) only shows such a one.
ipcMain.handle('open-path', async (_event, target) => {
  try {
    const resolved = path.resolve(String(target || ''));
    await folderAccess.mustAnswer(resolved);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return { error: `The folder “${path.basename(resolved) || resolved}” is not there any more. It may have been moved, renamed or deleted.` };
    const err = await openFolder(resolved, { shell });
    return err ? { error: err } : { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// --- IPC: get-project-lists ---
const remoteLink = require('./remote-link');
ipcMain.handle('open-external', (_event, url) => {
  log.info('[open-external IPC]', remoteLink.forLog(url));
  if (/^https?:\/\//i.test(url)) return shell.openExternal(url);
});

// Paste from the menu of a terminal: the same event as Ctrl+V makes, files and pictures too.
ipcMain.on('paste-here', (event) => event.sender.paste());

// --- IPC: clipboard write ---
// The renderer's navigator.clipboard.writeText is gated on focus/user-activation and
// is flaky-to-dead on Linux/Wayland (Ozone). The main-process clipboard has no such
// strings attached, so all terminal copies go through here.
// Since Electron 44 writeText returns a promise. It is returned, so the page
// hears of a failed copy; dropped, the failure is an unhandled rejection here.
ipcMain.handle('clipboard-write-text', (_event, text) => {
  if (typeof text === 'string') return clipboard.writeText(text);
});

// --- IPC: terminal display diagnostics ---
//
// A capture is a pair: the renderer's own account of what is in the xterm
// buffer (JSON, from public/terminal-diagnostics.js) and a PNG of the window
// as it was actually painted. Held apart they each explain nothing; together
// they say whether garbled text is in the cells or only on the glass, which is
// the question that otherwise needs DevTools open at the moment of failure.
//
// The whole window is captured rather than a rect around the terminal: a rect
// means mapping CSS pixels through the zoom factor to DIP, and getting that
// arithmetic wrong silently yields a picture of the wrong thing. The
// surrounding UI is useful context anyway.
const DIAG_DIR = path.join(app.getPath('userData'), 'diagnostics');
const DIAG_KEEP = 40;                      // captures retained, oldest pruned

function pruneDiagnostics() {
  try {
    const names = fs.readdirSync(DIAG_DIR).filter(n => n.startsWith('capture-')).sort();
    // Two files per capture and ISO-prefixed names, so lexical order is age order.
    const excess = names.length - DIAG_KEEP * 2;
    for (let i = 0; i < excess; i++) {
      try { fs.unlinkSync(path.join(DIAG_DIR, names[i])); } catch {}
    }
  } catch {}
}

ipcMain.handle('diag-capture', async (event, report) => {
  try {
    fs.mkdirSync(DIAG_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const sid = (report && report.session && report.session.id) || 'nosession';
    const base = `capture-${stamp}-${String(sid).slice(0, 8)}`;
    const jsonPath = path.join(DIAG_DIR, base + '.json');
    const pngPath = path.join(DIAG_DIR, base + '.png');

    let png = null;
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed()) {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(pngPath, image.toPNG());
        png = pngPath;
      }
    } catch (e) {
      log.warn('[diag] screenshot failed', e && e.message);
    }

    fs.writeFileSync(jsonPath, JSON.stringify({ ...report, png }, null, 2), 'utf8');
    pruneDiagnostics();
    log.info('[diag] capture', report && report.reason, jsonPath);
    return { ok: true, json: jsonPath, png, dir: DIAG_DIR };
  } catch (e) {
    log.error('[diag] capture failed', e && e.message);
    return { ok: false, error: String(e && e.message) };
  }
});

ipcMain.handle('diag-open-folder', async () => {
  try {
    fs.mkdirSync(DIAG_DIR, { recursive: true });
    await shell.openPath(DIAG_DIR);
    return { ok: true, dir: DIAG_DIR };
  } catch (e) {
    return { ok: false, error: String(e && e.message) };
  }
});

ipcMain.handle('diag-dir', () => DIAG_DIR);

// --- IPC: main faults ---
// The list lives in the main process, so a window that is reloaded gets it
// again by asking.
ipcMain.handle('get-main-faults', () => mainFaults.list());
ipcMain.handle('dismiss-main-fault', (_event, id) => {
  mainFaults.dismiss(id);
  return { ok: true };
});
ipcMain.handle('open-main-log', () => {
  try {
    const file = mainFaults.logFile();
    if (!file) return { ok: false, error: 'no fault file' };
    shell.showItemInFolder(file);
    return { ok: true, dir: path.dirname(file) };
  } catch (e) {
    return { ok: false, error: String(e && e.message) };
  }
});
ipcMain.handle('clear-main-fault', (_event, id) => { mainFaults.clear(id); return { ok: true }; });

// --- IPC: MCP bridge ---
/** The id the session has now, when the page that sent this shows it. A page that has let it go answers none of its diffs. */
function idShownBy(event, sessionId) {
  const id = sessionTransitions.resolveInputSession(sessionId, Date.now())?.id;
  return id && registry.isOwner(id, registry.windowIdOf(event)) ? id : null;
}
ipcMain.on('mcp-diff-response', (event, sessionId, diffId, action, editedContent) => {
  resolvePendingDiff(idShownBy(event, sessionId), diffId, action, editedContent);
});
ipcMain.on('mcp-diff-draft', (event, sessionId, diffId, text) => keepDiffDraft(idShownBy(event, sessionId), diffId, text));

// --- IPC: terminal file links ---
// fs.stat only. The reference is a path to check, never a string handed to a
// shell — see terminal-file-links.js. The window names a session; main works
// out the folders a relative name is looked up in (session-folders.js).
function recentProjectPaths() {
  const newest = new Map();
  for (const { projectPath, modified } of getAllCached()) {
    if (projectPath && !(newest.get(projectPath) >= (modified || ''))) newest.set(projectPath, modified || '');
  }
  return [...newest].sort((a, b) => b[1].localeCompare(a[1])).map(([projectPath]) => projectPath);
}
const sessionFolders = createSessionFolders({
  projectsDir: PROJECTS_DIR,
  plansDir: PLANS_DIR,
  getCachedFolder,
  getCachedSession,
  resolveLiveSession,
  getSessionProjectId: (sessionId) => getMeta(sessionId)?.projectId || null,
  sessionProjectFolders: (query) => projects.sessionProjectFolders(query),
  getProjectPathsBySlug,
  getFolderProjectPath: (folder) => getFolderMeta(folder)?.projectPath || null,
  getRecentProjectPaths: recentProjectPaths,
});
// Bare names are searched for under the session's trees, in a worker.
const fileNames = createFileNameIndex();
ipcMain.handle('resolve-terminal-files', async (_event, references, context) => {
  let options = {};
  // Without folders, absolute references still resolve.
  try { if (needsFolders(references, context)) options = await sessionFolders.forContext(context); } catch (err) { log.warn('[file-links] folders:', err?.message || String(err)); }
  return resolveFileReferences(references, { ...options, near: context?.near, around: context?.around, names: fileNames });
});
ipcMain.handle('session-folder-now', (_event, sessionId) => sessionFolders.latestCwd(sessionId)); // for its details
ipcMain.handle('session-file-roots', (_event, sessionId) => sessionFolders.rootsFor(sessionId));

// --- IPC: project file browser + panel previews ---

// A folder listing is per-file work, and project-files.js did all of it
// synchronously inside one IPC call: a reviewer measured ~10 seconds on a
// 5,000-entry folder, and for those 10 seconds every window, every PTY write
// and every other IPC in the app was stopped dead. The main process has one
// thread and readdirSync/lstatSync/readSync own it while they run.
//
// So the enumeration happens here instead, and it has two properties the sync
// one did not:
//
//   It yields. Every entry's lstat is awaited, so the event loop runs between
//   entries: a big folder now takes a while to list instead of freezing the
//   app while it does.
//
//   It is bounded. MAX_BROWSER_ENTRIES caps how many entries are statted and
//   returned, and the response carries `total` and `truncated` so the panel
//   can say the folder is bigger than the list rather than quietly showing a
//   prefix of it as if it were the whole thing.
//
// WHAT it may read is unchanged and still project-files.js's call:
// resolveProjectEntry does the same realpath + containment check, and
// isViewableFile makes the same viewability decision, so a file that lists as
// viewable is exactly one readProjectFile will open. Only the reading moved.
//
// One field is gone: the per-entry `previewType`. project-files.js computed it
// with a helper it does not export, and nothing read it -- the panel takes
// previewType off readPreviewFile's result instead (public/file-panel.js:313,
// :648). Wanting it back means exporting previewType from project-files.js.
const MAX_BROWSER_ENTRIES = 2000;
let browserCollator = null; // made for the first folder that is shown

async function listProjectDirectoryAsync(projectPath, relativePath) {
  const fsp = fs.promises;
  // Containment first, and unchanged: throws for a non-absolute project root,
  // for an absolute or escaping relative path, and for a symlink that lands
  // outside the project.
  await folderAccess.mustAnswer(projectPath);
  const { root, resolved } = resolveProjectEntry(projectPath, relativePath);
  const directoryStat = await fsp.lstat(resolved);
  if (!directoryStat.isDirectory()) throw Object.assign(new Error('This is not a folder'), { code: 'NOT_A_FOLDER' });

  const dirents = await fsp.readdir(resolved, { withFileTypes: true });

  // Sorted BEFORE the cap so a truncated listing is the first N of the list the
  // user would have seen, not an arbitrary N of them re-sorted. readdir's own
  // types are lstat's (a symlink is neither file nor directory here, same as
  // the old per-entry lstatSync), so this is the same order for the same tree.
  // A REUSED collator, not String.localeCompare. localeCompare builds a fresh
  // ICU collator on every call, which dominates the sort and reintroduces the
  // main-process freeze this function was made async to remove: measured on
  // this machine, 2,000 entries 105ms, 20,000 entries 1.5s, 100,000 entries
  // 11.0s — as bad as the synchronous lstat loop it replaced. One shared
  // collator gives byte-identical ordering at 6ms / 84ms / 530ms.
  browserCollator ||= new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const byName = (a, b) => browserCollator.compare(a, b);
  dirents.sort((a, b) => {
    const aDir = a.isDirectory(), bDir = b.isDirectory();
    if (aDir !== bDir) return aDir ? -1 : 1;
    return byName(a.name, b.name);
  });
  const kept = dirents.slice(0, MAX_BROWSER_ENTRIES);

  const entries = [];
  for (const dirent of kept) {
    const absolutePath = path.join(resolved, dirent.name);
    // Its share can go away on the way: each of up to 2000 entries would then wait for half a minute.
    await folderAccess.mustAnswer(absolutePath);
    let stat;
    try {
      stat = await fsp.lstat(absolutePath);
    } catch {
      // Gone between readdir and lstat. The sync version failed the entire
      // listing on that; dropping the one entry that no longer exists is
      // closer to what the folder actually holds.
      continue;
    }
    const type = stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : 'other';
    let viewable = false;
    // project-files.js's own check, so `viewable` keeps meaning exactly what
    // the preview read will accept. It samples the head of a text file
    // synchronously; that is one small read between two awaits, not a whole
    // folder's worth of them back to back.
    let isLong = false;
    if (type === 'file') {
      try {
        viewable = isViewableFile(absolutePath, stat, { forList: true });
        isLong = !viewable && isLongText(absolutePath, stat, { forList: true }); // the viewer shows its end
      } catch {}
    }
    entries.push({
      name: dirent.name,
      relativePath: path.relative(root, absolutePath),
      type,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      viewable,
      ...(isLong && { isLong }),
      ...(stat.isSymbolicLink() && { isLink: true }),
    });
  }

  // Re-sorted on the type lstat actually reported. The dirent sort above chose
  // WHICH entries survive the cap; this one fixes the order on a filesystem
  // that hands readdir an unknown d_type (some network mounts), where the
  // dirent said 'not a directory' about everything.
  entries.sort((a, b) => {
    if (a.type === 'directory' && b.type !== 'directory') return -1;
    if (a.type !== 'directory' && b.type === 'directory') return 1;
    return byName(a.name, b.name);
  });

  return { entries, total: dirents.length, truncated: dirents.length > kept.length };
}

ipcMain.handle('list-project-directory', async (_event, projectPath, relativePath) => {
  try {
    return { ok: true, ...await listProjectDirectoryAsync(projectPath, relativePath) };
  } catch (err) {
    return { ok: false, error: folderAccess.explain(err, projectPath), code: err.code };
  }
});

// Find in the files of a folder (find-in-files.js).
const replaceInFiles = require('./replace-in-files').createReplaceInFiles({ log, windows: registry.allWindows, told: folderTold.tell });
const findInFiles = require('./find-in-files').createFindInFiles({ log, unsavedTexts: replaceInFiles.unsavedTexts });
for (const part of [findInFiles, replaceInFiles]) {
  part.registerIpc(ipcMain);
  app.on('before-quit', (e) => { if (!e.defaultPrevented) part.shutdown(); });
}

ipcMain.handle('read-project-file', async (_event, projectPath, relativePath, options) => {
  try {
    await folderAccess.mustAnswer(projectPath);
    const result = readProjectFile(projectPath, relativePath, { asText: options?.asText === true });
    // Main read it and is about to show it, so the panel may write it back.
    if (!result.tail) panelPaths.surface(result.filePath);
    return { ok: true, ...result };
  } catch (err) {
    // err.code carries PREVIEW_UNAVAILABLE, which means "a real file, just not
    // previewable" — the UI shows a placeholder for that, not a failure.
    return { ok: false, error: folderAccess.explain(err, projectPath), code: err.code };
  }
});

// Was a bare readFileSync(utf8): no size cap, no binary sniff, and no way to
// preview an image, a PDF or sandboxed HTML. readPreviewFile still returns
// `content` for text, which is all the existing callers read.
ipcMain.handle('read-file-for-panel', async (_event, filePath, options) => {
  try {
    await folderAccess.mustAnswer(filePath);
    const result = readPreviewFile(filePath, undefined, { asText: options?.asText === true });
    // A view is read-only in the window, so it does not make the path savable.
    // The end of a long text must not either: it would replace the whole.
    if (options?.view !== true && !result.tail) panelPaths.surface(result.filePath);
    return { ok: true, ...result };
  } catch (err) {
    return { ok: false, error: err.message, code: err.code };
  }
});

// Containment (audit prerequisite S3). The renderer may only save back a file
// the main process itself put in the panel: an MCP diff/file push, a preview
// read, or a browser read. Everything else — any path a renderer bug or a
// rendered preview could name — is refused here rather than written.
ipcMain.handle('save-file-for-panel', folderTold.after(async (_event, filePath, content, base) => {
  try {
    if (typeof content !== 'string') return { ok: false, error: 'The text did not arrive. Save it again.' };
    const resolved = path.resolve(filePath);
    await folderAccess.mustAnswer(resolved);
    if (!panelPaths.allows(resolved)) {
      log.warn(`[panel] refused a save to a path Switchboard never opened: ${resolved}`);
      return { ok: false, error: 'Switchboard saves only files that it has opened itself. Copy your text, open the file again, and paste it there.' };
    }
    if (!fs.existsSync(resolved)) return { ok: false, error: 'The file is not there any more. It may have been moved, renamed or deleted.' };
    return saveTextFile(resolved, content, base);
  } catch (err) {
    return { ok: false, error: err.message };
  }
}, { placeOf: (filePath) => path.resolve(filePath) }));

// ── File Watching (for viewer panels) ────────────────────────────────
const fileWatchers = createFileWatchers({ send: (windowId, ...change) => registry.sendTo(windowId, 'file-changed', ...change), answers: folderAccess.answers });
folderAccess.onAnswer(fileWatchers.again);
// Everything here that watches a folder below `top` lets go of it while act() renames or deletes it.
const withoutWatches = (top, act) => fileWatchers.without(top, () => taskManager.without(top, () => projects.withoutPlanWatches(top, act)));
ipcMain.handle('watch-file', (event, filePath) => fileWatchers.watch(path.resolve(filePath), registry.windowIdOf(event)));
ipcMain.handle('unwatch-file', (event, filePath) => fileWatchers.unwatch(path.resolve(filePath), registry.windowIdOf(event)));

/** Drop a closed window's file subscriptions. */
function releaseFileWatchers(windowId) {
  fileWatchers.release(windowId);
  folderLook.release(windowId);
}

// The folder that the file panel of a window lists (folder-look.js).
const folderLook = require('./folder-look').createFolderLook({
  fsp: folderAccess.fsp, isFar: folderAccess.isAsked, send: (windowId, folder) => registry.sendTo(windowId, 'folder-on-screen-changed', folder),
});
ipcMain.on('folder-on-screen', (event, folder) => folderLook.look(registry.windowIdOf(event), folder));

// Files and folders of a project, by hand in its Files tab.
require('./file-by-hand').registerFilesByHand({
  ipcMain, shell, log, registry, withoutWatches, mustAnswer: folderAccess.mustAnswer, told: folderTold.tell,
  moved: (from, to) => { for (const guard of [panelPaths, memoryPaths]) guard.moved(from, to); moveDiffFiles(from, to); },
});

// A file of the viewer in its default program or the file manager.
registerOpenOutside(ipcMain, { shell });
require('./open-in-editor').registerOpenInEditor(ipcMain, { getSetting, setSetting, home: os.homedir() });

// The page of a folder's repository, for its menu.
require('./repo-web-url').registerRepoWebUrl({ ipcMain, originOf: require('./git').originUrl });

// One line in the log for each question or notice a window shows.
require('./shown-log').registerShownLog({ ipcMain, log, registry });

// The first read also picks up folders changed while the app was closed, or never
// indexed by an older build, so sessions and worktrees don't silently go missing.
const projectLists = require('./project-lists').createProjectLists({
  log,
  // Without the first part a computer with no session yet would be scanned again and again.
  indexed: () => sessionCache.indexed(() => isCachePopulated() && isSearchIndexPopulated()),
  populate: populateCacheViaWorker,
  reconcile: sessionCache.checkFolders,
  recheck: sessionCache.reconcileInBackground,
  checkedAt: sessionCache.checkedAt,
  watching: () => !!projectsWatcher?.running(),
  stamp: sessionCache.listStamp,
  buildLists: sessionCache.buildProjectLists,
  buildTrees: projects.buildProjectTrees,
  isOver: () => isDbClosed,
});
// As text: the bridge to the page copies an object value by value, which held the page up for 30 ms
// with 3,000 sessions. Windows that ask at the same time get the same text.
let listsSent = null; // { lists, oneRow, text }
let isDbClosed = false; // the app ends: a window can have asked just before
ipcMain.handle('get-project-lists', async () => {
  const lists = await projectLists.read();
  if (isDbClosed) return null;
  sessionLinks.listsRead(sessionCache.hasScanned());
  const oneRow = isOneRow();
  if (listsSent?.lists !== lists || listsSent.oneRow !== oneRow) listsSent = { lists, oneRow, text: JSON.stringify({ ...lists, oneRow }) };
  return listsSent.text;
});

// Which session goes on from which, for one row for the whole work.
const ONE_ROW = 'oneRowForWork';
const isOneRow = () => getSetting(ONE_ROW) !== false;
const HANDOFFS_DIR = path.join(os.homedir(), '.claude', 'handoffs');
const sessionLinks = require('./session-links').createSessionLinks({
  projectsDir: PROJECTS_DIR, notesDir: claudeCtxDir, handoffsDir: HANDOFFS_DIR,
  db: dbModule, sessions: getAllCached, gone: sessionKeep.goneRows, log,
  readNote: (id) => (CTX_ID_RE.test(id) ? readCtxJson(path.join(claudeCtxDir(), id + '.origin.json')).value : null),
  isRunning: (id) => { const session = activeSessions.get(id); return !!session && !session.exited; },
  found: () => notifyRendererProjectsChanged('sessions'),
  pinned: (id) => sessionKeep.choiceChanged(id), // a pinned one has a copy
});
ipcMain.handle('set-one-row', (_event, on) => {
  setSetting(ONE_ROW, on !== false);
  notifyRendererProjectsChanged('sessions');
});
ipcMain.handle('session-tokens', (_event, ids) => require('./session-links').tokensOfParts(ids, tokenUsage.ofSessions));

// --- IPC: get-plans ---
ipcMain.handle('get-plans', () => {
  try {
    if (!fs.existsSync(PLANS_DIR)) return [];
    const files = fs.readdirSync(PLANS_DIR).filter(f => f.endsWith('.md'));
    const plans = [];
    for (const file of files) {
      const filePath = path.join(PLANS_DIR, file);
      try {
        const stat = fs.statSync(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const firstLine = content.split('\n').find(l => l.trim());
        const title = firstLine && firstLine.startsWith('# ')
          ? firstLine.slice(2).trim()
          : file.replace(/\.md$/, '');
        plans.push({ filename: file, title, modified: stat.mtime.toISOString() });
      } catch {}
    }
    plans.sort((a, b) => new Date(b.modified) - new Date(a.modified));

    // Index plans for FTS
    try {
      syncSearchType('plan', plans.map(p => ({
        id: p.filename, type: 'plan', folder: null,
        title: p.title,
        body: fs.readFileSync(path.join(PLANS_DIR, p.filename), 'utf8'),
      })));
    } catch {}

    return plans;
  } catch (err) {
    console.error('Error reading plans:', err);
    return [];
  }
});

// --- IPC: read-plan ---
ipcMain.handle('read-plan', (_event, filename) => {
  try {
    const filePath = path.join(PLANS_DIR, path.basename(filename));
    return { ...readTextFile(filePath), filePath };
  } catch (err) {
    console.error('Error reading plan:', err);
    return { content: '', filePath: '', missing: err.code === 'ENOENT', error: err.code === 'ENOENT' ? 'This plan is not there any more.' : err.message };
  }
});

// --- IPC: save-plan ---
ipcMain.handle('save-plan', (_event, filePath, content, base) => {
  try {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(PLANS_DIR)) {
      return { ok: false, error: 'This file is not in the folder of the plans. Copy your text, open the plan again, and paste it there.' };
    }
    return saveTextFile(resolved, content, base);
  } catch (err) {
    console.error('Error saving plan:', err);
    return { ok: false, error: err.message };
  }
});

// --- IPC: get-stats ---
ipcMain.handle('get-stats', () => {
  try {
    if (!fs.existsSync(STATS_CACHE_PATH)) return null;
    const raw = fs.readFileSync(STATS_CACHE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Error reading stats cache:', err);
    return null;
  }
});

// --- IPC: token analytics (Stats > Tokens) ---
//
// A copy of `guarded` with its own log tag: that one logs under [projects] and
// would misattribute a failure here. Every tokenUsage method already answers
// { error } instead of throwing; this is the second layer.
function guardedTokens(fn) {
  return async (_event, ...args) => {
    try { return await fn(...args); } catch (err) {
      try { log.error('[token-usage]', err); } catch {}
      return { error: (err && err.message) || String(err) };
    }
  };
}
// Registration is in a try block because ipcMain.handle throws on a channel
// that already has a handler, and this runs at module scope: an uncaught throw
// here would stop the app from starting.
try {
  ipcMain.handle('token-stats-summary', guardedTokens((q) => tokenUsage.summary(q)));
  ipcMain.handle('token-stats-models', guardedTokens((q) => tokenUsage.models(q)));
  ipcMain.handle('token-stats-daily', guardedTokens((q) => tokenUsage.daily(q)));
  ipcMain.handle('token-stats-sessions', guardedTokens((q) => tokenUsage.sessions(q)));
  ipcMain.handle('token-stats-context', guardedTokens((q) => tokenUsage.context(q)));
  ipcMain.handle('token-stats-rescan', guardedTokens(() => tokenUsage.rescan()));
  ipcMain.handle('token-stats-disable', guardedTokens(() => tokenUsage.disable()));
  ipcMain.handle('token-stats-enable', guardedTokens(() => tokenUsage.enable()));
} catch (err) {
  try { log.error('[token-usage] handler registration failed', err); } catch {}
}

// --- IPC: read-ctx-state (the context-handoff hook's two files for a session) ---
//
// The header meter and the sidebar chips used to read these through
// read-file-for-panel, which marks every path it reads as save-allowed
// (panelPaths.surface above). This reads the two JSON files and answers; the
// handoff file itself is only statted, never read, so nothing here goes
// through panelPaths.
//
// CTX_ID_RE is what keeps a renderer string from becoming a path: the folder
// holds only <uuid>.json and <uuid>.state.json, and nothing else is joined.
const CTX_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// → { value, code }: code 'ENOENT' = the file is not there (normal), anything
// else = it could not be read just now (e.g. caught mid-write), null = read.
function readCtxJson(p) {
  try { return { value: JSON.parse(fs.readFileSync(p, 'utf8')), code: null }; }
  catch (err) {
    return { value: null, code: err && err.code === 'ENOENT' ? 'ENOENT' : (err instanceof SyntaxError ? 'EPARSE' : (err && err.code) || 'EREAD') };
  }
}
try {
  // Not through guardedTokens, deliberately: a throw in this handler rejects
  // the renderer's invoke, which is what sends it back to its old panel read
  // for a minute (public/ctx-handoff.js handoffReadCtxState). An { error }
  // reply would leave the meter with nothing to show.
  ipcMain.handle('read-ctx-state', (_event, sessionId) => {
    if (typeof sessionId !== 'string' || !CTX_ID_RE.test(sessionId)) return { error: 'bad session id' };
    const ctxDir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'claude-ctx');
    const sidecar = readCtxJson(path.join(ctxDir, sessionId + '.json'));
    const state = readCtxJson(path.join(ctxDir, sessionId + '.state.json'));
    // null = the state names no handoff. Only ENOENT means "gone": the renderer
    // takes Continue away for that and for nothing else.
    let handoffReadable = null;
    let handoffCode = null;
    const hp = state.value && typeof state.value.handoff_path === 'string' ? state.value.handoff_path : '';
    if (hp) {
      try {
        const st = fs.statSync(hp);
        handoffReadable = st.isFile() && st.size > 0;
      } catch (err) {
        handoffReadable = false;
        handoffCode = err && err.code === 'ENOENT' ? 'ENOENT' : (err && err.code) || 'ESTAT';
      }
    }
    const reply = {
      sidecar: sidecar.value, state: state.value,
      codes: { sidecar: sidecar.code, state: state.code, handoff: handoffCode },
      handoffReadable,
      hook: fs.existsSync(ctxDir), // it makes the folder at its first note
    };
    // `busy` only when main actually knows: the session is running and a title
    // that says busy or idle has been read at least once (_titleBusy is set
    // nowhere else). In every other case the key is ABSENT, which the renderer
    // reads as "not told" and asks before typing.
    try {
      const live = resolveLiveSession(sessionId).session;
      if (live && !live.exited && typeof live._titleBusy === 'boolean') {
        reply.busy = live._cliBusy === true || live._titleBusy === true;
      }
    } catch {}
    return reply;
  });
} catch (err) {
  try { log.error('[ctx-state] handler registration failed', err); } catch {}
}

// --- IPC: refresh-stats (run /stats via PTY, fetch rate limits via API) ---
//
// The driving logic lives in stats-refresh.js, ported from upstream
// doctly/switchboard 6285ad9. Two things it does that the previous inline
// version did not:
//
//   It answers the folder-trust prompt deterministically. This PTY runs in the
//   home directory, which is not a trusted folder here, so /stats sat on that
//   prompt until the timeout and the cache never advanced. The driver reads
//   which option is selected, moves to Yes only if No is selected, and NEVER
//   confirms a selection it could not read.
//
//   It reports when the cache did not advance. Previously a failed refresh fell
//   back to whatever was on disk and rendered it without comment, which is how
//   the stats page showed April data for five months without complaining.
//
// NOTE (not verified): accepting the trust prompt writes a persistent decision into
// ~/.claude.json for the directory it runs in. That is a real state change and
// was taken deliberately.
//
// The run keeps its argument. Git Bash rewrites an argument that starts with a
// slash into a Windows path, so Claude was handed "C:/Program Files/Git/stats"
// as a prompt in place of the command /stats. statsPtyEnv (pty-env.js) exempts
// that one argument, for this run only. Measured 2026-10-06 with Git Bash:
// /stats arrives unchanged and /c/Users is still converted.
// On Windows the run starts claude.exe directly (launch-plan.js), with no shell between.
//
// A run without `long` gets a minute (stats-refresh.js says why). When that was
// not enough the answer has tooLong, and until a long run has finished no other
// short one is tried.
let statsRefreshInFlight = null;
let statsTooLong = false;
ipcMain.handle('refresh-stats', async (_event, { long = false } = {}) => {
  if (statsRefreshInFlight) return statsRefreshInFlight;

  statsRefreshInFlight = (async () => {
    const result = await refreshStatsCache(STATS_CACHE_PATH, async ({ isRefreshed }) => {
      if (statsTooLong && !long) return { error: 'too long' };
      const globalSettings = getSetting('global') || {};
      const profile = resolveShell(globalSettings.shellProfile || SETTING_DEFAULTS.shellProfile);
      const plan = planLaunch({ ...LAUNCH_HOST, binary: 'claude', args: ['/stats'], shellCommand: 'claude "/stats"', profile, env: cleanPtyEnv, target: 'pty' });
      log.info(launchLogLine({ kind: 'stats', plan }, LAUNCH_HOST.fs));
      if (plan.how === 'none') return { error: plan.error, code: 'no-claude' };
      const outcome = await runStatsCommand({
        spawn: (...args) => pty.spawn(...args),
        shell: plan.file,
        args: plan.args,
        options: {
          name: 'xterm-256color', cols: 120, rows: 40, cwd: os.homedir(),
          env: statsPtyEnv(cleanPtyEnv),
        },
        ...(long ? { timeoutMs: require('./stats-refresh').LONG_RUN_MS } : {}),
        isRefreshed,
        onStarted: ptyLaunches.onStarted,
      });
      if (long || outcome.timedOut) statsTooLong = !!outcome.error;
      if (outcome.screen) log.info('[stats] last on the screen: ' + outcome.screen);
      return outcome;
    });
    if (result.statsError && statsTooLong && !long) return { stats: result.stats, statsError: null, tooLong: true };
    if (result.statsError) log.warn('Error refreshing stats:', result.statsError);
    return result;
  })();
  try { return await statsRefreshInFlight; }
  finally { statsRefreshInFlight = null; }
});


// --- IPC: find-claude (for the page before the first session; starts no Claude) ---
ipcMain.handle('find-claude', () => require('./claude-found').findClaude({
  env: cleanPtyEnv,
  plan: (shellCommand) => planLaunch({
    ...LAUNCH_HOST, binary: 'claude', args: [], shellCommand, env: cleanPtyEnv, target: 'child',
    profile: resolveShell((getSetting('global') || {}).shellProfile || SETTING_DEFAULTS.shellProfile),
  }),
}));

// --- IPC: get-usage (lightweight, API-only, no PTY) ---
ipcMain.handle('get-usage', async () => {
  try {
    // One shared, cached read for every window (was: one poll per window every
    // 5 min). The legacy keys are rebuilt from the same response body so
    // existing readers — public/app.js's gauge and public/stats-view.js's
    // error branch — keep working unchanged.
    const v = await usageSource.read();
    planUse.noteUsage(v);
    const legacy = v.raw ? transformUsageResponse(v.raw) : {};

    if (v.kind === 'unknown') {
      // Deliberately NOT flattened to {}: a caller must be able to tell
      // "I don't know" from "0% used".
      return {
        ...legacy,
        _error: v.reason !== 'http_429',
        _rateLimited: v.reason === 'http_429',
        retryAfterSeconds: v.retryAfterMs ? Math.ceil(v.retryAfterMs / 1000) : undefined,
        _verdict: 'unknown',
        _reason: v.reason,
        tokenExpiresAtMs: v.tokenExpiresAtMs || null,
      };
    }

    return {
      ...legacy,
      _verdict: v.kind,
      _reason: v.reason || null,
      // The billing state claude-auth.js fetched and discarded. On an account
      // whose member dashboard is unavailable, this is the only place it shows.
      billing: v.billing,
      schemaChanged: !!v.schemaChanged,
      tokenExpiresAtMs: v.tokenExpiresAtMs || null,
      ahead: planUse.ahead(),
      ageMs: v.ageMs,
      halted: driverStore.isHalted(),
    };
  } catch (err) {
    log.error('Error fetching usage:', err);
    return { _error: true, _verdict: 'unknown', _reason: 'exception' };
  }
});

// --- IPC: ctx-handoff limits (<ctx folder>/limits.json, per project) ---
//
// The hook's handoff limit and re-arm step, per project (ctx-limits.js says
// how the file is read and written). The renderer names a project by its path;
// the key in the file is Claude Code's folder name for it (encodeProjectPath),
// which is what the hook's project_slug() gives for the same folder. The
// folder is read-ctx-state's (claudeCtxDir). Kept out of the read-ctx-state
// reply for the reason the handoff switch is: four tests pin that reply.
const ctxLimits = require('./ctx-limits');
const ctxLimitsSlug = ctxLimits.slugForProject;
try {
  ipcMain.handle('read-ctx-limits', (_event, projectPath) => {
    const slug = ctxLimitsSlug(projectPath);
    if (!slug) return { error: 'This folder cannot have limits of its own.' };
    return ctxLimits.readProjectLimits(claudeCtxDir(), slug);
  });
  // limit, rearm: integers in tokens, null for "the default's", undefined to leave it as it is.
  ipcMain.handle('write-ctx-limits', (_event, projectPath, limit, rearm) => {
    const slug = ctxLimitsSlug(projectPath);
    if (!slug) return { ok: false, error: 'This folder cannot have limits of its own.' };
    const result = ctxLimits.writeProjectLimits(claudeCtxDir(), slug, limit, rearm);
    if (result.ok) {
      log.info(`[ctx-limits] ${slug} limit=${result.own.limit ?? 'default'} rearm=${result.own.rearm ?? 'default'}`);
      registry.broadcast('folder-settings-changed', 'project:' + projectPath, { ctxLimit: result.own.limit, ctxRearm: result.own.rearm }, []);
    } else log.warn(`[ctx-limits] ${slug} refused: ${result.error}`);
    return result;
  });
} catch (err) {
  try { log.error('[ctx-limits] handler registration failed', err); } catch {}
}

// --- IPC: handoff switch (the ctx-handoff hook's opt-out marker <id>.off) ---
//
// While <ctx folder>/<session id>.off exists the hook asks that session for no
// handoff by itself; only existence counts, and a request typed with its marker
// is still honoured (ctx_handoff.py, "Opt-out", opted_out). The header switch
// reads, makes and deletes that one file and nothing else. CTX_ID_RE keeps a
// renderer string from becoming a path; the folder is read-ctx-state's
// (claudeCtxDir). Kept out of the read-ctx-state reply on purpose: four tests
// pin that reply and its file calls exactly.
// env: Switchboard's own environment opts every session out by the hook's rule
// (pty-env.js passes CLAUDE_CTX_HANDOFF on to every session it starts).
function handoffOffByEnv() {
  return ['off', '0', 'false', 'no'].includes(String(process.env.CLAUDE_CTX_HANDOFF || '').trim().toLowerCase());
}
function handoffOffFile(sessionId) {
  return path.join(claudeCtxDir(), sessionId + '.off');
}
try {
  ipcMain.handle('read-handoff-off', (_event, sessionId) => {
    if (typeof sessionId !== 'string' || !CTX_ID_RE.test(sessionId)) return { error: 'bad session id' };
    return { off: fs.existsSync(handoffOffFile(sessionId)), env: handoffOffByEnv() };
  });
  ipcMain.handle('set-handoff-off', (_event, sessionId, off) => {
    if (typeof sessionId !== 'string' || !CTX_ID_RE.test(sessionId)) return { error: 'bad session id' };
    if (typeof off !== 'boolean') return { error: 'bad value' };
    // The renderer learns of a re-key after main made it: an earlier id it
    // still holds means the session that runs now under the live id.
    const id = resolveLiveSession(sessionId).id;
    if (typeof id !== 'string' || !CTX_ID_RE.test(id)) return { error: 'bad session id' };
    const file = handoffOffFile(id);
    let code = null;
    try {
      if (off) fs.writeFileSync(file, '', { flag: 'a' });   // made if missing; one that is there is kept as it is
      else fs.unlinkSync(file);
    } catch (err) {
      // Deleting one that is already gone is what was asked for.
      if (!(err && err.code === 'ENOENT' && !off)) code = (err && err.code) || 'EWRITE';
    }
    // On: the earlier id's marker goes too, so that id does not come back off.
    if (!off && id !== sessionId) {
      try { fs.unlinkSync(handoffOffFile(sessionId)); } catch {}
    }
    const now = fs.existsSync(file);
    if (code) log.warn(`[handoff-off] ${off ? 'make' : 'delete'} failed id=${id} code=${code} now=${now ? 'off' : 'on'}`);
    else log.info(`[handoff-off] ${now ? 'off' : 'on'} id=${id}${id !== sessionId ? ` (asked as ${sessionId})` : ''}`);
    // ok: the file is as asked, which is what the hook reads (a folder of that name counts as off).
    return { ok: now === off, off: now, env: handoffOffByEnv(), code, id };
  });
} catch (err) {
  try { log.error('[handoff-off] handler registration failed', err); } catch {}
}

// --- IPC: knowledge folders, handoffs and the links between notes (knowledge-ipc.js) ---
const { registerKnowledgeIpc, KNOWLEDGE_FOLDERS } = require('./knowledge-ipc');
const { registerAskNotes, ASK_NOTES } = require('./ask-notes-ipc');
const { createMemoryIndex, folderToShortPath } = require('./memory-index');
const knowledge = registerKnowledgeIpc({
  ipcMain, dialog, registry, log, getSetting, setSetting,
  claudeDir: CLAUDE_DIR,
  projectName: (slug) => (getFolderMeta(slug)?.projectPath || '').split(/[\\/]/).filter(Boolean).slice(-2).join('/') || folderToShortPath(slug),
  reachable: folderAccess.reachable,
  answers: (file) => folderAccess.answers(file),
  entryIds: dbModule.searchEntryIds,
  findRows: searchByType,
  searchMemory: (query, titleOnly) => searchSmall({ byType: searchByType, texts: dbModule.getSearchTexts }, 'memory', query, titleOnly),
  deleteRows: dbModule.deleteSearchEntries,
  writeRows: upsertSearchEntries,
  reads: require('./note-reads').noteReads(dbModule),
});

// --- IPC: get-memories ---
// The scan and its search rows → memory-index.js. Read by the Memory tab, once at the start (files
// written while the app was closed) and by the projects watcher (files written while it is open).
// A pass is asynchronous: what of it holds this thread is named for the stall log here.
const inMemoryIndex = (fn) => mainStall.named('memory index', fn);
const memoryIndex = createMemoryIndex({
  claudeDir: CLAUDE_DIR,
  projectsDir: PROJECTS_DIR,
  hiddenProjects: () => visibleHiddenSet((getSetting('global') || {}).hiddenProjects),
  folderMeta: inMemoryIndex(getAllFolderMeta),
  deriveProjectPath: inMemoryIndex(deriveProjectPath),
  reachable: folderAccess.reachable,
  surface: inMemoryIndex((filePath) => memoryPaths.surface(filePath)),
  // The links are read from the same rows, first: they do not need the database.
  keepRows: (ids) => { knowledge.keepMemory(ids); dbModule.keepSearchEntries('memory', ids); },
  writeRows: (rows) => { knowledge.memoryRows(rows); upsertSearchEntries(rows); },
  passed: knowledge.memoryPassed,
  log,
});
ipcMain.handle('get-memories', () => memoryIndex.list());

// --- IPC: read-memory ---
// Contained like `save-memory` below: only a file the Memory tab listed
// (memoryPaths) is read; anything else is empty and a warn. See memory-read.js.
ipcMain.handle('read-memory', async (_event, filePath) => {
  if (!await folderAccess.answers(filePath)) return { content: '', error: folderAccess.whyNot(filePath) };
  return readMemoryFile(filePath, { allows: (p) => memoryPaths.allows(p), log });
});

// --- IPC: save-memory ---
// Contained to the files the Memory tab itself listed (memoryPaths, seeded by
// memory-index.js). The extension check stays, but it was never the
// protection it looked like: "ends in .md and exists" is true of every CLAUDE.md
// on the machine, which is the one kind of file worth overwriting if you can get
// script into the renderer.
ipcMain.handle('save-memory', async (_event, filePath, content, base) => {
  try {
    await folderAccess.mustAnswer(filePath);
    if (typeof content !== 'string') return { ok: false, error: 'The text did not arrive. Save it again.' };
    const resolved = path.resolve(filePath);
    if (!resolved.endsWith('.md')) return { ok: false, error: 'Only files that end in .md are saved here.' };
    if (!memoryPaths.allows(resolved)) {
      log.warn(`[memory] refused a save to a file the memory list does not hold: ${resolved}`);
      return { ok: false, error: 'This file is not in the list of agent files any more. Copy your text, refresh the list, and open the file again.' };
    }
    if (!fs.existsSync(resolved)) return { ok: false, error: 'The file is not there any more. It may have been moved, renamed or deleted.' };
    return saveTextFile(resolved, content, base);
  } catch (err) {
    console.error('Error saving memory file:', err);
    return { ok: false, error: err.message };
  }
});

// --- IPC: search ---
const { fold } = require('./search-text');
const { searchSmall } = require('./search-small');
const { hiddenTest } = require('./public/worktree-groups');
const { readLabels } = require('./public/session-labels');
// Whole conversations are read and searched in a worker (search-store.js), in a file beside the database.
const searchStore = require('./search-store').createSearchStore({
  workerPath: path.join(__dirname, 'workers', 'search.js'),
  workerData: {
    dbPath: path.join(process.env.SWITCHBOARD_DATA_DIR ? path.resolve(process.env.SWITCHBOARD_DATA_DIR) : path.join(os.homedir(), '.switchboard'), 'search.db'),
    projectsDir: PROJECTS_DIR,
  },
  log,
  onState: (state) => registry.broadcast('search-state', state),
});
const goneTitles = () => sessionKeep.goneRows().map((row) => (
  { id: row.sessionId, title: [getMeta(row.sessionId)?.name || row.aiTitle, row.summary].filter(Boolean).join(' ') }));
const { asWritten } = require('./search-rows');
const searchedRows = asWritten(getWriteCount, () => getAllCached().map(({ sessionId, folder, created, modified, projectPath }) => ({ sessionId, folder, created, modified, projectPath })));
const searchedTitles = asWritten(getWriteCount, () => dbModule.getSearchTitles('session'));
const sessionStarts = require('./session-starts').createSessionStarts({ titles: () => searchedTitles(), textsAfter: dbModule.getTextsAfter });
const conversationSearch = require('./conversation-search').createConversationSearch({
  sessions: () => {
    const isHidden = hiddenTest(visibleHiddenSet((getSetting('global') || {}).hiddenProjects));
    return [...searchedRows(), ...sessionKeep.goneRows()].map(({ sessionId, folder, created, modified, projectPath }) => (
      { sessionId, folder, created, modified, projectPath, listed: !!projectPath && !isHidden(projectPath) }));
  },
  index: searchStore,
  // Of a session of which only the copy is left, the title is searched and not the conversation.
  titles: () => [...searchedTitles(), ...goneTitles()],
  searchStart: async (words, signal) => [...await sessionStarts(words, signal) || [],
    ...goneTitles().filter(({ title }) => words.every((word) => fold(title).includes(word))).map(({ id }) => id)],
  labels: () => new Map([...getAllMeta()].filter(([, meta]) => meta.labels).map(([id, meta]) => [id, readLabels(meta.labels)])),
});

const MOST_TYPED = 10000; // a log pasted by mistake would hold up every window
ipcMain.handle('search', (event, type, typed, titleOnly, only, page = '') => {
  if (typeof typed !== 'string') return { ids: [], shown: 0, words: [] };
  const query = typed.slice(0, MOST_TYPED);
  if (type === 'session') return conversationSearch.search(query, !!titleOnly, { only: Array.isArray(only) ? only : null, window: event.sender.id, page: String(page) });
  return searchSmall({ byType: searchByType, texts: dbModule.getSearchTexts }, type, query, !!titleOnly);
});

// Which of these sessions match, for the page of a project.
ipcMain.handle('search-session-ids', (event, query, sessionIds, projectId) => {
  if (typeof query !== 'string' || !Array.isArray(sessionIds) || sessionIds.some(id => typeof id !== 'string')) return [];
  return conversationSearch.within(query.slice(0, MOST_TYPED), sessionIds, { window: event.sender.id, page: String(projectId) });
});

// The search box, the quick switcher or the page of a project waits for no answer any more.
ipcMain.on('search-leave', (event, page = '') => conversationSearch.leave(event.sender.id, String(page)));

// --- IPC: settings ---
ipcMain.handle('get-setting', (_event, key) => {
  return getSetting(key);
});

// Main alone writes the list of knowledge folders: every folder in it is one the page may read. And how they are
// asked: it says of which one a search tool is run (ask-notes-ipc.js).
const isOwnSetting = (key) => [KNOWLEDGE_FOLDERS, ASK_NOTES].includes(String(key));
const OWN_SETTING = { ok: false, error: 'This setting is changed under Knowledge folders only.' };

ipcMain.handle('set-setting', (_event, key, value) => {
  if (isOwnSetting(key)) return OWN_SETTING;
  setSetting(key, value);
  return { ok: true };
});

// Atomic read-modify-write of one settings row.
//
// `set-setting` replaces the whole row, so the renderer's
// getSetting -> spread -> setSetting sequence in settings-panel.js loses any
// key a second window wrote in between — the lost-update race db.js:403-410
// already warns about. mergeSetting does the same merge inside a transaction.
ipcMain.handle('merge-setting', (_event, key, patch, unset = [], was = null) => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, error: 'patch must be an object' };
  }
  if (isOwnSetting(key)) return OWN_SETTING;
  if (!Array.isArray(unset)) return { ok: false, error: 'unset must be a list of keys' };
  // Only an Undo says what it takes away: another window can have changed that in the same moment.
  if (was) {
    const all = getSetting(key) || {};
    const isOther = (name, values) => JSON.stringify(all[name]) !== JSON.stringify(values[name]);
    if (Object.keys(was).some((name) => isOther(name, was) && isOther(name, patch))) {
      return { ok: false, now: Object.fromEntries(Object.keys(was).map((name) => [name, all[name]])), error: 'Not undone: another window has changed it since.' };
    }
  }
  const value = mergeSetting(key, patch, unset);
  // A key that was taken out counts as its default from now on.
  const now = !unset.length ? patch : { ...Object.fromEntries(unset.map((name) => [name, SETTING_DEFAULTS[name]])), ...patch };
  if (key === 'global') globalSettingsSaved(now, value);
  else if (String(key).startsWith('project:')) registry.broadcast('folder-settings-changed', key, patch, unset);
  return { ok: true, value };
});

/** now: the global settings that were just written; value: all of them. Also for those from a file (settings-carry.js). */
function globalSettingsSaved(now, value) {
  if ('terminalFontSize' in now || 'terminalFontFamily' in now || 'terminalLineHeight' in now) {
    const { terminalFontSize, terminalFontFamily, terminalLineHeight } = value;
    registry.broadcast('terminal-font-changed', { terminalFontSize, terminalFontFamily, terminalLineHeight });
  }
  sessionOutside.settingsSaved(now);
  taskbar.update(sessionSignals.snapshot());
  keepAwake.settingsSaved(now);
  if ('keepSessionsRunning' in now) keptSessions.tidy();
  sessionKeep.settingsSaved(now);
  appLook.settingsSaved(now);
  fromAnywhere.settingsSaved(now);
  if ('answerKey' in now) answerBox.keepReady();
  planUse.settingsSaved(now);
  linkAgain.settingsSaved(now);
  pullChecks.settingsSaved(now);
  cardTexts.settingsSaved(now);
  if (Object.keys(now).length) registry.broadcast('settings-changed', now);
}

// --- IPC: project order ---
const projectOrder = require('./project-order').createProjectOrder({ getSetting, setSetting, broadcast: registry.broadcast });
// The Scratch folder joins the order at the end, not at the top like other new folders.
const orderLastPaths = [scratchPath()];
ipcMain.handle('sync-project-order', (_event, folders) => projectOrder.sync(folders, { lastPaths: orderLastPaths }));

// --- IPC: project stars ---
const projectStars = require('./project-stars').createProjectStars({ getSetting, setSetting, broadcast: registry.broadcast });
ipcMain.handle('get-project-stars', () => projectStars.get());
ipcMain.handle('set-project-star', (_event, folder, on) => projectStars.set(folder, on));

// --- The color of a pinned session and of a folder ---
const folderColors = require('./pin-colors').registerPinColors({ ipcMain, log, db: dbModule, broadcast: registry.broadcast,
  changed: () => { notifyRendererProjectsChanged('sessions'); sessionRestore.schedule(); } });

// --- IPC: Scratch folder ---
ipcMain.handle('get-scratch-path', () => scratchPath());
ipcMain.handle('ensure-scratch-folder', () => ensureScratchFolder());

// --- IPC: groups of folders ---
const folderGroups = require('./folder-groups').createFolderGroups({ getSetting, setSetting, broadcast: registry.broadcast, projectOrder });
ipcMain.handle('get-folder-groups', () => folderGroups.get());
ipcMain.handle('change-folder-groups', (_event, action) => folderGroups.change(action));

// --- IPC: global stop -------------------------------------------------
// A file-backed kill switch. Reachable when the UI is responsive (these
// handlers), when it is not (write the HALT file by any means), and it survives
// a restart because it lives on disk rather than in memory.
ipcMain.handle('driver-status', () => {
  const halted = driverStore.isHalted();
  return {
    halted,
    children: custody.list(),
    dir: driverStore.paths().dir,
    events: driverStore.readEvents({ limit: 50 }),
  };
});

ipcMain.handle('driver-halt', (_event, reason) => {
  const report = custody.haltAndReap(String(reason || 'stopped from the UI'));
  log.warn('[halt] global stop engaged:', reason, 'degraded:', report.degraded);
  registry.broadcast('driver-halted', {
    halted: driverStore.isHalted(),
    degraded: report.degraded,
    survivors: report.survivors,
  });
  if (report.error) throw new Error(`The list of running programs could not be read: ${report.error}`);
  return { ok: true, degraded: report.degraded, survivors: report.survivors, kept: report.kept || [] };
});

ipcMain.handle('driver-clear-halt', () => {
  driverStore.clearHalt();
  registry.broadcast('driver-halted', { halted: driverStore.isHalted(), degraded: false, survivors: [] });
  return { ok: true, halted: driverStore.isHalted() };
});

// --- The process view: which session uses how much (process-view.js) ---
// A disk that gets full is said in the status bar, with the memory.
const diskLow = require('./disk-space').createDiskLow({
  log, projectsDir: PROJECTS_DIR, folders: () => [...activeSessions.values()].filter((session) => !session.exited).map((session) => session.projectPath),
});
const processView = require('./process-view').createProcessView({ registry, sessions: activeSessions, stopState: ptyGuard.stopState, log, diskLow });
ipcMain.handle('process-view-watch', (event, mode) => processView.watch(event, mode));
ipcMain.handle('session-memory-watch', (event, mode) => processView.watchTotal(event, mode));
ipcMain.handle('session-memory-of', (_event, sessionId) => processView.memoryOf(sessionId));
app.on('before-quit', (e) => { if (!e.defaultPrevented) processView.shutdown(); });

// --- Scheduled tasks ---
const scheduleIpc = require('./schedule-ipc');
const speechIpc = require('./speech-ipc');
// How the helpers that run without a terminal start claude, where it is no program that can be started as it is.
const planHelper = process.platform === 'win32' ? (args) => planLaunch({
  ...LAUNCH_HOST, binary: 'claude', args, env: cleanPtyEnv, target: 'child', profile: resolveShell('auto'),
}) : null;
speechIpc.init({
  log,
  cleanEnv: cleanPtyEnv,
  PROJECTS_DIR,
  getCachedFolder,
  driverStore,
  custody,
  planClaude: planHelper,
  used: (spent) => ownUse.note('speech', 'claude-haiku-4-5', spent),
});

// --- What Claude Code costs that the app runs for itself ---
const ownUse = require('./own-use').createOwnUse({
  log, load: () => getSetting('ownUse'), save: (rows) => setSetting('ownUse', rows), onChange: (sums) => registry.broadcast('own-use-changed', sums),
});
ownUse.registerIpc(ipcMain);

// --- Where each session stands, written for its card (card-texts.js) ---
const cardTextModel = () => settingsNow().cardTextModel;
cardTexts = require('./card-texts').createCardTexts({
  registry, log, titleOf, load: () => getSetting('cardTextsKept'), save: (list) => setSetting('cardTextsKept', list),
  loadStarts: () => getSetting('cardTextStarts'), saveStarts: (list) => setSetting('cardTextStarts', list),
  settings: () => ({ isOn: settingsNow().cardTexts, model: cardTextModel() }),
  entryOf: (id) => sessionSignals.entry(id), standing: (id) => sessionFiles.standing(id),
  haltedNow: () => driverStore.isHalted().halted,
  isLimited: (model) => planUse.isUsedUp(model),
  isSeen: (windowId) => { const win = registry.windowById(windowId); return !!win && win.isVisible() && !win.isMinimized(); },
  once: require('./claude-once').createOnce({
    tag: 'card-texts', log, spawn: (...args) => require('./spawn-off-main').spawn(...args), env: cleanPtyEnv,
    launch: require('./own-claude').launcher({ claudeProgram: speechIpc.resolveClaudeBin, planClaude: planHelper }),
    async folder() { const dir = path.join(DB_DIR, 'empty'); await fs.promises.mkdir(dir, { recursive: true }); return dir; },
    record: { dir: driverStore.paths().dir }, haltedNow: () => driverStore.isHalted().halted,
    end: (child) => custody.endChild(child), forget: (pid) => custody.unregister(pid),
    used: (spent) => ownUse.note('cards', spent?.model || cardTextModel(), spent),
  }),
});
cardTexts.registerIpc(ipcMain);
app.on('browser-window-created', (_event, win) => { for (const name of ['show', 'restore', 'maximize']) win.on(name, cardTexts.seen); });
app.on('before-quit', (e) => { if (!e.defaultPrevented) cardTexts.shutdown(); });

// --- Where a folder stands, written for its page (folder-texts.js) ---
const { createFolderTexts, newestHandoff } = require('./folder-texts');
createFolderTexts({
  registry, log, titleOf, askOther: cardTexts.askOther, isOn: cardTexts.isOn, kept: cardTexts.kept,
  standing: (id) => sessionFiles.standing(id), slugOf: (id) => getCachedSession(id)?.folder || '',
  isWorking: (id) => !!sessionSignals.entry(id)?.busy, handoff: (slug) => newestHandoff(HANDOFFS_DIR, slug),
  load: () => getSetting('folderTextsKept'), save: (list) => setSetting('folderTextsKept', list),
}).registerIpc(ipcMain);

// --- At how many tokens each session is compacted (compact-points.js) ---
const compactPoints = require('./compact-points').createCompactPoints({
  registry, log, readFacts: (id, known) => sessionFiles.compactFacts(id, known),
  claudeSettings: () => fs.promises.readFile(path.join(CLAUDE_DIR, 'settings.json'), 'utf8').then(JSON.parse).catch(() => null),
  windowSize: async (id) => {
    if (!CTX_ID_RE.test(id)) return 0;
    const note = await fs.promises.readFile(path.join(claudeCtxDir(), id + '.json'), 'utf8').then(JSON.parse).catch(() => null);
    return Number.isSafeInteger(note?.context_window_size) ? note.context_window_size : 0;
  },
  startedAt: (id) => sessionSignals.entry(id)?.spawnedAtMs || 0,
  load: () => getSetting('compactPoints'), save: (measured) => setSetting('compactPoints', measured),
});
compactPoints.registerIpc(ipcMain);
app.on('before-quit', (e) => { if (!e.defaultPrevented) compactPoints.shutdown(); });

// --- A question to the knowledge base (ask-notes-ipc.js) ---
const askNotes = registerAskNotes({
  ipcMain, log, knowledge, getSetting, setSetting, driverStore, custody,
  findRows: searchByType,
  answers: (dir) => folderAccess.answers(dir),
  projectFolders: () => [...getAllFolderMeta().values()].map((meta) => meta.projectPath).filter(Boolean),
  env: cleanPtyEnv,
  claudeProgram: speechIpc.resolveClaudeBin,
  planClaude: planHelper,
  used: (spent) => ownUse.note('notes', spent?.model || 'unknown', spent),
});
app.on('before-quit', (e) => { if (!e.defaultPrevented) askNotes.shutdown(); });

const SETTING_DEFAULTS = {
  // Spoken output. speakReplies: 'off' | 'focused' — whether the focused
  // session's reply is read aloud. speakAlerts covers background sessions.
  // Both default ON: the status-bar toggle is the master switch, and a toggle
  // you turn on that then does nothing is indistinguishable from a broken one.
  speakReplies: 'focused',
  speakAlerts: true,
  speechVoice: '',
  speechRate: 1,
  speechWindowSec: 30,
  // Outside the app (session-outside.js): a notification when a session needs an
  // answer, one when it has finished, and the count on the taskbar button.
  notifyNeedsYou: false,
  notifyFinished: false,
  questionSound: false, // made by the page (public/question-sound.js)
  taskbarCount: true,
  // From other programs (from-anywhere.js): a key that works everywhere, '' for none, and the icon in the notification area.
  everywhereKey: '',
  answerKey: '', // the same for the small window with what waits (answer-box.js)
  trayIcon: false,
  // A note in the status bar when a limit of the plan will be met long before it begins anew (plan-use.js).
  planNotice: true,
  riseNotice: true, // and one when the limit of the week rises much faster than usual (limit-why.js)
  goOnAfterLimit: false,    // sessions that a limit stopped go on by themselves when it is over (plan-use.js)
  // How the pull requests of the sessions stand: it asks GitHub, through gh (pull-checks.js).
  pullChecks: false,
  cardTexts: true,          // where each session stands, written by a small model for its card (card-texts.js)
  cardTextModel: 'claude-haiku-5-5',
  permissionMode: null,
  dangerouslySkipPermissions: false,
  worktree: false,
  worktreeName: '',
  chrome: false,
  preLaunchCmd: '',
  addDirs: '',
  visibleSessionCount: 10,
  sessionMaxAgeDays: 3,
  sidebarWidth: 340,
  sidebarStrip: true,       // the closed sidebar shows a sign for each open session (sidebar-strip.js)
  look: 'dark',             // 'dark', 'light' or 'system' (app-look.js)
  terminalTheme: 'switchboardNeutral',
  terminalFontFamily: '',   // empty: the built-in list, public/terminal-font.js
  terminalFontSize: 12,
  terminalLineHeight: 1,    // of the height of the font
  readingSize: 100,         // percent, of files and messages: public/reading-size.js
  // Whole-renderer zoom. Reading research puts angular character size among the
  // few parameters with a large, replicated effect — and the optimum is
  // per-person, so it belongs in the user's hands rather than in a stylesheet.
  uiScale: 1,
  // Where the "Add folder" picker opens. Empty means "remember the last
  // place a project was added from".
  projectBaseDir: '',
  mcpEmulation: false,
  connectAgain: false,      // a session that lost IDE emulation in a restart gets /mcp reconnect ide by itself (link-again.js)
  shellProfile: 'auto',
  // What a start does with the sessions that were open last time: 'ask', 'auto' or 'off'.
  restoreOnStartup: 'ask',
  // The id of the set of sessions that starts with the app (start-sets.js); empty: none.
  startSetOnStartup: '',
  // One question before a quit that would stop work (quit-question.js).
  askBeforeQuit: true,
  // Sessions and terminals go on when the app ends (kept-sessions.js).
  keepSessionsRunning: false,
  // The computer does not go to sleep while a session works (keep-awake.js).
  keepAwake: false,
  // How much the copies of sessions may use, in GB: over it the oldest go; 0: no new ones (session-keep.js).
  keepCopiesGb: 2,
};

// The settings panel needs the app's real defaults so it never renders — and
// then stores — a value the app itself would not have used.
ipcMain.handle('get-setting-defaults', () => ({ ...SETTING_DEFAULTS }));

ipcMain.handle('get-shell-profiles', async () => markAutoPick(await refreshShellProfiles(), process.platform, process.env));

function effectiveSettings(projectPath) {
  const global = getSetting('global') || {};
  const project = projectPath ? (getSetting('project:' + projectPath) || {}) : {};
  return resolveEffectiveSettings(SETTING_DEFAULTS, global, project);
}
ipcMain.handle('get-effective-settings', (_event, projectPath) => effectiveSettings(projectPath));

require('./folder-moved').registerFolderMoved({
  ipcMain, log, moveFolderData: require('./db').moveFolderData, listProjects: require('./db').listProjects,
  async done() {
    projects.refreshPlanWatchers();
    await projects.syncAllProjectBriefs(); // they name the folders
    registry.broadcast('project-order', projectOrder.get());
    registry.broadcast('saved-prompts-changed');
    registry.broadcast('start-sets-changed');
    registry.broadcast('project-stars', projectStars.get());
    registry.broadcast('folder-colors', folderColors.get());
    registry.broadcast('folder-groups', folderGroups.get());
    notifyRendererProjectsChanged();
  },
});

// Asked before a session is started there (public/start-box.js). Not existsSync: a drive that does not answer would hold up every window.
ipcMain.handle('folder-exists', (_event, folder) => fs.promises.stat(String(folder || '')).then((stat) => stat.isDirectory(), () => false));

// Settings, keys, prompts and groups go to another computer in one file, and come from one.
require('./settings-carry').registerSettingsCarry({
  ipcMain, dialog: rememberingDialogs, registry, log, defaults: SETTING_DEFAULTS, appVersion: app.getVersion(), scratch: scratchPath(),
  store: dbModule, tasks: projects, shells: refreshShellProfiles, globalSettingsSaved,
  listsChanged: () => notifyRendererProjectsChanged(), fsp: folderAccess.fsp,
});

/**
 * Which shell profile a process launched for `projectPath` should use.
 *
 * Extracted verbatim from the session-launch path (open-terminal below, which
 * now calls this) so task PTYs and session PTYs cannot drift apart. It is NOT
 * resolveEffectiveSettings: this one treats an explicit `null` at a scope as
 * "not set" and keeps looking outward, which for shellProfile is the existing
 * behaviour and the one the settings panel's project rows depend on.
 */
function effectiveShellProfileId(projectPath) {
  const global = getSetting('global') || {};
  const project = projectPath ? (getSetting('project:' + projectPath) || {}) : {};
  let profileId = SETTING_DEFAULTS.shellProfile;
  if (global.shellProfile !== undefined && global.shellProfile !== null) profileId = global.shellProfile;
  if (project.shellProfile !== undefined && project.shellProfile !== null) profileId = project.shellProfile;
  return profileId;
}

// --- Project tasks (.vscode/tasks.json) ---
//
// Task PTYs live outside `activeSessions` on purpose: a dev server is not an AI
// session, and stopping or restarting it must not touch one. Everything the
// manager emits goes to EVERY window (registry.broadcast), because tasks belong
// to a project rather than to a session — upstream could push at its single
// mainWindow, this fork cannot.
const taskManager = createTaskManager({
  pty,
  endQuiet: process.platform === 'win32' ? require('./end-tree').endTree : null,
  // NOT process.env: pty-env.js strips the inherited CLAUDE_CODE_* session
  // markers, and a task that runs `claude` with them set writes its transcript
  // into the parent session's channel instead of its own.
  baseEnv: cleanPtyEnv,
  getShellProfile: (projectPath) => resolveShell(effectiveShellProfileId(projectPath)),
  // A project worktree inherits its source repo's tasks.json. Without this a
  // worktree falls back to task-config's own `.claude/worktrees/<name>`
  // inference (task-config.js:573), which a project-managed worktree living
  // under the projects root does not match.
  resolveWorktreeParent: (projectPath) => projects.worktreeParentFor(projectPath),
  log,
  send: (channel, ...args) => registry.broadcast(channel, ...args),
  // (c) The confirmation survives a restart, per (project, label, fingerprint).
  readTrust: () => getSetting('taskTrust') || {},
  writeTrust: (store) => setSetting('taskTrust', store),
});

// A share that does not answer is left out. When it does, the lists are read again (folderAccess.onAnswer).
// A worktree has the tasks of its repository, which can be on another drive.
const listTasksThere = async (projectPaths) => {
  const folders = (Array.isArray(projectPaths) ? projectPaths : []).filter((p) => p && typeof p === 'string').map((p) => [p, projects.worktreeParentFor(p) || p]);
  const there = new Set(await folderAccess.reachable(folders.flat(), 500));
  return taskManager.listTasksForProjects(folders.filter((f) => f.every((p) => there.has(p))).map(([p]) => p));
};
ipcMain.handle('list-project-tasks', async (_event, projectPath) => (await listTasksThere([projectPath]))[projectPath] || { tasks: [], error: null, hasTaskFile: false });
ipcMain.handle('list-tasks-for-projects', (_event, projectPaths) => listTasksThere(projectPaths));
ipcMain.handle('get-task-run', (_event, projectPath, label) => taskManager.getRun(projectPath, label));
// `options` carries { confirmed, fingerprint } from the (c) dialog. Dropping it
// would make every run re-prompt forever, since the grant could never arrive.
const ifThere = (fn) => async (_event, projectPath, ...rest) => {
  let refused;
  try {
    await folderAccess.mustAnswer(projectPath, projects.worktreeParentFor(projectPath));
    refused = folderAccess.whatIsWrong(projectPath);
  } catch (err) { refused = err.message; }
  return refused ? { ok: false, refused, error: refused } : fn(projectPath, ...rest);
};
ipcMain.handle('start-task', ifThere(taskManager.startTask));
ipcMain.handle('restart-task', ifThere(taskManager.restartTask));
ipcMain.handle('stop-task', (_event, projectPath, label) => taskManager.stopTask(projectPath, label));
ipcMain.handle('stop-all-tasks', (_event, projectPath) => taskManager.stopAllTasks(projectPath));
// Exported for a renderer that wants to show the command before the first run.
const taskReplies = require('./task-replies').createTaskReplies();
ipcMain.on('task-input', (event, projectPath, label, data) => { if (taskReplies(registry.windowIdOf(event), projectPath, label, data)) taskManager.sendInput(projectPath, label, data); });
ipcMain.on('task-resize', (_event, projectPath, label, cols, rows) => taskManager.resize(projectPath, label, cols, rows));

// --- IPC: message all sessions ---
ipcMain.handle('message-all-create', (_event, text, sessionIds) => messageAll.create(text, sessionIds));
ipcMain.handle('message-all-go-on', (_event, text, sessionIds) => messageAll.goOn(text, sessionIds));
ipcMain.handle('message-all-cancel', (_event, messageId, copyId) => messageAll.cancel(messageId, copyId));
ipcMain.handle('message-all-list', () => messageAll.snapshot());
ipcMain.handle('message-all-offer', (event, sessionId, screen, mark) => messageAll.offer(registry.windowIdOf(event), sessionId, screen, mark));
ipcMain.handle('message-all-enter', (event, copyId, mark) => messageAll.enter(registry.windowIdOf(event), copyId, mark));
ipcMain.handle('message-all-done', (event, copyId, outcome, said) => messageAll.done(registry.windowIdOf(event), copyId, outcome, said));
// The window's looks are timed here: while it is hidden its own timers run late.
ipcMain.handle('message-all-wait', (_event, ms) => new Promise((resolve) => {
  setTimeout(resolve, Math.min(Math.max(Number(ms) || 0, 0), 15000));
}));

// --- IPC: session signals ---
ipcMain.handle('get-session-signals', () => sessionSignals.snapshot());
ipcMain.handle('dismiss-session-exit', (_event, sessionId) => ({ ok: sessionSignals.dismissExit(sessionId) }));
// Only the owner's terminal is live: a window that let a session go may still hold an old screen.
ipcMain.handle('report-prompt-screen', (event, sessionId, state) => {
  if (registry.ownerId(sessionId) != null && !registry.isOwner(sessionId, registry.windowIdOf(event))) return { ok: false };
  sessionSignals.noteScreen(sessionId, state);
  return { ok: true };
});
ipcMain.handle('report-unsent-text', (event, sessionId, unsent, isLeft) => {
  if (!registry.isOwner(sessionId, registry.windowIdOf(event))) return { ok: false };
  sessionSignals.noteUnsent(sessionId, unsent === true, isLeft === true);
  return { ok: true };
});
// The page goes, and these of its sessions have text at their prompts.
ipcMain.on('leave-unsent', (event, sessionIds) => {
  for (const id of Array.isArray(sessionIds) ? sessionIds : []) if (registry.isOwner(id, registry.windowIdOf(event))) sessionSignals.noteUnsent(id, true, true);
  event.returnValue = true;
});
remoteLink.registerRemoteLink({ ipcMain, shell, registry, findSession: resolveLiveSession, signals: sessionSignals, fileKnows: cliStatus.knowsRemote });

// --- IPC: get-active-sessions ---
// Deliberately app-wide, not per-window: every sidebar shows a green dot for
// anything running anywhere, which is what makes a session in another window
// discoverable and clickable.
ipcMain.handle('get-active-sessions', () => {
  const active = [];
  for (const [sessionId, session] of activeSessions) {
    if (!session.exited) active.push(sessionId);
  }
  return active;
});

// --- IPC: get-stop-states ---
// The ids of live sessions whose Stop stalled or failed. The windows ask it in
// the same check that asks get-active-sessions, and show "Did not stop".
ipcMain.handle('get-stop-states', () => {
  const ids = [];
  for (const [sessionId, session] of activeSessions) {
    if (session.exited) continue;
    const state = ptyGuard.stopState(session);
    if (state === 'stalled' || state === 'failed') ids.push(sessionId);
  }
  return ids;
});

// --- IPC: get-session-owners --- sessionId → windowId (null = displayed nowhere)
// A page asks this once, when it loads, and it has forgotten which of its sessions work.
ipcMain.handle('get-session-owners', (event) => {
  const out = {};
  for (const [sessionId, session] of activeSessions) {
    if (session.exited) continue;
    out[sessionId] = registry.ownerId(sessionId);
    if (session._cliBusy && registry.isOwner(sessionId, registry.windowIdOf(event))) registry.sendToOwner(sessionId, 'cli-busy-state', sessionId, true, session._busySince);
  }
  return out;
});

// --- IPC: get-active-terminals --- (plain terminal sessions for renderer restore)
// ownerWindowId lets a window restore only the terminals it is actually
// displaying, instead of every window claiming all of them on boot.
ipcMain.handle('get-active-terminals', () => {
  const terminals = [];
  for (const [sessionId, session] of activeSessions) {
    if (!session.exited && session.isPlainTerminal) {
      terminals.push({
        sessionId,
        projectPath: session.projectPath,
        projectId: session.projectId,
        trackId: session.trackId,
        ownerWindowId: registry.ownerId(sessionId),
      });
    }
  }
  return terminals;
});

// --- IPC: stop-session ---
// The exact key only, no owner rule, and never the 5 s follow of typing: the
// Archive paths send ids from a list up to 3 s old, and following an old id
// would kill the live terminal that moved on. An old id is answered with
// where it went. The kill itself, "once", the 8 s watch: pty-guard.js.
ipcMain.handle('stop-session', async (_event, sessionId, options) => {
  // atRest: nobody was asked, for nothing is lost by it. The last look at that is here (stop-rest.js).
  const why = options?.atRest === true ? await whyAskFirst(sessionId) : '';
  if (why) return { ok: false, error: 'not at rest', why };
  const session = activeSessions.get(sessionId);
  if (!session || session.exited) {
    const moved = resolveLiveSession(sessionId);
    if (moved.session && !moved.session.exited && moved.id !== sessionId) {
      return { ok: false, error: 'not running', rekeyedTo: moved.id };
    }
    return { ok: false, error: 'not running' };
  }
  session.stopRequested = true;
  keptSessions.saveNote(session); // the end may only be seen by the next start of the app
  const sent = ptyGuard.kill(session, '[stop]', { sessionId });
  if (!sent.ok) {
    mainFaults.report('stop-failed', sent.cause, { sessionId });
    return { ok: false, error: 'stop failed' };
  }
  if (options && options.wait === true) return { ok: true, ended: await ptyGuard.whenStopped(session) };
  return { ok: true };
});

// --- IPC: toggle-star ---
ipcMain.handle('toggle-star', (_event, sessionId) => {
  const starred = toggleStar(sessionId);
  sessionKeep.choiceChanged(sessionId); // a pinned one has a copy
  // The pin is on the whole work, and an earlier part had it first.
  if (!starred && isOneRow()) for (const part of sessionLinks.pinnedBehind(sessionId)) {
    toggleStar(part);
    sessionKeep.choiceChanged(part);
  }
  notifyRendererProjectsChanged('sessions'); // the lists of the other windows
  sessionRestore.schedule(); // a terminal with a pin or a name comes back
  return { starred };
});

// --- IPC: rename-session ---
ipcMain.handle('rename-session', (_event, sessionId, typed, was) => {
  const name = typeof typed === 'string' ? typed : null;
  // Only an Undo says what it takes away: another window can have given it a name in the same moment.
  if (was !== undefined && (getMeta(sessionId)?.name || null) !== was) return { error: 'It was renamed again since then. It keeps the name it has now.' };
  setName(sessionId, name || null);
  // Update search index title to include the new name
  const cached = getCachedSession(sessionId);
  const summary = cached?.summary || '';
  updateSearchTitle(sessionId, 'session', (name ? name + ' ' : '') + summary);
  notifyRendererProjectsChanged('sessions');
  sessionRestore.schedule();
  return { name: name || null };
});

// --- IPC: transcripts, read from the end (transcript-tail.js) ---
const { readTranscriptPage, readTranscriptOn, readTranscriptPlace } = require('./transcript-tail');

/** Its transcript without ".jsonl", which is also the folder of its agents. When Claude Code has deleted it, that of the copy. Or null. */
function placeOfSession(sessionId) {
  const folder = getCachedFolder(sessionId);
  return folder ? path.join(PROJECTS_DIR, folder, sessionId) : sessionKeep.placeOf(sessionId);
}

/** What `read(path)` answers about a session's transcript, or { error }. */
async function readTranscript(sessionId, read) {
  const place = typeof sessionId === 'string' && placeOfSession(sessionId);
  if (!place) return { error: 'This session is not in the list any more. Its transcript may have been deleted.' };
  try {
    return await read(place + '.jsonl');
  } catch (err) {
    return { error: err.message };
  }
}

// One page for the message viewer: the last one, or the one that ends at byte `before`.
const pageEnd = (before) => (Number.isSafeInteger(before) && before >= 0 ? before : undefined);
ipcMain.handle('read-session-jsonl', (_event, sessionId, before, size) => (
  readTranscript(sessionId, (file) => readTranscriptPage(file, { before: pageEnd(before), size: pageEnd(size) }))));
// The page around a message far up, and the ones that follow it: nothing between it and the end is read.
ipcMain.handle('read-session-place', (_event, sessionId, place) => readTranscript(sessionId, (file) => readTranscriptPlace(file, place)));
ipcMain.handle('read-session-on', (_event, sessionId, from, upTo) => (
  readTranscript(sessionId, (file) => readTranscriptOn(file, pageEnd(from) ?? 0, { upTo: pageEnd(upTo) }))));

// --- IPC: archive-session ---
ipcMain.handle('archive-session', (_event, sessionId, archived, ownRows) => {
  const val = archived ? 1 : 0;
  // A window stops it first. One that runs now was opened again since then, and would run without a row.
  if (val && activeSessions.get(sessionId)?.exited === false) throw new Error('It was opened again in the meantime.');
  // One row is put away with all it stands for, and not with the parts the window shows in rows of their own.
  for (const id of [sessionId, ...(isOneRow() ? sessionLinks.archiveWith(sessionId, !!val, ownRows) : [])]) {
    setArchived(id, val);
    if (val) sessionAside.archived(id); // it is put away for good, and would come back unread
    else sessionAside.unarchived(id);
  }
  notifyRendererProjectsChanged('sessions');
  return { archived: val };
});

// --- IPC: the conversations of a session's agents (session-agents.js) ---
const { listSessionAgents, readSessionAgent, sessionAgentFile } = require('./session-agents');
const sessionDirOf = placeOfSession;
ipcMain.handle('list-session-agents', (_event, sessionId) => {
  const dir = sessionDirOf(sessionId);
  return dir ? listSessionAgents(dir) : [];
});
ipcMain.handle('read-session-agent', (_event, sessionId, key, before) => {
  const dir = sessionDirOf(sessionId);
  return dir ? readSessionAgent(dir, key, pageEnd(before)) : { error: 'This session is not in the list any more. Its transcript may have been deleted.' };
});
require('./history-export').registerHistoryExport({
  ipcMain, dialog: rememberingDialogs, registry, log,
  sourceOf: (sessionId, agentKey) => {
    const dir = sessionDirOf(sessionId);
    return dir && (agentKey ? sessionAgentFile(dir, agentKey) : `${dir}.jsonl`);
  },
});

// --- IPC: open-terminal ---
// One launch at a time per id: the call of a second window, or of this one after a
// reload, waits, then attaches (launch-gate.js).
const oneLaunchPerSession = require('./launch-gate').createLaunchGate();
ipcMain.handle('open-terminal', async (event, sessionId, ...rest) => {
  const { scheduleRunId, scheduleId, relaunch } = rest[2] || {};
  const result = await oneLaunchPerSession(sessionId, async () => {
    // Only the last start of a schedule gets a session. One that the user starts again from its row is their own.
    const refused = scheduleRunId && !relaunch && !activeSessions.has(sessionId) && scheduleRuns.claim(scheduleRunId, scheduleId);
    return refused ? { ok: false, error: refused } : openTerminal(event, sessionId, ...rest);
  });
  if (scheduleRunId && !result.ok) scheduleRuns.notStarted(scheduleRunId, result.error); // the page only knows that it failed
  return result;
});

/** What main keeps about a terminal that is there, in activeSessions. */
function terminalRecord(ptyProcess, fields) {
  return {
    pty: ptyProcess, exited: false,
    outputBuffer: [], outputBufferSize: 0, altScreen: false,
    firstResize: false, // its page gets all from the first character on; true when one comes later that does not
    ...fields,
  };
}

/** From here on the output and the end of a terminal reach its record and its window. sessionId: the id it is listed under now. */
function listenTo(sessionId, session, ptyProcess, { undoOpened = () => {} } = {}) {
  ptyProcess.onData(data => {
    const currentId = session.realSessionId || sessionId;
    // The first output lets the guard apply a size it was holding (pty-guard.js).
    ptyGuard.markOutput(session);
    session._saidAt = Date.now(); // stop-rest.js

    // Parse OSC sequences (title changes, progress, notifications, etc.)
    // Two passes over a chunk: all its titles (OSC 0) are read first, then
    // its OSC 9 texts. So a progress report is weighed against the last title
    // of its own chunk even when it was written ahead of that title, and a
    // busy event leaves before a notification written ahead of the title.
    // A sequence the last chunk left unfinished is read with this one (osc-text.js).
    const text = takeOscText(session, data);
    if (text.includes('\x1b]')) {
      const oscMatches = text.matchAll(/\x1b\](\d+);([^\x07\x1b]*)(?:\x07|\x1b\\)/g);
      for (const m of oscMatches) {
        const code = m[1];
        const payload = m[2].slice(0, 120);
        // Detect Claude CLI busy state from OSC 0 title (spinner chars = busy, ✳ = idle)
        if (code === '0') {
          // What a title means is the harness's business: Claude prefixes a
          // working session's title with a spinner frame (braille through
          // 2.1.227, the half-circles U+25D0-U+25D3 from 2.1.228) and an idle
          // one with U+2733. See harnesses/claude.js parseTitleState.
          const titleState = claudeHarness.parseTitleState(payload);
          // Remembered for the OSC 9;4 handler below, which trusts the title
          // over a progress report from any process in the PTY. Only a title
          // that actually says something updates it — a plain title (null)
          // leaves the last real reading standing rather than reading as idle.
          // _idleSince and _titleText are for the notifications below.
          if (titleState === 'idle' && session._titleBusy !== false) session._idleSince = Date.now();
          if (titleState) session._titleText = payload.slice(1).trim();
          if (titleState) session._titleBusy = titleState === 'busy';
          const isBusy = titleState === 'busy';
          const isIdle = titleState === 'idle';
          // Keep the raw codepoint in the log. A glyph the harness does not
          // recognise reads as state=none, which is indistinguishable from a
          // plain title — and it was exactly this field that caught Claude
          // 2.1.228 moving the spinner from braille to half-circles. The line
          // is written only when harnesses' titleLogDue says it is due, and the
          // same answer says whether the character is remembered in
          // _titleSeen. _titleNow is the LATEST title's state; _titleBusy is
          // the last TELLING title's (read by read-ctx-state), so the two
          // differ after a plain or unrecognised title.
          const firstChar = payload.trim()[0];
          const cp = firstChar ? 'U+' + firstChar.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') : 'none';
          const titleNow = titleState || 'none';
          const titleSeen = session._titleSeen || (session._titleSeen = new Set());
          const titleLog = titleLogDue({ state: titleNow, previous: session._titleNow, codePoint: cp, seen: titleSeen });
          if (titleLog.due) log.debug(`[OSC 0] session=${currentId} char=${cp} state=${titleNow} wasBusy=${!!session._cliBusy}`);
          if (titleLog.remember) titleSeen.add(cp);
          session._titleNow = titleNow;
          if (titleState) cliStatus.titleSaid(session, titleState);
          if (cliStatus.knows(session)) continue;
          if (isBusy && !session._cliBusy) {
            session._cliBusy = true;
            session._busySince = Date.now();
            session._oscIdle = false;
            log.debug(`[OSC 0] session=${currentId} → BUSY`);
            registry.sendToOwner(currentId, 'cli-busy-state', currentId, true);
            sessionSignals.noteBusy(session, currentId, true);
          } else if (isIdle && session._cliBusy) {
            session._cliBusy = false;
            session._oscIdle = true;
            log.debug(`[OSC 0] session=${currentId} → IDLE`);
            registry.sendToOwner(currentId, 'cli-busy-state', currentId, false);
            sessionSignals.noteBusy(session, currentId, false);
          }
        }
      }
      // Parse iTerm2 OSC 9 sequences (terminated by BEL \x07 or ST \x1b\\)
      const osc9Matches = text.matchAll(/\x1b\]9;([^\x07\x1b]*)(?:\x07|\x1b\\)/g);
      for (const osc9 of osc9Matches) {
        const payload = osc9[1];
        // OSC 9;4 progress: 4;0; = clear/done, 4;1;N = running at N%, 4;2;N = error, 4;3; = indeterminate
        if (payload.startsWith('4;')) {
          const level = payload.split(';')[1];
          log.debug(`[OSC 9;4] session=${currentId} level=${level} wasBusy=${!!session._cliBusy} titleNow=${session._titleNow || 'none'}`);
          // A report of level 1 to 3 raises busy only while the latest title
          // does not say idle (harnesses' progressBusyState): the title is the
          // program's own word. A session whose latest title is a spinner is
          // busy already. A plain terminal, an unrecognised title and a new
          // session before its first idle title are treated as before: the
          // report raises busy.
          //
          // The skip of level 0 is a rule kept in main.js on purpose (the
          // conventions name it): the end of progress is never read as
          // finished, whatever a rule in another file answers. Any program in a
          // plain terminal sends it (curl, npm, git clone), and "finished" is
          // spoken: the app would talk at you because a download finished.
          if (level === '0') continue;
          if (cliStatus.knows(session)) continue;
          const titleIdle = session._titleNow === 'idle';
          if (progressBusyState({ level, titleIdle }) === 'busy') {
            if (!session._cliBusy) {
              session._cliBusy = true;
              session._busySince = Date.now();
              session._oscIdle = false;
              log.debug(`[OSC 9;4] session=${currentId} → BUSY`);
              registry.sendToOwner(currentId, 'cli-busy-state', currentId, true);
              sessionSignals.noteBusy(session, currentId, true);
            }
          } else if (titleIdle && progressBusyState({ level, titleIdle: false }) === 'busy') {
            log.debug(`[OSC 9;4] session=${currentId} level=${level} ignored: title says idle`);
          }
        } else if (isOsc9Command(payload)) {
          log.debug(`[OSC 9] session=${currentId} command=${payload.split(';')[0]} ignored`);
        } else {
          // Regular notification (attention, permission, etc.)
          const notice = cliStatus.weigh(session, claudeHarness.classifyNotification(payload, {
            title: session._titleText, titleBusy: session._titleBusy, idleMs: Date.now() - session._idleSince, asked: session._asked,
          }));
          log.info(`[OSC 9] session=${currentId} message of ${payload.length} characters kind=${notice.kind || 'none'}`);
          // Its signals first, as in cli-status.js.
          if (notice.kind === 'attention') sessionSignals.noteNeedsYou(session, currentId, notice.text);
          registry.sendToOwner(currentId, 'terminal-notification', currentId, payload, notice);
        }
      }
    }

    // Standalone BEL (not part of an OSC sequence)
    if (data.includes('\x07') && !text.includes('\x1b]')) {
      log.info(`[BEL] session=${currentId}`);
    }

    if (noteScreen(session, data)) log.info(`[altscreen] session=${currentId} ${session.altScreen ? 'ON' : 'OFF'}`);

    // Buffer output, for a plain terminal without the prompt it draws again after a new size (resize-redraw.js)
    if (session.cloud) cloudSessions.printed(session, data);
    keepFirstOutput(session, data);
    keepPiece(session, data, MAX_BUFFER_SIZE, MOVING_MAX);

    // Only the window displaying this session receives its output, and only once
    // it has opened it: until then the output is held for it (session-handover.js).
    const mark = sessionHandover.note(session, data);
    sessionOutput.printed(session, currentId, data, mark);
    sessionAnswer.output(session);
    keptSessions.touch(session);
  });

  // A terminal's own connection can report an error. After a Stop or an exit
  // that is teardown noise; on a live terminal it goes on the fault list.
  ptyGuard.watchPtyErrors(session, ptyProcess, (err) => mainFaults.report('pty', err, { sessionId: session.realSessionId || sessionId }));

  ptyProcess.onExit(({ exitCode, signal, lost }) => {
    ptyGuard.noteExit(session);
    // Told after the wait of quit-wait.js, as node-pty can on Windows: the windows and the databases are closed, and nobody is left to hear of it.
    if (isDbClosed) return;
    sessionOutput.flush(session);
    const lostWith = lost ? 'The part of Switchboard that keeps sessions running has ended, and this session with it. The log file says more.' : null;
    // Only one whose program had not come yet did not open. The text of the others stays.
    if (lost && !session.pty.pid) session.startError = lostWith;
    session.exited = true;
    messageAll.ended(session);
    if (session.cloud) cloudSessions.ended(session);
    // Git Bash that got no console: the program came, but it is a start that failed like those in openTerminal.
    const noConsole = !session.startError && consoleLimitReason(session, exitCode);
    if (noConsole) {
      session.startError = noConsole;
      if (!session.stopRequested) undoOpened();
    }
    scheduleRuns.ended(session, { exitCode, signal, stopRequested: !!session.stopRequested, notStarted: noConsole || null });
    cliStatus.ended(session);
    if (lost) sessionRestore.noteLost(inRecord(session.realSessionId || sessionId, session), windowReturn.placeOf(session.realSessionId || sessionId)); // before its window lets go of it
    sessionRestore.schedule();
    // Clean up MCP server
    const mcpId = session.realSessionId || sessionId;
    shutdownMcpServer(mcpId);
    session.mcpServer = null;

    const realId = session.realSessionId || sessionId;
    // The id this terminal started with is touched only while it still points
    // at THIS record. After a re-key another terminal can live under it.
    const startIdIsOurs = sessionTransitions.keyOf(session, sessionId) === sessionId;
    // The renderer needs to tell "the user ended this" from "this died" to
    // decide whether to tear the terminal down or leave it up with a banner.
    // A signal kill reports exitCode 0, so pass the signal and the
    // stop-session flag along rather than making it guess from the code.
    const stopRequested = !!session.stopRequested;
    // The owning window needs to render the exit banner. Every OTHER window
    // needs it too, because they all show this session as "running" in their
    // sidebar (activePtyIds is app-wide by design), so they must stop.
    if (!stopRequested && !session.startError) endedUnheard.note(registry.ownerId(realId), startIdIsOurs ? [realId, sessionId] : [realId], session, { exitCode, signal });
    registry.broadcast('process-exited', realId, exitCode, signal, stopRequested, ...(session.startError ? [session.startError] : lost ? [null, lostWith] : []));
    // If a fork/plan-accept transition re-keyed this session under realId
    // but the PTY exited before transition detection ran, also notify the
    // renderer for the original sessionId so it doesn't stay stuck as "Running".
    if (realId !== sessionId && startIdIsOurs) {
      registry.broadcast('process-exited', sessionId, exitCode, signal, stopRequested);
    }
    activeSessions.delete(realId);
    // Clean up the original key too in case transition detection hasn't run yet
    if (startIdIsOurs) activeSessions.delete(sessionId);
    sessionSignals.noteExit(session, realId !== sessionId && startIdIsOurs ? [realId, sessionId] : [realId],
      { exitCode, signal, stopRequested });
    // Told like every other change of owner: each window keeps a list of who
    // shows what, and an ended session would stay "open in another window" in it.
    for (const id of startIdIsOurs ? [realId, sessionId] : [realId]) {
      if (registry.clearOwner(id)) registry.broadcast('session-owner-changed', { sessionId: id, windowId: null });
    }
  });
}

async function openTerminal(event, sessionId, projectPath, isNew, sessionOptions, askedSize = null) {
  // First, because it can wait: the checks below hold only until the next wait.
  if (!activeSessions.has(sessionId) && !sessionOptions?.adopt && !await folderAccess.answers(projectPath)) {
    return { ok: false, error: folderAccess.whyNot(projectPath) };
  }
  const win = registry.windowOf(event);
  if (!win) return { ok: false, error: 'no window' };
  const windowId = win.id;

  // It may have gone on without the app and be on its way back (kept-return.js). Started now it would run twice.
  const isReturning = keptReturn.waitFor(sessionId);
  if (isReturning) await isReturning;

  // An adopt that lost its session must never become a spawn. `adopt` means
  // "attach to something that already exists" — if it no longer exists,
  // launching a replacement is never the right answer, and silently starting
  // a billed process is the worst of the wrong answers. Only main knows the
  // truth here, so this is the one place that decides it.
  if (sessionOptions && sessionOptions.adopt) {
    const { id: liveId, session: adoptTarget } = resolveLiveSession(sessionId);
    if (!adoptTarget || adoptTarget.exited) {
      return {
        ok: false, error: 'session ended before it could be adopted', exited: true,
        ...sessionHandover.lastOutput(sessionId, win.id),
      };
    }
    // Alive, but re-keyed since the adopt payload was built. Attaching under
    // the id the caller asked for would bind buffers and ownership to a key
    // nothing else uses, so hand back the new id and let the renderer adopt
    // that instead. Refusing outright would paint a corpse for a live session.
    if (liveId !== sessionId) {
      return { ok: false, error: 'session was re-keyed during the move', rekeyedTo: liveId };
    }
    // It was moved on, or opened in another window, before this page got to it: it stays there.
    if (![null, win.id].includes(registry.ownerId(liveId))) return { ok: false, openElsewhere: true, error: 'session is open in another window' };
  }

  // Another program runs it: the page asks first (public/session-elsewhere.js).
  // Before the look at activeSessions below, for this waits.
  const resumes = !isNew && sessionOptions?.type !== 'terminal' && !sessionOptions?.adopt && !activeSessions.has(sessionId);
  const attachedTo = resumes && sessionOptions?.elsewhere === 'attach' ? sessionElsewhere.attachId(sessionId) : null;
  if (resumes && sessionOptions?.elsewhere !== 'open' && !attachedTo) {
    const elsewhere = keptReturn.outOfReach(sessionId) || await sessionElsewhere.check(sessionId);
    if (elsewhere) return { ok: false, error: elsewhere.kept ? 'it may still run' : elsewhere.background ? 'it runs in the background' : 'it runs in another program', elsewhere };
  }

  // Reattach to existing session
  if (activeSessions.has(sessionId)) {
    // The restore of the last run may have waited here (launch-gate.js) while the
    // user opened this one in another window. It stays there.
    if (sessionOptions?.unlessOpenElsewhere && ![null, win.id].includes(registry.ownerId(sessionId))) {
      return { ok: false, openElsewhere: true, error: 'session is open in another window' };
    }
    const session = activeSessions.get(sessionId);
    // Asked to draw itself again without need, it leaves rows of its screen twice above it in a Windows console.
    session.firstResize = !session.isPlainTerminal && !sessionHandover.hasAll(session);

    // Claim it for the asking window. If another window was showing it, that
    // window is told to drop its view — this is what makes a session visible in
    // exactly one place, so two renderers can never fight over the PTY size.
    const previousOwner = registry.setOwner(sessionId, win.id);
    sessionRestore.noteOpened(sessionId);
    if (previousOwner != null) {
      registry.sendTo(previousOwner, 'release-session', sessionId);
    }
    // MCP diffs must follow the session, not the window that spawned it.
    // watchWindow: the bridge sends its diff/file pushes through this object
    // itself, so wrapping it is the only way main learns which files it has put
    // in the panel — which is what makes saving them back legal. Everything
    // else about the window is forwarded untouched (save-containment.js).
    setMcpWindow(session.realSessionId || sessionId, panelPaths.watchWindow(win));

    // What it printed so far, and for a session that was moved the text of the
    // terminal it was moved from.
    win.webContents.send('history-begins', sessionId, sessionHandover.sizeKey);
    sessionOutput.drop(session);
    const messages = sessionHandover.attach(session);
    const { given } = session; // the snapshot, which stays here until the page says that it is in
    const rows = sessionHandover.rowsOf(given?.snapshot);
    if (rows) win.webContents.send('history-rows', sessionId, rows);
    for (const message of messages) win.webContents.send('terminal-data', sessionId, ...message);
    win.webContents.send('history-sent', sessionId, ...(given ? [given.round] : []));

    registry.broadcast('session-owner-changed', { sessionId, windowId: win.id });
    // The busy state is sent only when it changes, so the new window is told of a turn that
    // is under way, and since when. Never of an idle session: "not busy" is what a page announces as finished.
    if (session._cliBusy) registry.sendToOwner(sessionId, 'cli-busy-state', sessionId, true, session._busySince);
    return { ok: true, reattached: true, mcpActive: !!session.mcpServer };
  }

  // Spawn new PTY
  const wrong = folderAccess.whatIsWrong(projectPath);
  if (wrong) return { ok: false, error: wrong };

  const isPlainTerminal = sessionOptions?.type === 'terminal';

  // The row of a session whose first start failed: the same start again, unless it has a conversation by now.
  if (sessionOptions?.relaunch) {
    const othersStart = [...activeSessions.values()].some((s) => s.worktreeLaunch && !s.exited);
    ({ isNew, sessionOptions } = sessionRelaunch.relaunch({ sessionId, projectPath, projectsDir: PROJECTS_DIR, sessionOptions, othersStart, filedIn: getMeta(sessionId) }));
  }

  // A session that belongs to a project starts with that project's root and
  // every attached folder as extra directories, so the brief loads wherever
  // it starts and the agent can edit the repos. A new session says which
  // project in its options; a resumed one is looked up by its assignment.
  let projectEnv = {};
  // A fork of a project session belongs to the same project and track, even
  // when it is started from the Sessions tab where no project is in play.
  // Not once it is filed (relaunch-options.js): the user may have taken it out since.
  if (!isPlainTerminal && sessionOptions?.forkFrom && !sessionOptions.projectId && !sessionOptions.filed) {
    const source = getMeta(sessionOptions.forkFrom);
    if (source?.projectId) sessionOptions = { ...sessionOptions, projectId: source.projectId, trackId: source.trackId || null };
  }
  if (!isPlainTerminal && sessionOptions?.forkFrom && !sessionOptions.filed && getMeta(sessionOptions.forkFrom)?.labels) dbModule.copyLabels(sessionOptions.forkFrom, sessionId); // also when the project is chosen
  if (!isPlainTerminal) {
    const launchProjectId = sessionOptions?.projectId || getMeta(sessionId)?.projectId || null;
    if (launchProjectId) {
      try {
        const ctx = projects.launchContext(launchProjectId, projectPath);
        if (ctx && ctx.addDirs.length) {
          sessionOptions = { ...(sessionOptions || {}), addDirs: projects.mergeAddDirs(sessionOptions?.addDirs, ctx.addDirs) };
          projectEnv = ctx.env;
        }
        // A project worktree is already the isolated checkout; asking Claude
        // for another one on top of it would nest worktrees.
        if (ctx?.worktree && sessionOptions?.worktree) {
          sessionOptions = { ...sessionOptions };
          delete sessionOptions.worktree;
          delete sessionOptions.worktreeName;
        }
      } catch (err) {
        log.error('[projects] launch context failed', err);
      }
    }
  }

  // A cloud session (cloud-sessions.js). One that was taken over and has a conversation here by now is resumed as any other.
  const cloud = isNew && sessionOptions?.cloud ? planCloud(sessionOptions.cloud) : null;
  if (cloud?.error) return { ok: false, error: cloud.error };
  if (cloud) sessionOptions = { ...sessionOptions, worktree: false };
  const isShell = isPlainTerminal && !cloud;

  // --worktree outside a repository ends the program. The page says that it was left out (open-failure.js).
  const noWorktree = !!(isNew && !isPlainTerminal && sessionOptions?.worktree) && !canHaveWorktree(projectPath, path.dirname(PROJECTS_DIR));
  if (noWorktree) sessionOptions = { ...sessionOptions, worktree: false };

  // A session that never wrote a transcript cannot be resumed — the CLI has no
  // record of the id, and asking it to resume one produces an error the user
  // can do nothing about ("No saved session found with ID ..."). Start it
  // fresh instead, which is what re-opening a session that never got going
  // means in practice.
  //
  // The cache stands in for "has a transcript", and for one caller that stand-in
  // is wrong in the other direction: the schedule creator WRITES a transcript
  // itself (schedule-ipc.js create-schedule-session) and then resumes into it.
  // That seed holds one assistant message and no user message, so readSessionFile
  // rejects it (`!st.summary` → null, harnesses/claude.js) and it is never
  // cached — on every invocation, permanently. Without hasTranscript the launch
  // therefore fell through to --session-id against a file that already exists,
  // which the CLI refuses outright: "Session ID <id> is already in use."
  // (verified against claude 2.x on this machine). A caller that knows it laid
  // the transcript down says so, and --resume is used instead.
  //
  // It is wrong as well while the first scan after an update runs, which takes
  // minutes: the cache is empty then. So the disk is asked before a new start.
  let startFresh = isNew;
  if (!isNew && !isPlainTerminal && !sessionOptions?.hasTranscript && !getCachedSession(sessionId)
      && !sessionRelaunch.hasTranscript(sessionId, PROJECTS_DIR)) {
    log.info(`[open-terminal] ${sessionId} has no transcript; starting a new session instead of resuming`);
    startFresh = true;
  }

  // Resolve shell profile from effective settings
  const effectiveProfileId = effectiveShellProfileId(projectPath);
  // WSL profiles only work for plain terminals — Claude CLI sessions need the
  // Windows shell because session data lives on the Windows filesystem.
  const requestedProfile = resolveShell(effectiveProfileId);
  const shellProfile = (isWslShell(requestedProfile.path) && !isShell)
    ? resolveShell('auto')
    : requestedProfile;
  const shell = shellProfile.path;
  const shellExtraArgs = [...(shellProfile.args || [])];
  const isWsl = isWslShell(shell);
  // For WSL, convert Windows path to /mnt/ path and pass via --cd;
  // the spawn cwd must remain a valid Windows path for wsl.exe itself.
  if (isWsl) {
    const wslCwd = windowsToWslPath(projectPath);
    shellExtraArgs.unshift('--cd', wslCwd);
  }
  log.info(`[shell] profile=${shellProfile.id} shell=${shell} args=${JSON.stringify(shellExtraArgs)}`);

  let knownJsonlFiles = new Set();
  let sessionSlug = null;
  let projectFolder = null;

  if (!isPlainTerminal) {
    // Snapshot existing .jsonl files before spawning (for new session + fork/plan detection)
    projectFolder = encodeProjectPath(projectPath);
    const claudeProjectDir = path.join(PROJECTS_DIR, projectFolder);
    if (fs.existsSync(claudeProjectDir)) {
      try {
        knownJsonlFiles = new Set(
          fs.readdirSync(claudeProjectDir).filter(f => f.endsWith('.jsonl'))
        );
      } catch {}
    }
    if (isNew && sessionOptions?.worktree) {
      for (const f of worktreeTranscripts(PROJECTS_DIR, projectFolder)) knownJsonlFiles.add(f);
      sessionRelaunch.noteWorktrees(sessionId, projectPath);
    }

    // The slug the session's transcript carries (for plan-accept detection), as indexed: opening
    // the transcript here would hold up every terminal, and the largest reach tens of MB.
    if (!startFresh) sessionSlug = getCachedSession(sessionId)?.slug || null;
  }

  let ptyProcess;
  let startupLine = null;
  let mcpServer = null;
  let hostToken = null;
  let startedBy = null; // for console-limit.js
  // With the setting off this waits for nothing and names nothing new.
  const terminals = keptSessions.isOn() ? await keptSessions.starter() : pty;
  const startSize = startSizes.sizeFor({ asked: askedSize, windowId, sessionId });
  try {
    if (isShell) {
      // Plain terminal: interactive login shell, no claude command
      // Inject a shell function to override `claude` with a helpful message
      const claudeShim = 'claude() { printf "\\033[33mTo start a Claude session, use the + button in the sidebar.\\033[0m\\n"; return 1; }; export -f claude 2>/dev/null;';
      const tplan = planTerminal({ platform: LAUNCH_HOST.platform, profile: { path: shell, args: shellExtraArgs } });
      startedBy = { file: tplan.file, reason: 'terminal' };
      ptyProcess = terminals.spawn(tplan.file, tplan.args, {
        name: 'xterm-256color',
        cols: startSize.cols,
        rows: startSize.rows,
        cwd: isWsl ? os.homedir() : projectPath,
        env: {
          ...cleanPtyEnv,
          ...TERMINAL_IDENTITY_ENV,
          CLAUDECODE: '1',
          // ZDOTDIR trick won't work reliably; instead inject via ENV (sh/bash) or precmd
          ENV: claudeShim,
          BASH_ENV: claudeShim,
        },
      });
      startupLine = tplan.typeShim ? claudeShim + ' clear\n' : null;
    } else {
      // Argv is built by the harness and quoted here, so a value can never be
      // spliced into the command line as shell syntax.
      //
      // BOTH flags are passed, because they answer different questions and this
      // fork can disagree about them. Upstream has a single `isNew` and hands it
      // `startFresh`; doing that here would silently re-enable --worktree on a
      // recovery start (see startFresh above), and a second --worktree for a
      // session that already made one breaks the launch.
      //   startFresh — begin a NEW CONVERSATION: --session-id over --resume.
      //   isNew      — created by THIS launch: the only gate on --worktree.
      const claudeArgs = cloud ? cloud.args : attachedTo ? claudeHarness.buildAttachArgs(attachedTo) : claudeHarness.buildLaunchArgs({
        sessionId, isNew, startFresh, options: sessionOptions,
      });

      const flags = [];
      let preLaunchCmd = '';

      // preLaunchCmd is raw shell by design (e.g. "aws-vault exec profile --") — block newlines only
      if (sessionOptions?.preLaunchCmd) {
        const pre = String(sessionOptions.preLaunchCmd);
        if (/[\r\n]/.test(pre)) {
          return { ok: false, error: 'The pre-launch command must be on one line.' };
        }
        preLaunchCmd = pre;
      }

      // Start MCP server for this session so Claude CLI sends diffs/file opens to Switchboard
      // (skip if user disabled IDE emulation in global settings)
      if (sessionOptions?.mcpEmulation !== false && !attachedTo && !cloud) {
        try {
          // panelPaths.watchWindow for the same reason as the reattach path
          // above: the bridge's own pushes are what make an MCP diff savable.
          mcpServer = await startMcpServer(sessionId, [projectPath], panelPaths.watchWindow(win), log);
          flags.push('--ide');
        } catch (err) {
          log.error(`[mcp] Failed to start MCP server for ${sessionId}: ${err.message}`);
        }
      }

      const ptyEnv = {
        ...cleanPtyEnv,
        ...TERMINAL_IDENTITY_ENV,
        // Empty unless this is a project session with extra directories;
        // then it is what makes each added directory's CLAUDE.md load.
        ...projectEnv,
      };
      if (mcpServer) {
        ptyEnv.CLAUDE_CODE_SSE_PORT = String(mcpServer.port);
      }
      hostToken = require('crypto').randomUUID();
      ptyEnv.SWITCHBOARD_TERMINAL_ID = hostToken;

      const planning = Date.now();
      const plan = planLaunch({ ...LAUNCH_HOST, binary: claudeHarness.binary, args: claudeArgs, flags, preLaunchCmd, profile: shellProfile, env: ptyEnv, target: 'pty', texts: [sessionOptions?.initialPrompt, sessionOptions?.appendSystemPrompt, cloud?.cloud.start], cwd: projectPath });
      const planMs = Date.now() - planning;
      if (plan.how === 'none') {
        if (mcpServer) shutdownMcpServer(sessionId);
        return { ok: false, error: plan.error };
      }

      startedBy = { file: plan.file, reason: plan.reason };

      ptyProcess = terminals.spawn(plan.file, plan.args, {
        name: 'xterm-256color',
        cols: startSize.cols,
        rows: startSize.rows,
        cwd: isWsl ? os.homedir() : projectPath,
        env: plan.env || ptyEnv,
      });
      log.info(`[terminal-tag] session=${sessionId} tag=${hostToken.slice(0, 8)}`);
      log.info(launchLogLine({ kind: 'session', id: sessionId, plan }, LAUNCH_HOST.fs));
      if (planMs >= 100) log.info(`[launch] id=${sessionId} planned in ${planMs} ms`);
      // Claude Code itself, before its own file names it (cliStatus). With a shell in between only that one does.
      if (plan.how === 'direct') keptSessions.onStarted(ptyProcess, (started) => { if (started) keysFirst.program(ptyProcess.pid); });

    }
  } catch (err) {
    // No terminal, so no exit that would end it: each try would leave a server
    // that listens, and its lock file.
    if (mcpServer) shutdownMcpServer(sessionId);
    return { ok: false, error: folderAccess.whatIsWrong(projectPath, { failed: true }) || `The terminal could not be started: ${err.message}` };
  }

  // The window can have closed while the MCP server started. The session then
  // runs on without one, like those the window showed, for any window to open.
  const isShown = !!registry.windowById(windowId);
  const session = terminalRecord(ptyProcess, {
    rendererAttached: isShown,
    projectPath, projectFolder, knownJsonlFiles, sessionSlug,
    isPlainTerminal, attachedTo, cloud: cloud?.cloud || null,
    terminalKind: sessionPaste.describeTerminal({ isPlainTerminal: isShell, shell, args: shellExtraArgs, preLaunchCmd: sessionOptions?.preLaunchCmd }),
    worktreeLaunch: !!(isNew && sessionOptions?.worktree), // its transcript goes into another folder: worktree-folder.js
    mcpServer, _openedAt: Date.now(),
    hostToken, startedBy,
    startedWith: cloud ? {} : { model: sessionOptions?.model, effort: sessionOptions?.effort }, // session-model.js. A cloud session gets no options.
  });
  // A terminal starts under this id: from now on the id means this terminal.
  // A terminal that once had the id and has moved on (a fork, a plan-accept,
  // a /clear) forgets it here, so a late Stop under the id cannot reach it.
  sessionTransitions.forgetPriorId(sessionId);
  activeSessions.set(sessionId, session);
  endedUnheard.runs(sessionId);
  session.askedSize = `${startSize.cols}x${startSize.rows}`;
  noteSize(session, startSize.cols, startSize.rows);
  sessionHandover.starts(session);
  if (cloud) cloudSessions.began(session, sessionId);
  sessionSignals.noteSpawn(sessionId);
  if (!isPlainTerminal) cliStatus.watch();
  // For zsh, ENV/BASH_ENV don't apply — write the function after shell starts.
  // Through the guard like every other write, and so below the record: nothing
  // is typed into a terminal that is stopping or has ended.
  if (startupLine) {
    setTimeout(() => { ptyGuard.write(session, startupLine); }, 300);
  }

  // It goes on from another one, or is a fork: in the list the first is one row with it.
  if (startFresh && !isPlainTerminal) {
    try { sessionLinks.started(sessionId, sessionOptions); } catch (err) { log.error('[links] not written', err); }
    if (sessionOptions?.goesOnFrom && !sessionOptions.forkFrom) planUse.handedOn(sessionOptions.goesOnFrom);
  }

  // A session launched from a project is filed there. `session.projectId` is
  // not decoration: projects.js reads it off activeSessions to decide which
  // running session gets credit for a plan item someone just ticked
  // (projects.js runningProjectSession).
  if (startFresh && !isPlainTerminal && sessionOptions?.projectId) {
    try {
      const assignment = projects.recordLaunchAssignment(sessionId, sessionOptions);
      if (assignment) {
        session.projectId = assignment.projectId;
        session.trackId = assignment.trackId;
        // Started from a phase or a todo on the project page.
        const item = sessionOptions.planItem;
        if (item?.itemText) projects.recordPlanLink(assignment.projectId, item.file, item.itemText, sessionId, 'started');
      }
    } catch (err) {
      log.error('[projects] could not record launch assignment', err);
    }
  }
  // Started by a schedule: the session remembers which, the schedule
  // remembers the run. Folder schedules have no project, so this is separate
  // from the assignment above -- and it is required for CORRECTNESS, not
  // just for display: `lastRunAt` is the durable half of the double-fire
  // guard (projects.js dueSchedules), and the in-memory half does not
  // survive a restart. Without this write, a restart inside the catch-up
  // window replays a run that already happened.
  // It waits for the program (pty-spawn.js): a run that never started is not one,
  // and the next start of the app catches it up.
  if (startFresh && !isPlainTerminal && sessionOptions?.scheduleId) {
    keptSessions.onStarted(ptyProcess, (started, reason) => {
      if (!started) {
        scheduleRuns.notStarted(sessionOptions.scheduleRunId, reason);
        // The window that shows it says so (schedules.js launchScheduledSession). This is for when there is none.
        if (!session.rendererAttached && !session.stopRequested && !sessionRestore.isFrozen()) mainFaults.report('schedule', 'A scheduled task was not started. Its terminal shows why.', { sessionId });
        return;
      }
      try { projects.recordScheduleRun(sessionOptions.scheduleId, sessionId); } catch (err) {
        log.error('[schedule] could not record the run', err);
      }
      scheduleRuns.started({ runId: sessionOptions.scheduleRunId, scheduleId: sessionOptions.scheduleId, sessionId, session });
    });
  }
  // A resumed project session is a project session too, for the plan watcher. So is a
  // terminal that comes back after a restart: the lists have its project from here.
  if (!session.projectId) {
    const meta = getMeta(session.realSessionId || sessionId);
    if (meta?.projectId) { session.projectId = meta.projectId; session.trackId = meta.trackId || null; }
  }
  // Opening an archived session takes it out of the archive, once its program is there.
  if (!isPlainTerminal && getMeta(sessionId)?.archived) {
    keptSessions.onStarted(ptyProcess, (started) => {
      if (!started || session.stopRequested) return;
      try {
        setArchived(sessionId, 0);
        notifyRendererProjectsChanged();
      } catch (err) {
        log.error('[archive] an opened session could not be taken out of the archive', err);
      }
    });
  }

  // The window that spawned it owns it. Without this a brand-new session has no
  // owner, and since every push goes through sendToOwner that means its PTY
  // output is delivered nowhere — the terminal opens and stays blank.
  if (isShown) registry.setOwner(sessionId, windowId);
  const undoOpened = sessionRestore.noteOpened(sessionId);
  keptSessions.onStarted(ptyProcess, (started, reason) => {
    if (started || session.stopRequested) return;
    undoOpened();
    // This call has answered ok by then, so the exit report carries it (public/open-failure.js).
    session.startError = (folderAccess.mayLook(projectPath) && folderAccess.whatIsWrong(projectPath, { failed: true })) || `The terminal could not be started: ${reason}`;
  });
  registry.broadcast('session-owner-changed', { sessionId, windowId: isShown ? windowId : null });

  listenTo(sessionId, session, ptyProcess, { undoOpened });
  keptSessions.saveNote(session);

  // Windows can take seconds to create the program; until then the pid is 0
  // (pty-spawn.js). The terminal's first drawing clears the word, so it does not
  // go into the buffer a reattach replays.
  setTimeout(() => {
    if (session.exited || ptyProcess.pid !== 0) return;
    const id = session.realSessionId || sessionId;
    registry.sendToOwner(id, 'terminal-data', id, '\x1b[2mStarting...\x1b[0m');
  }, 400);

  if (sessionOptions?.forkFrom) {
    log.info(`[fork-spawn] session=${sessionId} forkFrom=${sessionOptions.forkFrom} folder=${projectFolder} knownFiles=${knownJsonlFiles.size}`);
  }

  return { ok: true, reattached: false, size: startSize, mcpActive: !!mcpServer, ...(noWorktree && { noWorktree }) };
}

// ── Multi-window + session tear-off ──────────────────────────────────

// Who am I? The renderer needs its own window id to know whether a session is
// "mine", and to be the source of a drag.
ipcMain.handle('get-window-info', (event) => {
  const win = registry.windowOf(event);
  return {
    windowId: win ? win.id : null,
    windowCount: registry.windowCount(),
    windows: registry.describeWindows(),
  };
});

ipcMain.handle('list-windows', () => registry.describeWindows());

// A message for the prompt of a session that another window shows: only that one types into it (public/take-back.js).
require('./message-pass').createMessagePass({ ipcMain, registry, liveId: (id) => resolveLiveSession(id).id });

// Go to a session another window is showing, without moving it (quick-switcher.js).
ipcMain.handle('focus-session', (_event, sessionId) => ({ ok: registry.focusSession(resolveLiveSession(sessionId).id) }));

ipcMain.handle('new-window', () => {
  const win = createWindow();
  return { ok: true, windowId: win.id };
});

ipcMain.handle('toggle-full-screen', (event) => toggleFullScreen(BrowserWindow.fromWebContents(event.sender)));

function toggleFullScreen(win) {
  win?.setFullScreen(!win.isFullScreen());
}

// ── The sessions of the last run (session-restore.js) ────────────────

/** createWindow options for a saved place. One that is on no display any more gets the usual place. */
function savedPlace(bounds) {
  return bounds && isOnSomeDisplay(bounds.x, bounds.y) ? { bounds: windowPlace.savedOn(bounds, workAreas()) } : {};
}

/** Makes the other windows of the last run. Every window then fetches its own sessions (restore-take). */
function reopenLastRun(firstWindowId) {
  for (const { windowIndex, bounds, isBehind } of sessionRestore.accept(firstWindowId)) {
    sessionRestore.assign(windowIndex, createWindow({ ...savedPlace(bounds), isBehind }).id);
  }
}

/**
 * The windows of the sessions that went on without the app (kept-return.js). They are
 * made without a question and whatever the setting says, for nothing is started.
 */
function showKept({ windows }, firstWindowId) {
  if (!windows.some((w) => w.kept.length)) return;
  const front = frontOf(windows, (w) => w.kept.length);
  windows.forEach(({ kept, bounds }, index) => {
    if (index && !kept.length) return;
    const { id } = index ? createWindow({ ...savedPlace(bounds), isBehind: index !== front }) : { id: firstWindowId };
    sessionRestore.assign(index, id);
    keptReturn.show(id, kept);
  });
}

// The window that was closed last, with its sessions that still run and that no window shows.
ipcMain.handle('reopen-closed-window', () => {
  const ok = windowReturn.reopen((bounds) => createWindow(savedPlace(bounds)));
  registry.broadcast('closed-window', windowReturn.last(), false);
  return { ok };
});

ipcMain.handle('closed-window-sessions', () => windowReturn.last());

ipcMain.handle('restore-status', (event) => sessionRestore.status(registry.windowIdOf(event)));

// Only the window that is asked can answer: status() is null for every other sender.
ipcMain.handle('restore-accept', (event) => {
  const windowId = registry.windowIdOf(event);
  if (!sessionRestore.status(windowId)) return;
  reopenLastRun(windowId);
  // One that is open already, for sessions that never stopped, has some to reopen too.
  registry.broadcast('windows-changed', registry.describeWindows());
});

ipcMain.handle('restore-dismiss', (event) => {
  if (sessionRestore.status(registry.windowIdOf(event))) sessionRestore.dismiss();
});

ipcMain.handle('restore-forget', (event) => {
  const windowId = registry.windowIdOf(event);
  if (windowId != null) sessionRestore.forget(windowId);
});

ipcMain.handle('restore-take', (event) => sessionRestore.take(registry.windowIdOf(event)));

// What a page that replaces a crashed one attaches to: the sessions this window
// still shows. The page after a reload gets them too, and that of a closed window
// that was opened again (window-return.js), and at a start those that went on without
// the app, with what has ended meanwhile (kept-return.js). Null for every other page.
ipcMain.handle('restore-after-crash', (event) => {
  const windowId = registry.windowIdOf(event);
  const reopened = windowReturn.take(windowId);
  const kept = keptReturn.take(windowId);
  if (kept) endedUnheard.windowGone(windowId); // it names those itself
  if (!crashedWindows.delete(windowId) && !reopened && !kept && !endedUnheard.has(windowId)) return null;
  const sessions = [...registry.sessionsOwnedBy(windowId), ...(reopened?.sessions || [])].flatMap((sessionId) => {
    const session = activeSessions.get(sessionId);
    if (!session || session.exited) return [];
    return [{ sessionId, projectPath: session.projectPath, type: session.isPlainTerminal ? 'terminal' : undefined, running: true,
      ...(kept && { cols: session.pty.cols, rows: session.pty.rows }) }]; // its text has lines of that width
  });
  return { sessions, activeSessionId: reopened ? reopened.activeSessionId : keptReturn.idNow(sessionRestore.activeIn(windowId)), ...(kept?.ended.length && { ended: kept.ended }), ...(crashUntold.delete(windowId) && { crashed: true }) };
});

// Those of its window that ended while no page was there to hear it. Asked when the others are back; the page answers with end-heard.
ipcMain.handle('ended-unheard', (event) => {
  const ended = endedUnheard.list(registry.windowIdOf(event));
  whileAway.told(ended.map(({ sessionId }) => sessionId));
  return ended;
});
ipcMain.on('end-heard', (event, sessionId) => endedUnheard.heard(registry.windowIdOf(event), sessionId));

ipcMain.on('restore-note-active', (event, sessionId) => {
  const windowId = registry.windowIdOf(event);
  if (windowId != null) sessionRestore.noteActive(windowId, sessionId || null);
  sessionOutput.flushAll(); // it is looked at now
});

// Metadata a destination window needs to build a view for a session it may
// never have had in its own sidebar.
ipcMain.handle('get-session-meta', (_event, sessionId) => {
  // Follow a re-key rather than reporting null: a caller holding an id from
  // before a fork or plan-accept is asking about a session that is alive under
  // a new id, and answering "no such session" makes it paint a corpse for a
  // process that is still running. `sessionId` in the reply is the id the
  // session lives under NOW, which may differ from the one asked about.
  const { id: liveId, session } = resolveLiveSession(sessionId);
  if (!session) return null;
  return {
    sessionId: liveId,
    rekeyedFrom: liveId === sessionId ? undefined : sessionId,
    projectPath: session.projectPath,
    isPlainTerminal: !!session.isPlainTerminal,
    exited: !!session.exited,
    // liveId, not sessionId: rekeyOwner moves ownership to the new id and
    // deletes the old one (window-registry.js), so asking under the stale id
    // reports null for a session that is owned. Every other field in this
    // reply already describes the live session; this one used to disagree.
    ownerWindowId: registry.ownerId(liveId),
    mcpActive: !!session.mcpServer,
  };
});

// A page is about to take the snapshot for a move (public/session-snapshot.js).
ipcMain.handle('hold-output', (_event, sessionId) => {
  const { session } = resolveLiveSession(sessionId);
  if (session) { sessionOutput.flush(session); sessionHandover.hold(session); }
});

// Terminals of a page get another size in a moment: what was printed for the old one has to be there first.
ipcMain.on('sizes-soon', () => sessionOutput.hurry());

// All of it is in the terminal of the page (endHistory in public/terminal-manager.js).
ipcMain.on('history-in', (event, sessionId, round) => {
  const { id, session } = resolveLiveSession(sessionId);
  if (!session || !registry.isOwner(id, registry.windowIdOf(event))) return;
  sessionHandover.isIn(session, round);
  sessionAnswer.output(session); // until now nobody could read what it asks
});

// A page goes, by a reload or with its window, and hands over its terminals (public/leave-text.js).
// None at a quit: the programs end.
ipcMain.on('text-wanted', (event) => {
  event.returnValue = sessionRestore.isFrozen() ? []
    : registry.sessionsOwnedBy(registry.windowIdOf(event)).filter((id) => activeSessions.has(id) && sessionHandover.isShown(activeSessions.get(id)));
});
ipcMain.on('leave-text', (event, sessionId, snapshot) => {
  const { id, session } = resolveLiveSession(sessionId);
  if (session && registry.isOwner(id, registry.windowIdOf(event))) sessionHandover.leave(session, snapshot);
});
// What is new in the terminal of a page, for when that crashes (public/crash-copy.js).
ipcMain.on('copy-terminal', (event, sessionId, message) => {
  const { id, session } = resolveLiveSession(sessionId);
  if (session && registry.isOwner(id, registry.windowIdOf(event)) && !sessionHandover.copied(session, message)) event.sender.send('copy-again', sessionId);
});
ipcMain.on('text-left', (event) => { event.returnValue = true; }); // all the page sent before this is here

// Move without dragging: the context-menu / keyboard path. targetWindowId null
// means "tear off into a new window".
// `snapshot` is the page's text of the terminal (public/session-snapshot.js), or
// null when it does not show the session; `point` is where a drag was dropped.
ipcMain.handle('move-session', (event, { sessionId, targetWindowId, snapshot, point }) => {
  const sourceWindowId = registry.windowIdOf(event);
  if (sourceWindowId == null) return { ok: false, error: 'no window' };
  return sessionMove.moveSession({
    // It can have got a new id while the snapshot was taken.
    sessionId: resolveLiveSession(sessionId).id,
    targetWindowId: targetWindowId == null ? null : targetWindowId,
    snapshot,
    sourceWindowId,
    point,
  });
});

// The drag gesture. HTML5 drag-and-drop cannot cross BrowserWindows, so the
// renderer only reports pointer down/up and the main process owns the rest:
// cursor tracking, the floating ghost, and hit-testing which window is under it.
ipcMain.handle('session-drag-start', (event, { sessionId, label, subtitle }) => {
  const sourceWindowId = registry.windowIdOf(event);
  if (sourceWindowId == null) return { ok: false, error: 'no window' };
  if (!activeSessions.has(sessionId)) return { ok: false, error: 'session is not running' };
  return sessionMove.dragStart({ sessionId, sourceWindowId, label, subtitle });
});

ipcMain.handle('session-drag-end', () => sessionMove.dragEnd());

ipcMain.handle('session-drag-cancel', () => sessionMove.dragCancel());

// --- IPC: terminal-input (fire-and-forget) ---
const inputArrived = new Set(); // the windows whose last input went into a program
ipcMain.handle('input-arrived', (event) => inputArrived.has(registry.windowIdOf(event)));
ipcMain.on('terminal-input', (event, sessionId, data) => {
  inputArrived.delete(registry.windowIdOf(event));
  // The same three steps as terminal-resize, in the same order.
  // (1) Find the live session.
  // It follows the newest earlier id for 5 s, so a key pressed while a re-key lands is not lost; the owner is asked under the live id, as the re-key took the owner away from the old one.
  const found = sessionTransitions.resolveInputSession(sessionId, Date.now());
  if (!found || found.session.exited) return;
  const { id: liveId, session } = found;
  // (2) Only the owning window may drive the PTY. A window that has just handed a
  // session over can still have in-flight keystrokes; accepting them would type
  // into a session the user is now looking at somewhere else.
  const windowId = registry.windowIdOf(event);
  if (registry.ownerId(liveId) != null && !registry.isOwner(liveId, windowId)) return;
  if (typeAsUser(liveId, session, data, windowId) !== false) inputArrived.add(windowId);
});

/** What the user typed goes to its program, and to all that wait for what the user does. False when it did not get there. */
function typeAsUser(liveId, session, data, windowId) {
  if (nextMessages.typed(liveId, data, windowId) === false) return false; // of a message the user has just stopped
  sessionSignals.noteInput(session, liveId, data);
  session._typedAt = Date.now(); // session-answer.js
  if (!TERMINAL_REPLY.test(data)) session._keyAt = session._typedAt; // stop-rest.js
  scheduleRuns.typed(session, data);
  // (3) The gate: nothing is typed into a terminal that is stopping, closed or ended.
  const isWritten = ptyGuard.write(session, data);
  messageAll.typed(session, data);
  return isWritten;
}

// --- IPC: terminal-resize (fire-and-forget) ---
ipcMain.on('terminal-resize', (event, sessionId, cols, rows) => {
  // The same three steps as terminal-input, in the same order.
  // (1) Find the live session.
  // It follows the newest earlier id for 5 s, so a size sent while a re-key lands is not lost; the owner is asked under the live id, as the re-key took the owner away from the old one.
  const found = sessionTransitions.resolveInputSession(sessionId, Date.now());
  if (!found || found.session.exited) return;
  const { id: liveId, session } = found;
  // (2) A PTY has exactly one size. Letting a non-owner resize it is how two
  // windows corrupt each other's rendering, so non-owners are ignored outright.
  const windowId = registry.windowIdOf(event);
  if (registry.ownerId(liveId) != null && !registry.isOwner(liveId, windowId)) return;
  // (3) The gate. One rule stays in this file on purpose: a plain terminal's
  // 200 ms buffer hold. It is set before the resize and cleared 200 ms later
  // whatever the guard answers, so prompt redraws do not pile up in the
  // reattach replay (resize-redraw.js: anything else is kept).
  startSizes.note(windowId, liveId, cols, rows);
  const asked = `${cols}x${rows}`;
  // It has that one, mostly from its start. Told again, the console of Windows draws its whole screen once more.
  if (asked === session.askedSize && !session.firstResize) return;
  // Its page does not have a size of this kind from itself, and has to know that the console draws for it.
  const alsoFor = (width) => { if (ptyGuard.resize(session, width, rows)) registry.sendToOwner(liveId, 'console-size', liveId, width, rows); };
  const isAgain = asked === session.askedSize;
  if (session.isPlainTerminal) session._suppressBuffer = true;
  session.askedSize = asked;
  if (isAgain) alsoFor(cols);
  else if (ptyGuard.resize(session, cols, rows)) noteSize(session, cols, rows);
  if (session.isPlainTerminal) {
    setTimeout(() => { session._suppressBuffer = false; }, 200);
  }

  // First resize: nudge to force TUI redraw on reattach (skip for plain terminals — causes duplicate prompts)
  if (session.firstResize && !session.isPlainTerminal) {
    session.firstResize = false;
    // Not over a size that came meanwhile: that one makes it draw as well, and has to stay.
    const nudge = (width) => { if (session.askedSize === asked) alsoFor(width); };
    setTimeout(() => {
      nudge(cols + 1);
      setTimeout(() => nudge(cols), 50);
    }, 50);
  }
});

// --- IPC: close-terminal ---
ipcMain.on('close-terminal', (event, sessionId) => {
  const windowId = registry.windowIdOf(event);
  // Owner-guarded: during a tear-off the source window tears its view down
  // while the destination already owns the session. An unguarded detach here
  // would mark the session detached out from under the window displaying it.
  const wasOwner = registry.clearOwner(sessionId, windowId);
  const session = activeSessions.get(sessionId);
  if (session) {
    if (wasOwner) session.rendererAttached = false;
    if (session.exited) {
      activeSessions.delete(sessionId);
    }
  }
  if (wasOwner) registry.broadcast('session-owner-changed', { sessionId, windowId: null });
});

// Session transitions → session-transitions.js
const sessionTransitions = require('./session-transitions');
// The folder the ctx-handoff hook writes its notes to, worked out at each call.
// The same expression stands first in the read-ctx-state handler, which is not
// edited here: another test file cuts that handler as it is.
function claudeCtxDir() {
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'claude-ctx');
}
sessionTransitions.init({
  PROJECTS_DIR, activeSessions, log, rekeyMcpServer,
  // A fork re-keys the session; ownership and the MCP window must follow it.
  sendToOwner: registry.sendToOwner,
  rekeyOwner: registry.rekeyOwner,
  // ...and so must everything that names the session by id. A fork, a
  // plan-accept, a followed /clear or /resume is the ONLY way a session's id changes
  // in this fork, all through rekey() in session-transitions.js (Claude is
  // launched with --session-id, so there is no temp id to resolve), which
  // makes this the one place all three have to be applied:
  //   copySessionAssignment  the new id belongs to the same project/track
  //   rekeyPlanLinks         a plan item says which session is working it
  //   rekeyScheduleSession   schedule.lastSessionId is what the ticker asks
  //                          isSessionBusy about -- left on the dead id, a
  //                          still-working scheduled run stops blocking the
  //                          next occurrence and the schedule doubles up.
  copySessionAssignment,
  rekeyPlanLinks,
  rekeyScheduleSession: dbModule.rekeyScheduleSession,
  // For the /clear re-key:
  //   copyStar          on a /clear the pin is copied to the new id
  //   readClearOrigin   the hook's note <id>.origin.json, which says which
  //                     terminal cleared; null when the id is not a session
  //                     id (then no file is touched), or the note is not
  //                     there or does not parse
  //   broadcast,        after a re-key every window is told the new owner,
  //   ownerId           the one ownerId gives under the new id
  copyStar: dbModule.copyStar,
  copyKeepCopy: (oldId, newId) => { dbModule.copyKeepCopy(oldId, newId); sessionKeep.choiceChanged(newId); }, // after the pin
  copyLabels: dbModule.copyLabels,
  copyStartOptions: dbModule.copyStartOptions,
  // For a followed /resume: the project and track the other conversation is filed under, and
  // like one that is opened by a click it is taken out of the archive, or it would run without a row.
  getMeta: dbModule.getMeta,
  resumed: (oldId, newId) => {
    endedUnheard.runs(newId);
    messageAll.left(activeSessions.get(newId), oldId);
    if (!getMeta(newId)?.archived) return;
    setArchived(newId, 0);
    notifyRendererProjectsChanged('sessions');
  },
  rekeyAside: (oldId, newId) => sessionAside.rekey(oldId, newId),
  // After a /resume it stays with the session that was left, whose work it is, and pauses there.
  rekeyNext: (oldId, newId) => nextMessages.rekey(oldId, newId),
  linkParts: (oldId, newId, kind) => sessionLinks.moved(oldId, newId, kind),
  rekeySets: (oldId, newId) => startSets.rekey(oldId, newId),
  rekeyRemoved: (oldId, newId) => projects.sessionGoesOn(oldId, newId), // for Undo of a track or a project
  // A question that is open while the id changes stays marked, under the new id.
  // So does the session a window shows: its page may be down, and never say so.
  waitingRekeyed: (session) => {
    sessionRestore.noteRekeyed(session.priorIds.at(-1), session.realSessionId);
    // Every window has the signals by id, and only the one that shows the session hears of the new one otherwise.
    sessionSignals.changed(session.priorIds.at(-1));
    sessionSignals.changed(session.realSessionId);
    messageAll.rekeyed(session);
    keptSessions.saveNote(session);
  },
  readClearOrigin: (id) => (typeof id === 'string' && CTX_ID_RE.test(id)
    ? readCtxJson(path.join(claudeCtxDir(), id + '.origin.json')).value
    : null),
  broadcast: registry.broadcast,
  ownerId: registry.ownerId,
  isOpening: (id) => oneLaunchPerSession.isRunning(id),
  // The hook's opt-out marker follows the session: <new id>.off is made when
  // <old id>.off exists. Nothing is deleted; one already there is kept.
  copyHandoffOff: (oldId, newId) => {
    if (typeof oldId !== 'string' || typeof newId !== 'string' || !CTX_ID_RE.test(oldId) || !CTX_ID_RE.test(newId)) return;
    if (!fs.existsSync(path.join(claudeCtxDir(), oldId + '.off'))) return;
    fs.writeFileSync(path.join(claudeCtxDir(), newId + '.off'), '', { flag: 'a' });
    log.info(`[handoff-off] follows ${oldId} → ${newId}`);
  },
});
log.info(`[clear-detect] notes dir=${claudeCtxDir()}`);
const { detectSessionTransitions } = sessionTransitions;

// The sessions that went on while the app was closed.
keptReturn = require('./kept-return').createKeptReturn({
  kept: keptSessions, sessions: activeSessions, makeRecord: terminalRecord, listenTo,
  handover: sessionHandover, signals: sessionSignals, cliStatus, runs: scheduleRuns, registry, log,
  idOf: (session) => sessionTransitions.keyOf(session),
  projectsDir: PROJECTS_DIR, home: os.homedir(), maxBuffer: MAX_BUFFER_SIZE,
  isUnreached: (id) => sessionRestore.unreached().includes(id),
  takeBackIde: async (id, session, known) => { session.mcpServer = await takeBackMcpServer(id, [session.projectPath], log, known); },
  onRead({ finished }) {
    sessionAside.noteReturned(finished);
    planUse.cameBack(keptReturn.ids().map(keptReturn.idNow));
    for (const id of keptReturn.ids()) sessionRestore.noteOpened(id); // it was in the question when it came late
    keptNotice.changed();
    for (const folder of new Set([...activeSessions.values()].map((s) => s.projectFolder))) if (folder) detectSessionTransitions(folder);
    sessionWork.recheck();
    keptSessions.touchAll();
    if (registry.windowCount()) notifyRendererProjectsChanged();
  },
});

// --- fs.watch on projects directory ---
const { watchProjects } = require('./projects-watcher');
let projectsWatcher = null;

function startProjectsWatcher() {
  projectsWatcher = watchProjects({
    dir: PROJECTS_DIR,
    log,
    report: (err) => mainFaults.report('internal', err),
    hasProjectPath: (folder) => !!getFolderMeta(folder)?.projectPath,
    noteTranscript: (filename) => {
      workflowScanner.noteChanged(filename);
      tokenUsage.noteChanged(filename);
      sessionFiles.noteTranscript(filename);
      sessionWork.noteTranscript(filename);
      sessionKeep.noteTranscript(filename);
      sessionTasks.noteTranscript(filename);
      agentsPage.noteTranscript(filename);
      sessionModel.noteTranscript(filename);
      cardTexts.noteTranscript(filename);
      compactPoints.noteTranscript(filename);
    },
    refresh: mainStall.named('watcher flush', (folder, sessionIds) => {
      searchStore.changed(folder, sessionIds);
      detectSessionTransitions(folder);
      const changed = refreshFolder(folder, sessionIds);
      sessionLinks.changed(sessionIds, getCachedSession);
      return changed;
    }),
    notify: (reason) => (reason === 'activity' ? sessionCache.notifyActivity() : notifyRendererProjectsChanged(reason)),
    reindexMemory: memoryIndex.refresh,
    recover: mainStall.named('watcher recovery', () => {
      workflowScanner.noteChanged(null);
      searchStore.check();
      tokenUsage.catchUp();
      sessionFiles.recheck();
      sessionWork.recheck();
      sessionTasks.recheck();
      agentsPage.recheck();
      for (const folder of new Set([...activeSessions.values()].map((s) => s.projectFolder))) {
        if (folder) detectSessionTransitions(folder);
      }
      void sessionCache.recheckInBackground(); // it tells the windows itself
      return false;
    }),
  });
}

// --- IPC: app version ---
ipcMain.handle('get-app-version', () => app.getVersion());

// --- What was chosen for a session at its start ---
require('./session-start-options').registerStartOptions({ ipcMain, db: dbModule, changed: () => notifyRendererProjectsChanged('sessions') });

// --- "Delete for good…" of an archived session ---
// It waits at the gate of open-terminal: nothing starts a session whose files are on their way to the bin.
const runsInTerminal = (id) => [...activeSessions].some(([key, session]) => !session.exited && (key === id || session.realSessionId === id));
require('./session-delete').registerSessionDelete({
  ipcMain, log, claudeDir: CLAUDE_DIR, projectsDir: PROJECTS_DIR, trash: (file) => shell.trashItem(file), oneAtATime: oneLaunchPerSession,
  isArchived: (id) => !!getMeta(id)?.archived, elsewhere: (id) => sessionElsewhere.check(id),
  runsHere: runsInTerminal,
  deleted: (id, folders) => {
    for (const folder of folders) { searchStore.changed(folder, [id]); refreshFolder(folder, [id]); }
    // Its copy (session-keep.js) would bring its row back. It is in the bin, so this is not the last one.
    sessionKeep.sessionDeleted(id).catch((err) => mainFaults.report('session', `The copy of the deleted session is still there: ${err.message}`, err));
    diskLow.forget();
    notifyRendererProjectsChanged('sessions');
  },
});

// --- Cloud sessions of Claude Code ---
const { planCloud, createCloudSessions, registerCloudSessions } = require('./cloud-sessions');
const cloudSessions = createCloudSessions({
  db: dbModule, openExternal: (address) => shell.openExternal(address), changed: () => registry.broadcast('cloud-sessions-changed'),
  terminalOf: (id) => [...activeSessions].find(([, session]) => session.cloud?.attach === id && !session.exited)?.[0] || null,
  hasTranscript: (id) => sessionRelaunch.hasTranscript(id, PROJECTS_DIR), follow: sessionTransitions.followTeleport,
});
registerCloudSessions({ ipcMain, cloudSessions });

// --- The page "Tidy up sessions" ---
require('./tidy-sessions').registerTidySessions({
  ipcMain, app, log, db: dbModule, claudeDir: CLAUDE_DIR, projectsDir: PROJECTS_DIR, runsHere: runsInTerminal,
  elsewhere: () => sessionElsewhere.snapshot(), archivedNow: (id, is) => (is ? sessionAside.archived(id) : sessionAside.unarchived(id)), changed: () => notifyRendererProjectsChanged('sessions'),
});

// --- Sets of sessions that start together (start-sets.js, start-sets-run.js) ---
startSets = require('./start-sets-run').registerStartSets({
  app, ipcMain, registry, log, getSetting, setSetting,
  links: dbModule.listSessionLinks,
  madeAt: (id) => {
    if (runsInTerminal(id)) return Date.now();
    return Date.parse(getCachedSession(id)?.created) || null;
  },
  infoOf: (id) => {
    const { projectId = null, trackId = null, startOptions = null } = getMeta(id) || {};
    return { name: titleOf(id), options: require('./public/start-options').read(startOptions), projectId, trackId };
  },
  liveSessions: () => [...activeSessions].map(([id, session]) => ({ ...session, id, ownerWindowId: registry.ownerId(id) })),
  // Not one whose terminal has gone on with another conversation by a /resume: that has ended.
  findLive: (id) => { const { id: liveId, session } = resolveLiveSession(id); return session && !session.exited && (liveId === id || !session.leftByResume?.includes(id)) ? { id: liveId } : null; },
  activeIn: sessionRestore.activeIn,
  makeWindow: (bounds) => createWindow(savedPlace(bounds)),
  boundsOf: (win) => (win.isMinimized() ? win.getNormalBounds() : win.getBounds()),
  whatIsWrong: async (folder) => (await folderAccess.answers(folder) ? folderAccess.whatIsWrong(folder) : folderAccess.whyNot(folder)),
  hasConversation: sessionHasTranscript,
  ending: () => sessionRestore.isFrozen(),
  atLaunch: () => getSetting('global')?.startSetOnStartup,
});

// Which Switchboard this is, and whether the one on disk is another by now.
const appBuild = require('./app-build').createAppBuild({
  app, log, root: __dirname, getSetting, setSetting, updater: autoUpdater, windowOf: registry.windowById,
  loaded: () => Object.keys(require.cache),
  running: () => [...activeSessions.values()].filter((session) => !session.exited && !keptSessions.goesOn(session)).length,
});
ipcMain.handle('get-program-state', (event) => appBuild.state(registry.windowIdOf(event)));
ipcMain.handle('dismiss-program-notice', () => appBuild.later());
ipcMain.handle('restart-program', () => {
  quitQuestion.run('restart', () => {
    mainFaults.noteExitPath('restart-program');
    appBuild.restart();
  });
});

// --- IPC: auto-updater ---
ipcMain.handle('updater-check', () => {
  if (!autoUpdater) return { available: false, dev: true };
  return autoUpdater.checkForUpdates();
});
ipcMain.handle('updater-install', () => {
  if (!autoUpdater) return;
  // On Windows the installer starts before the quit, so the question comes first.
  quitQuestion.run('restart', () => {
    // A line in the fault file, so an exit that follows is known to be the updater's.
    mainFaults.noteExitPath('updater-install');
    autoUpdater.quitAndInstall();
  });
});

// --- Scheduled task ticker ---
//
// Main owns the clock. A renderer timer is throttled the moment its window is
// hidden or backgrounded, and a schedule has to fire at the minute it names.
// Each fire is one 'schedule-due' event and the RENDERER starts the session,
// because the terminal lives there.
const { MAX_TICK_CATCHUP_MINUTES } = require('./public/schedule-time');
const { waitForDriverLock } = require('./driver-lock');
const { createProcessSampler } = require('./process-sampler');
let scheduleTickerStop = null;

// "Still working" is the CLI being busy, not the PTY being open: an
// interactive session sits at its prompt until someone closes it, and a
// schedule must not be blocked forever by its own last run having a terminal
// left open. `_cliBusy` is maintained by the OSC 0 / OSC 9;4 handlers above.
// Agents that go on after its turn are its work too.
function isSessionBusy(sessionId) {
  const session = activeSessions.get(sessionId);
  return !!session && !session.exited && (!!session._cliBusy || sessionWork?.workOf(sessionId, session)?.agents > 0);
}

/**
 * The one window a due schedule is launched in.
 *
 * NOT registry.broadcast. 'schedule-due' is an instruction to start a session,
 * not state for every window to render: broadcast it and each window starts
 * its own copy — N windows, N Claude sessions, N times the money, for one
 * schedule. Upstream cannot make this mistake because it has a single
 * mainWindow; this fork has to choose, and choosing wrong is invisible until
 * someone opens a second window.
 *
 * Not sendToOwner either — the session does not exist yet, so nothing owns it.
 * Lowest window id rather than "whichever is focused" so a schedule's sessions
 * keep landing in the same window run after run instead of following the
 * user's attention around.
 *
 * A window that is still LOADING does not count. ipcRenderer.on is not
 * buffered: a 'schedule-due' sent before public/schedules.js has run is
 * simply gone, and the slot behind it has already been burned. On this
 * machine the renderer can take a while, so "a window exists" is not the
 * same question as "something can receive this".
 */
function scheduleHostWindow() {
  const windows = registry.allWindows().filter(w => {
    // A crashed renderer leaves the BrowserWindow alive with a dead
    // webContents; anything sent at it is dropped in silence. A window that
    // shows the crash message, or whose page is not back yet, starts nothing.
    try { return !crashedWindows.has(w.id) && !w.webContents.isDestroyed() && !w.webContents.isCrashed() && !w.webContents.isLoading(); } catch { return false; }
  });
  if (!windows.length) return null;
  return windows.reduce((lowest, w) => (w.id < lowest.id ? w : lowest));
}

function fireSchedules(ids, reason) {
  for (const id of ids) fireSchedule(id, reason).catch((err) => mainFaults.report('schedule', err)); // its slot is spent, and the others start
}

async function fireSchedule(id, reason) {
  // Nobody waits for this one, so the look at a share may take its time (a server that wakes up).
  const folder = projects.scheduleFolder(id);
  const there = await folderAccess.answers(folder, 60 * 1000);
  const win = scheduleHostWindow();
  if (!win) { log.warn(`[schedule] ${id} not started: no window`); return; }

  // The global stop has to keep reaching scheduled runs, and after this slice
  // it no longer does on its own. The old path spawned the run from main
  // through runScheduleCommand, which vetoes synchronously immediately before
  // the spawn; the new path hands the launch to the renderer, which comes back
  // through open-terminal like any user action and never passes that gate.
  // So the gate is here too. Like the old one this DROPS the run rather than
  // queueing it -- projects.dueSchedules has already burned the slot by the
  // time we are called, which is the same "vetoed means missed" the old
  // runCommand had.
  const catchUp = reason === 'catch-up';
  const gate = driverStore.isHalted();
  if (gate.halted) {
    scheduleRuns.notStarted(scheduleRuns.begin(id, { catchUp }).id, 'All scheduled tasks were stopped.');
    log.warn(`[schedule] VETOED ${id} - global stop in force: ${gate.reason}`);
    try { driverStore.appendEvent('SPAWN_VETOED', { name: `schedule:${id}`, reason: gate.reason }); } catch {}
    return;
  }

  if (!there) {
    const why = folderAccess.whyNot(folder);
    scheduleRuns.notStarted(scheduleRuns.begin(id, { catchUp }).id, why);
    mainFaults.report('schedule', `${dbModule.getSchedule(id)?.name || id}: ${why}`);
    return;
  }

  const launch = scheduleRuns.launch(id, { catchUp });
  if (launch.error) { mainFaults.report('schedule', `${launch.name || id}: ${launch.error}`); return; }
  log.info(`[schedule] ${reason}: ${launch.schedule.name}`);
  registry.sendTo(win.id, 'schedule-due', launch);
}

/** Unknown counts as yes: then the lock is asked for, as without the question. */
function schedulesAreOn() {
  try { return dbModule.listSchedules().some((schedule) => schedule.enabled); } catch { return true; }
}
let scheduleLock = null; // driver-lock.js
let waitForScheduleLock = () => {};

function startScheduleTicker() {
  if (scheduleTickerStop) return;
  let timer = null;
  let stopped = false;
  // When the due minutes were last looked at.
  let lookedAt = Date.now();
  let tickedAt = lookedAt;

  function armNextTick() {
    // Re-aimed at the next wall-clock minute after EVERY tick, rather than a
    // fixed-period setInterval started from one aligned point (which is what
    // upstream does). This machine is CPU-constrained and a tick can arrive
    // minutes late; a periodic timer that fires late stays late, and every
    // later run inherits the drift, so a 09:00 schedule creeps to 09:04 and
    // stays there until restart. Recomputing the delay from the clock puts
    // the next tick back on :00.
    //
    // This is NOT a second gate and NOT a shorter interval. Due-ness is still
    // decided in exactly one place, projects.dueSchedules, over
    // (its previous call, now] -- that window is what makes a late tick
    // survivable, and re-aiming only decides when we next ask.
    //
    // The minute after the one last LOOKED AT, not after the clock now: a timer
    // may fire a millisecond early, and when the look takes it over the full
    // minute, the minute that has just begun would wait for the next tick.
    const next = (Math.floor(tickedAt / 60000) + 1) * 60000;
    timer = setTimeout(tick, Math.min(60000, Math.max(1, next - Date.now())));
  }

  function tick() {
    tickedAt = Date.now();
    try {
      if (!schedulesAreOn()) { // The last one was turned off: another Switchboard may have the lock now.
        scheduleTickerStop();
        driverStore.releaseLock();
        waitForScheduleLock();
        return;
      }
      // No window means nothing can launch. Returning BEFORE dueSchedules is
      // the whole point of the check: that call burns each due slot whether
      // or not the fire lands, so asking it now would silently consume runs
      // nobody could start. Left unasked, the next tick's window still covers
      // those minutes, clamped by schedule-time's MAX_TICK_CATCHUP_MINUTES.
      if (!scheduleHostWindow() || !driverStore.holdsLock(custody.isPidAlive)) return;
      // EXACTLY TWO ARGUMENTS. The [lastTick, now] window is projects.js's own
      // state; a `since` passed from here would be a second clock, and the
      // slot one path burns would not be the slot the other reads.
      const now = new Date();
      const due = projects.dueSchedules(now, isSessionBusy);
      scheduleRuns.looked(now.getTime());
      fireSchedules(due, 'due');
      // The computer slept, or there was no window for a while: what is older
      // than the tick looks back was missed, as if the app had been closed.
      const missed = now.getTime() - lookedAt > MAX_TICK_CATCHUP_MINUTES * 60 * 1000;
      lookedAt = now.getTime();
      if (missed) {
        // In place of the one after the start, if that is still to come: a
        // session that is only starting is not recorded yet.
        clearTimeout(catchUp);
        fireSchedules(projects.missedSchedules(now, isSessionBusy).filter(id => !due.includes(id)), 'catch-up');
      }
    } catch (err) {
      log.error('[schedule] tick failed', err);
    } finally {
      // The chain re-arms even when the body threw. A setInterval survives a
      // throwing callback for free; a self-aiming chain does not, and a chain
      // that dies stops every schedule silently forever.
      if (!stopped) armNextTick();
    }
  }

  armNextTick();

  // Catch-up runs, for the schedules that asked for one, once the renderer
  // has loaded. "Missed while the app was closed" means missed since the last
  // recorded run. This shares projects.js's fire memo with the tick above --
  // missedSchedules burns the slot of everything it returns -- so the
  // catch-up and the first real tick cannot both fire the same occurrence.
  //
  // Upstream fires this on a bare 20s timer. Here it waits for a window that
  // can actually receive it and retries until one does, because 20s is not a
  // safe assumption on this machine and firing early is not harmless: the
  // event lands nowhere AND the slots are spent, so the run is lost rather
  // than delayed.
  const CATCHUP_RETRY_MS = 5 * 1000;
  const catchUpDeadline = Date.now() + 5 * 60 * 1000;
  let catchUp = null;
  function tryCatchUp() {
    if (stopped) return;
    if (!scheduleHostWindow() || !driverStore.holdsLock(custody.isPidAlive)) {
      if (Date.now() >= catchUpDeadline) {
        log.warn('[schedule] catch-up abandoned - no window finished loading in time, or another instance has the driver lock');
        return;
      }
      catchUp = setTimeout(tryCatchUp, CATCHUP_RETRY_MS);
      return;
    }
    lookedAt = Date.now();
    scheduleRuns.looked(lookedAt, { catchUp: true }); // what was missed is in the list before it is made up for
    try { fireSchedules(projects.missedSchedules(new Date(), isSessionBusy), 'catch-up'); } catch (err) {
      log.error('[schedule] catch-up failed', err);
    }
  }
  catchUp = setTimeout(tryCatchUp, 20 * 1000);

  scheduleTickerStop = () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(catchUp);
    scheduleTickerStop = null;
  };
}

// --- App lifecycle ---
const MEMORY_AFTER_LIST_MS = 1000; // the page draws the list in that time

// Prevent a second Electron instance from killing active PTY sessions.
// This happens when the user replaces the AppImage while Switchboard is running:
// the OS spawns the new binary, which would otherwise initialise a second process
// and leave the first one's node-pty sessions orphaned or killed.
// requestSingleInstanceLock ensures only one instance runs at a time. The second
// launch quits immediately; the first brings its window to the front.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  // This process is a second app instance that lost the single-instance lock and quits at once. The mark keeps
  // the next start from taking its few lines in the fault file for the previous run.
  mainFaults.noteExitPath('second-instance');
  // It has no sessions, and its quit must not write that over the record of the app that is running.
  sessionRestore.freeze();
  app.quit();
} else {
  // Focus the existing window when a second launch is attempted.
  app.on('second-instance', () => {
    if (quitWait.startAgain()) return;
    if (keptReturn.isBusy() && !registry.windowCount()) return; // the first window is on its way
    const win = registry.lastUsed();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    } else {
      createWindow();
    }
  });

  app.whenReady().then(async () => {
    keysFirst.app();
    mainStall.start({ faultFile: mainFaults.logFile(), powerMonitor: require('electron').powerMonitor });
    require('electron').powerMonitor.on('resume', planUse.wake);
    require('electron').powerMonitor.on('resume', pullChecks.wake);
    require('electron').powerMonitor.on('resume', slowLook.now); // a drive may be back without its watch
    // First: a window created below can ask for a preview asset immediately,
    // and without a handler every switchboard-preview:// URL fails and an HTML
    // preview renders blank. The scheme itself was registered at module scope.
    protocol.handle(PREVIEW_SCHEME, handlePreviewAssetRequest);

    sessionMove.init({
      registry,
      dragProxy,
      log,
      createWindow,
      handover: sessionHandover,
      getLiveSession: (sessionId) => {
        const session = activeSessions.get(sessionId);
        return session && !session.exited ? session : null;
      },
    });
    log.info(`[startup] Switchboard ${app.getVersion()} — multi-window build`);
    if (!app.isPackaged) require('./page-bundles').buildStaleBundles({ root: __dirname, log });
    buildMenu();
    // The watcher first: what changes after the index was checked is its to report.
    startProjectsWatcher();
    // empty: also when an update recreated the search table.
    sessionCache.startIndexing({ empty: searchFtsRecreated || !isCachePopulated() });
    ctxWatch.start();
    slowLook.start();
    appBuild.start({ watch: process.env.SWITCHBOARD_HOT_RELOAD !== '1' });
    // Everything that asks for the running sessions has to find those that went on without the app.
    const returns = keptReturn.start();
    if (returns) {
      await returns;
      if (sessionRestore.isFrozen()) return; // the app ends again
    }
    // Before the first window: it takes the place of the last run's first one.
    const restoreMode = getSetting('global')?.restoreOnStartup || SETTING_DEFAULTS.restoreOnStartup;
    const { plan: lastRun } = sessionRestore.startup(restoreMode, { running: keptReturn.ids(), unsure: keptReturn.isBusy() || keptSessions.isUnsure() });
    const isBehind = frontOf(lastRun.windows, (w) => w.kept.length || (restoreMode === 'auto' && w.sessions.length)) > 0;
    const firstWindow = createWindow({ ...savedPlace(lastRun.windows[0]?.bounds), isBehind });
    showKept(lastRun, firstWindow.id);
    if (restoreMode === 'auto') reopenLastRun(firstWindow.id);
    fromAnywhere.start();
    require('./older-main').watchForOlderMain({ dir: app.getPath('userData'), log });
    setTimeout(() => keptSessions.tidy(), 5000).unref(); // the first sessions come first
    require('./db-backup').startForApp({ db: dbModule, log, report: mainFaults.report });

    ptyLaunches.prepare();
    lateStart.tidy();
    require('./after-a-cut').clearUp({ dir: path.join(DB_DIR, 'unfinished'), log, worktrees: gitWorktrees.worktrees });

    // Git's name for the locale, for later launches. cleanPtyEnv is filled in
    // place: the task manager holds the same object.
    renewLocaleAfterStart(launchFacts, {
      log,
      apply: (facts) => Object.assign(cleanPtyEnv, buildPtyEnv(process.env, process.platform, facts)),
    });

    // Token store: opened 3 s later so it does not compete with the first
    // window's project lists and with every session resuming after a relaunch.
    // Watcher events before then are dropped by noteChanged (the store is not
    // open yet); its startup walk picks those files up.
    tokenUsageInitTimer = setTimeout(() => {
      tokenUsageInitTimer = null;
      try {
        const started = tokenUsage.init({
          log,
          broadcast: registry.broadcast,
          projectsDir: PROJECTS_DIR,
          tidied: dataFolder.tokensTidied,
          appVersion: app.getVersion(),
          watching: () => !!projectsWatcher?.running(),
          workerPath: path.join(__dirname, 'workers', 'scan-tokens.js'),
          // Title precedence as the sidebar: user rename > custom-title >
          // ai-title > summary (session-cache.js, the search-title comment).
          sessionInfo: (sessionId) => {
            try {
              const cached = getCachedSession(sessionId);
              const title = getMeta(sessionId)?.name || cached?.customTitle || cached?.aiTitle || cached?.summary || '';
              return title ? { title } : null;
            } catch { return null; }
          },
          folderMeta: (slug) => {
            try {
              const meta = getFolderMeta(slug);
              return meta && meta.projectPath ? { projectPath: meta.projectPath } : null;
            } catch { return null; }
          },
          // The id's own PTY, not resolveLiveSession: a forked session lives on
          // under a NEW id, and the old id's transcript is no longer written.
          isRunning: (sessionId) => {
            const session = activeSessions.get(sessionId);
            return !!session && !session.exited;
          },
        });
        if (started && started.error) log.warn('[token-usage] init:', started.error);
      } catch (err) {
        try { log.error('[token-usage] init failed', err); } catch {}
      }
    }, 3000);

    // Memory written while the app was closed would otherwise stay out of
    // search until someone opened the Memory tab. This pass reads every file, so
    // it waits until the first window has its list. The Memory tab does not wait for it: it begins a pass itself.
    firstWindow.webContents.once('did-finish-load', () => sessionCache.whenListed().then(() => { setTimeout(memoryIndex.refresh, MEMORY_AFTER_LIST_MS); answerBox.keepReady(); }));
    // The first time it reads every conversation, some gigabytes: after the windows, the resumed
    // sessions and the token store have started.
    setTimeout(searchStore.start, 15000);
    scheduleIpc.ensureScheduleCreatorCommand();

    // The runCommand of "run now" — takes argv, not a shell string.
    // Returns null when the run has started, else the reason, or a promise of it, for whoever asked for it.
    const { spawn: cpSpawn } = require('./spawn-off-main');
    function runScheduleCommand(claudeArgv, cwd, name, onDone) {
      const globalSettings = getSetting('global') || {};
      const profileId = globalSettings.shellProfile || SETTING_DEFAULTS.shellProfile;
      const profile = resolveShell(profileId);
      const plan = planLaunch({ ...LAUNCH_HOST, binary: 'claude', args: claudeArgv, profile, env: cleanPtyEnv, target: 'child' });

      // THE single gate. `run-schedule-now` in schedule-ipc.js spawns through this function, so
      // checking here means there is no second route to a spawn. Checked
      // synchronously, immediately before spawning, because an async check
      // would leave a window open between the check and the spawn.
      const gate = driverStore.isHalted();
      if (gate.halted) {
        log.warn(`[schedule] VETOED ${name} — global stop in force: ${gate.reason}`);
        driverStore.appendEvent('SPAWN_VETOED', { name, reason: gate.reason });
        if (onDone) onDone();   // never leave the task marked as running
        return `Scheduled tasks are stopped: ${gate.reason}`;
      }

      // The quit has ended what was running, and nothing would end this one.
      if (runsAreOver) {
        if (onDone) onDone();
        return 'Switchboard is closing.';
      }

      if (plan.how === 'none') {
        log.error(`[schedule] ${name} could not start: ${plan.error}`);
        if (onDone) onDone();
        return plan.error;
      }

      log.info(`[schedule] Running: ${plan.file} with ${plan.args.length} arguments`); // one of them is the prompt
      log.info(launchLogLine({ kind: 'schedule', name, plan }, LAUNCH_HOST.fs));
      const stops = custody.stops();
      const child = cpSpawn(plan.file, plan.args, {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...cleanPtyEnv, FORCE_COLOR: '0' },
        windowsVerbatimArguments: !!plan.verbatim,
        // A failed write there is fatal to the run by design: if we cannot record it, we must not keep it.
        record: { dir: driverStore.paths().dir, cwd, tag: name, cmdlineNeedle: 'claude' },
      });

      // First of all: a program that cannot be started reports it here, a moment
      // later, and without a listener that is an uncaught error. The caller waits for the reason.
      let sayWhy = () => {};
      const reason = new Promise((resolve) => { sayWhy = resolve; });
      child.on('error', (err) => {
        if (child.pid !== undefined) custody.unregister(child.pid);
        log.error(`[schedule] ${name} error:`, err.message);
        if (onDone) onDone();
        sayWhy(err.code === 'NOT_RECORDED' ? `The run could not be recorded, so it was ended: ${err.message}` : `${plan.file} could not be started: ${err.message}`);
      });

      // It is in the registry by now (options.record): that is what makes a halt real rather than cosmetic.
      // A stop that came while it was being started did not find it there, and can be lifted again by now.
      child.once('spawn', () => {
        const since = driverStore.isHalted();
        if (since.halted || custody.stops() !== stops) {
          const why = since.reason || 'stopped while it was being started';
          log.warn(`[schedule] ended ${name}: the global stop came while it started: ${why}`);
          driverStore.appendEvent('SPAWN_VETOED', { name, reason: why });
          custody.endChild(child);
          sayWhy(`Scheduled tasks are stopped: ${why}`);
          return;
        }
        sayWhy(null);
      });

      let stderr = '';
      // Only the end is kept: it goes into the log as it is.
      child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-64 * 1024); });
      // Its answer. The transcript has it too, but not the reason of a run that failed before it began.
      let answer = '';
      child.stdout?.on('data', (data) => { answer = (answer + data).slice(-4 * 1024); });

      child.on('exit', (code) => {
        custody.unregister(child.pid);
        if (stderr.trim()) log.error(`[schedule] ${name} stderr:\n${stderr.trim()}`);
        log.info(`[schedule] ${name} finished (exit ${code})`);
        // Without a code it was ended from outside, by the global stop for one.
        if (code && !driverStore.isHalted().halted) {
          if (!stderr.trim() && answer.trim()) log.error(`[schedule] ${name} said last:\n${answer.trim()}`);
          mainFaults.report('schedule', `${name}: Claude ended with code ${code}. ${(stderr.trim() || answer.trim()).split('\n').pop()}`.trim());
        }
        if (onDone) onDone();
      });
      return reason;
    }

    // --- Global stop, process custody, shared usage poll -------------
    // Ordered deliberately: reap BEFORE the scheduler can fire, so a child
    // orphaned by a crash or by electron-reloader's app.exit(0) (which emits
    // neither before-quit nor will-quit; the reloader runs only when hot reload
    // is on, SWITCHBOARD_HOT_RELOAD=1) is dealt with before new work starts.
    driverStore.init({ log });
    custody.init({ log, store: driverStore });
    usageSource.init({ log, shared: {
      load: () => driverStore.readJson(driverStore.paths().usageWait),
      save: (wait) => driverStore.writeJsonAtomic(driverStore.paths().usageWait, wait),
    } });

    const reaped = custody.reap();
    if (reaped.results.length) {
      log.warn(`[custody] reaped ${reaped.results.length} orphan record(s) from a previous run`);
    }
    if (reaped.degraded) {
      // A process we could not kill is the one case that must be loud: the app
      // would otherwise present a clean slate while something still runs.
      log.error('[custody] SURVIVORS after reap:', JSON.stringify(reaped.survivors));
    }
    require('./halt-lift').haltForThoseLeft(reaped, {
      store: driverStore, isPidAlive: custody.isPidAlive, log,
      onLifted: () => registry.broadcast('driver-halted', { halted: driverStore.isHalted(), degraded: false, survivors: [] }),
    });

    const startupHalt = driverStore.isHalted();
    if (startupHalt.halted) {
      log.warn(`[schedule] global stop is in force: ${startupHalt.reason} — scheduled tasks will be vetoed`);
    }

    // schedule-ipc.js survives the move to DB-backed schedules: it owns no
    // timer, only the user-pressed "run now" (public/plans-memory-view.js)
    // and the /create-schedule slash command (public/dialogs.js). Neither
    // can double-fire anything, because neither fires on its own.
    scheduleIpc.init(log, runScheduleCommand);
    scheduleRuns.startup();

    // Retry the legacy import each launch: each schedule-*.md that lands
    // becomes a folder schedule and is remembered in the DB's import ledger
    // (including after the schedule is deleted, so a retry cannot resurrect
    // it), while a folder that was missing this time can still be picked up
    // next time. schedule-runner.js is kept for exactly this: scanSchedules
    // reads those files. Its `startScheduler` cron loop is NOT started and
    // no longer imported -- two tickers would each fire every one of them.
    // Not in a start where a share does not answer: the scan looks into every project folder.
    (async () => {
      const known = getAllFolderMeta();   // empty at the very first start
      const folders = (await fs.promises.readdir(PROJECTS_DIR).catch(() => []))
        .map((folder) => (known.get(folder) || {}).projectPath || deriveProjectPath(path.join(PROJECTS_DIR, folder))).filter(Boolean);
      if ((await folderAccess.reachable(folders)).length < folders.length) {
        log.warn('[schedule] schedule files are not looked for in this start: the folder of a project does not answer');
        return;
      }
      const imported = projects.importLegacySchedules(scanSchedules(log));
      if (imported) log.info(`[schedule] Imported ${imported} schedule file(s) as folder schedules`);
    })().catch((err) => log.error('[schedule] legacy import failed', err));

    // The driver lock, honoured rather than merely logged. A scheduled run is a
    // Claude session, so two instances ticking is two of every run.
    waitForScheduleLock = () => {
      scheduleLock = waitForDriverLock({
        store: driverStore, isPidAlive: custody.isPidAlive, createSampler: createProcessSampler, log, wanted: schedulesAreOn,
        onLocked: () => { scheduleTickerStop = null; startScheduleTicker(); },
        onRefused: (lock) => {
          log.warn(`[schedule] ticker not started - another instance holds the driver lock (${lock.reason})`);
          mainFaults.report('schedule', `Scheduled tasks do not start here, because another Switchboard is running${lock.pid ? ` (process ${lock.pid})` : ''}. Close that one, and they start here within a minute.`);
        },
      });
      scheduleTickerStop ||= scheduleLock.stop; // until the ticker has its own
    };
    waitForScheduleLock();

    sessionKeep.start(); // not in a second start of the app, which quits: it would clear away what this one is copying

    // Check for updates after launch
    if (autoUpdater) {
      setTimeout(() => autoUpdater.checkForUpdates().catch(e => log.error('[updater] check failed:', e?.message || String(e))), 5000);
      // Re-check every 4 hours for long-running sessions
      setInterval(() => autoUpdater.checkForUpdates().catch(e => log.error('[updater] check failed:', e?.message || String(e))), 4 * 60 * 60 * 1000);
    }

    app.on('activate', () => {
      if (registry.windowCount() === 0) createWindow(); // the ghost of a drag and the small window for answers are none
    });
  }); // end app.whenReady
} // end gotSingleInstanceLock else-branch

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (event?.defaultPrevented || quitWait.begun()) return;
  // The pending fault counts are written first. No try: no entry point of main-faults throws.
  mainFaults.flush();
  // Before anything ends: the sessions open now are what the next start offers.
  sessionRestore.flush();
  sessionRestore.freeze();
  nextMessages.quitting();
  const goesOn = keptSessions.quit({ ends: quitQuestion.endsAll() });
  scheduleRuns.quitting(goesOn);
  // Shut down all MCP servers
  shutdownAllMcp((id) => goesOn(activeSessions.get(id)));

  // Task PTYs are not in activeSessions, so the loop below never reaches them.
  // This also closes the tasks.json watchers.
  try { taskManager.shutdown(); } catch (err) {
    log.error('[task] shutdown failed:', err.message);
  }

  // The drag ghost is a BrowserWindow with closable:false; it must be destroyed
  // explicitly or the app will not exit.
  sessionMove.dragCancel();
  dragProxy.destroy();
  answerBox.destroy();

  // Close filesystem watcher
  if (projectsWatcher) {
    projectsWatcher.close();
    projectsWatcher = null;
  }
  ctxWatch.close();
  slowLook.stop();
  memoryIndex.close();
  sessionLinks.close();
  sessionCache.close();
  searchStore.close();
  knowledge.close();

  // Token store: stop the scanner and its timers (and an init that has not run
  // yet). Not relied on for correctness -- a reloader relaunch (only when hot
  // reload is on, SWITCHBOARD_HOT_RELOAD=1) emits neither quit event -- so a
  // failure here is only logged.
  try {
    clearTimeout(tokenUsageInitTimer);
    tokenUsage.shutdown();
  } catch (err) {
    try { log.error('[token-usage] shutdown failed', err); } catch {}
  }

  // Kill all PTY processes on quit. Those of the other process have been seen to above.
  for (const [sessionId, session] of activeSessions) {
    if (!session.exited && !keptSessions.isKept(session)) ptyGuard.kill(session, '[quit]', { force: true, sessionId });
  }
  // The rest: the hidden Stats run. From here on no terminal can be started.
  try { pty.closeAll(); } catch (err) {
    log.error('[quit] closing the other terminals failed:', err.message);
  }

  // The plan-tracker watchers are projects.js's, not projectsWatcher's.
  try { projects.stopPlanWatchers(); } catch (err) {
    log.error('[projects] plan watcher shutdown failed:', err.message);
  }

  // The file name worker, and no new one for a link hovered during the quit.
  try { fileNames.stop(); } catch (err) {
    log.error('[file-links] index shutdown failed:', err.message);
  }

  // A DUE schedule now starts an ordinary PTY session, so the loop above did
  // reach those. What it did not reach is a legacy "run now", which is still
  // a separate child process. Stop the tick first, then kill what custody is
  // holding.
  try { if (scheduleTickerStop) scheduleTickerStop(); } catch {}
  // One that is just being started gets into the registry with this, and none comes after it.
  runsAreOver = true;
  try { if (!finishStarts()) log.warn('[quit] a program was still being started, and was not waited for any longer'); } catch (err) { log.error('[quit] the last starts:', err.message); }
  try {
    const report = custody.reap();
    if (report.degraded) {
      log.error('[custody] survivors at quit:', JSON.stringify(report.survivors));
    }
  } catch (err) {
    log.error('[custody] reap at quit failed:', err.message);
  }
  try { driverStore.releaseLock(); } catch {}
});

// The exit after this event waits for every terminal's program.
app.on('quit', () => pty.endLeft());
// It would wait for a thread that is still at the database too, which is whole after this (db-pack.js).
app.on('quit', () => { if (quitWait.isLeft()) process.kill(process.pid, 'SIGKILL'); });
process.on('exit', () => pty.letGo());

// Close SQLite after all windows are closed to avoid "connection is not open" errors
app.on('will-quit', () => {
  if (quitWait.holding()) return;
  closeDb();
  isDbClosed = true;
  try { tokenUsage.close(); } catch {}
  folderAccess.end();
});

// The last statement of the file: from here on a fault no longer means the start failed while main.js was loading.
mainFaults.noteMainLoaded();
