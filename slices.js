'use strict';

/**
 * Long work on the main thread, in slices: typing in every terminal waits for the longest one.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

const SLICE_MS = 8;

/**
 * Runs a generator to its end and resolves with what it returns. After SLICE_MS it stops at the next
 * `yield` and lets everything else run first. The first slice runs at once.
 * stopped(): asked before each slice. Once true nothing runs any more, and the answer is undefined.
 */
async function inSlices(steps, { stopped = () => false, now = () => performance.now(), pause = () => new Promise(setImmediate) } = {}) {
  while (!stopped()) {
    const until = now() + SLICE_MS;
    do {
      const { done, value } = steps.next();
      if (done) return value;
    } while (now() < until);
    await pause();
  }
  return undefined;
}

/** The same work without a break, for a caller that needs the answer now. */
function atOnce(steps) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

module.exports = { SLICE_MS, inSlices, atOnce };
