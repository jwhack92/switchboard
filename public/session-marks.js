// The marks this window keeps per session (attentionSessions and the ones next
// to it in app.js), and which of them end with the session.

/**
 * Forgets the marks of sessions that have ended. By id and not by sidebar row:
 * a session that a filter hides has no row.
 */
function dropEndedMarks({ attention, busy, away, ready }, isAlive) {
  for (const marks of [attention, busy, away, ready]) {
    for (const id of [...marks.keys()]) {
      if (!isAlive(id)) marks.delete(id);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { dropEndedMarks };
