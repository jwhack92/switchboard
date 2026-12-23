'use strict';
// The end of a session's output, which main keeps for a window that has to draw
// the terminal anew.

const { unfinishedEscape } = require('./escape-tail');

// Longer than any colour or title. What goes on longer (a picture) is let go,
// or the buffer could not get smaller.
const MAX_BEGUN = 4096;

/** Adds a piece. The oldest pieces go when there are more than `max` characters. */
function keepOutput(session, data, max) {
  const { outputBuffer } = session;
  outputBuffer.push(data);
  session.outputBufferSize += data.length;
  while (session.outputBufferSize > max && outputBuffer.length > 1) {
    const gone = outputBuffer.shift();
    session.outputDropped = true; // a page that shows it has more than main (session-handover.js leave())
    // It can end in the middle of a colour, and the other half would show up as text.
    const begun = unfinishedEscape(gone);
    const kept = begun.length <= MAX_BEGUN ? begun : '';
    if (kept) outputBuffer[0] = kept + outputBuffer[0];
    session.outputBufferSize += kept.length - gone.length;
  }
}

module.exports = { keepOutput };
