'use strict';
// --- A copy of each terminal in main, for when this page crashes ---
//
// A page that is loaded again hands its terminals over (leave-text.js). One that crashes, or
// hangs and is ended, can't, and main had only the last 256 KB of the output: of 10,000
// lines in colors some hundred. So main is told what is new in a terminal a moment after
// something was printed. The lines that have left the screen are packed by then
// (scrollback-pack.js) and go as they are, each of them once; the few that are not packed and
// the screen go each time. Main has the output since then (terminal-copy.js).
//
// Nothing runs while nothing is printed. One terminal at a time, some milliseconds at most.
//
// Depends on globals: openSessions (app.js), terminalWriteBuffers, flushTerminalBuffer
// (terminal-manager.js), toHandOver (session-snapshot.js), ScrollbackPack, TerminalCarry
(function (root, factory) {
  const make = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = make;
  else {
    root.CrashCopy = make({
      send: (id, message) => window.api.copyTerminal(id, message),
      isOpen: (entry) => !entry.closed && openSessions.get(entry.session.sessionId) === entry,
      isInFrame: (id) => terminalWriteBuffers.get(id)?.syncDepth > 0,
      flush: (id) => flushTerminalBuffer(id),
      take: (entry, from) => toHandOver(entry, from),
      pack: ScrollbackPack, linksOf: TerminalCarry.linksOfCells,
    });
    window.api.onCopyAgain((id) => root.CrashCopy.again(openSessions.get(id)));
  }
})(typeof window !== 'undefined' ? window : globalThis, () => function createCrashCopy({
  send, isOpen, isInFrame, flush, take, pack, linksOf, setTimer = setTimeout, now = () => performance.now(),
}) {
  // By then the lines are packed (PACK_AFTER_MS). Main keeps the output until then, up to 4 MB.
  const AFTER_MS = 1500;
  // One that prints without a pause is not told of more often: each time costs about a millisecond, with twenty terminals.
  const BETWEEN_MS = 4000;
  // In the middle of a frame.
  const AGAIN_MS = 100;
  // A flood leaves more lines than this unpacked. They are packed first, some at a time.
  const MOST_LOOSE = 1000;
  // And after so long it is done all the same, also in a frame that never ends.
  const LATE_MS = 3000;
  // In one piece of main: it lets go of a piece when the last of its lines is gone.
  const PIECE_LINES = 500;
  const MOST_REFUSED = 6;

  const states = new WeakMap(); // entry → { signs, isNew, refused, mark, at }, what main has, and since when. None: it is not looked after
  const due = new Map();        // entry → when it is its turn
  let timer = 0;
  let timerAt = 0;

  function plan() {
    if (!due.size) return;
    const at = Math.min(...due.values());
    if (timer && timerAt <= at) return;
    clearTimeout(timer);
    timerAt = at;
    timer = setTimer(run, Math.max(0, at - now()));
  }

  function noteChange(entry) {
    if (states.has(entry)) later(entry, Math.max(AFTER_MS, states.get(entry).at + BETWEEN_MS - now()));
  }

  /** The user has cleared it: what is gone must not be there again after a crash, so main is told at once. */
  function noteCleared(entry) {
    if (!states.has(entry)) return;
    due.set(entry, now());
    plan();
  }

  function later(entry, ms = AGAIN_MS) {
    if (due.has(entry)) return;
    due.set(entry, now() + ms);
    plan();
  }

  /** It is not tried again and again: main goes on from what it has, and from the end of the output. */
  function giveUp(entry, err) {
    states.delete(entry);
    console.warn('[terminal] main gets no copy of it for a crash', err);
  }

  function run() {
    timer = 0;
    // The one that waits longest. The others in tasks of their own.
    let next = null;
    for (const [entry, at] of due) if (at <= now() && (!next || at < due.get(next))) next = entry;
    if (next) {
      due.delete(next);
      try { copy(next); } catch (err) { giveUp(next, err); }
    }
    plan();
  }

  function copy(entry) {
    if (!isOpen(entry) || !entry.outputMark || !states.has(entry)) return;
    const { terminal, session: { sessionId } } = entry;
    const state = states.get(entry);
    if (entry.history) { later(entry, AFTER_MS); return; }
    state.since ||= now();
    const isLate = now() - state.since >= LATE_MS;
    if (isInFrame(sessionId) && !isLate) { later(entry); return; }
    if (pack.packSome(terminal) > MOST_LOOSE && !isLate) { later(entry, 10); return; }
    // As at a move (session-snapshot.js): with all in it up to `mark`, and nothing after that.
    const mark = entry.outputMark;
    flush(sessionId);
    terminal.write('', () => {
      if (!isOpen(entry)) return;
      if (entry.history) { later(entry); return; }
      try { tell(entry, mark); } catch (err) { giveUp(entry, err); }
    });
  }

  function tell(entry, mark) {
    const { terminal } = entry;
    const state = states.get(entry);
    const change = pack.changed(terminal, state.signs);
    if (!change) return;
    const { gone, same, to, signs } = change;
    const { lines } = terminal._core._bufferService.buffers.normal;
    const taken = take(entry, to);
    if (!taken?.rows) return;
    const pieces = [];
    for (let from = same; from < to; from += PIECE_LINES) {
      const { lengths: _, ...piece } = pack.collect(Array.from({ length: Math.min(PIECE_LINES, to - from) }, (_line, i) => lines.get(from + i)));
      pieces.push({ ...piece, links: linksOf(terminal, piece.more) });
    }
    const lengths = [];
    for (let i = 0; i < to; i++) {
      const { length } = lines.get(i);
      if (lengths.at(-1)?.[0] === length) lengths.at(-1)[1]++; else lengths.push([length, 1]);
    }
    states.set(entry, { ...state, signs, isNew: false, mark, since: 0, at: now() });
    send(entry.session.sessionId, { isNew: state.isNew, had: state.signs.length, gone, same, pieces, lengths, ...taken, mark });
  }

  /** Main has nothing that this goes on from: it gets all of it, later each time. */
  function again(entry) {
    if (!entry || !states.has(entry)) return;
    const refused = Math.min(states.get(entry).refused + 1, MOST_REFUSED);
    states.set(entry, { signs: [], isNew: true, refused, mark: 0, at: -Infinity });
    later(entry, AFTER_MS * 2 ** (refused - 1));
  }

  function attach(entry) {
    states.set(entry, { signs: [], isNew: true, refused: 0, mark: 0, at: -Infinity });
    const { terminal } = entry;
    const note = () => noteChange(entry);
    // Also after the empty write of copy(), which brings nothing new.
    terminal.onWriteParsed(() => { if (entry.outputMark !== states.get(entry)?.mark) note(); });
    terminal.onResize(note);
    terminal.onScroll(() => { if (!due.has(entry)) note(); }); // also by the user, in one that prints nothing
  }

  return { attach, again, noteChange, noteCleared };
});
