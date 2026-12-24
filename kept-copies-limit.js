'use strict';
// kept-copies-limit.js: what main does about the limit for the copies of sessions
// (session-keep.js) besides the deleting, which is the worker's (session-copies.js): what is
// said of it and how often, and when one that could not be deleted is tried again.

const RETRY_MS = 10 * 60 * 1000;
const RETRIES = 3;
const QUIET_AFTER_MS = 60 * 60 * 1000;

/**
 * One line for one window, and none within an hour of the last. tell() asks a window to take
 * it; one that is still loading takes it by itself.
 */
function createLimitNews({ now, tell }) {
  let saidMs = null;
  let wasStuck = false; // that nothing may go is said when it begins, not again while it lasts
  let note = null;
  return {
    /** After a run. count, bytes: of the copies it deleted; stuck: there is no room, and none may go; isComing: from the next start on some do. */
    ended({ count, bytes, stuck = false, isComing = false, limitGb }) {
      if (!stuck) wasStuck = false;
      if (!count && !isComing && (!stuck || wasStuck)) return;
      // A clock that was set back must not keep it quiet for longer.
      if (saidMs !== null && now() >= saidMs && now() - saidMs < QUIET_AFTER_MS) return;
      saidMs = now();
      wasStuck = stuck;
      note = { count, bytes, stuck, limitGb, ...(isComing && { isComing }) };
      tell();
    },
    take() { const taken = note; note = null; return taken; },
  };
}

/** Runs again after some minutes when something could not be deleted, a few times: a virus scanner is done by then, a read-only disk stays one. */
function createRetry({ again, setTimer, clearTimer }) {
  let timer = null;
  let tries = 0;
  const stop = () => { clearTimer(timer); timer = null; };
  return {
    ended(failed) {
      if (!failed) { stop(); tries = 0; return; }
      if (timer || tries === RETRIES) return;
      tries++;
      timer = setTimer(() => { timer = null; again(); }, RETRY_MS);
      timer.unref?.();
    },
    stop,
  };
}

module.exports = { createLimitNews, createRetry, RETRY_MS, RETRIES, QUIET_AFTER_MS };
