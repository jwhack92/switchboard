// --- Handing a session's terminal to another window ---
//
// A move takes the text of the terminal along: main keeps only the last 256 KB
// of a session's output. The output goes on meanwhile, so the snapshot says how
// far it reaches, and main sends the new window what came after that
// (session-handover.js).
//
// Depends on globals: openSessions (app.js), flushTerminalBuffer, writeInPieces, takeOldSize (terminal-manager.js),
// TerminalCarry (terminal-carry.js), ConsoleRedraw (console-redraw.js), ReplacedScreen (replaced-screen.js), UnsentText (unsent-text.js)

// xterm calls back within milliseconds. Not at all when the terminal is
// disposed of meanwhile; the move then goes on without a snapshot.
const SNAPSHOT_WAIT_MS = 5000;

const MOUSE_ENCODINGS = { SGR: '\x1b[?1006h', SGR_PIXELS: '\x1b[?1016h' };
const CURSOR_SHAPES = { block: 2, underline: 4, bar: 6 };

/**
 * The column of the cursor, where the serialize addon is one off: a row from there on is full.
 * Not otherwise: in a narrower window it is another one, and what came next was printed over
 * the last character.
 */
function columnOf(terminal) {
  const { active } = terminal.buffer;
  const { cols, rows } = terminal;
  if (active.cursorX >= cols) return '';
  for (let y = active.baseY + active.cursorY; y < active.baseY + rows; y++) {
    const last = active.getLine(y)?.getCell(cols - 1);
    if (last && (last.getChars() || last.getWidth() === 0)) return `\x1b[${active.cursorX + 1}G`;
  }
  return '';
}

/**
 * What the serialize addon leaves out: how the mouse is reported, without which
 * a program reads a click as typed characters, the shape of the cursor, that it is hidden, and the title.
 */
function unserialized({ terminal, ptyTitle }, column = columnOf(terminal)) {
  const { coreMouseService, coreService } = terminal._core || {};
  const { cursorStyle, cursorBlink } = coreService?.decPrivateModes || {};
  const shape = CURSOR_SHAPES[cursorStyle];
  return (MOUSE_ENCODINGS[coreMouseService?.activeEncoding] || '')
    + column
    + (shape ? `\x1b[${cursorBlink ? shape - 1 : shape} q` : '')
    + (coreService?.isCursorHidden ? '\x1b[?25l' : '')
    + (ptyTitle ? `\x1b]2;${ptyTitle}\x07` : '');
}

// After a wrapped line with room at its end (the window was made wider since) the
// serialize addon writes "-" up to the edge and one more, and takes them away
// again: one step back, up, and to the first of them. For a row without room, one whose
// colour ends with it, only the one more.
const FORCED_WRAP = /\x1b\[1D\x1b\[1X(?:\x1b\[A\x1b\[\d+C\x1b\[(\d+)X\x1b\[\d+D\x1b\[B)?/g;

/**
 * In a window of another width that hits the wrong cells, and the dashes stay in
 * the middle of a word. Without them the line goes on, as the program printed it.
 */
function withoutForcedWraps(text) {
  let out = '';
  let from = 0;
  for (const found of text.matchAll(FORCED_WRAP)) {
    out += text.slice(from, found.index - Number(found[1] || 0) - 1);
    from = found.index + found[0].length;
  }
  return out + text.slice(from);
}

/** The text of a terminal as escape sequences. Null when it cannot be had. */
function textToHandOver(entry) {
  try { return withoutForcedWraps(entry.serializeAddon.serialize()) + unserialized(entry); } catch (e) {
    console.warn('[tearoff] could not serialize, main will replay its buffer', e);
    return null;
  }
}

/**
 * Is a frame half drawn that goes on with what the text does not have: a scroll region,
 * a saved cursor, line drawing? The program then has to draw itself again. xterm keeps a cursor
 * that was saved for good, so this stays true for one that has ever done it.
 */
function isHalfDrawn({ rows, _core }) {
  const { buffer } = _core?._bufferService || {};
  return !!buffer && (buffer.scrollTop > 0 || buffer.scrollBottom < rows - 1 || buffer.savedX > 0 || buffer.savedY > 0 || !!_core._charsetService?.charset);
}

function asText(entry) {
  const text = textToHandOver(entry);
  return text === null ? null : { text, isHalf: isHalfDrawn(entry.terminal) };
}

/**
 * The terminal as it is (terminal-carry.js), or its text where that can't be had. Null when neither can.
 * from: only the lines from that one on, and never as text (crash-copy.js).
 */
function toHandOver(entry, from = null) {
  let carried = null;
  try { carried = typeof TerminalCarry === 'undefined' ? null : TerminalCarry.take(entry, from ?? 0); } catch (e) { console.warn('[tearoff] the terminal goes as text', e); }
  const redraw = typeof ConsoleRedraw === 'undefined' ? null : ConsoleRedraw.stateOf(entry.terminal);
  const replaced = typeof ReplacedScreen === 'undefined' ? null : ReplacedScreen.stateOf(entry.terminal);
  if (carried) {
    // The links that go with the lines before are not in here, and these can need one of them.
    if (from !== null) TerminalCarry.addLinks(entry.terminal, carried.rows, [redraw?.before?.lines, replaced?.before, ...(replaced?.screens || []).map(({ rows }) => rows)].map((lines) => lines?.more || []));
    // Its lines have the region and the saved cursor with them. In a narrower window it gets a new size, and draws for that.
    const { buffer, _core } = entry.terminal;
    const isHalf = buffer.active.type === 'alternate' ? isHalfDrawn(entry.terminal) : !!_core?._charsetService?.charset;
    return { rows: { ...carried.rows, redraw, replaced, text: carried.text + unserialized(entry, '') }, text: '', isHalf };
  }
  return from === null ? asText(entry) : null;
}

/**
 * The terminal's whole text as escape sequences, and the number of the last
 * piece of output in it. Null when this window has nothing to hand over: main
 * then replays what it kept itself. read: what of the terminal is wanted.
 */
function snapshotSession(sessionId, read = asText) {
  const entry = openSessions.get(sessionId);
  if (!entry || entry.closed || !entry.outputMark) return Promise.resolve(null);
  // All that has arrived is given to xterm first. write() only queues it, so
  // the text is read in the callback of a write behind it: with everything up
  // to `mark` in it, and nothing that arrives from now on.
  const mark = entry.outputMark;
  flushTerminalBuffer(sessionId);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), SNAPSHOT_WAIT_MS);
    entry.terminal.write('', () => {
      clearTimeout(timer);
      const taken = read(entry);
      resolve(taken && { ...taken, mark });
    });
  });
}

/**
 * The lines of the terminal it was in before, for one that has just been made. They are its
 * lines as they were, at the size of then; endHistory() gives it its own size afterwards,
 * which is like a window that gets another size. In a narrower window the ends of the lines
 * would be out of sight then, so there it is written as text and breaks where it has to.
 */
function takeRowsIn(entry, rows) {
  const { history } = entry;
  const isNarrower = rows.moved && entry.fitted && entry.terminal.cols < rows.cols;
  if (history && !isNarrower) {
    takeOldSize(entry, rows.cols, rows.rows);
    let isIn = false;
    try { isIn = TerminalCarry.give(entry, rows); } catch (e) {
      console.warn('[terminal] its lines come as text', e);
      entry.terminal.reset(); // half of them may be in it
    }
    const linkOf = isIn ? TerminalCarry.linkOf(entry.terminal) : undefined;
    if (typeof ConsoleRedraw !== 'undefined') ConsoleRedraw.resume(entry.terminal, isIn ? rows.redraw : null, linkOf);
    if (typeof ReplacedScreen !== 'undefined') ReplacedScreen.resume(entry.terminal, rows.replaced, linkOf);
    if (isIn) {
      entry.terminal.write(rows.text, () => TerminalCarry.goOn(entry, rows));
      if (rows.ydisp < rows.ybase) entry.placed = {}; // a fit that began before does not go to the end
      return;
    }
  } else if (typeof ReplacedScreen !== 'undefined') {
    ReplacedScreen.resume(entry.terminal, rows.replaced); // a smaller terminal is when they are needed
  }
  const { terminal } = entry;
  writeInPieces(terminal, withoutForcedWraps(TerminalCarry.textOf(rows)) + rows.text, () => {
    TerminalCarry.goOn(entry, rows, { asText: true });
    if (history && isNarrower && typeof ConsoleRedraw !== 'undefined') ConsoleRedraw.resumeElsewhere(terminal, rows.redraw, rows);
  });
}

// Main sends them before the output that came since, so that comes behind them.
window.api.onHistoryRows?.((sessionId, rows) => {
  const entry = openSessions.get(sessionId);
  if (entry) takeRowsIn(entry, rows);
});

// Main makes a program draw itself again: its console gets a size that the terminal here does not get.
window.api.onConsoleSize?.((sessionId, cols, rows) => {
  const entry = openSessions.get(sessionId);
  if (entry) readBeforeSize(entry);
  if (entry && typeof ConsoleRedraw !== 'undefined') ConsoleRedraw.expect(entry.terminal, cols, rows);
  if (entry && typeof ReplacedScreen !== 'undefined') ReplacedScreen.expect(entry.terminal);
});

// The app ends and its sessions go on: main keeps their screens for the next start (kept-screens.js).
window.api.onKeepScreens?.(async (token, ids) => {
  for (const id of ids) {
    const snapshot = await snapshotSession(id);
    if (snapshot) window.api.keepScreen(token, id, snapshot);
  }
  window.api.screensKept(token);
});

const movingSessions = new Set();

/** Moves a session to a window; targetWindowId null: to a new one, at `point` when there is one. */
async function moveSessionTo(sessionId, targetWindowId, point) {
  // A shortcut held down asks again while the snapshot is being taken.
  if (movingSessions.has(sessionId)) return;
  movingSessions.add(sessionId);
  try {
    // Waited for: from the last piece in the snapshot on, main must keep it all.
    await window.api.holdOutput(sessionId);
    const snapshot = await snapshotSession(sessionId, toHandOver);
    await window.UnsentText?.handOver(sessionId).catch(() => {}); // it moves without the mark
    const moved = await window.api.moveSession(sessionId, targetWindowId, snapshot, point);
    if (moved && !moved.ok && !moved.noop) throw new Error(moved.error);
  } catch (err) {
    // Nothing was handed over: the session is still here.
    window.UnsentText?.seen();
    console.error('[tearoff] the session was not moved', err);
    globalThis.sayFailure?.('The session was not moved. It is still in this window', err, 'Move it again, or to another window. Only a session that runs can be moved.');
  } finally {
    movingSessions.delete(sessionId);
  }
}
