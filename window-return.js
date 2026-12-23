'use strict';
// window-return.js: which sessions a window gets back.
//
// A window that is closed lets go of its sessions, and they run on. Its page
// was the only place that knew which ones they were, so with ten of them it
// took ten clicks to have them back. Here the last closed windows are kept,
// until the app ends, so that one can be opened again as it was.
//
//   closed(windowId, record)   record: { sessions: [id], activeSessionId, bounds }
//   last()                     how many sessions the newest closed window would bring back
//   all()                      those windows, newest last: { id, bounds, activeSessionId, sessions } (session-restore-plan.js)
//   placeOf(sessionId)         the one this session was in, also when it has just ended: { id, bounds, activeSessionId }, or null
//   reopen(createWindow)       makes that window; false when there is none
//   take(windowId)             what the page of a reopened window attaches to, once
//
// find(sessionId) gives { id, session } under the id the session has now;
// isShown(id) says whether a window shows it: that one keeps it.

const CLOSED_MAX = 5;

function createWindowReturn({ find, isShown }) {
  let closedWindows = []; // newest last
  const returning = new Map(); // window id -> record, until its page asks

  const idNow = (sessionId) => {
    const { id, session } = find(sessionId);
    return session && !session.exited ? id : null;
  };
  /** The sessions of a record that still run and that no window shows. */
  const waiting = (record) => [...new Set(record.sessions.map(idNow))].filter((id) => id && !isShown(id));

  /** The newest closed window that has something to bring back. The empty ones are dropped. */
  function newest() {
    while (closedWindows.length && !waiting(closedWindows.at(-1)).length) closedWindows.pop();
    return closedWindows.at(-1) || null;
  }

  return {
    closed(windowId, record) {
      returning.delete(windowId);
      if (record.sessions.length) closedWindows = [...closedWindows, { ...record, id: windowId }].slice(-CLOSED_MAX);
    },
    last: () => { const record = newest(); return record ? waiting(record).length : 0; },
    all: () => {
      const named = new Set(); // a session is in one window: the one that was closed last
      return closedWindows.toReversed().map((record) => {
        const sessions = waiting(record).filter((id) => !named.has(id));
        for (const id of sessions) named.add(id);
        return { id: record.id, bounds: record.bounds, activeSessionId: record.activeSessionId && idNow(record.activeSessionId), sessions };
      }).filter(({ sessions }) => sessions.length).reverse();
    },
    placeOf(sessionId) {
      const record = closedWindows.findLast(({ sessions }) => sessions.some((id) => find(id).id === sessionId));
      return record ? { id: record.id, bounds: record.bounds, activeSessionId: record.activeSessionId && find(record.activeSessionId).id } : null;
    },
    reopen(createWindow) {
      const record = newest();
      if (!record) return false;
      closedWindows.pop();
      returning.set(createWindow(record.bounds).id, record);
      return true;
    },
    take(windowId) {
      const record = returning.get(windowId);
      if (!record) return null;
      returning.delete(windowId);
      return { sessions: waiting(record), activeSessionId: record.activeSessionId && idNow(record.activeSessionId) };
    },
  };
}

module.exports = { createWindowReturn, CLOSED_MAX };
