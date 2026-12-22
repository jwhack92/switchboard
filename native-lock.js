'use strict';
// native-lock.js: one lock for the main thread and the workers of pty-spawn.js.
//
// node-pty keeps its terminals in one list for the whole process, without a
// lock: making a terminal (main thread) adds to it, connect (worker) searches
// it. Both at the same moment would read memory that has just been freed.

const newLock = () => new Int32Array(new SharedArrayBuffer(4));

/** Waits for the lock, at most ms. false: not taken, and not to be released. */
function take(lock, ms = Infinity) {
  while (Atomics.compareExchange(lock, 0, 0, 1) !== 0) {
    if (Atomics.wait(lock, 0, 1, ms) === 'timed-out') return false;
  }
  return true;
}

function release(lock) {
  Atomics.store(lock, 0, 0);
  Atomics.notify(lock, 0, 1);
}

module.exports = { newLock, take, release };
