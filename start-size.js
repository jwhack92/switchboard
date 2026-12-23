'use strict';
// The size a console starts with.
//
// It was 120 columns and 30 rows for every one, and the size of its terminal came once the
// program had printed something. By then a session that is resumed has printed its whole
// conversation: its lines stayed broken at 120 columns, and the console of Windows drew its
// screen again in the middle of them, over lines that were lost.
//
// The page says the size with the question for the terminal (sizeToStartWith() in
// public/terminal-manager.js). When it knows none, the last one told in its window is taken,
// then the last one of that session.

const UNKNOWN = { cols: 120, rows: 30 };
const LEAST_COLS = 20;
const LEAST_ROWS = 5; // fewer has a pane that is about to open or to go
const MOST = 1000;
const MOST_SESSIONS = 500;

const isUsable = (size) => Number.isInteger(size?.cols) && Number.isInteger(size.rows)
  && size.cols >= LEAST_COLS && size.rows >= LEAST_ROWS && size.cols <= MOST && size.rows <= MOST;

function createStartSizes() {
  const ofWindow = new Map();
  const ofSession = new Map();

  /** A page has told the size of a terminal. */
  function note(windowId, sessionId, cols, rows) {
    const size = { cols, rows };
    if (!isUsable(size)) return;
    if (windowId != null) ofWindow.set(windowId, size);
    ofSession.delete(sessionId);
    ofSession.set(sessionId, size);
    if (ofSession.size > MOST_SESSIONS) ofSession.delete(ofSession.keys().next().value);
  }

  /** { cols, rows, isKnown }. isKnown: some terminal has or had that size. asked: what the page says. */
  function sizeFor({ asked, windowId, sessionId }) {
    const known = [asked, ofWindow.get(windowId), ofSession.get(sessionId)].find(isUsable);
    const { cols, rows } = known || UNKNOWN;
    return { cols, rows, isKnown: !!known };
  }

  return { note, sizeFor, windowGone: (windowId) => ofWindow.delete(windowId) };
}

module.exports = { createStartSizes, isUsable };
