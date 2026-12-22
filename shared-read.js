'use strict';
// shared-read.js: a slow read that is asked for faster than it answers.
//
// While one runs, all who ask wait for one more, which begins when it is done:
// an answer is never older than the question, and at most one read waits. A
// change of a session asks again for the Git tab, and each read of it starts
// some ten gits. Without this they piled up when git was slower than the changes.

/** read(key, ...) for one key at a time. Those who share a read get the answer to the first of them. */
function createSharedRead(read) {
  const running = new Map(); // key -> { now, next }

  function begin(key, args) {
    const one = { now: null, next: null };
    running.set(key, one);
    one.now = (async () => read(key, ...args))().finally(() => { if (running.get(key) === one) running.delete(key); });
    return one.now;
  }

  return function ask(key, ...args) {
    const one = running.get(key);
    if (!one) return begin(key, args);
    // The one that waits begins whatever became of the one before it.
    one.next ??= one.now.then(() => {}, () => {}).then(() => begin(key, args));
    return one.next;
  };
}

module.exports = { createSharedRead };
