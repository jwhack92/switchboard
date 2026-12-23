'use strict';
// test-support/quick-timers.js: timers of the test's own, for waits in which nothing happens.
//
//   quickTurns()             setTimeout without a time comes with the next turn and not a millisecond
//                            later. xterm reads each write from such a timer, and a test with thousands
//                            of writes, one after the other, did little else than wait for them.
//                            Called once for a whole file, before anything is loaded that keeps setTimeout.
//                            resting: the lengths of timers that do not keep the file from ending
//   quickWaits(t, lengths)   timers of exactly these lengths (ms) come with the next turn, until the
//                            test ends. Answers a list that grows: the lengths that were asked for. So
//                            a test can say that the app was as patient as it should be, without waiting
//   restingTimers(t, ...)    timers of these lengths do not keep the test file from ending
//   restingHere(...)         the same for a whole file, called before anything is loaded that keeps setTimeout
//   worktreesAtOnce()        a new worktree does not wait for the next second. git.js does that so that its
//                            files are not read again by a look that knows no filter: nothing for a test
//                            without filters, and a second for each worktree. For a whole file too
//
// A time limit under which something real has to be done (a program, git) is not for quickWaits():
// it would be over before that began. See heldTimers() in git-repo.js. As source-cut.js this asserts nothing.

/** What setImmediate() gives, for clearTimeout too. */
function soon(real, fn, args) {
  const turn = setImmediate(fn, ...args);
  real.turns.add(turn);
  return turn;
}

function clearing(real) {
  return (timer) => { if (real.turns.delete(timer)) clearImmediate(timer); else real.clearTimeout(timer); };
}

function quickTurns({ resting = [] } = {}) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, turns: new WeakSet() };
  const quick = (fn, ms, ...args) => {
    if (!(ms > 0)) return soon(real, fn, args);
    const timer = real.setTimeout(fn, ms, ...args);
    return resting.includes(ms) ? timer.unref() : timer;
  };
  globalThis.setTimeout = Object.defineProperties(quick, Object.getOwnPropertyDescriptors(real.setTimeout));
  globalThis.clearTimeout = clearing(real);
}

function quickWaits(t, lengths) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, turns: new WeakSet() };
  const asked = [];
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (!lengths.includes(ms)) return real.setTimeout(fn, ms, ...args);
    asked.push(ms);
    return soon(real, fn, args);
  });
  t.mock.method(globalThis, 'clearTimeout', clearing(real));
  return asked;
}

function resting(real, lengths) {
  return (fn, ms, ...args) => {
    const timer = real(fn, ms, ...args);
    return lengths.includes(ms) ? timer.unref() : timer;
  };
}

function restingTimers(t, ...lengths) { t.mock.method(globalThis, 'setTimeout', resting(globalThis.setTimeout, lengths)); }

function restingHere(...lengths) {
  const { setTimeout: real } = globalThis;
  globalThis.setTimeout = Object.defineProperties(resting(real, lengths), Object.getOwnPropertyDescriptors(real));
}

function worktreesAtOnce() {
  const { setTimeout: real } = globalThis;
  const quick = (fn, ms, ...args) => real(fn, ms > 0 && /\bworktreeAdd\b/.test(new Error().stack) ? 0 : ms, ...args);
  globalThis.setTimeout = Object.defineProperties(quick, Object.getOwnPropertyDescriptors(real));
}

module.exports = { quickTurns, quickWaits, restingTimers, restingHere, worktreesAtOnce };
