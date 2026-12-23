// The marks this window keeps per session (attentionSessions and the ones next
// to it in app.js), and which of them end with the session. And everything else
// it keeps by session id, which ends when the session is in no list any more.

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

/**
 * Takes the sessions out of `kept`, a list of Maps by session id, that this
 * window has nowhere else: their transcript was deleted, their project hidden,
 * or they ended without one. lists: arrays of sessions. held: ids that stay.
 * Returns the ids that went.
 */
function dropGoneSessions(kept, { lists, held }) {
  const known = new Set(held);
  for (const sessions of lists) for (const session of sessions) known.add(session.sessionId);
  const gone = new Set();
  for (const map of kept) {
    for (const id of [...map.keys()]) if (!known.has(id)) { map.delete(id); gone.add(id); }
  }
  return gone;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { dropEndedMarks, dropGoneSessions };
