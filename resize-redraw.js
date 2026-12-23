'use strict';
// What a plain terminal prints just after it got another size.
//
// The shell draws its prompt again, and the console of an older Windows the whole screen.
// Main keeps the end of the output for a page that has to draw the terminal anew, and
// there each of these would stand once more, drawn for a size that is not the size now.
// So they are taken out. All else that is printed in that moment stays: a build that
// runs while the window is sized loses no line.

const { keepOutput, keepSize } = require('./output-tail');

// The screen from its first cell on, with the cursor hidden meanwhile.
const REPAINT = /^(?:\x1b\[\?25l(?:\x1b\[[0-9;]*m)*\x1b\[(?:1;1)?H[^]*?\x1b\[\?25h)+/; // eslint-disable-line no-control-regex
// Back to the beginning of the line, or a move of the cursor.
const GOES_BACK = /^(?:\r|\x1b\[(?:[0-9;]*[A-HJK]|\?(?:25|2004)[hl]))/; // eslint-disable-line no-control-regex
/** A line that is written over, and no new one. */
const isOverItself = (text) => GOES_BACK.test(text) && !text.includes('\n') && /\S/.test(text);

/** The text without the drawing that a new size brings about. */
function withoutRedraw(text) {
  const rest = text.replace(REPAINT, '');
  return isOverItself(rest) ? '' : rest;
}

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
  const rest = withoutRedraw(text);
  if (rest === text) return;
  outputBuffer.splice(-pieces, pieces, ...(rest ? [rest] : []));
  session.outputBufferSize += rest.length - text.length;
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
function keepPiece(session, data, max, unseenMax = max) {
  if (session._suppressBuffer) session.redrawPieces = (session.redrawPieces || 0) + 1;
  else settleRedraw(session);
  keepOutput(session, data, session.rendererAttached ? max : unseenMax);
}

module.exports = { keepPiece, noteSize, settleRedraw, withoutRedraw };
