'use strict';
// session-attempts-in.js: the sessions of one attempt (session-attempts.js): all
// that ran in its folder, the one that was used last first. Pure.

const { samePathKey } = require('./public/worktree-groups');

const keyOf = (folder) => samePathKey(String(folder || '')).replace(/[\\/]+$/, '');

/** cached: the rows of the index. active: the live list of main.js, id -> record. */
function sessionsIn(folder, cached, active) {
  const key = keyOf(folder);
  const at = new Map(); // id -> when it was used
  for (const { sessionId, projectPath, modified } of cached) if (keyOf(projectPath) === key) at.set(sessionId, Date.parse(modified) || 0);
  for (const [id, session] of active) {
    if (!session.exited && !session.isPlainTerminal && keyOf(session.projectPath) === key) at.set(session.realSessionId || id, Infinity);
  }
  return [...at].sort((a, b) => (a[1] === b[1] ? 0 : b[1] - a[1])).map(([id]) => id);
}

module.exports = { sessionsIn };
