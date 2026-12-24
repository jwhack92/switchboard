'use strict';
// What a window is sent when it takes over a running session.
//
// The program in the terminal goes on printing while its session moves to
// another window, and a new window needs a second or more to load its page. So
// main holds all of it for the window to come:
//
//   note()   every piece of output gets a number and is kept for a while. The
//            page that shows the session remembers the last number it was sent.
//   hold()   a page is about to take a snapshot for a move: more is kept.
//   begin()  a move starts. The page that showed the session hands over a
//            snapshot, the text of its terminal, and the number of the last
//            piece in it. From here on no window is sent any output.
//   leave()  a page goes, by a reload or because its window closes: it hands over
//            its terminals.
//   attach() a window opened the session: it gets the snapshot, then every
//            piece after it, in one message, and the live output from then on.
//   isIn()   that window has it all in its terminal. Until then the snapshot stays
//            here: a page that goes sooner has nothing to hand over.
//   copied() a page tells what is new in its terminal (terminal-copy.js). When it crashes,
//            that is the snapshot.
//
// A snapshot is { text, mark, isHalf, rows }. isHalf: a frame was half drawn
// (public/session-snapshot.js). rows: the lines of the terminal as the page keeps them
// (public/terminal-carry.js), and the text is empty. Without rows all of it is in the text.
//
// Whoever opens the session gets that, so nothing is lost or doubled when the
// new window loads slowly, reloads, or is closed before it was ready.

const { unfinishedEscape } = require('./escape-tail');
const { beginsOnAlternate, inputModes } = require('./screen-switch');
const { settleRedraw } = require('./resize-redraw');
const { SIZE_KEY, sizeMark } = require('./output-tail');
const terminalCopy = require('./terminal-copy');

// Output kept while a session is shown. Before a page takes a snapshot it waits
// for hold(), and by the answer it has got all that was printed until then: this
// only has to cover what crosses with that answer. As much as main keeps for a
// reattach (MAX_BUFFER_SIZE in main.js), so both lists hold the same strings and
// this one costs next to nothing.
const RECENT_MAX = 256 * 1024;
// From hold() until a window opened the session. The text of a full terminal
// takes a good part of a second to make and send, and a program can print more
// than RECENT_MAX in that time. A terminal keeps 10,000 lines: up to some 400
// characters a line, what is dropped here would have scrolled out of it.
const MOVING_MAX = 4 * 1024 * 1024;
// A page that crashed, or a move that was refused, never gets to begin().
// Longer than a page waits for its terminal (SNAPSHOT_WAIT_MS).
const HOLD_MS = 30 * 1000;

const ALT_SCREEN = '\x1b[?1049h';
const HIDE_CURSOR = '\x1b[?25l';

// A program puts text on the clipboard with OSC 52.
const COPY = /\x1b\]52;[^\x07\x1b]*(?:\x07|\x1b\\)/g;
// What a program asks the terminal: where the cursor is, what kind of terminal this
// is, a mode, a setting, a colour (as ASKS in public/terminal-manager.js).
const QUESTION = /\x1b(?:\[\??[0-9;]*n|\[[>=]?[0-9]*c|\[\??[0-9;]*\$p|\[>[0-9]*q|P[$+]q[^\x07\x1b]*\x1b\\|\](?:1[0-9]|4;[0-9]+);\?(?:;[^\x07\x1b]*)?(?:\x07|\x1b\\))/g;

/** What nobody needs any more of the pieces that note() keeps: the oldest go when there are too many. */
function letGo(session) {
  const { recentOutput: recent = [], recentEnds: ends } = session;
  const max = session.move || session.given || Date.now() < (session.heldUntil || 0) ? MOVING_MAX : RECENT_MAX;
  let gone = 0;
  while (session.recentSize > max && recent.length - gone > 1) {
    // What the copy of the terminal does not have yet goes on from it: also up to MOVING_MAX.
    if (session.copy && session.recentSize <= MOVING_MAX && session.outputMark - recent.length + gone >= session.copy.mark) break;
    session.recentSize -= recent[gone++].length;
  }
  if (!gone) return;
  // In one step: of a list this long each shift() moves all the others, and 90,000 took most of a second.
  recent.splice(0, gone);
  ends?.splice(0, gone);
}

/** Numbers and keeps one piece of output. Returns the number. */
function note(session, data) {
  // No page gets it for now, so a copy in it is still to be made (replayed()).
  if (session.move) session.move.unseen++;
  session.outputMark = (session.outputMark || 0) + 1;
  const recent = session.recentOutput || (session.recentOutput = []);
  recent.push(data);
  // Where the piece ends in all that a terminal of the other process printed (terminal-holder-client.js).
  const ends = session.pty?.position === undefined ? null : (session.recentEnds ||= []);
  ends?.push(session.pty.position);
  session.recentSize = (session.recentSize || 0) + data.length;
  letGo(session);
  return session.outputMark;
}

/** A page takes a snapshot next. What is printed until the move begins has to be there still. */
function hold(session) {
  session.heldUntil = Date.now() + HOLD_MS;
}

/** Where in recentOutput the output after piece number `mark` begins. Below 0: some of it was dropped. */
const indexAfter = (session, mark) => (session.recentOutput || []).length - ((session.outputMark || 0) - mark);

/** The sequence piece number `mark` ended in the middle of, or ''. The text of a terminal can't have it. */
function begunSequence(session, mark) {
  const recent = session.recentOutput || [];
  const end = Math.max(0, indexAfter(session, mark));
  // The last ESC decides: what is before it is not joined.
  const from = recent.findLastIndex((piece, i) => i < end && piece.includes('\x1b'));
  return from < 0 ? '' : unfinishedEscape(recent.slice(from, end).join(''));
}

/** A snapshot of this very terminal. One of an earlier terminal under the same id can have a higher number. */
function isUsable(session, snapshot) {
  return !!snapshot && typeof snapshot.text === 'string'
    && Number.isInteger(snapshot.mark) && snapshot.mark > 0 && snapshot.mark <= (session.outputMark || 0);
}

/**
 * A page's snapshot as text for a terminal that begins anew, and how far in the
 * output of the program it reaches: { text, at }. Null when nobody can say that.
 */
function screenOf(session, snapshot) {
  if (!isUsable(session, snapshot)) return null;
  const at = session.recentEnds?.[indexAfter(session, snapshot.mark) - 1];
  return at === undefined ? null : { text: snapshot.text + begunSequence(session, snapshot.mark), at };
}

/** The snapshot and all that came after it. Null when no page had one to give. */
function movedText(session) {
  const snapshot = session.move && session.move.snapshot;
  if (!snapshot) return null;
  const from = indexAfter(session, snapshot.mark);
  const recent = session.recentOutput || [];
  const begun = from < 0 ? '' : snapshot.begun;
  if (snapshot.seen !== undefined && from < 0) return snapshot.text + withoutSome(session, snapshot, recent.join(''));
  if (snapshot.seen === undefined) return snapshot.text + begun + recent.slice(Math.max(0, from)).join('');
  // Of a page that crashed: what it had seen by then is not done or answered again, see replayed().
  const seen = Math.max(0, from, indexAfter(session, snapshot.seen));
  const told = withSizes(session, begun, Math.max(0, from), seen, snapshot.sizes).replace(COPY, '').replace(QUESTION, '');
  return snapshot.text + told + recent.slice(seen).join('');
}

/** A page hung for so long that some of the output between its last word and this is gone: this goes below its text, on the right screen. */
function withoutSome(session, { mark }, rest) {
  const below = mark ? '\x1b[?1049l\x1b[r\x1b[0m\x1b[999H\r\n' : '';
  const begins = !session.isPlainTerminal && beginsOnAlternate(rest, session.altScreen) ? ALT_SCREEN : below;
  return begins + inputModes(session) + rest.replace(COPY, '').replace(QUESTION, '');
}

/** The pieces `from` to `to` of recentOutput behind `text`, with the sizes the console has got between them. */
function withSizes(session, text, from, to, sizes) {
  const recent = session.recentOutput || [];
  let at = from;
  for (const { after, mark } of sizes) {
    const until = Math.min(to, Math.max(at, indexAfter(session, after)));
    text += recent.slice(at, until).join('');
    at = until;
    const half = unfinishedEscape(text); // a size would cut it in two
    text = text.slice(0, text.length - half.length) + mark + half;
  }
  return text + recent.slice(at, to).join('');
}

/**
 * Whether a page that opens the session now gets all of its text, each part at the size
 * it was made for. Else the program has to draw itself again (firstResize in main.js).
 */
function hasAll(session) {
  // What another page got and has not said to be in goes to the next one: takeBack().
  // Of what main sent itself, it has the text too, as long as it has let go of nothing.
  const { snapshot } = session.move || (session.given ? (session.given.isRaw ? {} : session.given) : session.copy ? { snapshot: copyOf(session) } : {});
  if (!snapshot) return !session.outputDropped && !session.sizesUnknown;
  return !snapshot.sizesUnknown && !snapshot.isHalf && indexAfter(session, snapshot.mark) >= 0;
}

/** What a page got. Of the output as it was printed: without what that page has done and answered. A half of that can be the end. */
function seenText({ snapshot, isRaw }) {
  if (!isRaw) return snapshot;
  const begun = unfinishedEscape(snapshot.text);
  return { ...snapshot, begun, text: snapshot.text.slice(0, snapshot.text.length - begun.length).replace(COPY, '').replace(QUESTION, '') };
}

/** What the page that showed the session had told of its terminal, for the next one. */
const copyOf = (session) => terminalCopy.snapshotOf(session.copy, session.outputMark || 0);

/**
 * Main's buffer, for a page that gets no snapshot, without what was done when it
 * was printed. A copy made again would replace what is on the clipboard now, and
 * a question answered again types the answer into the program as if the user had.
 * Joined, as one can be spread over chunks. What was printed
 * since the move began reached no page and stays as it is, and so does a
 * sequence that is only half there: what comes next completes it.
 */
function replayed(session, platform) {
  settleRedraw(session);
  const chunks = session.outputBuffer;
  const from = Math.max(0, chunks.length - (session.move ? session.move.unseen : 0));
  const seen = chunks.slice(0, from).join('');
  const told = seen.replace(COPY, '').replace(QUESTION, '');
  const all = told === seen ? chunks : [told, ...chunks.slice(from)];
  return session.sizeBefore ? [session.sizeBefore, ...(platform === 'win32' ? lastRow(session.sizeBefore) : []), ...all] : all;
}

/**
 * The beginning of the output is gone, and its console was in the last row by then. That of Windows
 * goes to rows by their number: from the first row on, a long line was written over the ones after it.
 */
const lastRow = (sizeMark) => [`\x1b[${/\d+/.exec(sizeMark)[0]};1H`];

function createSessionHandover({ platform = process.platform } = {}) {
  const readyPages = new Set(); // ids of the windows whose page listens
  const moves = new Set();      // the moves a window has yet to answer
  let rounds = 0;

  /** The page that got the snapshot is gone, or another one takes the session, before it was in a terminal: it is there for the next one. */
  function takeBack(session) {
    const { given } = session;
    session.given = null;
    if (!given || session.move) return;
    let { snapshot } = given;
    if (given.isRaw) {
      if (given.dropped === session.outputDropped) return; // main has all of it itself: replayed()
      snapshot = seenText(given);
    }
    session.move = { session, windowId: null, snapshot, unseen: 0 };
  }

  /** The page has all of it in its terminal. round: what attach() gave the session. */
  function isIn(session, round) {
    const { given } = session;
    if (!given || given.round !== round) return;
    // Until the page has told the first time what is in it, a crash leaves what it got.
    if (session.rendererAttached && !session.copy) session.copy = { base: seenText(given), mark: given.snapshot.mark, sizes: [] };
    session.given = null;
    letGo(session); // also of one that prints nothing more
  }

  /** A program starts in the terminal of a page: until that tells the first time what is in it, all of the output is kept. */
  function starts(session) {
    session.copy = { base: { text: '', mark: 0, begun: '', isHalf: false, size: session.lastSize }, mark: 0, sizes: [] };
  }

  /** What is new in the terminal of the page that shows the session. False: it has to send all of it. */
  function copied(session, message) {
    if (session.exited || session.move || session.given || !session.rendererAttached || !isUsable(session, message)) return false;
    const isIn = terminalCopy.takeIn(session, message, begunSequence(session, message.mark));
    letGo(session); // a quiet session prints nothing that would do it
    return isIn;
  }

  /** The copy has done its duty: this is newer, or somebody else shows the session now. */
  function forgetCopy(session) {
    terminalCopy.forget(session.copy);
    session.copy = null;
  }

  /** The page that showed the session has gone without a word, or closed it: what it had told is there for the next one. */
  function useCopy(session) {
    if (!session.copy || session.move) return;
    session.move = { session, windowId: null, snapshot: copyOf(session), unseen: 0 };
    session.copy = null; // its pieces are in the snapshot
  }

  /** What a page needs to take a session over. The id is the one it has now. */
  const adoptMessage = ({ session, sessionId, projectPath, isPlainTerminal }) => ({
    sessionId: session.realSessionId || sessionId, projectPath, isPlainTerminal,
  });

  /**
   * The session goes to window `windowId`. Returns the adopt-session message to
   * send now, or null while that page is loading: pageLoaded gives it then.
   */
  function begin(session, { sessionId, windowId, snapshot }) {
    takeBack(session);
    const before = session.move;
    if (before) moves.delete(before);
    // A page that hangs has none to give. In the other window the text of a terminal gets the size of that one, and output has its own.
    const last = !before && session.copy ? Object.defineProperties(copyOf(session), { moved: { value: true }, ...(session.copy.base?.text && { size: { value: null } }) }) : null;
    session.move = {
      session, sessionId, windowId,
      projectPath: session.projectPath,
      isPlainTerminal: !!session.isPlainTerminal,
      // Moved on before anyone opened it: the snapshot of the first move holds.
      snapshot: isUsable(session, snapshot) ? { ...snapshot, moved: true, begun: begunSequence(session, snapshot.mark) } : (before ? before.snapshot : last),
      unseen: before ? before.unseen : 0, // pieces in main's buffer that no page was sent
    };
    moves.add(session.move);
    forgetCopy(session);
    session.rendererAttached = false;
    return readyPages.has(windowId) ? adoptMessage(session.move) : null;
  }

  /** Whether the page that shows it has a terminal to hand over. More is kept from now on, for leave(). */
  function isShown(session) {
    if (session.exited || session.move || session.given || !session.rendererAttached) return false;
    hold(session);
    return true;
  }

  /**
   * The page that shows the session goes. Whoever opens it next gets this snapshot and what
   * came after it, at the size the program has: no page gives it another one meanwhile.
   */
  function leave(session, snapshot) {
    if (session.move || !isUsable(session, snapshot)) return false;
    session.move = { session, windowId: null, snapshot: { ...snapshot, begun: begunSequence(session, snapshot.mark), size: session.lastSize }, unseen: 0 };
    forgetCopy(session);
    session.rendererAttached = false;
    return true;
  }

  /**
   * A window has opened the session. Returns what to send it, one list of
   * arguments per message. The last one carries the number of the last piece,
   * so a snapshot taken half way through does not claim to have all of it.
   */
  function attach(session) {
    takeBack(session);
    useCopy(session);
    const moved = movedText(session);
    const isAll = hasAll(session);
    let chunks = [];
    let last = ''; // what the text itself may lack, after it
    if (moved !== null) {
      // Raw output, and not only the text of a terminal: it goes on where it was drawn (output-tail.js).
      // Lines have their size with them, and a sequence behind them parts a character that is half printed.
      const { size, rows } = session.move.snapshot;
      if (size && !(rows && size === sizeMark(rows.cols, rows.rows))) chunks.push(size);
      if (moved || !chunks.length) chunks.push(moved); // it has the switch to the alternate screen in it
    } else {
      chunks.push(...replayed(session, platform));
      // Main keeps the end of the output, and that can begin after the switch.
      if (!session.isPlainTerminal && beginsOnAlternate(chunks.join(''), session.altScreen)) chunks.unshift(ALT_SCREEN);
      last = inputModes(session);
    }
    // The program draws itself again, and shows it at the right place.
    if (!session.isPlainTerminal && !isAll) last += HIDE_CURSOR;
    // Before a sequence that is only half there: its other half comes next.
    if (last) {
      const text = chunks.join('');
      const begun = unfinishedEscape(text);
      if (begun) chunks = [text.slice(0, -begun.length), last + begun];
      else chunks.push(last);
    }
    if (session.move) moves.delete(session.move);
    let snapshot = session.move?.snapshot;
    // Main keeps less from now on than while nobody saw it: a page that goes before it has this can have had the only one.
    const isRaw = !snapshot && !!session.outputMark;
    if (isRaw) snapshot = { text: chunks.join(''), mark: session.outputMark, begun: '', sizesUnknown: !isAll };
    session.given = snapshot ? { snapshot, round: ++rounds, isRaw, dropped: session.outputDropped } : null;
    session.move = null;
    forgetCopy(session);
    session.heldUntil = 0; // the next piece brings it back to RECENT_MAX
    session.rendererAttached = true;
    const end = chunks.length - 1;
    return chunks.map((data, i) => (i === end && session.outputMark ? [data, session.outputMark] : [data]));
  }

  /**
   * A session that went on without the app (kept-return.js) is there again. Whoever
   * opens it first gets its screen of then and what it printed since.
   *   older     what was printed without anybody to see it, or after the screen
   *   isWhole   nothing is missing before `older`
   *   size      the one it had where that begins, when it is known. Those since are in `older`
   */
  function resume(session, { screen = '', older = '', isWhole, size = null }) {
    session.sizesUnknown = true; // nobody has kept those since the screen was stored
    // It can be silent for hours, and its window needs a number for what it shows: without one nothing is typed for the user (message-all.js).
    if (!session.outputMark) note(session, '');
    // Done or answered at the time, or too late now: see replayed().
    let text = screen + older.replace(COPY, '').replace(QUESTION, '');
    if (!isWhole) {
      const begun = unfinishedEscape(text);
      if (!session.isPlainTerminal && beginsOnAlternate(text, session.altScreen)) text = ALT_SCREEN + text;
      text = text.slice(0, text.length - begun.length) + inputModes(session) + begun;
    }
    session.move = { session, snapshot: { text, mark: session.outputMark || 0, begun: '', size: size || session.lastSize, sizesUnknown: true }, unseen: 0 };
    session.rendererAttached = false;
  }

  /** What a window would show of a session now. */
  const textOf = (session) => movedText(session) ?? replayed(session, platform).join('');

  /** The lines of the snapshot that attach() has just given out, for before its messages: { …, moved }. Null when it has none. */
  const rowsOf = (snapshot) => (snapshot?.rows ? { ...snapshot.rows, moved: !!snapshot.moved } : null);

  /** The text of a session that has ended, for a page that did not hear of it: { history, rows }, as from lastOutput(). */
  function lastOf(session) {
    takeBack(session);
    useCopy(session);
    const rows = rowsOf(session.move?.snapshot);
    return { history: textOf(session), ...(rows && { rows }) };
  }

  /** All a session printed that ended on its way to this window: { history, rows }, rows as in rowsOf(). Given once. wentOn: it was on its way to none, or has left this window since. */
  function lastOutput(sessionId, windowId) {
    for (const move of moves) {
      const { session } = move;
      if (move.windowId !== windowId || !session.exited) continue;
      if (move.sessionId !== sessionId && session.realSessionId !== sessionId) continue;
      const rows = rowsOf(move.snapshot);
      const last = { history: textOf(session), ...(rows && { rows }) };
      moves.delete(move); // the session keeps it for lastOf(): this page can crash before it has shown it
      return last;
    }
    return { history: '', wentOn: true };
  }

  /** The page of a window listens now. Returns the adopt-session messages it has yet to get. */
  function pageLoaded(windowId) {
    readyPages.add(windowId);
    return [...moves].filter((move) => move.windowId === windowId).map(adoptMessage);
  }

  /** The page is gone, by a reload or a crash. The sessions it showed get no output until they are opened again. */
  function pageGone(windowId, sessions = []) {
    readyPages.delete(windowId);
    for (const session of sessions) {
      if (!session) continue;
      takeBack(session);
      useCopy(session);
      session.rendererAttached = false;
    }
  }

  /** The window is gone. A session on its way there keeps its snapshot for the next one that opens it. */
  function windowGone(windowId, sessions = []) {
    pageGone(windowId, sessions);
    for (const move of moves) if (move.windowId === windowId) moves.delete(move);
  }

  return { sizeKey: SIZE_KEY, note, hold, isShown, isIn, starts, copied, hasAll, rowsOf, leave, screenOf, resume, textOf, lastOf, begin, attach, lastOutput, pageLoaded, pageGone, windowGone };
}

module.exports = { createSessionHandover, RECENT_MAX, MOVING_MAX };
