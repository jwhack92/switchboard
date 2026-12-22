// The marks this window keeps per session (attentionSessions and the ones next
// to it in app.js), and which of them end with the session.

/**
 * Forgets the marks of sessions that have ended. By id and not by sidebar row:
 * a session that a filter hides has no row. A row the user marked unread
 * stays marked, it is a reminder and not the end of a turn.
 */
function dropEndedMarks({ attention, busy, away, ready, byHand }, isAlive) {
  for (const marks of [attention, busy, away, ready]) {
    for (const id of [...marks.keys()]) {
      if (!isAlive(id) && !(marks === ready && byHand.has(id))) marks.delete(id);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { dropEndedMarks };
