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
  const returning = new Map(); // id of a window that was opened again -> { record, isTaken }, until it is closed

  const idNow = (sessionId) => {
    const { id, session } = find(sessionId);
    return session && !session.exited ? id : null;
  };
  /** The sessions of a record that still run and that no window shows. */
  const waiting = (record) => [...new Set(record.sessions.map(idNow))].filter((id) => id && !isShown(id));

  /** Newest last. One whose window is open again, but whose page has not asked yet, counts as closed: that window shows nothing. */
  const everyRecord = () => [...closedWindows, ...[...returning.values()].filter(({ isTaken }) => !isTaken).map(({ record }) => record)];

  /** The newest closed window that has something to bring back. The empty ones are dropped. */
  function newest() {
    while (closedWindows.length && !waiting(closedWindows.at(-1)).length) closedWindows.pop();
    return closedWindows.at(-1) || null;
  }

  return {
    closed(windowId, record) {
      // Closed before its page had shown them all: the others were its own just the same.
      const had = returning.get(windowId)?.record;
      returning.delete(windowId);
      const sessions = had ? [...new Set([...record.sessions, ...waiting(had)])] : record.sessions;
      if (!sessions.length) return;
      closedWindows.push({ ...record, bounds: record.bounds || had?.bounds || null, sessions, activeSessionId: record.activeSessionId || had?.activeSessionId || null, id: windowId });
      while (closedWindows.length > CLOSED_MAX) {
        // First one that has nothing to bring back: its place is taken for nothing.
        const empty = closedWindows.findIndex((one) => !waiting(one).length);
        closedWindows.splice(Math.max(0, empty), 1);
      }
    },
    last: () => { const record = newest(); return record ? waiting(record).length : 0; },
    all: () => {
      const named = new Set(); // a session is in one window: the one that was closed last
      return everyRecord().reverse().map((record) => {
        const sessions = waiting(record).filter((id) => !named.has(id));
        for (const id of sessions) named.add(id);
        return { id: record.id, bounds: record.bounds, activeSessionId: record.activeSessionId && idNow(record.activeSessionId), sessions };
      }).filter(({ sessions }) => sessions.length).reverse();
    },
    placeOf(sessionId) {
      const record = everyRecord().findLast(({ sessions }) => sessions.some((id) => find(id).id === sessionId));
      return record ? { id: record.id, bounds: record.bounds, activeSessionId: record.activeSessionId && find(record.activeSessionId).id } : null;
    },
    reopen(createWindow) {
      const record = newest();
      if (!record) return false;
      closedWindows.pop();
      returning.set(createWindow(record.bounds).id, { record, isTaken: false });
      return true;
    },
    take(windowId) {
      const one = returning.get(windowId);
      if (!one || one.isTaken) return null;
      one.isTaken = true;
      const { record } = one;
      return { sessions: waiting(record), activeSessionId: record.activeSessionId && idNow(record.activeSessionId) };
    },
  };
}

module.exports = { createWindowReturn, CLOSED_MAX };
