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

module.exports = { liftWhenGone, REASON, LOOK_EVERY_MS, LOOKS };
