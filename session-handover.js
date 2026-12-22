'use strict';
// What a window is sent when it takes over a running session.
//
// The program in the terminal goes on printing while its session moves to
// another window, and a new window needs a second or more to load its page. So
// main holds all of it for the window to come:
//
//   note()   every piece of output gets a number and is kept for a while. The
//            page that shows the session remembers the last number it was sent.
//   begin()  a move starts. The page that showed the session hands over a
//            snapshot, the text of its terminal, and the number of the last
//            piece in it. From here on no window is sent any output.
//   attach() a window opened the session: it gets the snapshot, then every
//            piece after it, in one message, and the live output from then on.
//
// Whoever opens the session gets that, so nothing is lost or doubled when the
// new window loads slowly, reloads, or is closed before it was ready.

// Output kept while a session is shown: it has to reach back to the snapshot,
// which takes a moment to make and to send.
const RECENT_MAX = 1024 * 1024;
// While a move is under way. A terminal keeps 10,000 lines; what is dropped
// here would have scrolled out of it.
const MOVING_MAX = 4 * 1024 * 1024;

const ALT_SCREEN = '\x1b[?1049h';
const HIDE_CURSOR = '\x1b[?25l';

/** Numbers and keeps one piece of output. Returns the number. */
function note(session, data) {
  session.outputMark = (session.outputMark || 0) + 1;
  const recent = session.recentOutput || (session.recentOutput = []);
  recent.push(data);
  session.recentSize = (session.recentSize || 0) + data.length;
  const max = session.move ? MOVING_MAX : RECENT_MAX;
  while (session.recentSize > max && recent.length > 1) session.recentSize -= recent.shift().length;
  return session.outputMark;
}

/** The output after piece number `mark`, as one text. */
function outputAfter(session, mark) {
  const recent = session.recentOutput || [];
  return recent.slice(Math.max(0, recent.length - ((session.outputMark || 0) - mark))).join('');
}

/** A snapshot of this very terminal. One of an earlier terminal under the same id can have a higher number. */
function isUsable(session, snapshot) {
  return !!snapshot && typeof snapshot.text === 'string'
    && Number.isInteger(snapshot.mark) && snapshot.mark > 0 && snapshot.mark <= (session.outputMark || 0);
}

/** The snapshot and all that came after it. Null when no page had one to give. */
function movedText(session) {
  const snapshot = session.move && session.move.snapshot;
  return snapshot ? snapshot.text + outputAfter(session, snapshot.mark) : null;
}

function createSessionHandover() {
  const readyPages = new Set(); // ids of the windows whose page listens
  const moves = new Set();      // the moves a window has yet to answer

  /** What a page needs to take a session over. The id is the one it has now. */
  const adoptMessage = ({ session, sessionId, projectPath, isPlainTerminal }) => ({
    sessionId: session.realSessionId || sessionId, projectPath, isPlainTerminal,
  });

  /**
   * The session goes to window `windowId`. Returns the adopt-session message to
   * send now, or null while that page is loading: pageLoaded gives it then.
   */
  function begin(session, { sessionId, windowId, snapshot }) {
    const before = session.move;
    if (before) moves.delete(before);
    session.move = {
      session, sessionId, windowId,
      projectPath: session.projectPath,
      isPlainTerminal: !!session.isPlainTerminal,
      // Moved on before anyone opened it: the snapshot of the first move holds.
      snapshot: isUsable(session, snapshot) ? snapshot : (before ? before.snapshot : null),
    };
    moves.add(session.move);
    session.rendererAttached = false;
    return readyPages.has(windowId) ? adoptMessage(session.move) : null;
  }

  /**
   * A window has opened the session. Returns what to send it, one list of
   * arguments per message. The last one carries the number of the last piece,
   * so a snapshot taken half way through does not claim to have all of it.
   */
  function attach(session) {
    const moved = movedText(session);
    const chunks = [];
    if (moved !== null) {
      chunks.push(moved); // it has the switch to the alternate screen in it
    } else {
      if (session.altScreen && !session.isPlainTerminal) chunks.push(ALT_SCREEN);
      chunks.push(...session.outputBuffer);
    }
    // The live output or the resize nudge shows it again at the right place.
    if (!session.isPlainTerminal) chunks.push(HIDE_CURSOR);
    if (session.move) moves.delete(session.move);
    session.move = null;
    session.rendererAttached = true;
    const last = chunks.length - 1;
    return chunks.map((data, i) => (i === last && session.outputMark ? [data, session.outputMark] : [data]));
  }

  /** All a session printed that ended on its way to this window; '' when there is none. Given once. */
  function lastOutput(sessionId, windowId) {
    for (const move of moves) {
      const { session } = move;
      if (move.windowId !== windowId || !session.exited) continue;
      if (move.sessionId !== sessionId && session.realSessionId !== sessionId) continue;
      const text = movedText(session) ?? session.outputBuffer.join('');
      moves.delete(move);
      session.move = null;
      return text;
    }
    return '';
  }

  /** The page of a window listens now. Returns the adopt-session messages it has yet to get. */
  function pageLoaded(windowId) {
    readyPages.add(windowId);
    return [...moves].filter((move) => move.windowId === windowId).map(adoptMessage);
  }

  /** The page is gone, by a reload or a crash. The sessions it showed get no output until they are opened again. */
  function pageGone(windowId, sessions = []) {
    readyPages.delete(windowId);
    for (const session of sessions) if (session) session.rendererAttached = false;
  }

  /** The window is gone. A session on its way there keeps its snapshot for the next one that opens it. */
  function windowGone(windowId) {
    readyPages.delete(windowId);
    for (const move of moves) if (move.windowId === windowId) moves.delete(move);
  }

  return { note, begin, attach, lastOutput, pageLoaded, pageGone, windowGone };
}

module.exports = { createSessionHandover, RECENT_MAX, MOVING_MAX };
