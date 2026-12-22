'use strict';
// session-restore.js: keeps the saved record of the open sessions up to date,
// so the next start can offer them again. What the record holds is
// session-restore-plan.js; this file decides when it is written.
//
// It is written shortly after every change, not only at quit: a crash or a
// kill runs no quit handler, and then the last such write is all there is.
// When quitting starts, the caller flushes once and freezes: from then on the
// windows and sessions go away one by one, and none of that may be recorded.

const { buildSnapshot } = require('./session-restore-plan');

const SNAPSHOT_DEBOUNCE_MS = 500;

/**
 * writeSnapshot(snapshot)   stores it
 * collect()                 -> { windows, sessions } as buildSnapshot takes them
 * onError(err)              a save that failed; nothing here throws
 */
function createRestoreController({ writeSnapshot, collect, setTimeout, clearTimeout, nowIso, onError }) {
  let timer = null;
  let frozen = false;
  let pending = [];
  const activeByWindow = new Map(); // window id -> the session it shows

  function cancelTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function flush() {
    if (frozen) return;
    cancelTimer();
    try {
      const { windows, sessions } = collect();
      writeSnapshot(buildSnapshot({
        windows: windows.map((w) => ({ ...w, activeSessionId: activeByWindow.get(w.id) || null })),
        sessions,
        pending,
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
    if (frozen || timer) return;
    timer = setTimeout(flush, SNAPSHOT_DEBOUNCE_MS);
  }

  function freeze() {
    cancelTimer();
    frozen = true;
  }

  function noteActive(windowId, sessionId) {
    activeByWindow.set(windowId, sessionId);
    schedule();
  }

  /** The sessions still waiting to be reopened: [{ windowIndex, sessionId, projectPath, projectFolder }]. */
  function setPending(entries) {
    pending = [...entries];
    schedule();
  }

  function noteOpened(sessionId) {
    pending = pending.filter((entry) => entry.sessionId !== sessionId);
    schedule();
  }

  return { schedule, flush, freeze, isFrozen: () => frozen, noteActive, noteOpened, setPending };
}

module.exports = { createRestoreController, SNAPSHOT_DEBOUNCE_MS };
