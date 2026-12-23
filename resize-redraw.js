'use strict';
// What a plain terminal prints just after it got another size.
//
// The shell draws its prompt again. Main keeps the end of the output for a page that has to
// draw the terminal anew, and there each of these would stand once more, drawn for a size
// that is not the size now. So they are taken out. All else that is printed in that moment
// stays: a build that runs while the window is sized loses no line.
//
// Not on Windows. Its console draws the whole screen, and from then on the program is at the
// place that drawing left it at, which can be another row. Without it the lines that came next
// were written over those before them. A page draws it at the size it was made for
// (output-tail.js), and what would stand there twice goes (public/console-redraw.js).

const { keepOutput, keepSize } = require('./output-tail');

// Back to the beginning of the line, or a move of the cursor.
const GOES_BACK = /^(?:\r|\x1b\[(?:[0-9;]*[A-HJK]|\?(?:25|2004)[hl]))/; // eslint-disable-line no-control-regex
/** A line that is written over, and no new one. */
const isOverItself = (text) => GOES_BACK.test(text) && !text.includes('\n') && /\S/.test(text);

/** The time for the redraw is over: it goes out of what is kept. Before the next piece, or before a page gets it all. */
function settleRedraw(session) {
  if (!session._suppressBuffer) takeOut(session);
}

function takeOut(session) {
  const pieces = session.redrawPieces;
  if (!pieces) return;
  session.redrawPieces = 0;
  const { outputBuffer } = session;
  // More was printed than is kept, or a window is to get what came since a move: that is counted in pieces.
  if (pieces > outputBuffer.length || session.move) return;
  const text = outputBuffer.slice(-pieces).join('');
  if (!isOverItself(text)) return;
  outputBuffer.splice(-pieces, pieces);
  session.outputBufferSize -= text.length;
}

/** The terminal has a new size. What was drawn for the one before goes first, as it is counted in pieces and the size is one. */
function noteSize(session, cols, rows) {
  takeOut(session);
  keepSize(session, cols, rows);
}

/**
 * Keeps one piece of output. session._suppressBuffer: main has just given a plain terminal another size.
 * unseenMax: while no page shows the session nobody but main has what it prints.
 */
function keepPiece(session, data, max, unseenMax = max, platform = process.platform) {
  if (session._suppressBuffer && platform !== 'win32') session.redrawPieces = (session.redrawPieces || 0) + 1;
  else settleRedraw(session);
  keepOutput(session, data, session.rendererAttached ? max : unseenMax);
}

module.exports = { keepPiece, noteSize, settleRedraw };
