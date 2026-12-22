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
//
// The start of a launch, in order:
//   startup(mode)       reads the last run's record. Nothing is written before
//                       this, nor until the question below has an answer: the
//                       new launch has no sessions yet, and would write that
//                       over the record it is asking about.
//   accept(windowId)    "reopen them": main makes the extra windows it returns
//                       and names each with assign()
//   dismiss()           "no": the record follows this launch alone
//   take(windowId)      a window fetches its own sessions, once
// A session stays on the waiting list, and so in the record, until
// noteOpened(). A quit partway through a restore loses none of them.

const { buildSnapshot, planRestore } = require('./session-restore-plan');

const SNAPSHOT_DEBOUNCE_MS = 500;

/**
 * readSnapshot()            the record as it was stored, or null
 * writeSnapshot(snapshot)   stores it
 * collect()                 -> { windows, sessions } as buildSnapshot takes them
 * transcriptExists(projectFolder, sessionId)   whether there is a conversation to resume
 * onError(err)              a read or a save that failed; nothing here throws
 */
function createRestoreController({ readSnapshot, writeSnapshot, collect, transcriptExists, setTimeout, clearTimeout, nowIso, onError }) {
  let timer = null;
  let frozen = false;
  let phase = 'starting'; // -> 'waiting' for accept or dismiss -> 'saving'
  let planned = [];       // the windows of the last run, by window index
  let pending = [];       // its sessions not reopened yet: [{ windowIndex, sessionId, projectPath, projectFolder }]
  const windowIds = new Map();      // window index -> the window of this launch that stands for it
  const taken = new Set();          // window indexes whose list was handed out
  const activeByWindow = new Map(); // window id -> the session it shows

  const canSave = () => phase === 'saving' && !frozen;

  function cancelTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function flush() {
    if (!canSave()) return;
    cancelTimer();
    try {
      const { windows, sessions } = collect();
      // Looked up at every save: a window that closes moves the ones after it
      // up. What was waiting for a closed window goes to the first one.
      const positionOf = (index) => Math.max(0, windows.findIndex((w) => w.id === windowIds.get(index)));
      // While the session a window showed last time is still waiting, it is
      // the one to show next time too, not the last one reopened so far.
      const waitingActive = (id) => pending.find((e) => windowIds.get(e.windowIndex) === id
        && planned[e.windowIndex].activeSessionId === e.sessionId)?.sessionId;
      writeSnapshot(buildSnapshot({
        windows: windows.map((w) => ({ ...w, activeSessionId: waitingActive(w.id) || activeByWindow.get(w.id) || null })),
        sessions,
        pending: pending.map((e) => ({ ...e, windowIndex: positionOf(e.windowIndex) })),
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

  function startSaving() {
    phase = 'saving';
    schedule();
  }

  function noteActive(windowId, sessionId) {
    activeByWindow.set(windowId, sessionId);
    schedule();
  }

  /** A session runs again, whoever opened it: it is no longer waiting. */
  function noteOpened(sessionId) {
    const left = pending.filter((entry) => entry.sessionId !== sessionId);
    if (left.length === pending.length) return;
    pending = left;
    if (phase === 'waiting' && !pending.length) startSaving(); // nothing left to ask about
    else schedule();
  }

  /**
   * Call once, before the first window is made. mode: 'ask', 'auto' or 'off'.
   * With 'auto' the caller goes on to accept() as soon as there is a window.
   * plan.windows[0].bounds is the place of the first window; it may be null.
   */
  function startup(mode) {
    let plan = { windows: [], total: 0 };
    if (mode !== 'off') {
      try { plan = planRestore(readSnapshot(), { transcriptExists }); } catch (err) { onError(err); }
    }
    planned = plan.windows;
    pending = planned.flatMap((w, windowIndex) => w.sessions.map((entry) => ({ ...entry, windowIndex })));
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

  /** Returns the extra windows to make: [{ windowIndex, bounds }]. Give each to assign(). */
  function accept(firstWindowId) {
    if (phase !== 'waiting') return [];
    assign(0, firstWindowId);
    startSaving();
    return planned.map(({ bounds }, windowIndex) => ({ windowIndex, bounds }))
      .filter(({ windowIndex }) => windowIndex > 0 && pending.some((e) => e.windowIndex === windowIndex));
  }

  function assign(windowIndex, windowId) {
    windowIds.set(windowIndex, windowId);
  }

  /**
   * The sessions this window reopens: { sessions, activeSessionId }, or null.
   * Handed out once: a window that reloads must not start them again.
   */
  function take(windowId) {
    const index = planned.findIndex((_w, i) => windowIds.get(i) === windowId);
    if (index === -1 || taken.has(index)) return null;
    taken.add(index);
    const sessions = pending.filter((e) => e.windowIndex === index)
      .map(({ sessionId, projectPath, projectFolder }) => ({ sessionId, projectPath, projectFolder }));
    if (!sessions.length) return null;
    const { activeSessionId } = planned[index];
    return { sessions, activeSessionId: sessions.some((e) => e.sessionId === activeSessionId) ? activeSessionId : null };
  }

  function dismiss() {
    if (phase !== 'waiting') return;
    pending = [];
    startSaving();
  }

  return {
    schedule, flush, freeze, isFrozen: () => frozen, noteActive, noteOpened,
    startup, status, accept, assign, take, dismiss,
  };
}

module.exports = { createRestoreController, SNAPSHOT_DEBOUNCE_MS };
