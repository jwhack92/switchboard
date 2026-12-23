'use strict';
// kept-return.js: the sessions that went on without the app come back into it.
//
// They are taken over before the first window is made, so that everything that
// asks for the running sessions finds them: the windows, the list, the record of
// the open sessions. Each terminal says two things about the time without an app:
// the note of its session (kept-note.js), and what it printed. The output is read
// as if it came now, from where the note was written: a turn that ended then is a
// turn that ends now. What is older has been read once and only fills the screen.
//
// A session that ended meanwhile takes the same way, and then its end is told.
// So nothing in main has to know that it was away.

const fsp = require('fs/promises');
const path = require('path');
const { recordOf } = require('./kept-note');
const { noteScreen } = require('./screen-switch');
const { keepOutput, keepSize, notedSizes } = require('./output-tail');

/** The first window waits this long. What comes later appears in the list. */
const LIMIT_MS = 2500;
/** And nothing waits longer than this for a process that does not answer, or no session could be started any more. */
const GIVE_UP_MS = 20 * 1000;
/** So long after a look at a process that did not answer comes the next one, and then twice as long each time. */
const AGAIN_MS = 5000;
const MOST_AGAIN_MS = 5 * 60 * 1000;
/** A click on a session that may still run waits this long for one more look. */
const CLICK_MS = 1500;
const PIECE = 16 * 1024;

/**
 * The transcripts of a folder that were there at that time. One that is newer can
 * be the session's own after a /clear (session-transitions.js).
 */
async function transcriptsIn(dir) {
  const names = (await fsp.readdir(dir).catch(() => [])).filter((name) => name.endsWith('.jsonl'));
  const files = await Promise.all(names.map(async (name) => {
    const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
    return [name, stat ? stat.birthtimeMs || stat.mtimeMs : 0]; // a file system without a time of birth says 0
  }));
  return (at) => new Set(files.filter(([, born]) => born <= at).map(([name]) => name));
}

/**
 * createKeptReturn({ ... })
 *   kept            kept-sessions.js
 *   sessions        activeSessions
 *   makeRecord, listenTo   main.js: what a running terminal needs
 *   handover, signals, cliStatus, runs (schedule-runs.js), registry
 *   idOf(session)       the id it has now, or null: a /clear or a fork while the app was away gives it another
 *   takeBackIde(id, session, { port, authToken })   the server its Claude Code is connected to
 *   projectsDir, home, maxBuffer
 *   onTaken(id, session, note)  a session is there again, and nothing of it has been read yet
 *   isUnreached(id)     it went on, and nobody has seen it since (session-restore.js)
 *   onRead({ finished })        all have been read; finished: the ids of those that ended a turn nobody has seen
 */
function createKeptReturn({
  kept, sessions, makeRecord, listenTo, handover, signals, cliStatus, runs, registry, idOf, takeBackIde, projectsDir, home, maxBuffer, log,
  isUnreached = () => false, onTaken = () => {}, onRead = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, readFolder = transcriptsIn,
}) {
  const returning = new Map(); // id -> a promise, until its old output is read
  const cameBack = new Map();  // id at the return -> its session, also of those that have ended
  const ended = new Map();     // id -> { shown, terminal }: what a window shows of one that has ended
  const windows = new Map();   // window id -> the ids it had, until its page asks
  let busy = null;
  let looking = null; // one more look, for those out of reach
  let next = null;    // the timer of it
  let again = AGAIN_MS;

  // --- Taking over ---

  /** Null when no run of the app has left anything. Else resolves when the sessions are there, or after a while. */
  function start() {
    if (!kept.mayHaveLeft()) return null;
    const began = now();
    return within(takeInTime(kept.find().then(({ terminals = [] }) => takeAll(terminals, began)).finally(lookLater)), LIMIT_MS);
  }

  /**
   * A process that did not answer may do so later, and then the sessions come back into the
   * list. Meanwhile nothing waits for it.
   */
  function lookLater() {
    if (!kept.isUnsure()) return;
    if (next) clearTimer(next);
    next = setTimer(lookAgain, again);
    next.unref?.();
    again = Math.min(again * 2, MOST_AGAIN_MS);
  }

  function lookAgain() {
    looking ??= kept.find()
      .then(({ terminals = [] }) => terminals.length && takeInTime(takeAll(terminals, now())))
      .catch((err) => log.error('[terminals] looking again:', err))
      .finally(() => { looking = null; lookLater(); });
    return looking;
  }

  function takeInTime(taking) {
    const work = taking.then(() => true, (err) => { log.error('[terminals] the sessions could not be taken over:', err); return true; });
    busy = within(work, GIVE_UP_MS).then((isDone) => {
      busy = null;
      if (isDone) return;
      returning.clear();
      log.warn('[terminals] not all sessions are back, and nothing waits for them any more');
    });
    return busy;
  }

  function within(promise, ms) {
    let limit;
    const late = new Promise((resolve) => { limit = setTimer(resolve, ms); });
    return Promise.race([promise, late]).finally(() => clearTimer(limit));
  }

  async function takeAll(terminals, began) {
    if (!terminals.length) return;
    const folders = new Map();
    for (const { note } of terminals) {
      if (note?.projectFolder && !folders.has(note.projectFolder)) folders.set(note.projectFolder, readFolder(path.join(projectsDir, note.projectFolder)));
    }
    const servers = []; // first of all: Claude Code does not look for its server for long
    await Promise.all(terminals.map(async (info) => {
      const knownAt = await folders.get(info.note?.projectFolder);
      const got = await kept.takeOver(info.key);
      if (!got) return;
      const { id, session } = bring(info, got, knownAt?.(info.note.savedAt) || new Set());
      if (info.note?.secret?.mcp && !info.exit) servers.push(takeBackIde(id, session, info.note.secret.mcp));
    }));
    await Promise.all([...returning.values(), ...servers]);
    log.info(`[terminals] ${cameBack.size} sessions are back in ${now() - began} ms, ${ended.size} have ended`);
    await cliStatus.whenRead();
    const finished = [...cameBack.values()].filter((session) => idOf(session) !== null && correctTurn(session, began)).map(idOf);
    onRead({ finished });
  }

  /** One terminal becomes a session of the app again. */
  function bring(info, { terminal, screen: stored, from, gap }, knownJsonlFiles) {
    const screen = gap ? null : stored; // what came next would be drawn into one it does not belong to
    let note = info.note;
    let record = recordOf(note);
    if (!record) {
      // Nobody knows what it was. In the list it can at least be looked at and ended.
      log.warn(`[terminals] a terminal came back without its note, pid ${info.pid}`);
      note = { id: info.key, at: 0 };
      record = { isPlainTerminal: true, projectPath: home, _openedAt: info.startedAt };
    }
    const id = sessions.has(note.id) ? info.key : note.id;
    const session = makeRecord(terminal, { rendererAttached: false, mcpServer: null, knownJsonlFiles, ...record });
    sessions.set(id, session);
    cameBack.set(id, session);
    keepSize(session, info.cols, info.rows); // the one it had without an app
    if (screen) for (let i = 0; i < screen.data.length; i += PIECE) keepOutput(session, screen.data.slice(i, i + PIECE), maxBuffer);
    if (note.run) runs.resume(session, note.run);
    signals.noteSpawn(id);
    onTaken(id, session, note);
    read(id, session, terminal, { info, screen, from, gap, readBefore: note.at });
    return { id, session };
  }

  /** The output from the time without an app, and after it the live one. */
  function read(id, session, terminal, { info, screen, from, gap, readBefore }) {
    // A start can be broken off before a window has shown it. Then the next one has it again.
    if (info.exit) terminal.keepEnd();
    const older = [];
    const sizes = notedSizes(info.note?.sizesAt, from);
    let isLive = false;
    let done;
    returning.set(id, new Promise((resolve) => { done = resolve; }));

    function goLive() {
      isLive = true;
      // A window that did not wait any longer has been given all of it as it came.
      if (!session.rendererAttached) handover.resume(session, { screen: screen?.data, older: older.join(''), isWhole: !gap && (!!screen || from === 0), size: sizes.first });
      if (!info.exit) ready(); // else its end is on the way
    }

    function ready() {
      returning.delete(id);
      done();
    }

    listenTo(id, session, {
      onData: (tell) => terminal.onData((data) => {
        if (isLive) { tell(data); return; }
        older.push(sizes.put(data, terminal.position, older.at(-1)));
        if (terminal.position <= readBefore) {
          noteScreen(session, data);
          keepOutput(session, data, maxBuffer);
        } else tell(data);
        if (terminal.position >= info.next) goLive();
      }),
      onExit: (tell) => terminal.onExit((exit) => {
        if (!isLive) goLive();
        if (info.exit?.endedAt) session.endedAtMs = info.exit.endedAt; // it ended then, and not now
        // For the window that had it. One that ends later, with no window, is gone from the list as ever.
        const isAwaited = busy || [...windows.values()].some((list) => list.includes(id));
        if (isAwaited && !session.stopRequested) noteEnd(id, session, info, exit); else terminal.endSeen();
        tell(exit);
        ready();
      }),
      on: (name, listener) => terminal.on(name, listener),
    });
    if (from >= info.next) goLive();
  }

  function noteEnd(id, session, { cols, rows, exit }, { exitCode, signal, lost }) {
    ended.set(id, { terminal: session.pty, shown: {
      sessionId: id, projectPath: session.projectPath, type: session.isPlainTerminal ? 'terminal' : undefined,
      history: handover.textOf(session), cols, rows, exitCode, signal, lost, at: exit?.endedAt || now(),
    } });
  }

  /** Whether the session has ended a turn that nobody has seen. One that ended or asked without the app did so then, and not now. */
  function correctTurn(session, began) {
    const away = session?.away;
    if (!away) return false;
    const asks = !!session.sig?.needsYou;
    const at = session._cli?.at;
    const isNew = away.doneAt >= began;
    if (Number.isFinite(at)) {
      if (isNew && at < away.doneAt) {
        away.workedMs = Math.max(0, away.workedMs - (away.doneAt - at));
        away.doneAt = away.stoppedAt = at;
      }
      if (asks && away.waitAt >= began) away.waitAt = Math.min(away.waitAt, at);
      if (asks && session.sig.needsYouSinceMs >= began) session.sig.needsYouSinceMs = Math.min(session.sig.needsYouSinceMs, at);
    }
    if (asks) return false;
    return isNew || (away.doneAt > away.seenAt && !away.startedAt);
  }

  const mayRun = (id) => !sessions.has(id) && kept.isUnsure() && isUnreached(id);

  // --- The windows ---

  /** The id that a session of the last run has now. */
  const idNow = (id) => (cameBack.has(id) && idOf(cameBack.get(id))) || id;

  /** This window had these sessions. The running ones are its own again, before its page asks. */
  function show(windowId, list) {
    windows.set(windowId, list);
    for (const id of list.map(idNow)) if (sessions.has(id)) registry.setOwner(id, windowId);
  }

  /** What a window's page has to show besides the running ones: { ended }, once. Null for every other window. */
  function take(windowId) {
    const list = windows.get(windowId);
    if (!list) return null;
    windows.delete(windowId);
    const found = list.filter((id) => ended.has(id)).map(letGo);
    // Those of no window: nobody is going to ask.
    if (!busy) for (const id of [...ended.keys()]) if (![...windows.values()].some((others) => others.includes(id))) letGo(id);
    return { ended: found };
  }

  function letGo(id) {
    const { shown, terminal } = ended.get(id);
    ended.delete(id);
    terminal.endSeen();
    return shown;
  }

  return {
    start, show, take, idNow,
    /** By the ids they had, which the record of the last run knows. */
    ids: () => [...cameBack.keys()],
    isBusy: () => !!busy,
    /** To be waited for before this session is opened, or null: it may be one of those that come back. */
    waitFor: (id) => {
      if (busy) return returning.has(id) || !sessions.has(id) ? Promise.race([returning.get(id) || busy, busy]) : null;
      return mayRun(id) ? within(lookAgain(), CLICK_MS) : null;
    },
    /** What the page is told instead of the session (session-elsewhere.js), or null: opened here as well it would run twice. */
    outOfReach: (id) => (mayRun(id) ? { kept: kept.trouble()?.state || 'no-answer' } : null),
  };
}

module.exports = { createKeptReturn, transcriptsIn, LIMIT_MS, GIVE_UP_MS, AGAIN_MS, CLICK_MS };
