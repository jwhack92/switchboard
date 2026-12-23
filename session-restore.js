'use strict';
// session-restore.js: keeps the saved record of the open sessions up to date,
// and at the next start hands the sessions in it back to the windows. What the
// record holds is session-restore-plan.js; this file decides when it is
// written, and which window reopens what.
//
// It is written shortly after every change, not only at quit: a crash or a
// kill runs no quit handler, and then the last such write is all there is.
// When quitting starts, the caller flushes once and freezes: from then on the
// windows and sessions go away one by one, and none of that may be recorded.
// hold() is the same for windows that are only closing: letGo() ends it when
// one of them stays after all, or a new one is made.
//
// The start of a launch, in order:
//   startup(mode)       reads the last run's record. Nothing is written before
//                       this. While the question below has no answer, nothing
//                       is written until a session of this launch is open;
//                       from then on both are in the record, what is open and
//                       what the question is about.
//                       running: sessions that went on without the app. Their
//                       windows are made without a question. unsure: whether
//                       they still run cannot be told. They are only held:
//                       nobody is asked about them, and they stay in the record
//   accept(windowId)    "reopen them": main makes the extra windows it returns
//                       and names each with assign()
//   dismiss()           "no": the record follows this launch alone
//   take(windowId)      a window fetches its own sessions
//   forget(windowId)    "not again": drops those that did not reopen there
// A session stays on the waiting list, and so in the record, until
// noteOpened(). A quit partway through a restore loses none of them.

const { buildSnapshot, planRestore, frontOf, isRecorded } = require('./session-restore-plan');

const SNAPSHOT_DEBOUNCE_MS = 500;

/**
 * readSnapshot()            the record as it was stored, or null
 * writeSnapshot(snapshot)   stores it
 * collect()                 -> { windows, sessions, closed } as buildSnapshot takes them
 * transcriptExists(projectFolder, sessionId)   whether there is a conversation to resume
 * isArchived(sessionId)     the user has put it away
 * onError(err)              a read or a save that failed; nothing here throws
 */
function createRestoreController({ readSnapshot, writeSnapshot, collect, transcriptExists, isArchived = () => false, setTimeout, clearTimeout, nowIso, onError }) {
  let timer = null;
  let frozen = false;
  let held = false;
  let phase = 'starting'; // -> 'waiting' for accept or dismiss -> 'saving'
  let planned = [];       // the windows of the last run, by window index
  let pending = [];       // its sessions not reopened yet: [{ windowIndex, sessionId, projectPath, projectFolder, type }]
  let unreached = [];     // those that may still run, out of reach. As pending, but never reopened
  let lost = [];          // those that ended with the process that kept them: as pending, but by windowId, and with the
                          // place of that window once it is closed: { id, bounds, activeSessionId }
  const windowIds = new Map();      // window index -> the window of this launch that stands for it
  const activeByWindow = new Map(); // window id -> the session it shows
  let savedWhileWaiting = false;

  const canSave = () => phase !== 'starting' && !frozen && !held;

  function cancelTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function flush() {
    if (!canSave()) return;
    cancelTimer();
    try {
      const { windows, sessions, closed = [] } = collect();
      if (phase === 'waiting') {
        // With nothing open yet the stored record is still the whole truth.
        savedWhileWaiting ||= lost.length > 0 || sessions.some(isRecorded);
        if (!savedWhileWaiting) return;
      }
      // Before the answer the last run's first window stands for the oldest one
      // open now, and its other windows are not made: each keeps its own place.
      const isUnmade = (index) => !windowIds.has(index) && (index > 0 || !windows.length);
      const unmade = planned.flatMap((w, index) => (isUnmade(index) && [...pending, ...unreached].some((e) => e.windowIndex === index)
        ? [{ index, bounds: w.bounds, activeSessionId: w.activeSessionId }] : []));
      // Looked up at every save: a window that closes moves the ones after it
      // up. What was waiting for a closed window goes to the first one.
      const positionOf = (index) => {
        const extra = unmade.findIndex((w) => w.index === index);
        return extra === -1 ? Math.max(0, windows.findIndex((w) => w.id === windowIds.get(index))) : windows.length + extra;
      };
      const activeOf = (id, position) => {
        const index = planned.findIndex((_w, i) => (windowIds.size ? windowIds.get(i) === id : i === 0 && position === 0));
        const last = planned[index]?.activeSessionId || null;
        // While the session a window showed last time is still being reopened,
        // it is the one to show next time too, not the last one shown so far.
        if (phase === 'saving' && pending.some((e) => e.windowIndex === index && e.sessionId === last)) return last;
        // Restored sessions open unseen, so until the end of the restore the
        // window has shown nothing.
        return activeByWindow.has(id) ? activeByWindow.get(id) : last;
      };
      // Those that were lost go back to their window, a closed one too: it is made again for them.
      const closedNow = closed.map((w) => ({ ...w }));
      const placeOfLost = ({ windowId, place }) => {
        const windowIndex = Math.max(0, windows.findIndex((w) => w.id === windowId));
        if (!place) return { windowIndex };
        let closedIndex = closedNow.findIndex((w) => w.id === place.id);
        if (closedIndex === -1) closedIndex = closedNow.push({ ...place, sessions: [] }) - 1;
        closedNow[closedIndex].activeSessionId ||= place.activeSessionId; // it may be one of the lost
        return { windowIndex, closedIndex };
      };
      const pendingNow = [
        ...[...pending, ...unreached].map((e) => ({ ...e, windowIndex: positionOf(e.windowIndex) })),
        ...lost.filter((e) => !isArchived(e.sessionId)).map((e) => ({ ...e, ...placeOfLost(e) })),
      ];
      writeSnapshot(buildSnapshot({
        windows: [...windows.map((w, i) => ({ ...w, activeSessionId: activeOf(w.id, i) })), ...unmade],
        sessions,
        closed: closedNow,
        pending: pendingNow,
        nowIso: nowIso(),
      }));
    } catch (err) {
      onError(err);
    }
  }

  // A later call does not move a write that is already waiting. Otherwise
  // changes that keep coming (a window being dragged) would put it off for as
  // long as they last, and a crash would lose all of them.
  function schedule() {
    if (!canSave() || timer) return;
    timer = setTimeout(flush, SNAPSHOT_DEBOUNCE_MS);
  }

  function freeze() {
    cancelTimer();
    frozen = true;
  }

  function hold() {
    cancelTimer();
    held = true;
  }

  function letGo() {
    if (!held) return;
    held = false;
    schedule();
  }

  function startSaving() {
    phase = 'saving';
    schedule();
  }

  function noteActive(windowId, sessionId) {
    activeByWindow.set(windowId, sessionId);
    schedule();
  }

  /** The window is closed: it shows nothing any more, and its id is not given again. bounds: where it was. */
  function windowGone(windowId, bounds = null) {
    const place = { id: windowId, bounds, activeSessionId: activeIn(windowId) };
    const isOfIt = (entry) => entry.windowId === windowId && !entry.place;
    if (lost.some(isOfIt)) {
      lost = lost.map((entry) => (isOfIt(entry) ? { ...entry, place } : entry));
      schedule();
    }
    activeByWindow.delete(windowId);
  }

  /** A session has a new id. */
  function noteRekeyed(oldId, newId) {
    for (const [windowId, id] of activeByWindow) if (id === oldId) noteActive(windowId, newId);
  }

  /** The session a window shows. Until it has shown one, that is the one it showed last time. */
  function activeIn(windowId) {
    if (activeByWindow.has(windowId)) return activeByWindow.get(windowId);
    return planned.find((_w, i) => windowIds.get(i) === windowId)?.activeSessionId || null;
  }

  /**
   * A session runs again, whoever opened it: it is no longer waiting. The
   * returned function takes that back, for a program that did not start.
   */
  function noteOpened(sessionId) {
    unreached = unreached.filter((entry) => entry.sessionId !== sessionId);
    lost = lost.filter((entry) => entry.sessionId !== sessionId);
    const opened = pending.filter((entry) => entry.sessionId === sessionId);
    if (!opened.length) return () => {};
    pending = pending.filter((entry) => entry.sessionId !== sessionId);
    if (phase === 'waiting' && !pending.length) startSaving(); // nothing left to ask about
    else schedule();
    return () => {
      if (pending.some((entry) => entry.sessionId === sessionId)) return;
      pending = [...pending, ...opened];
      schedule();
    };
  }

  /**
   * A session (as collect() gives it) ended because the process that kept it did, and with it all others:
   * nobody wanted that. When the computer shuts down that process can go before the app does. isKept: it may only
   * have stopped answering, and then the next start must not start them again.
   * closedPlace: of one that no window shows, the closed window it was in (window-return.js), or null.
   */
  function noteLost({ id, ownerWindowId, projectPath, projectFolder, isPlainTerminal, ...session }, closedPlace = null) {
    if (!isRecorded({ ...session, isPlainTerminal, exited: false })) return;
    lost.push({ windowId: ownerWindowId, place: ownerWindowId == null ? closedPlace : null, sessionId: id, projectPath, projectFolder, type: isPlainTerminal ? 'terminal' : undefined, isKept: true });
    schedule();
  }

  /** Whether this one of the last run is still to be reopened. Before the record is read nobody knows, so it may be. */
  const waits = (sessionId) => phase === 'starting' || pending.some((entry) => entry.sessionId === sessionId);

  /**
   * Call once, before the first window is made. mode: 'ask', 'auto' or 'off'.
   * With 'auto' the caller goes on to accept() as soon as there is a window.
   * plan.windows[0].bounds is the place of the first window; it may be null.
   * running: the ids of the sessions that went on without the app (kept-return.js).
   */
  function startup(mode, { running = [], unsure = false } = {}) {
    let plan = { windows: [], total: 0 };
    if (mode !== 'off' || running.length || unsure) {
      try { plan = planRestore(readSnapshot(), { transcriptExists, running, unsure, reopens: mode !== 'off' }); } catch (err) { onError(err); }
    }
    planned = plan.windows;
    pending = planned.flatMap((w, windowIndex) => w.sessions.map((entry) => ({ ...entry, windowIndex })));
    unreached = planned.flatMap((w, windowIndex) => w.held.map((entry) => ({ ...entry, windowIndex, isKept: true })));
    if (pending.length) phase = 'waiting';
    else startSaving();
    return { asking: pending.length > 0 && mode !== 'auto', plan };
  }

  /**
   * What to ask, for the one window that asks: the oldest that is open. Null
   * for every other window, and once there is an answer.
   */
  function status(windowId) {
    if (phase !== 'waiting' || collect().windows[0]?.id !== windowId) return null;
    return { sessions: pending.length, windows: new Set(pending.map((e) => e.windowIndex)).size };
  }

  /** Returns the extra windows to make: [{ windowIndex, bounds, isBehind }]. Give each to assign(). */
  function accept(firstWindowId) {
    if (phase !== 'waiting') return [];
    const open = collect().windows;
    // One that is open for sessions that never stopped takes the others too.
    const isThere = (index) => open.some((w) => w.id === windowIds.get(index));
    if (!isThere(0)) assign(0, firstWindowId);
    startSaving();
    const front = frontOf(planned);
    return planned.map(({ bounds }, windowIndex) => ({ windowIndex, bounds, isBehind: windowIndex !== front }))
      .filter(({ windowIndex }) => windowIndex > 0 && !isThere(windowIndex) && pending.some((e) => e.windowIndex === windowIndex));
  }

  function assign(windowIndex, windowId) {
    windowIds.set(windowIndex, windowId);
  }

  /**
   * The sessions this window has yet to reopen: { sessions, activeSessionId },
   * or null. A window that reloads partway gets the rest. One that is being
   * started right then is among them: main attaches to it (launch-gate.js).
   */
  function take(windowId) {
    if (phase === 'waiting') return null; // a window for sessions that never stopped asks before there is an answer
    const index = planned.findIndex((_w, i) => windowIds.get(i) === windowId);
    if (index === -1) return null;
    const sessions = pending.filter((e) => e.windowIndex === index)
      .map(({ windowIndex, ...entry }) => entry);
    if (!sessions.length) return null;
    const { activeSessionId } = planned[index];
    return { sessions, activeSessionId: sessions.some((e) => e.sessionId === activeSessionId) ? activeSessionId : null };
  }

  /** Drops what is still waiting for this window: the next start does not offer it. */
  function forget(windowId) {
    pending = pending.filter((e) => windowIds.get(e.windowIndex) !== windowId);
    schedule();
  }

  function dismiss() {
    if (phase !== 'waiting') return;
    planned = [];
    pending = [];
    startSaving();
  }

  return {
    unreached: () => unreached.map((entry) => entry.sessionId),
    schedule, flush, freeze, hold, letGo, isFrozen: () => frozen || held, noteActive, windowGone, noteRekeyed, activeIn, noteOpened, noteLost, waits,
    startup, status, accept, assign, take, forget, dismiss,
  };
}

module.exports = { createRestoreController, SNAPSHOT_DEBOUNCE_MS };
