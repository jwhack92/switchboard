'use strict';
// session-files.js: main's half of "Files of a session": which files a session
// read and changed, and whether another running session changed the same ones.
// changed-by.js asks the same thread whose the changes of a repository are.
//
// All reading is done by a thread (workers/session-files.js). It runs while two
// sessions run, while a panel or a Changes view is open, or for one answer, and
// is told of a transcript when the watch on the projects folder reports it.
// Nothing here asks again by itself.
//
// Pure Node: the ipc is wired by registerIpc().

const path = require('path');
const { Worker } = require('worker_threads');

/** Transcripts are read once they were quiet for the first time, and at the latest after the second. */
const QUIET_MS = 1000;
const LONGEST_MS = 3000;
/** A thread that ends by itself this often stays away until the app starts again. */
const FAILURES_MAX = 3;

/**
 * createSessionFiles({ projectsDir, registry, runningSessions, folderOf, log })
 *   runningSessions()   [{ id, folder }] of the sessions that run now, without the terminals
 *   folderOf(id)        the folder of a session's transcript, or null
 */
function createSessionFiles({
  projectsDir, registry, runningSessions, folderOf, log,
  createWorker = () => new Worker(path.join(__dirname, 'workers', 'session-files.js')),
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let worker = null;
  let failures = 0;
  let closed = false;
  let told = '[]';             // the running sessions the thread knows of
  let overlaps = {};
  const views = new Map();     // window id -> { sessionId, visible }
  const repoViews = new Map(); // window id -> { visible, ids, outside, tell }: see setRepoView()
  const heard = new WeakSet(); // the pages whose end we hear of
  const pending = new Map();   // file -> what the thread is told of it
  const asked = new Map();     // number of a question -> its resolve
  let asks = 0;
  let quiet = null, longest = null;

  function running() {
    const list = [];
    for (const { id, folder } of runningSessions()) {
      const where = folderOf(id) || folder;
      if (where) list.push({ id, dir: path.join(projectsDir, where, id) });
    }
    return list.sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  function setOverlaps(now) {
    overlaps = now;
    registry.broadcast('session-files-overlaps', now);
  }

  function onMessage(msg) {
    if (msg.type === 'list') {
      const resolve = asked.get(msg.ask);
      asked.delete(msg.ask);
      if (resolve) resolve(msg.error ? { error: msg.error } : msg.list);
      if (!asked.size) update(); // it may have run for this answer alone
    } else if (msg.type === 'overlaps') {
      setOverlaps(msg.overlaps);
    } else if (msg.type === 'touched') {
      for (const [windowId, view] of views) {
        if (view.visible && msg.ids.includes(view.sessionId)) registry.sendTo(windowId, 'session-files-touched', view.sessionId);
      }
    } else if (msg.type === 'changed') {
      // A session that was not known yet may belong to the repository.
      for (const view of repoViews.values()) {
        const ids = msg.ids.filter((id) => !view.outside.has(id));
        if (view.visible && ids.length) view.tell({ ids });
      }
    }
  }

  function stop(why = 'The files of the session are not read any more.') {
    const old = worker;
    worker = null;
    told = '[]';
    clearTimer(quiet);
    clearTimer(longest);
    quiet = longest = null;
    pending.clear();
    for (const resolve of asked.values()) resolve({ error: why });
    asked.clear();
    if (Object.keys(overlaps).length && !closed) setOverlaps({});
    if (old) Promise.resolve(old.terminate()).catch(() => {});
  }

  function start() {
    if (worker) return true;
    if (closed || failures >= FAILURES_MAX) return false;
    const mine = worker = createWorker();
    const gone = (err) => {
      if (worker !== mine) return;
      failures++;
      log.error('[session-files] the reading thread ended', err);
      stop('The files could not be read.');
    };
    mine.on('message', (msg) => { if (worker === mine) onMessage(msg); });
    mine.on('error', gone);
    mine.on('exit', (code) => gone(new Error(`exit code ${code}`)));
    return true;
  }

  /** After every change of who runs and who looks. */
  function update() {
    if (closed) return;
    const list = running();
    const needed = list.length >= 2 || views.size > 0 || repoViews.size > 0;
    if (!needed && !asked.size) { if (worker) stop(); return; }
    if (!needed || !start()) return;
    const text = JSON.stringify(list);
    if (text === told) return;
    told = text;
    worker.postMessage({ type: 'running', sessions: list });
  }

  function flush() {
    clearTimer(quiet);
    clearTimer(longest);
    quiet = longest = null;
    const transcripts = [...pending.values()];
    pending.clear();
    const ids = new Set(transcripts.map((one) => one.id));
    for (const [windowId, view] of views) if (view.visible && ids.has(view.sessionId)) registry.sendTo(windowId, 'session-work-touched', view.sessionId);
    update(); // a new session's folder is known with its first line
    if (worker && transcripts.length) worker.postMessage({ type: 'changed', transcripts });
  }

  /** relative: "folder/id.jsonl" or that of an agent, as the watch on the projects folder reports it. */
  function noteTranscript(relative) {
    if (closed) return;
    const [folder, name = ''] = relative.split(/[\\/]/);
    if (!name || !relative.endsWith('.jsonl')) return;
    const id = path.basename(name, '.jsonl'); // of an agent's too: its session's folder has the name
    const wanted = [...views.values()].some((view) => view.sessionId === id)
      || runningSessions().some((session) => session.id === id)
      || [...repoViews.values()].some((view) => view.visible && view.ids.has(id));
    if (!wanted || (!worker && running().length < 2)) return;
    const file = path.join(projectsDir, relative);
    pending.set(file, { id, file, relative, dir: path.join(projectsDir, folder, id) });
    clearTimer(quiet);
    quiet = setTimer(flush, QUIET_MS);
    if (longest === null) longest = setTimer(flush, LONGEST_MS);
  }

  /** The watch missed something: the thread reads what is new everywhere. */
  function recheck() {
    if (!worker) return;
    for (const view of repoViews.values()) if (view.visible) view.tell({ ids: [], again: true });
    const sessions = running();
    told = JSON.stringify(sessions);
    worker.postMessage({ type: 'running', sessions, again: true });
  }

  function list(sessionId) {
    const folder = folderOf(sessionId) || runningSessions().find((session) => session.id === sessionId)?.folder;
    if (!folder) return Promise.resolve({ files: [] });
    if (!start()) return Promise.resolve({ error: 'The files could not be read. Restart Switchboard to try again.' });
    return new Promise((resolve) => {
      asked.set(++asks, resolve);
      update(); // with the question noted: else the thread stops when nothing else needs it, and nobody has changed a file
      worker.postMessage({ type: 'list', ask: asks, id: sessionId, dir: path.join(projectsDir, folder, sessionId) });
    });
  }

  /** One question to the thread, which runs for it if nothing else needs it. */
  function ask(question) {
    if (!start()) return Promise.resolve({ error: 'The files could not be read. Restart Switchboard to try again.' });
    return new Promise((resolve) => {
      asked.set(++asks, resolve);
      worker.postMessage({ ...question, ask: asks });
    });
  }

  const dirOf = (id) => {
    const folder = folderOf(id) || runningSessions().find((session) => session.id === id)?.folder;
    return folder ? path.join(projectsDir, folder, id) : null;
  };

  /** The files the last turn of a session changed, or null. */
  function turn(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'turn', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** What a session said last and the files it changed since then: { text, files }, or null. */
  function away(sessionId, since) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'away', id: sessionId, dir, since }) : Promise.resolve(null);
  }

  /** The whole answer the text of away() is from: { text, isCut }, or null. */
  function awayAnswer(sessionId, since) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'away-answer', id: sessionId, dir, since }) : Promise.resolve(null);
  }

  /** How the transcript of a session ends, as to the limits of the plan: { limit, atMs } of session-limit.js, or null. */
  function limit(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'limit', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** What a session said last and how long it worked: { text, workedMs } of session-attempt-read.js, or null. */
  function attempt(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'attempt', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** What a session was at when a limit stopped it, as plain text: '' or null when that is not known. */
  function lastDone(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'last-done', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** Whether a session pushed since then (session-pushed-read.js). */
  function pushed(sessionId, since) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'pushed', id: sessionId, dir, since }) : Promise.resolve(false);
  }

  /** How full the context of a session was at its end, in tokens, or null (session-context-end.js). */
  function contextEnd(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'context-end', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** { atMs, was } of a session that was compacted after its last answer, or null (session-context-end.js). */
  function compactedEnd(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'compacted-end', dir }) : Promise.resolve(null);
  }

  /** What the user asked a session last, what it said to that and does now (session-asked-read.js), or null. */
  function lastAsked(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'asked', id: sessionId, dir }) : Promise.resolve(null);
  }

  /** Claude's last words and what it does just now (session-now-read.js), or null. */
  function lastNow(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'now', dir }) : Promise.resolve(null);
  }

  /** What was said last in a session: { pieces, wordsMs, typedMs } of session-standing-read.js, or null. */
  function standing(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'standing', dir }) : Promise.resolve(null);
  }

  /** What its transcript tells of where it compacts (session-compact-read.js), or null. known: the last answer. */
  function compactFacts(sessionId, known) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'compact-facts', dir, known }) : Promise.resolve(null);
  }

  /** The message a session began with: { text, hasPicture, isTooLong } of session-first-read.js, or null. */
  function firstAsked(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'first-asked', dir }) : Promise.resolve(null);
  }

  /** The message the user sent a session last: { text, hasPicture, isTooLong, atMs, how } of session-last-read.js, or null. */
  function lastTyped(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'last-typed', dir }) : Promise.resolve(null);
  }

  /** Its last answer, whole, and how the turn of it ended: { text, how, isTooLong } of session-last-answer.js, or null. */
  function lastAnswer(sessionId) {
    const dir = dirOf(sessionId);
    return dir ? ask({ type: 'last-answer', dir }) : Promise.resolve(null);
  }

  /**
   * The Changes view of a window, or null when it is closed.
   *   ids, outside  the sessions its answer came from, and those known to belong elsewhere
   *   tell({ ids, again })  these of its sessions, or new ones, changed files; again: changes were missed
   */
  function setRepoView(windowId, view) {
    if (view) repoViews.set(windowId, view); else if (!repoViews.delete(windowId)) return;
    if (worker) worker.postMessage({ type: 'keep', ids: [...new Set([...repoViews.values()].flatMap((one) => [...one.ids]))] });
    update();
  }

  function setView(windowId, view) {
    if (view) views.set(windowId, view); else views.delete(windowId);
    update();
  }

  /** What a page says about its panel. sessionId null: it is closed. */
  function watch(event, sessionId, visible) {
    const windowId = registry.windowIdOf(event);
    if (closed || windowId == null || (sessionId !== null && typeof sessionId !== 'string')) return;
    const page = event.sender;
    if (!heard.has(page)) {
      heard.add(page);
      // A page that closes, crashes or is loaded again says nothing any more.
      for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => setView(windowId, null));
    }
    setView(windowId, sessionId === null ? null : { sessionId, visible: visible === true });
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('session-files-list', (_event, sessionId) => (typeof sessionId === 'string' ? list(sessionId) : { files: [] }));
    ipcMain.handle('session-files-watch', (event, sessionId, visible) => watch(event, sessionId, visible));
    ipcMain.handle('session-files-overlaps', () => overlaps);
    ipcMain.handle('session-asked', (_event, sessionId) => (typeof sessionId === 'string' ? lastAsked(sessionId) : null));
    ipcMain.handle('session-now', (_event, sessionId) => (typeof sessionId === 'string' ? lastNow(sessionId) : null));
    ipcMain.handle('session-first-asked', (_event, sessionId) => (typeof sessionId === 'string' ? firstAsked(sessionId) : null));
    ipcMain.handle('session-last-typed', (_event, sessionId) => (typeof sessionId === 'string' ? lastTyped(sessionId) : null));
    ipcMain.handle('session-last-answer', (_event, sessionId) => (typeof sessionId === 'string' ? lastAnswer(sessionId) : null));
    ipcMain.handle('session-context-end', (_event, sessionId) => (typeof sessionId === 'string' ? contextEnd(sessionId) : null));
    ipcMain.handle('session-compacted-end', (_event, sessionId) => (typeof sessionId === 'string' ? compactedEnd(sessionId) : null));
  }

  return {
    noteTranscript, recheck, list, watch, registerIpc, ask, turn, away, awayAnswer, limit, attempt, lastDone, pushed, standing, compactFacts, setRepoView,
    runningChanged: update,
    shutdown() { closed = true; stop(); },
  };
}

module.exports = { createSessionFiles };
