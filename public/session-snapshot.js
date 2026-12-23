// --- Handing a session's terminal to another window ---
//
// A move takes the text of the terminal along: main keeps only the last 256 KB
// of a session's output. The output goes on meanwhile, so the snapshot says how
// far it reaches, and main sends the new window what came after that
// (session-handover.js).
//
// Depends on globals: openSessions (app.js), flushTerminalBuffer (terminal-manager.js)

// xterm calls back within milliseconds. Not at all when the terminal is
// disposed of meanwhile; the move then goes on without a snapshot.
const SNAPSHOT_WAIT_MS = 5000;

const MOUSE_ENCODINGS = { SGR: '\x1b[?1006h', SGR_PIXELS: '\x1b[?1016h' };
const CURSOR_SHAPES = { block: 2, underline: 4, bar: 6 };

/**
 * What the serialize addon leaves out: how the mouse is reported, without which
 * a program reads a click as typed characters, the shape of the cursor, that it is hidden, and the title.
 */
function unserialized({ terminal, ptyTitle }) {
  const { coreMouseService, coreService } = terminal._core || {};
  const { cursorStyle, cursorBlink } = coreService?.decPrivateModes || {};
  const shape = CURSOR_SHAPES[cursorStyle];
  const { cursorX } = terminal.buffer.active;
  return (MOUSE_ENCODINGS[coreMouseService?.activeEncoding] || '')
    + (cursorX < terminal.cols ? `\x1b[${cursorX + 1}G` : '') // the addon is one off when the last row is full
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

// A gap: cells in which nothing was written. The serialize addon moves the cursor over them.
// What stands behind the text, to bring the cursor to its place, is no gap.
const GAP = /(?:\x1b\[\d+X)?\x1b\[(\d+)C(?=(?:\x1b\[[\d;]*m)*[^\x1b\r\n])/g;
const STYLE = /\x1b\[([\d;]*)m/g;
const PLAIN = '\x1b[0m';
const SHOWN_ON_SPACES = { 4: 24, 7: 27, 9: 29, 53: 55 }; // underlined, inverse, struck out, a line above

/**
 * With spaces for the gaps. A row that was printed while the terminal was wider is wrapped now, and
 * a move of the cursor at the edge goes nowhere: the next character took the place of the last one.
 */
function withoutGaps(text) {
  const on = new Set(); // of SHOWN_ON_SPACES, as far as the text was looked at
  let from = 0;
  return text.replace(GAP, (found, gap, at) => {
    // Only from the last return to plain text on: a full terminal has hundreds of thousands of styles.
    let since = text.slice(from, at);
    const plain = since.lastIndexOf(PLAIN);
    if (plain >= 0) { on.clear(); since = since.slice(plain + PLAIN.length); }
    for (const [, style] of since.matchAll(STYLE)) noteStyle(on, style);
    from = at + found.length;
    const spaces = ' '.repeat(Number(gap));
    if (!on.size) return spaces;
    const lines = [...on];
    return `\x1b[${lines.map((code) => SHOWN_ON_SPACES[code]).join(';')}m${spaces}\x1b[${lines.join(';')}m`;
  });
}

function noteStyle(on, style) {
  const codes = style.split(';').map(Number);
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i];
    if (code === 38 || code === 48) i += codes[i + 1] === 2 ? 4 : 2; // the numbers of a color
    else if (code === 0) on.clear();
    else if (SHOWN_ON_SPACES[code]) on.add(code);
    else for (const one of on) if (SHOWN_ON_SPACES[one] === code) on.delete(one);
  }
}

/** Was a row printed while the terminal was wider? Only then it keeps more cells than the terminal has. */
function hasWiderRows({ cols, buffer: { normal } }) {
  for (let y = 0; y < normal.length; y++) if (normal.getLine(y).length > cols) return true;
  return false;
}

/** The text of a terminal as escape sequences. Null when it cannot be had. */
function textToHandOver(entry) {
  try {
    const text = withoutForcedWraps(entry.serializeAddon.serialize());
    return (hasWiderRows(entry.terminal) ? withoutGaps(text) : text) + unserialized(entry);
  } catch (e) {
    console.warn('[tearoff] could not serialize, main will replay its buffer', e);
    return null;
  }
}

/**
 * Is a frame half drawn that goes on with what the text does not have: a scroll region,
 * a saved cursor, line drawing? The program then has to draw itself again.
 */
function isHalfDrawn({ rows, _core }) {
  const { buffer } = _core?._bufferService || {};
  return !!buffer && (buffer.scrollTop > 0 || buffer.scrollBottom < rows - 1 || buffer.savedX > 0 || buffer.savedY > 0 || !!_core._charsetService?.charset);
}

/**
 * The terminal's whole text as escape sequences, and the number of the last
 * piece of output in it. Null when this window has nothing to hand over: main
 * then replays what it kept itself.
 */
function snapshotSession(sessionId) {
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
      const text = textToHandOver(entry);
      resolve(text === null ? null : { text, mark, isHalf: isHalfDrawn(entry.terminal) });
    });
  });
}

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
    const snapshot = await snapshotSession(sessionId);
    const moved = await window.api.moveSession(sessionId, targetWindowId, snapshot, point);
    if (moved && !moved.ok && !moved.noop) throw new Error(moved.error);
  } catch (err) {
    // Nothing was handed over: the session is still here.
    console.error('[tearoff] the session was not moved', err);
    globalThis.sayFailure?.('The session was not moved. It is still in this window', err, 'Move it again, or to another window. Only a session that runs can be moved.');
  } finally {
    movingSessions.delete(sessionId);
  }
}
