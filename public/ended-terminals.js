'use strict';
// --- The terminal of a session that died, after it was read ---
//
// A session that dies stays in its terminal, behind a line with the exit code,
// so that its last words can be read (app.js, onProcessExited). Dismiss in the
// list says that they were, and so does a new start of the session in another
// window: main then takes the exit back. The terminal had no way out but a click
// on the session, so every session that ever died here kept one, unseen, until
// the window was closed.
//
// What is on screen stays there, also after Dismiss, until something else is shown.
//
// Depends on globals: openSessions, activeSessionId, destroySession, gridCards.
// signals-client.js tells it of each change.

(function (root) {
  const read = new Set(); // the terminals (their records in openSessions) whose end was dismissed

  /** Main's signals of a session before and after a change. */
  function signalChanged(sessionId, before, after) {
    if (!before?.exit || after?.exit || typeof openSessions === 'undefined') return;
    const entry = openSessions.get(sessionId);
    if (!entry?.closed) return;
    read.add(entry);
    letGo();
  }

  /** Called whenever another session, or none, comes on screen. */
  function letGo() {
    if (!read.size) return;
    const open = new Map([...openSessions].map(([id, entry]) => [entry, id]));
    for (const entry of [...read]) {
      const id = open.get(entry);
      if (id !== undefined && (id === activeSessionId || gridCards.has(id))) continue;
      read.delete(entry);
      if (id !== undefined) destroySession(id);
    }
  }

  root.EndedTerminals = { signalChanged, letGo };
})(window);
