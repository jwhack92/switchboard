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
  const reading = new WeakMap(); // the queues that are read right now → what is to be done after that
  const attached = new WeakSet();

  const queueOf = (terminal) => {
    const queue = terminal._core?._writeBuffer;
    return typeof queue?._innerWrite === 'function' ? queue : null;
  };
  const hasMore = (queue) => queue._writeBuffer.length > queue._bufferOffset;
  /** A handler has answered with a promise: xterm goes on by itself when that is kept. Asked before, it takes the answer for given. */
  const isWaiting = (terminal) => !!terminal._core._inputHandler?._parseStack?.paused;

  /** From here on it is known when xterm reads: a part it is in the middle of would be read twice. */
  function attach(terminal) {
    const queue = queueOf(terminal);
    if (!queue || !Array.isArray(queue._writeBuffer)) return false;
    if (attached.has(queue)) return true;
    attached.add(queue);
    const { _innerWrite: read } = queue;
    queue._innerWrite = function (...args) {
      // Out of the reading itself, as for a write by who hears that all was read: nobody else would come for it.
      if (reading.has(this)) { setTimeout(() => this._innerWrite(...args)); return; }
      // Without an answer to a promise it comes from a timer, and readAll() may have been there first.
      if (!args.length && (!hasMore(this) || isWaiting(terminal))) return;
      const after = [];
      reading.set(this, after);
      try { read.apply(this, args); } catch (error) {
        skip(this);
        terminal._core._inputHandler?._parser?.reset?.(); // or it is in the middle of that sequence for good
        throw error;
      } finally {
        reading.delete(this);
        for (const does of after) does();
      }
    };
    return true;
  }

  /** The part in which something failed is over. xterm stays on it: it was read again at each size, and nothing after it ever. */
  function skip(queue) {
    if (!hasMore(queue)) return; // it was one of those who hear that all was read
    queue._pendingData -= queue._writeBuffer[queue._bufferOffset].length;
    queue._bufferOffset++;
    if (hasMore(queue)) setTimeout(() => queue._innerWrite());
    else { queue._writeBuffer.length = queue._callbacks.length = 0; queue._pendingData = queue._bufferOffset = 0; }
  }

  /** Has xterm read all it was given? It reads for some milliseconds at a time, up to `until` here. */
  function readAll(terminal, until) {
    const queue = queueOf(terminal);
    if (!attached.has(queue)) return false;
    while (queue._pendingData > 0 && !reading.has(queue) && !isWaiting(terminal) && Date.now() < until) {
      try { queue._innerWrite(); } catch (error) { setTimeout(() => { throw error; }); } // said, and no reason to stop here
    }
    return !(queue._pendingData > 0);
  }

  /** At once, or, when it is asked out of the reading (by the callback of a write), right after that. */
  function whenRead(terminal, does) {
    const after = reading.get(queueOf(terminal));
    if (after) after.push(does); else does();
  }

  return { attach, readAll, whenRead, isReading: (terminal) => reading.has(queueOf(terminal)) };
});
