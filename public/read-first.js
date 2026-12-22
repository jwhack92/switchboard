// read-first.js: what a click on the row of a session does (sidebar.js, projects-view.js).
//
// A session that ended by an error keeps its terminal, with the reason in it (app.js,
// onProcessExited). Opening it starts it again and clears that terminal. So when the
// user was elsewhere as it ended, the first click only shows what it printed, and a
// click on the one that is on screen starts it: the last line there says so.
//
// Depends on globals, when called: openSessions, activeSessionId, openSession (app.js),
// showSession (terminal-manager.js), takeViewTurn (view-turn.js).

function openFromRow(session) {
  const entry = openSessions.get(session.sessionId);
  if (!entry?.closed || !entry.exitBanner || session.cloud || activeSessionId === session.sessionId) return openSession(session);
  takeViewTurn();
  return showSession(session.sessionId);
}

if (typeof module !== 'undefined' && module.exports) module.exports = { openFromRow };
