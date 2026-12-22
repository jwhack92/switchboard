'use strict';
// go-on-queue.js: sends "continue" to the sessions a limit of the plan stopped,
// never to all at once. The limit may not be over: the clock here can be ahead of
// the service's, or the week is used up as well. So one is sent first, and the
// others wait until it really works. When any of them meets a limit again, the
// rest gets nothing.
//
// It types nothing itself: plan-use.js gives it send(), and tells it what became
// of a session (busy, idle, worked, limited).

const BETWEEN_MS = 3000;         // not all sessions in one moment
const WORKS_MS = 20 * 1000;      // a session that meets the limit says so sooner
const NO_ANSWER_MS = 60 * 1000;  // it does not even begin: another one is tried first
const AFTER_IDLE_MS = 5000;      // the end of a turn is read from its transcript in this time

/**
 * send(one)         types it: true when it was sent. one: what add() was given, with its `session`
 * holdMs()          how long nothing may be sent yet (the network after sleep)
 * onAgain(limit, left)   a limit was met again: `left` were not sent
 */
function createGoOnQueue({ send, onAgain, holdMs = () => 0, log, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let waiting = [];
  let run = null; // { sinceMs, again, isProven, current, wake } while one is on its way or others wait

  /** Until then, or until something happened. */
  const pause = (ms) => new Promise((resolve) => {
    const timer = setTimer(() => run.wake(), ms);
    run.wake = () => { clearTimer(timer); run.wake = () => {}; resolve(); };
  });

  /** Whether the session that was just sent really works. */
  async function works(one) {
    while (!run.again && !one.worked) {
      const at = now();
      const until = one.busyAtMs !== null ? one.busyAtMs + WORKS_MS : Math.max(one.sentAtMs + NO_ANSWER_MS, one.idleAtMs + AFTER_IDLE_MS);
      if (until <= at) return one.busyAtMs !== null;
      await pause(Math.min(until - at, NO_ANSWER_MS)); // the clock may be set back
    }
    return !run.again;
  }

  /** Waits that long, whatever happens meanwhile, except a limit. */
  async function rest(ms) {
    for (let left = ms; left > 0 && !run.again;) {
      const began = now();
      await pause(left);
      left -= Math.max(1, now() - began);
    }
  }

  async function go() {
    run = { sinceMs: now(), again: null, isProven: false, current: null, wake() {} };
    while (waiting.length && !run.again) {
      if (holdMs() > 0) { await rest(holdMs()); continue; }
      const one = waiting.shift();
      const current = { session: one.session, sentAtMs: now(), busyAtMs: null, idleAtMs: 0, worked: false };
      run.current = current;
      let sent = false;
      try { sent = await send(one); } catch (err) { log.error('[plan] go on:', err); }
      if (sent && !run.isProven) {
        current.sentAtMs = now();
        run.isProven = await works(current);
      }
      run.current = null;
      if (waiting.length) await rest(BETWEEN_MS);
    }
    const { again } = run;
    run = null;
    if (!again) return;
    const left = waiting;
    waiting = [];
    onAgain(again, left);
  }

  const about = (session, fn) => {
    if (run?.current?.session !== session) return;
    fn(run.current);
    run.wake();
  };

  return {
    /** list: [{ session, ... }]. One that waits already is not taken twice. */
    add(list) {
      waiting.push(...list.filter(({ session }) => !waiting.some((one) => one.session === session) && run?.current?.session !== session));
      if (!run && waiting.length) go();
    },
    has: (session) => waiting.some((one) => one.session === session),
    /** Takes one out that was not sent yet. */
    remove(session) {
      const before = waiting.length;
      waiting = waiting.filter((one) => one.session !== session);
      return waiting.length < before;
    },
    busy: (session) => about(session, (one) => { one.busyAtMs ??= now(); }),
    idle: (session) => about(session, (one) => { one.busyAtMs = null; one.idleAtMs = now(); }),
    /** Its turn ended, and at no limit. */
    worked: (session) => about(session, (one) => { one.worked = true; }),
    /** A session met a limit, whichever: that is news for all of them, unless it is from before. limit: { atMs, ... } */
    limited(limit) {
      if (!run || limit.atMs < run.sinceMs) return;
      run.again = limit;
      run.wake();
    },
    clear() { waiting = []; },
  };
}

module.exports = { createGoOnQueue, BETWEEN_MS, WORKS_MS, NO_ANSWER_MS };
