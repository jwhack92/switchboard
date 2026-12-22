'use strict';

/** When a session was last used, in ms. 0 when it does not say. */
const timeOf = (session) => new Date(session?.modified || 0).getTime() || 0;

/**
 * Sorts sessions in place, the newest first. Each date is read once: read in the comparison, the
 * dates of 2000 sessions took more time than all the rest of the list.
 */
function newestFirst(sessions) {
  const times = new Map(sessions.map((session) => [session, timeOf(session)]));
  return sessions.sort((a, b) => times.get(b) - times.get(a));
}

module.exports = { timeOf, newestFirst };
