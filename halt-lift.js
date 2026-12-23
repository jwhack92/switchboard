'use strict';
// halt-lift.js: the global stop that a start writes when a program of the run before does not end
// (main.js). On a busy computer it often ends some seconds later, and then nothing has to stand
// still for it: the stop would outlast every restart, for every scheduled task.
//
// Only a stop with this reason is lifted: one of the user, or of another cause, stays.

const REASON = 'orphan survived reap — investigate before scheduling again';
const LOOK_EVERY_MS = 10 * 1000;
const LOOKS = 30;

/** survivors: [{ pid }]. onLifted(): schedules may start again. Answers what ends it. */
function liftWhenGone({ survivors, store, isPidAlive, onLifted = () => {}, log, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let looks = 0;
  let timer = null;
  const look = () => {
    if (survivors.some(({ pid }) => isPidAlive(pid))) {
      if (++looks < LOOKS) { timer = setTimer(look, LOOK_EVERY_MS); timer?.unref?.(); }
      return;
    }
    const { halted, reason } = store.isHalted();
    if (!halted || reason !== REASON) return;
    store.clearHalt();
    log.info('[custody] what was left of the last run has ended, so scheduled tasks may start again');
    onLifted();
  };
  timer = setTimer(look, LOOK_EVERY_MS);
  timer?.unref?.();
  return () => clearTimer(timer);
}

/** After the look at the start (driver-custody.js reap): writes the stop when something did not end, and lifts it again. Also one of a run that was closed before its program ended. */
function haltForThoseLeft({ survivors, kept, error }, parts) {
  if (error) return null; // the list could not be read, so nobody knows whether they have ended
  if (survivors.length) parts.store.halt(REASON);
  else if (parts.store.isHalted().reason !== REASON) return null;
  return liftWhenGone({ survivors: [...survivors, ...kept], ...parts });
}

module.exports = { haltForThoseLeft, liftWhenGone, REASON, LOOK_EVERY_MS, LOOKS };
