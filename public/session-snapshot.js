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
 * a program reads a click as typed characters, the shape of the cursor, and the title.
 */
function unserialized({ terminal, ptyTitle }) {
  const { coreMouseService, coreService } = terminal._core || {};
  const { cursorStyle, cursorBlink } = coreService?.decPrivateModes || {};
  const shape = CURSOR_SHAPES[cursorStyle];
  return (MOUSE_ENCODINGS[coreMouseService?.activeEncoding] || '')
    + (shape ? `\x1b[${cursorBlink ? shape - 1 : shape} q` : '')
    + (ptyTitle ? `\x1b]2;${ptyTitle}\x07` : '');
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
      let text = null;
      try { text = entry.serializeAddon.serialize() + unserialized(entry); } catch (e) { console.warn('[tearoff] could not serialize, main will replay its buffer', e); }
      resolve(text === null ? null : { text, mark });
    });
  });
}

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
    await window.api.moveSession(sessionId, targetWindowId, snapshot, point);
  } catch (err) {
    // Nothing was handed over: the session is still here.
    console.error('[tearoff] the session was not moved', err);
  } finally {
    movingSessions.delete(sessionId);
  }
}
