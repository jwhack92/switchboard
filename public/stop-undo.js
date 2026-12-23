// stop-undo.js: a session that rests at an empty prompt is stopped without a question, for nothing
// is lost by it: its conversation stays, and Undo starts it again. To end five that were finished
// took ten clicks, five of them on "Stop?" with nothing under it.
//
//   mayStop(session, id)   whether the one that rests may be stopped unasked (confirmAndStopSession in app.js)
//   stopped(id, wasShown)   it was: the status bar says so, with Undo
//   has(id), undo(id)      for the row in Processes (process-view.js), which lies over the status bar
//
// Whether it rests is what "Archive" goes by too (archiveAsks): it is seen in this window, and
// where that cannot be seen, the question comes as before. Main looks once more in the moment of
// the stop, and can still have the user asked (stop-rest.js in the root).
//
// Reads when called: StopWords, sessionSignals (signals-client.js), sessionNameOf, sessionMap, activePtyIds, openSession (app.js),
// showStatusNote, clearStatusNote (status-note.js).
(function () {
  'use strict';

  const NOTE_MS = 10000;
  const KEPT = 20;
  // The second click of a double-click can hit another session, where the row was before.
  const AGAIN_MS = 600;

  let list = [];           // { id, wasShown, after }, the last one stopped at the end
  let lastAt = -Infinity;

  function mayStop(session, id, now = Date.now()) {
    if (!session || session.type === 'terminal' || session.cloud?.attach || StopWords.isOnlyView(id)) return false;
    // Remote Control ends with it, and comes back at another address.
    if (now - lastAt < AGAIN_MS || StopWords.loses(session, id) || sessionSignals.get(id)?.remote) return false;
    lastAt = now;
    return true;
  }

  /** Those that can still be brought back: not one that runs again, or whose row is gone, for nothing was said in it. */
  const usable = () => (list = list.filter(({ id }) => sessionMap.has(id) && !activePtyIds.has(id)));
  const has = (id) => usable().some((one) => one.id === id);

  function stopped(id, wasShown) {
    const name = sessionNameOf(id) || 'New session';
    list = [...list.filter((one) => one.id !== id), { id, wasShown, after: activeSessionId }].slice(-KEPT);
    showStatusNote({ key: 'stopped', text: `Stopped “${name}”`, ms: NOTE_MS, action: { label: 'Undo', run: () => undo(id) } });
  }

  /** Starts it again with what was chosen for it. It comes on screen when it was there, and the user has not gone on to another one since. */
  async function undo(id) {
    const one = usable().find((each) => each.id === id);
    if (!one) { showStatusNote({ key: 'stopped', text: 'Nothing to bring back: it runs again, or nothing was said in it', ms: NOTE_MS }); return; }
    list = list.filter((each) => each !== one);
    clearStatusNote('stopped');    // pressed in Processes
    await openSession(sessionMap.get(id), undefined, { focus: one.wasShown && activeSessionId === one.after });
  }

  const api = { mayStop, stopped, has, undo };
  if (typeof window !== 'undefined') window.StopUndo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
