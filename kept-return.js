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
const { keepOutput } = require('./output-tail');

/** The first window waits this long. What comes later appears in the list. */
const LIMIT_MS = 2500;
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
 *   takeBackIde(id, session, { port, authToken })   the server its Claude Code is connected to
 *   projectsDir, home, maxBuffer
 *   onTaken(id, session, note)  a session is there again, and nothing of it has been read yet
 *   onRead({ finished })        all have been read; finished: the ids of those that ended a turn meanwhile
 */
function createKeptReturn({
  kept, sessions, makeRecord, listenTo, handover, signals, cliStatus, runs, registry, takeBackIde, projectsDir, home, maxBuffer, log,
  onTaken = () => {}, onRead = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, readFolder = transcriptsIn,
}) {
  const returning = new Map(); // id -> a promise, until its old output is read
  const ids = new Set();       // all that came back, also those that have ended
  const ended = new Map();     // id -> what a window shows of one that has ended
  const windows = new Map();   // window id -> the ids it had, until its page asks
  let busy = null;
  let trouble = null;

  // --- Taking over ---

  /** Null when no run of the app has left anything. Else resolves when the sessions are there, or after a while. */
  function start() {
    if (!kept.mayHaveLeft()) return null;
    const began = now();
    busy = takeAll(began).catch((err) => log.error('[terminals] the sessions could not be taken over:', err)).finally(() => { busy = null; });
    let limit;
    const late = new Promise((resolve) => { limit = setTimer(resolve, LIMIT_MS); });
    return Promise.race([busy, late]).finally(() => clearTimer(limit));
  }

  async function takeAll(began) {
    const { state, terminals = [], count, reason } = await kept.find();
    trouble = ['in-use', 'other-version', 'failed'].includes(state) ? { state, count, reason } : null;
    if (trouble) log.warn(`[terminals] ${state}${count ? `, ${count} sessions` : ''}${reason ? `: ${reason}` : ''}`);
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
      if (info.note?.mcp && !info.exit) servers.push(takeBackIde(id, session, info.note.mcp));
    }));
    await Promise.all([...returning.values(), ...servers]);
    log.info(`[terminals] ${ids.size} sessions are back in ${now() - began} ms, ${ended.size} have ended`);
    await cliStatus.whenRead();
    const finished = [...ids].filter((id) => correctTurn(sessions.get(id), began));
    onRead({ finished });
  }

  /** One terminal becomes a session of the app again. */
  function bring(info, { terminal, screen, from }, knownJsonlFiles) {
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
    ids.add(id);
    if (screen) for (let i = 0; i < screen.data.length; i += PIECE) keepOutput(session, screen.data.slice(i, i + PIECE), maxBuffer);
    if (note.run) runs.resume(session, note.run);
    signals.noteSpawn(id);
    onTaken(id, session, note);
    read(id, session, terminal, { info, screen, from, readBefore: note.at });
    return { id, session };
  }

  /** The output from the time without an app, and after it the live one. */
  function read(id, session, terminal, { info, screen, from, readBefore }) {
    const older = [];
    let isLive = false;
    let done;
    returning.set(id, new Promise((resolve) => { done = resolve; }));

    function goLive() {
      isLive = true;
      handover.resume(session, { screen: screen?.data, older: older.join(''), isWhole: !!screen || from === 0 });
      if (!info.exit) ready(); // else its end is on the way
    }

    function ready() {
      returning.delete(id);
      done();
    }

    listenTo(id, session, {
      onData: (tell) => terminal.onData((data) => {
        if (isLive) { tell(data); return; }
        older.push(data);
        if (terminal.position <= readBefore) {
          noteScreen(session, data);
          keepOutput(session, data, maxBuffer);
        } else tell(data);
        if (terminal.position >= info.next) goLive();
      }),
      onExit: (tell) => terminal.onExit((exit) => {
        if (!isLive) goLive();
        // For the window that had it. One that ends later, with no window, is gone from the list as ever.
        const isAwaited = busy || [...windows.values()].some((list) => list.includes(id));
        if (isAwaited && !session.stopRequested) noteEnd(id, session, info, exit);
        tell(exit);
        ready();
      }),
      on: (name, listener) => terminal.on(name, listener),
    });
    if (from >= info.next) goLive();
  }

  function noteEnd(id, session, { cols, rows, exit }, { exitCode, signal, lost }) {
    ended.set(id, {
      sessionId: id, projectPath: session.projectPath, type: session.isPlainTerminal ? 'terminal' : undefined,
      history: handover.textOf(session), cols, rows, exitCode, signal, lost, at: exit?.endedAt || now(),
    });
  }

  /** Whether the session ended a turn while nobody looked. Then its end was then, and not now. */
  function correctTurn(session, began) {
    const away = session?.away;
    if (!away || !(away.doneAt >= began) || session.sig?.needsYou) return false;
    const at = session._cli?.at;
    if (Number.isFinite(at) && at < away.doneAt) {
      away.workedMs = Math.max(0, away.workedMs - (away.doneAt - at));
      away.doneAt = away.stoppedAt = at;
    }
    return true;
  }

  // --- The windows ---

  /** This window had these sessions. The running ones are its own again, before its page asks. */
  function show(windowId, list) {
    windows.set(windowId, list);
    for (const id of list) if (sessions.has(id)) registry.setOwner(id, windowId);
  }

  /** What a window's page has to show besides the running ones: { ended }, once. Null for every other window. */
  function take(windowId) {
    const list = windows.get(windowId);
    if (!list) return null;
    windows.delete(windowId);
    const found = list.map((id) => ended.get(id)).filter(Boolean);
    for (const { sessionId } of found) ended.delete(sessionId);
    return { ended: found };
  }

  return {
    start, show, take,
    ids: () => [...ids],
    isBusy: () => !!busy,
    /** To be waited for before this session is opened, or null: it may be one of those that come back. */
    waitFor: (id) => returning.get(id) || (busy && !sessions.has(id) ? busy : null),
    /** { state, count, reason } when sessions from before could not be taken over. */
    trouble: () => trouble,
  };
}

module.exports = { createKeptReturn, transcriptsIn, LIMIT_MS };
