'use strict';
// What main knows about each session that every window has to show: needs you,
// busy and busy-since, the kept exit, stop state, fault link, spawn time,
// workflow counts, agents and shells (session-work.js), its list of tasks
// (session-tasks.js), the hook's turn marker, whether its turn is over although it
// says "busy" (turn-end.js), and the link to Remote Control.
//
// A live session's signals sit on its record (session.sig), so a re-key, which
// moves the record to the new id, carries them. A kept exit has no record any
// more and is held here by id.
//
// needsYou is the one place that says a question is open. Whether it calls for the
// user now, for the session may be set aside (session-aside.js), callsUser() in
// public/session-state.js says: every pill, count, notification, list and shortcut
// goes by that. Looking at the session
// does not end it. While Claude Code's status file speaks for the session
// (cli-status.js), the file alone says when a question is over: a key may have
// answered the first of two, and a screen may be behind. Without one, three things
// end it: the CLI works again, the user presses a key that answers, or the owner
// window reads a screen that asks nothing. _asked on the record holds the
// texts of the questions since the CLI last worked: it repeats an open question
// minutes later, when the time since the idle title no longer tells it from a
// finished turn (harnesses/claude.js classifyNotification).

const path = require('path');
const { callsUser } = require('./public/session-state.js');
const { turnEndNow } = require('./turn-end');

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The hook's reader contract: read its state file 500 ms apart or slower. */
const READ_FLOOR_MS = 500;
const ENTER_READ_MS = 1500;
/**
 * One key that answers or dismisses a question: Enter, Esc, Ctrl+C or the number
 * of an option. Moving through the options is no answer. A permission that is
 * refused starts no new work, so waiting for "busy" alone would leave it marked.
 */
const ANSWER_KEY = /^[\r\x1b\x03\d]$/;
const DISMISS_KEY = /^[\x1b\x03]$/;
/** What is pasted stands at the prompt, its line ends too. The Enter comes after it. */
const PASTED = /\x1b\[200~[\s\S]*?\x1b\[201~/g;
/** A marker nobody has said a word about is read again after this long all the same. */
const MARKER_RECHECK_MS = 60000;

/** Same rule as wasIntentionalExit in public/terminal-manager.js. */
function isIntentionalExit({ exitCode, signal, stopRequested }) {
  if (stopRequested) return true;
  return exitCode === 0 && !signal;
}

/** The hook's state file as ms, or null when it does not say when the last turn stopped. */
function parseTurnMarker(json) {
  if (!json || typeof json !== 'object') return null;
  const { last_prompt_at: prompt, last_stop_at: stop } = json;
  if (!Number.isFinite(stop) || !(prompt === null || Number.isFinite(prompt))) return null;
  return { promptAtMs: prompt === null ? null : Math.round(prompt * 1000), stopAtMs: Math.round(stop * 1000) };
}

/**
 * { ok: true, marker } when the file answered (no file, or no usable fields, is
 * marker null); { ok: false } when it could not be read just now.
 */
function readTurnMarkerFile(dir, id, { fs = require('fs'), idRe = ID_RE } = {}) {
  if (typeof id !== 'string' || !idRe.test(id)) return { ok: true, marker: null };
  try {
    const json = JSON.parse(fs.readFileSync(path.join(dir, id + '.state.json'), 'utf8'));
    return { ok: true, marker: parseTurnMarker(json) };
  } catch (err) {
    return { ok: !!err && err.code === 'ENOENT', marker: null };
  }
}

// public/session-state.js holds the value, so main and every window use one.
function turnLagMs() {
  try { return require('./public/session-state.js').TURN_LAG_MS || 2000; } catch { return 2000; }
}

function sigOf(session) {
  if (!session.sig) {
    session.sig = {
      busy: false, busySinceMs: null, needsYou: false, needsYouSinceMs: null, movedOn: true, turn: null, lastReadAtMs: null, readId: null,
      markerChanged: true, enterTimer: null,
    };
  }
  return session.sig;
}

/** The id the session has now: the key, until a re-key gives the record another. */
const currentId = (session, key) => session.realSessionId || key;

/**
 * statusFile: cli-status.js. knows(session): its file decides; look(session): read it again.
 * nameOf(id)   the name of a session, or ''. Asked only for one that calls the user: a session
 *   without a conversation is in no list of the other windows (sidebar-layout.js).
 * turnEndedMs(session)   when its last turn ended, by its transcript, or null (session-work.js)
 * aside: session-aside.js. of(id), ids(), began(id), and news(id, kind), true when that brings the session back.
 */
function createSessionSignals({
  activeSessions, stopStateOf, faults,
  workflowsOf = () => null,
  workOf = () => null,
  tasksOf = () => null,
  turnEndedMs = () => null,
  nameOf = () => '',
  onChange = () => {},
  readTurnMarker = () => ({ ok: true, marker: null }),
  statusFile = { knows: () => false, look() {} },
  aside = { of: () => null, ids: () => [], news: () => false, began() {} },
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  // id -> { exit, priorIds, spawnedAtMs }. One object under several ids is one exit.
  const exits = new Map();

  function faultList() {
    try { return faults().filter((f) => !f.dismissed && f.sessionId); } catch { return []; }
  }

  /** The newest undismissed fault naming one of the ids; faults() is newest first. */
  function faultIdFor(ids, list) {
    const found = list.find((f) => ids.includes(f.sessionId));
    return found ? found.id : null;
  }

  /**
   * { overMs } when no turn of the main conversation runs, whatever its program says of itself;
   * { isUnsure } when that was so and may not be any more; else null. For who wants to type into it.
   */
  function turnEnd(key, session) {
    if (!readable(session)) return null;
    const { sig, _cli: cli } = session;
    // Its file has the time of the change itself. That of the title is of this run of the app, or was kept (kept-note.js).
    const busyMs = cli?.status ? (cli.status === 'busy' ? cli.at ?? Infinity : null) : (sig?.busy ? session._busySince ?? sig.busySinceMs : null);
    const endedMs = turnEndedMs(session);
    // Two programs write into one transcript (cli-status.js): nobody can say whose turn has ended.
    if (cli?.shared && endedMs) return { isUnsure: true };
    return turnEndNow({
      endedMs, enterMs: sig?.enterAtMs ?? 0, busyMs, nowMs: now(),
      promptMs: (sig?.turn?.id === currentId(session, key) && sig.turn.promptAtMs) || 0,
    });
  }

  /** Whether a turn of it runs, or may run: mayBeInTurn() of public/session-state.js for its record. */
  const inTurn = (key, session) => !!session.sig?.busy && !turnEnd(key, session)?.overMs;

  const looksAgain = new WeakSet(); // records with a timer below

  /** Nothing else happens when the doubt ends by itself, so the windows are told then. */
  function lookAgain(session, untilMs) {
    if (!Number.isFinite(untilMs) || looksAgain.has(session)) return;
    looksAgain.add(session);
    setTimer(() => {
      looksAgain.delete(session);
      const key = keyOfRecord(session);
      if (key !== null) changed(key); // with a new doubt, entryFrom looks again
    }, Math.max(0, untilMs - now()) + 50)?.unref?.();
  }

  /** An earlier id of a live session, or of one whose exit is kept. */
  function heldUnderNewerId(id) {
    for (const session of activeSessions.values()) {
      if (session.realSessionId === id || (session.priorIds || []).includes(id)) return true;
    }
    return [...exits.values()].some((kept) => kept.priorIds.includes(id));
  }

  /** The database may be in use or damaged: then without a name. */
  function titleOf(id, projectPath) {
    let name = '';
    try { name = nameOf(id); } catch {}
    return { name, projectPath: projectPath ?? null };
  }

  function entryFrom(key, list) {
    if (typeof key !== 'string' || !key) return null;
    const session = activeSessions.get(key);
    const resting = {
      live: false, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
      spawnedAtMs: null, isTerminal: false, priorIds: [], workflows: null, work: null, turn: null, aside: aside.of(key),
    };
    if (!session) {
      const kept = exits.get(key);
      if (kept) {
        return {
          ...resting, exit: { ...kept.exit }, spawnedAtMs: kept.spawnedAtMs, priorIds: [...kept.priorIds],
          faultId: faultIdFor([key, ...kept.priorIds], list), title: titleOf(key, kept.projectPath),
        };
      }
      // The fault of an earlier id shows on the session's own entry, not a second time here.
      const faultId = heldUnderNewerId(key) ? null : faultIdFor([key], list);
      return faultId === null && !resting.aside ? null : { ...resting, faultId };
    }
    const sig = session.sig || {};
    const stop = stopStateOf(session);
    const tasks = readable(session) ? tasksOf(key, session) : null;
    const turn = sig.turn && sig.turn.id === currentId(session, key) ? sig.turn : null;
    const end = turnEnd(key, session);
    if (end?.isUnsure && sig.busy) lookAgain(session, end.untilMs);
    return {
      ...resting,
      live: !session.exited,
      busy: !!sig.busy,
      busySinceMs: sig.busy ? sig.busySinceMs : null,
      needsYou: !!sig.needsYou && !session.exited,
      stop: stop === 'stalled' || stop === 'failed' ? stop : null,
      faultId: faultIdFor([key, session.realSessionId, ...(session.priorIds || [])], list),
      spawnedAtMs: session._openedAt ?? null,
      isTerminal: !!session.isPlainTerminal,
      priorIds: [...(session.priorIds || [])],
      workflows: !session.isPlainTerminal && !session.exited ? workflowsOf(key, session) : null,
      work: !session.isPlainTerminal && !session.exited ? workOf(key, session) : null,
      turn: turn ? { promptAtMs: turn.promptAtMs, stopAtMs: turn.stopAtMs, readAtMs: turn.readAtMs } : null,
      ...(end?.overMs && { turnOverMs: end.overMs }),
      ...(end?.isUnsure && sig.busy && { turnUnsure: true }),
      ...(tasks && { tasks }),
      ...(sig.remote && !session.exited && { remote: { ...sig.remote } }),
      ...(sig.limit && !session.exited && { limit: { untilMs: sig.limit.untilMs, ...(sig.limit.goOn && { goOn: true }) } }),
      ...(sig.failed && !session.exited && { failed: sig.failed }),
      ...(sig.unsent && !session.exited && { unsent: true }),
      ...(sig.needsYou && !session.exited && { title: titleOf(key, session.projectPath), needsYouSinceMs: sig.needsYouSinceMs }),
    };
  }

  const entry = (key) => entryFrom(key, faultList());

  function snapshot() {
    const list = faultList();
    const ids = new Set([...activeSessions.keys(), ...exits.keys(), ...list.map((f) => f.sessionId), ...aside.ids()]);
    const pairs = [];
    for (const id of ids) {
      const e = entryFrom(id, list);
      if (e) pairs.push([id, e]);
    }
    return Object.fromEntries(pairs);
  }

  const changed = (sessionId) => { onChange(sessionId, entry(sessionId)); };

  /** Removes the exit kept under id, and under every other id it was kept under. */
  function dropExit(id) {
    const kept = exits.get(id);
    if (!kept) return [];
    const ids = [...exits.keys()].filter((key) => exits.get(key) === kept);
    for (const key of ids) exits.delete(key);
    return ids;
  }

  /** Reads one record's turn marker. True when what the windows would show from it changed. */
  function refreshTurn(key, session) {
    const sig = sigOf(session);
    const since = sig.lastReadAtMs === null ? null : now() - sig.lastReadAtMs;
    if (since !== null && since >= 0 && since < READ_FLOOR_MS) return false;
    const id = currentId(session, key);
    let read;
    try { read = readTurnMarker(id); } catch { read = { ok: false }; }
    const at = now();
    sig.lastReadAtMs = at;
    sig.readId = id;
    sig.markerChanged = !read.ok;
    if (!read.ok) return false;                    // keep the last good marker
    const before = sig.turn;
    const marker = read.marker;
    sig.turn = marker ? { id, promptAtMs: marker.promptAtMs, stopAtMs: marker.stopAtMs, readAtMs: at } : null;
    if (!before || !sig.turn) return !!before !== !!sig.turn;
    if (before.id !== id || before.promptAtMs !== marker.promptAtMs || before.stopAtMs !== marker.stopAtMs) return true;
    // Nothing new in the marker, but this read is the first one late enough to
    // overrule a title that went busy after the last stop.
    if (!sig.busy || !(sig.busySinceMs > marker.stopAtMs)) return false;
    const settledAt = sig.busySinceMs + turnLagMs();
    return before.readAtMs < settledAt && at >= settledAt;
  }

  const readable = (session) => !session.isPlainTerminal && !session.exited;

  function refreshTurns() {
    for (const [key, session] of activeSessions) {
      if (readable(session) && refreshTurn(key, session)) changed(key);
    }
  }

  /** Whether a read could bring something new. */
  function turnDue(key, session) {
    const sig = sigOf(session);
    if (sig.markerChanged || sig.lastReadAtMs === null || sig.readId !== currentId(session, key)) return true;
    // A busy title newer than the marker is settled by the first read after the lag.
    if (sig.busy && sig.lastReadAtMs < sig.busySinceMs + turnLagMs()) return true;
    const since = now() - sig.lastReadAtMs;
    return since < 0 || since >= MARKER_RECHECK_MS;
  }

  function refreshDueTurns() {
    for (const [key, session] of activeSessions) {
      if (readable(session) && turnDue(key, session) && refreshTurn(key, session)) changed(key);
    }
  }

  /** The hook has written the state files of these ids; null: of any. */
  function noteMarkers(ids) {
    for (const [key, session] of activeSessions) {
      if (readable(session) && (!ids || ids.includes(currentId(session, key)))) sigOf(session).markerChanged = true;
    }
    refreshDueTurns();
  }

  function keyOfRecord(session) {
    for (const [key, held] of activeSessions) if (held === session) return key;
    return null;
  }

  function noteSpawn(sessionId) {
    const dropped = dropExit(sessionId);
    aside.began(sessionId);
    changed(sessionId);
    for (const id of dropped) if (id !== sessionId) changed(id);
  }

  /** Sets or ends the question, and notes since when it is open. True when that is new. */
  function setNeedsYou(session, needsYou) {
    if (!!session.sig?.needsYou === needsYou) return false;
    const sig = sigOf(session);
    sig.needsYou = needsYou;
    sig.needsYouSinceMs = needsYou ? now() : null;
    if (needsYou) sig.movedOn = false;
    return true;
  }

  /** The session or the user went on: what it asks after this is another question. */
  function answered(session) {
    if (session.sig) session.sig.movedOn = true;
    return setNeedsYou(session, false);
  }

  /** The ids of the sessions that wait for an answer now, plain terminals too. */
  const waitingIds = () => [...activeSessions].filter(([id, session]) => !session.exited
    && callsUser({ needsYou: !!session.sig?.needsYou, aside: aside.of(id) }, now())).map(([id]) => id);

  function noteBusy(session, sessionId, busy) {
    // A program in a plain terminal reports that it works, never reliably that it
    // ended, so there it only answers a question.
    if (session.isPlainTerminal) {
      if (!busy) return;
      session._asked = null;
      if (answered(session)) changed(sessionId);
      return;
    }
    const sig = sigOf(session);
    if (sig.busy === !!busy) return;
    sig.busy = !!busy;
    sig.busySinceMs = sig.busy ? now() : null;
    if (sig.busy) {
      session._asked = null;
      sig.limit = null; // it goes on
      sig.failed = null;
      sig.unsent = false;
      answered(session);
    }
    if (readable(session)) refreshTurn(sessionId, session);
    sig.ended = !sig.busy;
    tellFinished(session, sessionId);
    changed(sessionId);
  }

  /** Its turn has ended, and nothing it started goes on: only then has it finished. */
  function tellFinished(session, sessionId) {
    if (!session.sig?.ended || workOf(sessionId, session)?.agents > 0) return;
    session.sig.ended = false;
    aside.news(sessionId, 'finished');
  }

  /**
   * While a workflow runs a turn begins and ends without a word of its program, which says "busy" all along. What
   * was said of the turn before is over then, as in noteBusy. Not the text at its prompt: most of these turns begin by themselves.
   */
  function noteTurn(session) {
    const { sig } = session;
    if (!sig) return;
    const endedMs = turnEndedMs(session);
    if (sig.busy && sig.endedMs && sig.endedMs !== endedMs) {
      sig.limit = null;
      sig.failed = null;
    }
    sig.endedMs = endedMs;
  }

  /** Its agents or shells are others now, or a turn has begun or ended (session-work.js). */
  function noteWork(sessionId) {
    const session = activeSessions.get(sessionId);
    if (session) {
      noteTurn(session);
      tellFinished(session, sessionId);
    }
    changed(sessionId);
  }

  /**
   * A question is open now. A new one brings a session that is set aside back; the
   * same one does not when it is announced again or drawn anew. Returns whether
   * the windows have to be told.
   */
  function asks(session, sessionId, isNew) {
    const opened = setNeedsYou(session, true);
    return (isNew && aside.news(sessionId, 'question')) || opened;
  }

  /** The session asked something; `text` is the harness's wording of the notice. */
  function noteNeedsYou(session, sessionId, text) {
    if (session.exited) return;
    // An open question is announced again in the same words, by the terminal and by the status file.
    const isNew = sigOf(session).movedOn
      || !!(text && session._asked?.size && !session._asked.has(text));
    if (text) (session._asked || (session._asked = new Set())).add(text);
    if (asks(session, sessionId, isNew)) changed(sessionId);
  }

  /** The question is gone, whether or not work goes on. */
  function noteAnswered(session, sessionId) {
    session._asked = null;
    if (answered(session)) changed(sessionId);
  }

  /**
   * What the owner window read off an idle session's screen. Only a positive
   * answer counts: 'unknown' leaves needs-you as it was. While the status file
   * decides, a screen that disagrees is only a reason to read the file again: the
   * file tells of a question before its box is drawn.
   */
  function noteScreen(sessionId, state) {
    const session = activeSessions.get(sessionId);
    if (!session || !readable(session)) return;
    const sig = sigOf(session);
    if (inTurn(sessionId, session) || !['question', 'empty', 'draft'].includes(state)) return;
    const needsYou = state === 'question';
    if (sig.needsYou === needsYou) return;
    if (statusFile.knows(session)) { statusFile.look(session); return; }
    if (needsYou ? asks(session, sessionId, sig.movedOn) : setNeedsYou(session, false)) changed(sessionId);
  }

  /** remote: { address, cols, fromFile } while it is connected to Remote Control, with address null when nobody knows it. Or null (remote-link.js). */
  function noteRemote(session, sessionId, remote) {
    if (!readable(session)) return;
    const sig = sigOf(session);
    if (!!sig.remote === !!remote && sig.remote?.address === remote?.address && sig.remote?.fromFile === remote?.fromFile) return;
    sig.remote = remote;
    changed(sessionId);
  }

  /** It stopped at a limit of the plan (plan-use.js). limit: { which, atMs, textMs, untilMs, goOn }. Ends when it works again. */
  function noteLimit(session, sessionId, limit) {
    if (!readable(session)) return;
    sigOf(session).limit = limit;
    changed(sessionId);
  }

  /** The service ended its turn, and not at a limit (plan-use.js looks). text: what Claude Code said of it. Ends when it works again. */
  function noteFailed(session, sessionId, text) {
    if (!readable(session)) return;
    const sig = sigOf(session);
    if (!sig.failed) sig.failedAtMs = now();   // which failure it is (message-all.js)
    sig.failed = text;
    changed(sessionId);
  }

  /**
   * Text stands at its prompt that was not sent, and nobody looks at it (public/unsent-text.js). Ends when it works.
   * isLeft: its page goes, so also what was typed while it works: the next page knows of no keys.
   */
  function noteUnsent(sessionId, unsent, isLeft = false) {
    const session = activeSessions.get(sessionId);
    if (!session || !readable(session)) return;
    const sig = sigOf(session);
    if (!!sig.unsent === unsent || (unsent && !isLeft && inTurn(sessionId, session))) return;
    sig.unsent = unsent;
    changed(sessionId);
  }

  /**
   * What the user typed. A key that answers ends needs-you at once, unless the
   * status file decides, which says at once what the key did; when it only
   * led to a next question, noteScreen brings it back at the next check. An Enter
   * is also a reason to read the turn marker soon, never a state of its own.
   */
  function noteInput(session, sessionId, data) {
    if (session.exited || typeof data !== 'string') return;
    if (ANSWER_KEY.test(data)) {
      // For session-answer.js: what is asked after it can have the same words.
      const sig = sigOf(session);
      sig.answers = { count: (sig.answers?.count || 0) + 1, atMs: now(), mark: session.outputMark };
      if (!statusFile.knows(session)) {
        if (DISMISS_KEY.test(data)) session._asked = null;
        if (answered(session)) changed(sessionId);
      } else sigOf(session).movedOn = true; // the file may tell of the next question with no work in between
    }
    if (session.isPlainTerminal || !data.includes('\r')) return;
    const sig = sigOf(session);
    if (data.replace(PASTED, '').includes('\r')) {
      const wasOver = !!turnEnd(sessionId, session)?.overMs;
      sig.enterAtMs = now();
      if (wasOver) changed(sessionId); // it can have begun a turn
    }
    if (sig.enterTimer) return;
    sig.enterTimer = setTimer(() => {
      sig.enterTimer = null;
      const key = keyOfRecord(session);
      if (key !== null && readable(session) && refreshTurn(key, session)) changed(key);
    }, ENTER_READ_MS);
  }

  /** ids: every id the ended session was known by; main has deleted its record. */
  function noteExit(session, ids, { exitCode, signal, stopRequested }) {
    if (session.sig && session.sig.enterTimer) {
      clearTimer(session.sig.enterTimer);
      session.sig.enterTimer = null;
    }
    const keep = !session.isPlainTerminal && !isIntentionalExit({ exitCode, signal, stopRequested });
    const kept = keep && {
      exit: { code: exitCode ?? null, signal: signal ?? null, atMs: session.endedAtMs ?? now() },
      priorIds: [...(session.priorIds || [])],
      spawnedAtMs: session._openedAt ?? null,
      projectPath: session.projectPath ?? null,
    };
    const touched = new Set(ids);
    for (const id of ids) for (const dropped of dropExit(id)) touched.add(dropped);
    if (kept) for (const id of ids) exits.set(id, kept);
    for (const id of touched) changed(id);
  }

  function dismissExit(sessionId) {
    const dropped = dropExit(sessionId);
    for (const id of dropped) changed(id);
    return dropped.length > 0;
  }

  return {
    noteSpawn, noteBusy, noteWork, noteNeedsYou, noteAnswered, noteScreen, noteRemote, noteLimit, noteFailed, noteUnsent, noteInput, noteExit, dismissExit, waitingIds,
    refreshTurns, refreshDueTurns, noteMarkers, turnEnd, inTurn, changed, entry, snapshot,
  };
}

module.exports = { createSessionSignals, isIntentionalExit, parseTurnMarker, readTurnMarkerFile };
