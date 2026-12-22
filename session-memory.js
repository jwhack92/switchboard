'use strict';
// session-memory.js: what the status bar says about memory, out of what the
// process view has read (process-view.js).

const os = require('os');

/** { bytes, processes, sessions } of these sessions (measureSessions); bytes is null when none has a number. */
function totalMemory(sessions) {
  // A session started inside another one is in the list of both: each process counts once.
  const byPid = new Map(sessions.flatMap((session) => session.processes).map((p) => [p.pid, p.memoryBytes]));
  return {
    bytes: byPid.size ? [...byPid.values()].reduce((sum, bytes) => sum + bytes, 0) : null,
    processes: byPid.size,
    sessions: sessions.length,
  };
}

/** A name that is shown stays until another session uses clearly more, so that two of a size do not take turns. */
const CLEARLY_MORE = 1.2;

/** { sessionId, bytes } of the session that uses the most, or null. before: the last answer. */
function mostMemory(sessions, before = null) {
  const known = sessions.filter((session) => session.memoryBytes);
  if (!known.length) return null;
  const most = known.reduce((a, b) => (b.memoryBytes > a.memoryBytes ? b : a));
  const still = known.find((session) => session.sessionId === before?.sessionId);
  const { sessionId, memoryBytes: bytes } = still && most.memoryBytes < still.memoryBytes * CLEARLY_MORE ? still : most;
  return { sessionId, bytes };
}

const LOW_SHARE = 0.10;
/** The hint goes again only a little above the limit, so that it does not come and go. */
const ENOUGH_SHARE = 0.12;

/**
 * Whether the computer has little memory left: each call answers { freeBytes, totalBytes } or null.
 * Not on a Mac: there "free" leaves out what the system gives back when it is needed, and is always little.
 */
function createMemoryLow({ platform = process.platform, freemem = os.freemem, totalmem = os.totalmem } = {}) {
  let low = false;
  return () => {
    if (platform === 'darwin') return null;
    const freeBytes = freemem();
    const totalBytes = totalmem();
    low = freeBytes < totalBytes * (low ? ENOUGH_SHARE : LOW_SHARE);
    return low ? { freeBytes, totalBytes } : null;
  };
}

module.exports = { totalMemory, mostMemory, createMemoryLow };
