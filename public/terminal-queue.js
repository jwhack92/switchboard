'use strict';
// terminal-queue.js: what a terminal was given, and has not read yet.
//
// xterm reads what is written to it in a task of its own, and a new size takes effect at once.
// Text for the size of before was then read at the new one: the console of Windows goes back to
// the end of a full row by its number, ESC[46;160H, and in a terminal of 76 columns and 27 rows
// that is another place. The next line was printed over the end of a long one. So all is read
// before the size changes.
//
// There is no public way to ask for it. When xterm looks other than expected, nothing is done.

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.TerminalQueue = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const reading = new WeakSet(); // the queues that are read right now

  const queueOf = (terminal) => {
    const queue = terminal._core?._writeBuffer;
    return typeof queue?._innerWrite === 'function' ? queue : null;
  };

  /** From here on it is known when xterm reads: a part it is in the middle of would be read twice. */
  function attach(terminal) {
    const queue = queueOf(terminal);
    if (!queue) return false;
    const { _innerWrite: read } = queue;
    queue._innerWrite = function (...args) {
      if (reading.has(this)) return undefined;
      reading.add(this);
      try { return read.apply(this, args); } finally { reading.delete(this); }
    };
    return true;
  }

  /** Has xterm read all it was given? It reads for some milliseconds at a time, up to `until` here. */
  function readAll(terminal, until) {
    const queue = queueOf(terminal);
    if (!queue) return false;
    while (queue._pendingData > 0 && !reading.has(queue) && Date.now() < until) queue._innerWrite();
    return !(queue._pendingData > 0);
  }

  return { attach, readAll, isReading: (terminal) => reading.has(queueOf(terminal)) };
});
