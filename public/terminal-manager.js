// --- Terminal management ---
// Key bindings, write buffering, xterm instance lifecycle, drag-and-drop.
//
// Depends on globals: openSessions, activeSessionId, TERMINAL_THEME, terminalsEl,
// gridViewActive, gridCards, gridViewerCount, placeholder, terminalHeader,
// sessionMap, activePtyIds (app.js)
// Depends on: toggleGridView, isSessionNavKey, handleSessionNavKey, focusGridCard,
// wrapInGridCard, showGridView, handleWindowShortcut (grid-view.js), AppKeys (app-keys.js)
// Depends on: handleQuickSwitchKey (quick-switcher.js), copyText (copy-text.js)
// Depends on: SessionPaste (session-paste.js), TerminalMenu (terminal-menu.js), focusSessionView (open-failure.js)

// --- Terminal key bindings ---
// Enter with a modifier is typed as a kitty sequence (modifiedEnterSequence).
// Two layers needed:
//   1. attachCustomKeyEventHandler returning false — blocks xterm's key pipeline (onKey/onData)
//   2. preventDefault on capture-phase keydown — prevents browser inserting \n into textarea
const isMac = typeof window !== 'undefined' && window.api && window.api.platform === 'darwin';

// True when a keydown is being consumed by an IME (e.g. Korean/Japanese/Chinese)
// to compose a character. Chromium reports keyCode 229 for such keydowns, and
// sets isComposing while a composition is active. xterm's own _keyDown defers to
// its composition helper in this state — but only if our custom handler lets the
// event through (returns true) instead of intercepting it.
function isImeComposing(e) {
  return e.isComposing === true || e.keyCode === 229;
}

// Whether a Space keydown should be written straight to the PTY (the push-to-talk
// key-repeat path from #22) rather than left to xterm. It must NOT fire during IME
// composition: preventDefault-ing the Space there drops the in-progress syllable
// (e.g. Korean "녕 " came out as " 녕" or lost the syllable entirely).
function shouldSendSpaceDirectly(e) {
  return e.key === ' '
    && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
    && !isImeComposing(e);
}

// Decode an OSC 52 payload into the text the program wants on the clipboard.
// Payload is "<selection>;<base64>", e.g. "c;aGVsbG8=".
//
// Returns null when there is nothing to write — an empty payload, or a read-back
// query ("<selection>;?"). The read-back case is a deliberate refusal, not a gap:
// answering it would write the user's clipboard contents back into the terminal,
// letting any program running in the session exfiltrate whatever they last
// copied. We consume the sequence and stay silent. Do not "finish" this by
// implementing the query response.
//
// Throws on malformed base64 (atob), which the caller reports as unhandled.
function decodeOsc52Payload(payload) {
  const sep = payload.indexOf(';');
  const b64 = sep === -1 ? payload : payload.slice(sep + 1);
  if (!b64 || b64 === '?') return null;
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// The folder in an OSC 7 report (a file: URL with a host and a folder), or null. The host is
// ignored; on Windows only a path with a drive letter is a folder here.
function osc7Folder(value, windows) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'file:') return null;
    const folder = decodeURIComponent(url.pathname);
    if (/[\x00-\x1f\x7f]/.test(folder)) return null;
    if (windows) return /^\/[a-z]:\//i.test(folder) ? folder.slice(1) : null;
    return folder.startsWith('/') && !folder.startsWith('//') ? folder : null;
  } catch {
    return null;
  }
}

// A plain terminal's shell says where it is. A Claude session is not listened
// to: main reads its folder from the transcript.
function watchTerminalFolder(terminal, entry, windows) {
  if (entry.session.type !== 'terminal') return null;
  return terminal.parser.registerOscHandler(7, value => {
    const folder = osc7Folder(value, windows);
    if (folder) entry.cwd = folder;
    return true;
  });
}

// What main needs to work out the folders a relative name is looked up in.
function linkContext(entry) {
  return { sessionId: entry.session.sessionId, ...(entry.cwd ? { cwd: entry.cwd } : {}) };
}

// What Enter with a modifier types, or null when it is not ours to take.
// Shift+Enter is a newline to Claude Code (kitty CSI 13;2u), Ctrl+Enter its
// "send now" (CSI 13;5u). A plain terminal has no "send now", so there
// Ctrl+Enter stays the newline it has always been.
function modifiedEnterSequence(e, { mac, plainTerminal }) {
  if (e.key !== 'Enter' || e.altKey || e.metaKey || e.ctrlKey === e.shiftKey) return null;
  if (e.shiftKey) return '\x1b[13;2u';
  if (mac) return null;
  return plainTerminal ? '\x1b[13;2u' : '\x1b[13;5u';
}

function setupTerminalKeyBindings(terminal, container, { onFind, onMenu, isPlainTerminal = () => false } = {}) {
  /**
   * Is this the key of the letter? e.key alone is "C" with Caps Lock on and "\u0441"
   * on a Russian keyboard; xterm goes by the key and would send Ctrl+C for both.
   */
  function isLetterKey(e, letter) {
    const typed = e.key.toLowerCase();
    if (typed === letter) return true;
    return typed.length === 1 && typed > '\x7f' && e.code === `Key${letter.toUpperCase()}`;
  }

  const handleKey = (e) => {
    // Cmd/Ctrl+F → open terminal search bar
    if (isLetterKey(e, 'f') && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) {
      if (e.type === 'keydown' && onFind) onFind();
      return false;
    }

    // The Menu key and Shift+F10 → the menu, whatever the program does with the mouse
    if (onMenu && !e.ctrlKey && !e.altKey && !e.metaKey && (e.shiftKey ? e.key === 'F10' : e.key === 'ContextMenu')) {
      if (e.type === 'keydown') {
        e.preventDefault(); // or the browser reports a right click as well
        if (!e.repeat) onMenu();
      }
      return false;
    }

    // Which keys these are: app-keys.js. Go to a session, the next session that needs you
    if (handleQuickSwitchKey(e)) return false;

    // New Scratch session
    if (window.ViewMenu?.handleScratchKey(e)) return false;

    // Grid view, new window, tear off and others
    if (handleWindowShortcut(e)) {
      e._handled = true;
      return false;
    }

    // Session navigation
    if (isSessionNavKey(e)) {
      if (e.type === 'keydown') { e._handled = true; handleSessionNavKey(e); }
      return false;
    }

    // Any other key of the app: the listeners of the page act on it.
    if (AppKeys.actionOf(e)) return false;

    const enterSequence = modifiedEnterSequence(e, { mac: isMac, plainTerminal: isPlainTerminal() });
    if (enterSequence) {
      if (e.type === 'keydown') {
        terminal.input(enterSequence); // like any key: also down to the last line, and the selection goes
      }
      return false;
    }

    // On Windows/Linux, Ctrl+V is captured by xterm as a control character (0x16)
    // instead of triggering a paste. Return false to block xterm's key pipeline and
    // let Electron's Edit menu { role: 'paste' } handle the actual clipboard paste
    // (session-paste.js looks at it first).
    if (!isMac && isLetterKey(e, 'v') && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      return false;
    }

    // On Windows/Linux, Ctrl+C with a selection should copy instead of sending SIGINT.
    // When nothing is selected, Ctrl+C falls through to xterm (sends SIGINT as normal).
    if (!isMac && isLetterKey(e, 'c') && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
      if (terminal.hasSelection()) {
        if (e.type === 'keydown') {
          copyText(terminal.getSelection());
          // Or the next Ctrl+C, meant to interrupt, would copy again.
          terminal.clearSelection();
        }
        return false;
      }
    }

    // Space → send directly on keydown (including key-repeat) to ensure reliable
    // delivery to the PTY. xterm.js's evaluateKeyboardEvent does not handle plain
    // Space in keydown (keyCode 32 < 48 threshold) and instead relies on the
    // deprecated 'keypress' event, which Electron/Chromium may not fire reliably
    // for key-repeat events. This fixes Claude Code's "Hold Space to record"
    // push-to-talk voice feature, which depends on rapid key-repeat characters
    // arriving at stdin to detect a held key.
    // Skips IME composition (isImeComposing): during Korean/Japanese/Chinese
    // composition, Space commits the pending syllable, so it must fall through
    // to xterm's composition helper instead of being sent raw.
    if (shouldSendSpaceDirectly(e)) {
      if (e.type === 'keydown') {
        e.preventDefault();
        // Hold-Space is the CLI's push-to-talk. You are about to talk, so stop
        // talking at you — otherwise the mic hears the synthesised voice. A
        // space that is only typed silences nothing.
        if (e.repeat && window.speech) window.speech.cancel();
        terminal.input(' ');
      }
      return false;
    }

    // Escape interrupts the CLI; it should interrupt the voice too.
    if (e.key === 'Escape' && e.type === 'keydown' && window.speech) {
      window.speech.cancel();
    }

    return true;
  };

  terminal.attachCustomKeyEventHandler((e) => {
    const passedToXterm = handleKey(e);
    // Record what xterm was handed, and what we let through. The document-level
    // recorder in terminal-diagnostics.js sees every key regardless of focus;
    // this one only sees keys that reached the terminal. The pair is what
    // separates "the key never arrived" from "the key arrived and we swallowed
    // it" — which is the open question behind capital letters going missing.
    try { window.TermDiag && window.TermDiag.recordKey('xterm', e, { passedToXterm }); } catch {}
    return passedToXterm;
  });

  const textarea = container.querySelector('.xterm-helper-textarea');
  if (textarea) {
    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.shiftKey || (!isMac && e.ctrlKey)) && !e.altKey && !e.metaKey) {
        e.preventDefault();
      }
    }, { capture: true });
  }
}

// Check whether a terminal is scrolled to the bottom using xterm's buffer API.
function isAtBottom(terminal) {
  const buf = terminal.buffer.active;
  return buf.viewportY >= buf.baseY;
}

// Fit terminal to container, then verify the last row actually fits.
//
// FitAddon.proposeDimensions() derives rows from the container's *computed*
// height and subtracts the padding it finds on the `.xterm` element. Our padding
// lives on `.terminal-container` instead, and that container is 5px taller than
// its visible area (`inset: -5px 20px 0 0`) while clipping at its border box
// (`overflow: hidden`). When those disagree the final row straddles the clip
// edge and renders as a half-height sliver — which is what cut the Claude Code
// status line ("bypass permissions on (shift+tab to cycle) …") in half.
//
// The old comment here claimed it subtracted a row to avoid exactly this, but
// the code never did. Rather than assume which way the arithmetic errs, measure
// what actually rendered and hand a row back only if it overflows: a no-op when
// the geometry already lines up, and it can never add a clipped row.
// A pane that just became visible can take a frame to lay out. Look again a
// few times, then stop — a pane that is still unmeasurable is genuinely hidden
// and does not need fitting.
const MAX_FIT_RETRIES = 3;

function safeFit(entry, _isRetry) {
  if (entry.history?.sized) return; // endHistory() does it
  // Both change the size of a cell, so they come before the measuring: the font
  // may have been changed while this terminal was hidden, and WebGL cells are a
  // whole number of pixels wide where DOM cells are not. In here, and not where
  // a session is shown, because the file panel's own fit runs before that one.
  if (terminalFont) terminalFont.sync(entry);
  if (webglPool) webglPool.reveal(entry);
  applyFit(entry, measureFit(entry), _isRetry);
}

/** What safeFit() reads from the page, and nothing that changes it. */
function measureFit(entry) {
  const dims = entry.fitAddon.proposeDimensions();
  return dims?.rows > 1 ? { dims, ...measurePaneRows(entry, dims.rows) } : null;
}

function applyFit(entry, fit, _isRetry) {
  if (!fit) {
    entry.fitAddon.fit();
    return;
  }
  const { dims, rows, measured } = fit;

  if (!measured) {
    // We cannot see the pane, so we do not know what fits — and applying
    // proposeDimensions() on a guess is exactly what clips the last row, since
    // that is the overshooting number and nothing afterwards corrects it.
    // Switching sessions hits this: the incoming pane was display:none an
    // instant ago. Leave the size alone and look again.
    if (!_isRetry) entry._fitRetries = 0;   // a fresh attempt gets a fresh budget
    scheduleFitRetry(entry);
    return;
  }

  entry._fitRetries = 0;
  entry.fitted = true;
  // xterm no-ops a resize to identical dimensions, so a fit that changes nothing
  // costs nothing — no PTY resize, no SIGWINCH, no repaint.
  if (dims.cols !== entry.terminal.cols || rows !== entry.terminal.rows) {
    readBeforeSize(entry);
    if (entry.history?.sized) return; // that was its history, which has a size of its own: endHistory() does it
  }
  resizeInPlace(entry.terminal, dims.cols, rows);
}

/**
 * With fewer rows xterm keeps the last line in view, with more the first one.
 * So text the user has scrolled up to moved away a little with every change
 * between the grid and a session alone. Here the first line stays.
 */
function resizeInPlace(terminal, cols, rows) {
  const marker = rows === terminal.rows || isAtBottom(terminal) ? null : markTopLine(terminal);
  terminal.resize(cols, rows);
  // xterm puts off the redraw of a terminal it takes for hidden, as one just moved
  // into a card is. Its scroll area then has the old height for a while, cannot
  // reach the last line, and xterm takes the jump back for the user scrolling up:
  // the session no longer followed its output, and ended at its first line.
  terminal._core?._renderService?._pausedResizeTask?.flush();
  if (!marker) return;
  if (!marker.isDisposed) moveView(terminal, marker.line - terminal.buffer.active.viewportY);
  marker.dispose();
}

/** A marker that stays with the first line in view while lines go out at the top of the buffer. */
function markTopLine(terminal) {
  const { active } = terminal.buffer;
  return terminal.registerMarker(active.viewportY - active.baseY - active.cursorY);
}

/**
 * terminal.scrollLines() counts from where the scroll area stands, and that
 * learns of a new size only a frame later. This counts from the buffer.
 */
function moveView(terminal, lines) {
  const service = terminal._core?._bufferService;
  if (service) service.scrollLines(lines);
  else terminal.scrollLines(lines);
}

function scheduleFitRetry(entry) {
  entry._fitRetries = (entry._fitRetries || 0) + 1;
  if (entry._fitRetries > MAX_FIT_RETRIES || entry._fitRetryQueued) return;
  entry._fitRetryQueued = true;
  requestAnimationFrame(() => {
    entry._fitRetryQueued = false;
    if (!entry.closed) safeFit(entry, true);
  });
}

/**
 * How many rows fit in the space the user can actually see.
 *
 * FitAddon.proposeDimensions() derives rows from the container's computed
 * height, and for `.terminal-container` that overshoots: the element carries
 * 8px of vertical padding and is pulled 5px above its parent by a negative top
 * inset (`inset: -5px 20px 0 0`), while `overflow: hidden` clips at its border
 * box. The last row then straddles the clip edge and renders as a half-height
 * sliver — which is what cut the "bypass permissions on …" status line in half.
 *
 * This measures the visible band directly instead of trying to model why the
 * proposal is wrong, so it stays correct regardless of the exact box-model
 * reasoning. Crucially it is SYNCHRONOUS and idempotent.
 *
 * The previous version corrected after the fact inside a requestAnimationFrame,
 * which looked equivalent but was not: proposeDimensions() kept returning the
 * uncorrected number, so every fit grew the terminal by a row and then shrank it
 * back. That is two PTY resizes and two full-screen TUI repaints per fit, on a
 * pane whose size had not changed — and with the WebGL renderer the repaints
 * could leave stale cells behind, which shows up as overlays (the slash-command
 * menu) drawn over remnants of earlier output.
 */
function measurePaneRows(entry, proposedRows) {
  const unmeasured = { rows: proposedRows, measured: false };

  const el = entry.terminal.element;
  const screen = el && el.querySelector('.xterm-screen');
  const clip = el && el.closest('.terminal-container');
  if (!screen || !clip) return unmeasured;

  const currentRows = entry.terminal.rows;
  const screenRect = screen.getBoundingClientRect();
  const drawnHeight = currentRows > 0 ? screenRect.height / currentRows : 0;
  if (!(drawnHeight > 0)) return unmeasured;       // not rendered yet
  // The renderer's own cell, the one proposeDimensions() uses, wins over the
  // height on screen: xterm resizes the screen element of a terminal that was
  // hidden only a frame after it is shown, so a second fit before that would
  // divide the old height by the new row count.
  const cellHeight = entry.terminal._core?._renderService?.dimensions?.css?.cell?.height || drawnHeight;

  // The screen's top edge does not move with the row count; the clip edge is the
  // container's border box, where overflow:hidden cuts.
  const visible = clip.getBoundingClientRect().bottom - screenRect.top;
  if (!(visible > 0)) return unmeasured;           // pane is hidden

  const maxRows = Math.floor(visible / cellHeight);
  return { rows: Math.max(2, Math.min(proposedRows, maxRows)), measured: true };
}

/** The row count alone. Kept as a named helper for tests and readability. */
function rowsThatActuallyFit(entry, proposedRows) {
  return measurePaneRows(entry, proposedRows).rows;
}

// --- Fitting while the pane's size is still changing ------------------------
//
// Every resize that changes the column or row count reaches the CLI as a
// SIGWINCH, and it answers by redrawing its whole screen. A drag of the window
// edge, the sidebar or the file panel changes the size on every frame, so the
// fit waits until the size has stood still. The handlers that end a drag of
// their own fit at once (safeFit), and so does showing a session. Kept short
// because a shrinking pane clips its bottom rows until the fit.
const RESIZE_SETTLE_MS = 100;

/**
 * Main holds the output of the sessions that are not the active one for a moment (session-output.js).
 * What it holds when a terminal gets its new size would come after that, and be read wrong. Once in a
 * while is enough: main goes on without holding for longer than SIZES_SAID_MS and a settled size take.
 */
const SIZES_SAID_MS = 100;
let sizesSaidAt = -Infinity;
function sizesSoon() {
  if (Date.now() - sizesSaidAt < SIZES_SAID_MS) return;
  sizesSaidAt = Date.now();
  globalThis.window?.api?.sizesSoon?.();
}

// Also for a closed entry: a session that died stays on screen behind its exit
// banner, and its last lines must not be clipped. teardownSessionView() clears
// the timer.
function fitWhenSettled(entry, fit = safeFit) {
  sizesSoon();
  clearTimeout(entry._fitTimer);
  entry._fitTimer = setTimeout(() => {
    entry._fitTimer = 0;
    fit(entry);
  }, RESIZE_SETTLE_MS);
}

// Session terminals and task logs draw from one pool: Chromium counts their
// contexts together. Without webgl-pool.js (the unit tests) there is none, and
// xterm draws with its DOM renderer.
const webglPool = typeof WebglPool === 'undefined' ? null : WebglPool.createWebglPool({
  createAddon: () => new WebglAddon.WebglAddon(),
  onWorking: () => sameCell?.start(),
});

// The columns do not depend on which of them has a context.
const sameCell = typeof SameCell === 'undefined' ? null : SameCell.createSameCell({
  entries: () => [...openSessions.values(), ...taskLogViews.values()],
  refit: fitWhenSettled,
});

// The font of every terminal here, task logs included (terminal-font.js). As
// with the pool, the unit tests run without it.
const terminalFont = typeof TerminalFont === 'undefined' ? null : TerminalFont.createTerminalFont({
  entries: () => [...openSessions.values(), ...taskLogViews.values()],
  refit: fitWhenSettled,
  save: size => window.api.mergeSetting('global', { terminalFontSize: size }),
});

// A window moved to a screen with another scaling keeps its size, but a cell of a
// terminal does not: it is a whole number of the screen's pixels. Columns were
// cut off at the right or missing until something else changed the size.
function onScalingChange(refit) {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    .addEventListener('change', () => { onScalingChange(refit); refit(); }, { once: true });
}
if (typeof matchMedia === 'function') {
  onScalingChange(() => {
    // It can come while the page is still read: later files make the two lists, so there is no terminal yet.
    if (typeof openSessions === 'undefined' || typeof taskLogViews === 'undefined') return;
    // The others are fitted when they are shown.
    for (const entry of [...openSessions.values(), ...taskLogViews.values()]) {
      if (entry.element.getClientRects().length) fitWhenSettled(entry);
    }
  });
}

// Keep the scroll position right for the first frames after a fit. xterm draws
// a terminal that was hidden in its new size only once it notices that it is on
// screen, a frame or two after the fit, and does not tell its scroll area. That
// keeps the old height, and with fewer rows than before the last lines cannot
// be reached until the next output. queueSync() is xterm's own way to say it;
// there is no public one.
const SCROLL_SETTLE_FRAMES = 5;

// placed: entry.placed of the moment in which toBottom was found out.
function settleScroll(entry, toBottom, placed, frames = SCROLL_SETTLE_FRAMES) {
  // Throws when the terminal was disposed in the meantime.
  try {
    entry.terminal._core?._viewport?.queueSync?.();
    // Not when it has got its old place since (terminal-carry.js).
    if (toBottom && placed === entry.placed && !isAtBottom(entry.terminal)) entry.terminal.scrollToBottom();
  } catch { return; }
  if (frames > 0) requestAnimationFrame(() => settleScroll(entry, toBottom, placed, frames - 1));
}

// Fit a terminal that just became visible (from display:none or reparent).
// Defers to requestAnimationFrame so the container has dimensions.
function fitAndScroll(entry) {
  fitAllAndScroll([entry]);
}

// Several at once, all the cards of a grid that opens. Each step for all of them before
// the next one: where a terminal was measured after the one before had got its size, the
// browser laid out the whole grid again for every card, twice.
function fitAllAndScroll(all) {
  sizesSoon();
  const wereAtBottom = new Map(all.map((entry) => [entry, isAtBottom(entry.terminal)]));
  const places = new Map(all.map((entry) => [entry, entry.placed]));
  requestAnimationFrame(() => {
    // One that was closed since is gone from the page, and must not keep the others from their sizes.
    const entries = all.filter((entry) => entry.element?.isConnected !== false);
    const open = entries.filter((entry) => !entry.history?.sized);
    if (terminalFont) for (const entry of open) terminalFont.sync(entry);
    if (webglPool) webglPool.reveal(...open);
    const fits = open.map(measureFit);
    open.forEach((entry, i) => applyFit(entry, fits[i]));
    entries.forEach((entry) => {
      settleScroll(entry, wereAtBottom.get(entry), places.get(entry));
      // A pane that was display:none has no painted rows to damage-track against,
      // so whatever the renderer last drew can survive into the new view.
      forceRepaint(entry);
    });
  });
}

// Give a session that was opened behind the one on screen the size of the pane,
// without showing it. Until a first fit the view and its PTY keep the sizes they
// were made with, which differ, and what the program prints meanwhile stays
// wrapped wrong. Only after the PTY exists: xterm reports a size once. The
// ResizeObserver does the fit when the pane gets its layout. The fit takes a
// WebGL context, so that it measures the cells the session is later shown with.
const UNSEEN_FIT_MS = 1000;

function fitUnseen(entry) {
  entry.element.classList.add('laid-out');
  setTimeout(() => entry.element.classList.remove('laid-out'), UNSEEN_FIT_MS);
}

/**
 * The size for the console of a session that is about to start, or null when nobody here knows
 * one. On screen it is measured now: with its header, and with the cells it is drawn with. One
 * behind the others gets what they have.
 */
function sizeToStartWith(entry) {
  const isShown = ({ session }) => isPaneShown(session.sessionId);
  if (isShown(entry)) safeFit(entry);
  const others = [...openSessions.values()].filter((e) => e !== entry && e.fitted);
  const from = entry.fitted && isShown(entry) ? entry : others.find(isShown) || (entry.lastSize ? null : others.at(-1));
  return from ? { cols: from.terminal.cols, rows: from.terminal.rows } : entry.lastSize || null;
}

/** Its console has started with this size. A terminal that nobody sees takes it before the first text comes, and keeps it. */
function takeStartSize(entry, { cols, rows, isKnown }) {
  if (entry.closed || (entry.fitted && isPaneShown(entry.session.sessionId))) return;
  entry.terminal.resize(cols, rows);
  if (isKnown) keepSizeUnseen(entry);
}

/**
 * One that ran on while its page was loaded again keeps the size its program has until it
 * is shown, as it does when the window gets another size. Measured now it got a wrong one
 * first: two rows more, as no header is there yet, and from about the 13th session on five
 * columns less.
 */
function keepSizeUnseen(entry) {
  entry.fitted = true; // a new one that can't be measured takes it over, as from any other here
}

// What a running session printed before this page showed it comes with the sizes
// its terminal had (output-tail.js), and each part is written at its own.
//   entry.history   { sizeKey, sized, untold, sent, finish }, from the question to main until
//                   the text is in. sizeKey: the number in each size that is main's.
//                   sized: the terminal has a size from there now, not its own.
//                   untold: it got a size that main has not heard of (tellSize).
//                   sent: main has sent all of it. round: what to tell main once it is in.
const MOST_CELLS = 1000; // in a row or a column
// All of it is sent before main answers. Should the word for that ever be lost, the
// terminal would keep a size of long ago for good.
const SENT_LIMIT_MS = 5000;

/**
 * The terminal has another size, and so has its console now. Not while its text is on the way: one
 * that is on screen for a moment meanwhile got the size of then. Its console drew the screen for
 * that, over lines that came only after it, and kept that size while the terminal got back its own.
 */
function tellSize(entry) {
  if (entry.history) entry.history.untold = true;
  else window.api.resizeTerminal(entry.session.sessionId, entry.terminal.cols, entry.terminal.rows);
}

/** All of the text is in, or none comes. One on screen gets its own size first, so that only that is told. */
function historyOver(entry, isShown = false) {
  const { history } = entry;
  entry.history = null;
  if (isShown) safeFit(entry);
  // With a size from main it has the one of its console.
  if (history?.untold && !history.sized && !entry.closed) tellSize(entry);
}

/** The size of the terminal the text was in, until endHistory() gives it its own. */
function takeOldSize(entry, cols, rows) {
  if (entry.history) entry.history.sized = true;
  entry.terminal.resize(cols, rows);
}

function takeHistorySizes(entry) {
  entry.terminal.parser.registerCsiHandler({ prefix: '=', final: 't' }, ([rows, cols, key]) => {
    if (key && key === entry.history?.sizeKey && cols > 1 && rows > 1 && cols <= MOST_CELLS && rows <= MOST_CELLS) {
      takeOldSize(entry, cols, rows);
    }
    return true;
  });
}

/**
 * After main's answer. `done` runs when the text is written and a terminal on screen has
 * its own size. It gets true when the terminal now has the size its program has.
 */
function endHistory(entry, done) {
  const { history } = entry;
  const limit = setTimeout(() => history.finish(), SENT_LIMIT_MS);
  history.finish = () => {
    clearTimeout(limit);
    flushTerminalBuffer(entry.session.sessionId);
    // Behind it can stand what came meanwhile, printed for the size of the history too: that is read before the new one.
    entry.terminal.write('', () => whenRead(entry.terminal, () => {
      const { sessionId } = entry.session;
      if (history.round) window.api.historyIn(sessionId, history.round); // main has kept it until now
      if (openSessions.get(sessionId) !== entry) { entry.history = null; return; }
      historyOver(entry, isPaneShown(sessionId));
      done(!!(history.sent && history.sized));
    }));
  };
  if (history.sent) history.finish();
}

/**
 * Main asks a running Claude session to draw its screen again at the first size it is
 * told. One that opens behind the others, or gets a card, tells its size only when the
 * fit changes it, and now it has the right one from its history: the cursor stayed
 * hidden, and what main no longer had was missing. So it is told once the fit is over.
 */
function askForRedraw(entry) {
  if (entry.session.type === 'terminal') return; // its prompt would come twice
  setTimeout(() => {
    const { session: { sessionId }, terminal } = entry;
    if (openSessions.get(sessionId) === entry && !entry.closed) window.api.resizeTerminal(sessionId, terminal.cols, terminal.rows);
  }, UNSEEN_FIT_MS);
}

/**
 * Gives a terminal that has just been shown its size, before the text of a
 * moved session is written into it. A new one has 80 columns, and a line that
 * was broken there stays broken: re-wrapping is off (windowsPty below).
 * size: { cols, rows } the lines of the text were broken for, where that is known.
 */
function fitForHistory(entry, size = null) {
  if (size?.cols && size?.rows) { entry.terminal.resize(size.cols, size.rows); return; }
  safeFit(entry);
  if (entry.fitted || entry.history?.sized) return; // the rest of its history is for the size it has
  // Behind another view it can't be measured. The others here have the size it will get.
  const other = [...openSessions.values()].find((e) => e.fitted);
  if (other) entry.terminal.resize(other.terminal.cols, other.terminal.rows);
}

// --- Stale-row repaint -----------------------------------------------------
//
// The WebGL renderer can leave a row showing stale content after a burst of
// output: the line is drawn twice, or an old line persists under a new one.
//
// This section used to say the buffer was known to be correct, because
// resizing the window fixed the display. That inference does not hold: a
// resize also sends SIGWINCH, and the CLI answers by redrawing everything,
// which repairs a wrong *buffer* just as well as a stale renderer. The first
// real capture (2026-10-01) was in fact buffer damage — see convertEol below.
// The repaint stays because it is cheap and harmless, not because renderer
// damage has been shown to be the cause of anything.
//
// Claude Code redraws its entire UI inside synchronized-update wrappers
// (DECSET 2026, buffered above), so one flush can dirty far more rows at once
// than an ordinary append, which is when the misses show up.
//
// The fix is to repaint every row once, shortly after output stops. While
// output is still streaming each flush pushes the timer out, so a busy session
// pays nothing; a settled one pays a single full repaint.
const SETTLE_REPAINT_MS = 120;

// ...but "shortly after output stops" is not good enough on its own, because a
// plain debounce can be starved. Every flush pushed the timer out, so a session
// that keeps producing output inside the settle window — a subagent panel
// redrawing itself, which is exactly when the stale rows appear — never settles
// and never repaints at all. The repair was unreachable in the case it was
// written for.
//
// So the wait is now bounded: still debounced, but never deferred past
// MAX_REPAINT_WAIT_MS from the first flush of a burst. A quiet session is
// unaffected; a continuously busy one pays one full repaint per second.
const MAX_REPAINT_WAIT_MS = 1000;

function forceRepaint(entry) {
  if (!entry || entry.closed || !entry.terminal) return;
  try { entry.terminal.refresh(0, entry.terminal.rows - 1); } catch {}
}

function scheduleSettledRepaint(entry) {
  if (!entry || entry.closed) return;
  const now = Date.now();
  if (!entry._repaintDeadline) entry._repaintDeadline = now + MAX_REPAINT_WAIT_MS;
  clearTimeout(entry._repaintTimer);
  entry._repaintTimer = setTimeout(() => {
    entry._repaintTimer = 0;
    entry._repaintDeadline = 0;
    forceRepaint(entry);
  }, Math.max(0, Math.min(SETTLE_REPAINT_MS, entry._repaintDeadline - now)));
}

// --- Terminal write buffering ---
// Batch incoming terminal data to coalesce IPC chunks into fewer write() calls.
const ESC_SYNC_START = '\x1b[?2026h';
const ESC_SYNC_END = '\x1b[?2026l';
const SYNC_BUFFER_TIMEOUT = 500; // max ms to hold data waiting for sync end
const terminalWriteBuffers = new Map(); // sessionId → { chunks, size, syncDepth, syncCarry, rafId, timerId, hiddenTimerId, hiddenDue, asks }

// A terminal nobody sees is written to on a timer, not on every frame: at each
// write that scrolls, xterm draws the whole screen anew, also of a terminal that
// is not on screen when it draws without WebGL. With 12 sessions printing behind
// the one in view that was most of the page's work.
//
// The same goes for all of a hidden window (minimized, or fully covered). It
// gets no animation frames, so there the flush runs on a timer. Without it a busy session's output piled up
// for as long as the window stayed hidden, was parsed in one go when it came
// back, and the hand-off, which reads the terminal's buffer, read an old screen.
const HIDDEN_FLUSH_MS = 250;
// In the grid the card with the keyboard is written to on every frame, and the
// others together, ten times a second. Each on a frame of its own kept the page
// and the graphics card drawing without a pause, and a typed key waited for them.
const CARD_FLUSH_MS = 100;
// And no more than this waits for a terminal nobody sees (characters), because
// all of it is parsed at once when the terminal is shown or its screen is read.
// xterm parses one write without a pause, so no write is larger either. The
// slowest there is, line ends alone, took 20 ms at this size; usual text 2 ms.
const MAX_WRITE = 32 * 1024;
// However the flush is scheduled, no more than this waits for it (characters).
// Even in the middle of a synchronized update: one torn frame is the lesser harm.
const MAX_PENDING_OUTPUT = 1024 * 1024;

// Track DECSET 2026 nesting across a stream of IPC chunks.
//
// This was `if (data.includes(START)) depth++; if (data.includes(END)) depth--`,
// which is wrong three ways, and every one of them ends the same: the buffer
// flushes in the middle of a frame the CLI asked us to draw atomically, and the
// display tears.
//
//   - `includes` is a boolean. Two frames in one chunk counted as one.
//   - A chunk holding END then START computed 0 when the true depth is 1.
//   - A marker split across two IPC chunks was seen by neither.
//
// So: walk the markers in the order they actually appear, and carry the tail of
// each chunk into the next scan. The tail is one character shorter than a
// marker, so no whole marker can sit inside it and nothing is counted twice.
const SYNC_MARKER_TAIL = Math.max(ESC_SYNC_START.length, ESC_SYNC_END.length) - 1;

function applySyncMarkers(buf, data) {
  const scan = (buf.syncCarry || '') + data;
  let i = 0;
  for (;;) {
    const start = scan.indexOf(ESC_SYNC_START, i);
    const end = scan.indexOf(ESC_SYNC_END, i);
    if (start === -1 && end === -1) break;
    if (end === -1 || (start !== -1 && start < end)) {
      buf.syncDepth++;
      i = start + ESC_SYNC_START.length;
    } else {
      // Clamped: an END with no matching START is malformed output, and the
      // alternative — a negative depth — would wedge the buffer shut.
      buf.syncDepth = Math.max(0, buf.syncDepth - 1);
      i = end + ESC_SYNC_END.length;
    }
  }
  buf.syncCarry = scan.slice(-SYNC_MARKER_TAIL);
  return buf.syncDepth;
}

// What the program in the terminal waits for an answer to (the cursor position,
// what kind of terminal this is, its colors), and a copy to the clipboard. That
// is not held back in a terminal nobody sees: programs give up after a moment.
const ASKS = /\x1b(?:\[[?>=]?[0-9;]*(?:[cn]|\$p)|\[>[0-9]*q|P\$q|\](?:52;|1[0-9];\?|4;[0-9]+;\?))/;

/** Call it before applySyncMarkers, which moves the carried tail on. */
function noteQuestion(buf, data) {
  if (!buf.asks) buf.asks = ASKS.test((buf.syncCarry || '') + data);
}

// The grid shows many panes at once, and only one of them is the active session.
function isPaneShown(sessionId) {
  return sessionId === activeSessionId || (gridViewActive && gridCards.has(sessionId));
}

/** Somebody can see this terminal now, or would if nothing covered it. */
function isOutputSeen(sessionId) {
  if (windowIsHidden() || !isPaneShown(sessionId)) return false;
  // A card that is scrolled out of view is written to as rarely as a terminal behind another one.
  return sessionId === activeSessionId || typeof GridCards === 'undefined' || !GridCards.isOut(sessionId);
}

/** How much may wait. Half a synchronized update is worth waiting for longer. */
function maxPending(sessionId, buf) {
  return buf.syncDepth > 0 || isOutputSeen(sessionId) ? MAX_PENDING_OUTPUT : MAX_WRITE;
}

/** In pieces that xterm can pause between. `done` is called after the last one. */
function writeInPieces(terminal, data, done) {
  let from = 0;
  for (; data.length - from > MAX_WRITE; from += MAX_WRITE) terminal.write(data.slice(from, from + MAX_WRITE));
  terminal.write(from ? data.slice(from) : data, done);
}

/**
 * Writes what waits for this terminal, so that its screen can be read or shown
 * now. True when the terminal then has everything that has arrived. False: half
 * a synchronized update waits, or xterm has not got through an earlier write.
 */
function catchUpTerminal(sessionId) {
  const buf = terminalWriteBuffers.get(sessionId);
  if (buf && buf.syncDepth > 0) return false;
  // As after a key press, xterm parses the next write at once and not in a task
  // of its own, unless others are queued. There is no public way to ask for it.
  const queue = openSessions.get(sessionId)?.terminal._core?._writeBuffer;
  if (buf) {
    queue?.handleUserInput?.();
    flushTerminalBuffer(sessionId);
  }
  return queue ? !(queue._pendingData > 0) : !buf;
}

function flushTerminalBuffer(sessionId) {
  const buf = terminalWriteBuffers.get(sessionId);
  if (!buf) return;
  clearTimeout(buf.timerId);
  cancelScheduledFlush(buf);
  terminalWriteBuffers.delete(sessionId);

  const entry = openSessions.get(sessionId);
  if (!entry) return;

  const data = buf.chunks.join('');
  const settleView = keepView(entry.terminal);
  writeInPieces(entry.terminal, data, () => {
    if (isPaneShown(sessionId)) scheduleSettledRepaint(entry);
    settleView(isPaneShown(sessionId));
  });
}

const READ_MS = 100; // some MB: with more than that waiting, the size does not wait for all of it

/**
 * What came until now was printed for the size of now (terminal-queue.js). Also half a synchronized
 * update: xterm draws nothing of it until the other half is there, and read at another size it stays wrong.
 */
function readBeforeSize(entry) {
  if (typeof TerminalQueue === 'undefined' || TerminalQueue.isReading(entry.terminal)) return;
  flushTerminalBuffer(entry.session?.sessionId);
  TerminalQueue.readAll(entry.terminal, Date.now() + READ_MS);
}

/** Out of the callback of a write no other part can be read: `does` runs when that is over, and at once anywhere else. */
function whenRead(terminal, does) {
  if (typeof TerminalQueue === 'undefined') does(); else TerminalQueue.whenRead(terminal, does);
}

/**
 * Call it before a write, and what it returns once the write is parsed. xterm
 * follows the output, or holds the text the user has scrolled up to, on its
 * own. Two things are left to do, and neither may undo a turn of the wheel that
 * came while xterm was parsing:
 *   - at the bottom, go there also when xterm still takes the user for scrolled
 *     up (a program cleared the scrollback under him);
 *   - scrolled up, go back to the same height after a program has cleared the
 *     text there and drawn it again.
 */
function keepView(terminal) {
  // xterm draws the whole screen for a scroll, also for one that goes nowhere. That was twice
  // for each write, however little it changed.
  const place = terminal._core?._bufferService;
  if (isAtBottom(terminal)) {
    // Takes xterm's mark "scrolled up by the user" away. Not scrollToBottom(): in a page that moves the
    // scrollbar, which stands there already, and the mark stayed.
    if (!place) terminal.scrollToBottom();
    else if (place.isUserScrolling) place.scrollLines(0);
    return (shown) => {
      if (shown && !place?.isUserScrolling && !(place && isAtBottom(terminal))) terminal.scrollToBottom();
    };
  }
  const { viewportY: top, baseY: base } = terminal.buffer.active;
  const marker = markTopLine(terminal);
  return (shown) => {
    const cleared = !marker || marker.isDisposed;
    marker?.dispose();
    const { active } = terminal.buffer;
    // In a full terminal the text has gone out at the top: there is nothing to go back to.
    const isFull = active.length >= terminal.options.scrollback + terminal.rows;
    if (shown && cleared && !isFull) moveView(terminal, top - active.viewportY);
    // xterm asks only for the rows of the screen: not for a line that was changed and then left it, into
    // what the reader sees of the text above, nor for what he sees once that text is cleared.
    if (shown && (cleared || top + terminal.rows > base)) terminal.refresh(0, terminal.rows - 1);
  };
}

// --- Raw output recorder (diagnostic; off unless switched on) --------------
//
// Text has been arriving on screen with individual characters replaced by other
// characters — spaces turning into letters, mostly — while layout stays intact.
// Four plausible causes have already been ruled out by measurement, and the
// remaining ones differ in WHERE the text first goes wrong. This tells them
// apart by keeping the raw bytes as they arrive from the PTY, so a garbled
// fragment can be looked for at each stage:
//
//   in the raw bytes   -> it arrived broken; xterm and the renderer are innocent
//   not raw, in buffer -> xterm's parser/buffer mangled it
//   not buffer, on screen only -> the renderer is drawing the wrong glyphs
//
// Costs one boolean test per chunk while off.
const RAW_LOG_CAP = 262144;          // keep the last 256 KB per session
const rawLogs = new Map();           // sessionId -> { text }
let rawRecording = false;

function recordRaw(sessionId, data) {
  // The always-on bounded tail (terminal-diagnostics.js) is what a capture
  // reads. This opt-in recorder below is the older unbounded one, kept for
  // __rawStart/__find at a console.
  try { window.TermDiag && window.TermDiag.recordOutput(sessionId, data); } catch {}
  if (!rawRecording) return;
  let log = rawLogs.get(sessionId);
  if (!log) { log = { text: '' }; rawLogs.set(sessionId, log); }
  log.text += data;
  if (log.text.length > RAW_LOG_CAP) log.text = log.text.slice(-RAW_LOG_CAP);
}

function startRawRecording() {
  rawRecording = true;
  rawLogs.clear();
  return 'recording raw terminal output (last 256KB per session)';
}

function stopRawRecording() {
  rawRecording = false;
  return 'stopped; recorded ' + rawLogs.size + ' session(s)';
}

/** Escape codes and control bytes made visible, so shifts are readable. */
function visibleEscapes(s) {
  return s
    .replace(/\x1b/g, '\\e')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
}

/**
 * Locate a fragment at each stage of the pipeline.
 * @param {string} needle a distinctive run of GARBLED text seen on screen
 */
function findGarbled(needle, { context = 300 } = {}) {
  const report = [];

  for (const [sessionId, log] of rawLogs) {
    const idx = log.text.indexOf(needle);
    report.push(`raw[${sessionId.slice(0, 8)}]: ${idx >= 0 ? 'FOUND at ' + idx : 'not present'}`);
    if (idx >= 0) {
      const from = Math.max(0, idx - context), to = Math.min(log.text.length, idx + needle.length + context);
      report.push('  ' + visibleEscapes(log.text.slice(from, to)));
    }
  }
  if (!rawLogs.size) report.push('raw: nothing recorded — run __rawStart() first, then reproduce');

  for (const [sessionId, entry] of openSessions) {
    const b = entry.terminal.buffer.active;
    for (let i = 0; i < b.length; i++) {
      const line = b.getLine(i);
      if (!line) continue;
      const s = line.translateToString(true);
      if (s.includes(needle)) {
        report.push(`buffer[${sessionId.slice(0, 8)}] line ${i}: ${s.trim()}`);
        break;
      }
    }
  }

  const out = report.join('\n');
  try { if (typeof copy === 'function') copy(out); } catch {}
  return out;
}

function windowIsHidden() {
  return typeof document !== 'undefined' && document.hidden === true;
}

function cancelScheduledFlush(buf) {
  cancelAnimationFrame(buf.rafId);
  clearTimeout(buf.hiddenTimerId);
  buf.rafId = 0;
  buf.hiddenTimerId = 0;
}

function scheduleFlush(sessionId, buf) {
  const seen = isOutputSeen(sessionId);
  if (seen && sessionId === activeSessionId) {
    cancelScheduledFlush(buf);
    buf.rafId = requestAnimationFrame(() => flushTerminalBuffer(sessionId));
    return;
  }
  if (buf.hiddenTimerId && !buf.asks) return; // it is due then already
  cancelScheduledFlush(buf);
  if (buf.asks) { flushTerminalBuffer(sessionId); return; }
  if (seen) { // a card of the grid, at the same moments as the others
    buf.hiddenTimerId = setTimeout(() => flushTerminalBuffer(sessionId), CARD_FLUSH_MS - Date.now() % CARD_FLUSH_MS);
    return;
  }
  // Due from the first unflushed chunk, not from the latest one: output that
  // never pauses must not push the flush ahead of itself.
  if (!buf.hiddenDue) buf.hiddenDue = Date.now() + HIDDEN_FLUSH_MS;
  const wait = buf.hiddenDue - Date.now();
  if (wait <= 0) { flushTerminalBuffer(sessionId); return; }
  buf.hiddenTimerId = setTimeout(() => flushTerminalBuffer(sessionId), wait);
}

// A frame asked for just before the window was hidden does not come, so what
// waits is rescheduled; on the way back the terminals on screen are written at
// once. A buffer inside a synchronized update has its own timeout and is left alone.
function onWindowVisibilityChange() {
  for (const [sessionId, buf] of [...terminalWriteBuffers]) {
    if (buf.syncDepth > 0) continue;
    if (isOutputSeen(sessionId)) flushTerminalBuffer(sessionId);
    else scheduleFlush(sessionId, buf);
  }
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', onWindowVisibilityChange);
}

// --- Terminal lifecycle helpers ---

// The search addon marks no more matches than this, and then does not say which one is selected.
const MAX_MATCHES = 1000;

function matchCountText(term, index, count) {
  if (!term) return '';
  if (!count) return 'No matches';
  if (count >= MAX_MATCHES) return `${MAX_MATCHES}+`;
  return index < 0 ? `${count}` : `${index + 1} of ${count}`;
}

/**
 * Colours the match that Next and Previous went to. The search addon selects it
 * and puts its colour below the selection, so the one match that counts was the
 * hardest to see. Returns what takes the colour away again.
 */
function markCurrentMatch(terminal) {
  const at = terminal.getSelectionPosition();
  const { active } = terminal.buffer;
  const marks = [];
  for (let y = at ? at.start.y : 1; y <= (at ? at.end.y : 0); y++) {
    const x = y === at.start.y ? at.start.x : 0;
    const width = (y === at.end.y ? at.end.x : terminal.cols) - x;
    const marker = width > 0 && terminal.registerMarker(y - active.baseY - active.cursorY);
    if (!marker) continue;
    // The marker last: xterm finds a decoration by its line, and a marker that is gone has none.
    marks.push(terminal.registerDecoration({ marker, x, width, layer: 'top', backgroundColor: '#EAA549', foregroundColor: '#1a1a1a' }), marker);
  }
  return () => marks.forEach((mark) => mark?.dispose());
}

/**
 * The search addon, on what can be seen: a line keeps what is behind the edge of a terminal
 * that got narrower, and the addon threw at a match there, or marked it in the rows below.
 */
function searchOnScreen(addon) {
  const { activate } = addon;
  addon.activate = (terminal) => {
    const getLine = (y) => {
      const line = terminal.buffer.active.getLine(y);
      const { cols } = terminal;
      if (!line || line.length <= cols) return line;
      return {
        length: cols, isWrapped: line.isWrapped, getCell: (x) => line.getCell(x),
        translateToString: (trimRight) => line.translateToString(trimRight, 0, cols),
      };
    };
    // One for each screen: the addon asks for it several times per line.
    let screen = null;
    let view = null;
    const buffer = { get active() {
      const { active } = terminal.buffer;
      if (active !== screen) { screen = active; view = Object.create(active, { getLine: { value: getLine } }); }
      return view;
    } };
    activate.call(addon, Object.create(terminal, { buffer: { value: buffer } }));
  };
  return addon;
}

// Create an xterm instance, wire up IPC, and register in openSessions.
// Returns the entry. Does NOT make it visible or fit it — call showSession() for that.
function createTerminalEntry(session) {
  const { sessionId } = session;
  const container = document.createElement('div');
  container.className = 'terminal-container';
  terminalsEl.appendChild(container);

  // --- Clickable file paths and OSC 8 hyperlinks ---
  //
  // Nothing is opened on the strength of what the terminal printed. `resolve`
  // goes to the main process (terminal-file-links.js), which parses the
  // candidate and stats it; a path that does not exist is never underlined and
  // never opened. See public/terminal-links.js.
  const linkTooltip = TerminalFileLinks.createTooltip(container);
  const linkActions = {
    getContext: () => linkContext(entry),
    resolve: (references, context) => window.api.resolveTerminalFiles(references, context),
    chooseFile: (event, answer, open) => window.FileRefs?.chooseFile(event, answer, open),
    showTooltip: linkTooltip.show,
    hideTooltip: linkTooltip.hide,
    // Guarded the way the handler it replaces was: file-panel.js is loaded
    // before this file (index.html:117 then :121), but a load failure there
    // should leave the terminal working rather than throw on every click.
    // The keyboard stays: a link to a line took it, one to a file did not, and the next words for Claude went into the file.
    openFile: (sessionId, filePath, target) => (typeof openFileInPanel === 'function' ? openFileInPanel(sessionId, filePath, { ...target, focus: false }) : undefined),
    openExternal: uri => openWebPage(uri),
  };
  // `() => entry.session`, never the `sessionId` destructured above: the id is
  // replaced once the real one is detected and again on a fork (app.js
  // re-keying), and `entry` is read at click time, long after it is assigned
  // below.
  const linkHandler = TerminalFileLinks.createLinkHandler({ getSession: () => entry.session, ...linkActions });
  // xterm does not await activate(), so an async rejection here would be an
  // unhandled promise rejection rather than anything the user could see.
  const activateLink = (event, uri) => {
    if (terminal.hasSelection() && !event.fromMenu) return; // the mouse was dragged over a part of it, to select that
    linkHandler.activate(event, uri).catch(err => console.warn('[terminal] Could not open link:', err));
  };

  const terminal = new Terminal({
    ...terminalFont.options(),
    theme: TERMINAL_THEME,
    minimumContrastRatio: TERMINAL_THEME.contrast || 1,
    cursorBlink: false,
    scrollback: 10000,
    // NOT convertEol. That option turns every bare LF into CR+LF — a
    // convenience for plain text, and wrong for a TUI. Claude Code draws by
    // diff: it positions the cursor and moves down a row with a bare \n,
    // expecting the column to stay put, which is standard VT behaviour. With
    // convertEol the cursor went back to column 1 instead, so the row was
    // written two cells left of where the CLI aimed it, and every cell it
    // skipped with \e[1C ("already correct") showed a stale character from an
    // older frame. "measurement that separates them needed" came out as
    // "mxasurementethat separates thom nteded".
    //
    // Captured 2026-10-01 by terminal-diagnostics.js: the raw PTY bytes were
    // correct, the buffer and the screenshot were both wrong in the same way,
    // and the damaged rows were exactly the ones drawn as \e[N;3H \e[K \n.
    // Resizing "fixed" it only because SIGWINCH makes the CLI redraw in full.
    //
    // Inherited from upstream's first commit with no recorded reason. Nothing
    // here needs it: our own writes use explicit \r\n, and so does the
    // serialize addon that replays scrollback on a tear-off. (task-runner.js
    // keeps it on deliberately — task logs are plain line output.)
    convertEol: false,
    // Disable xterm's buffer reflow.
    //
    // On a column change xterm re-wraps existing scrollback in place. Claude
    // Code hard-wraps its own output and emits real newlines, but any line that
    // lands exactly on the column limit gets flagged as soft-wrapped, and reflow
    // then merges it with the next one. The result is text rewritten in the
    // buffer: characters substituted, and each line's first columns duplicated
    // ahead of itself. Because the renderer only repaints dirty rows, the damage
    // stays invisible until something forces a repaint — selecting text, or
    // scrolling — so it appears to happen later and all at once.
    //
    // Opening DevTools narrows the pane, which is why investigating it made it
    // worse.
    //
    // xterm only offers this as a side effect of the Windows pty hint:
    //   _isReflowEnabled = windowsPty.buildNumber
    //     ? hasScrollback && backend === 'conpty' && buildNumber >= 21376
    //     : hasScrollback && !windowsMode
    // Declaring 'winpty' fails the backend test and turns reflow off, without
    // enabling the legacy < 21376 wrapping heuristics that a low buildNumber
    // would. The backend is really conpty; this value is chosen for its effect,
    // not its accuracy, and there is no honest option that does the same thing.
    //
    // Cost: on resize, old scrollback keeps the wrapping it was written with
    // instead of re-wrapping to the new width. That is what Windows Terminal
    // does, and it is a far better failure than corrupting the text.
    windowsPty: { backend: 'winpty', buildNumber: 26200 },
    allowProposedApi: true,
    // A TUI that turns on full mouse tracking (CSI ?1003h) makes xterm forward every
    // drag to the application, so normal text selection is dead. Terminal.app and
    // iTerm2 let you hold Option to override that; xterm.js requires opting in.
    // Without this, selecting (and therefore copying) inside such a session is
    // impossible on macOS and Cmd+C silently leaves the previous clipboard contents
    // in place. Windows/Linux get the same escape hatch via Shift, which needs no flag.
    macOptionClickForcesSelection: true,
    linkHandler: {
      activate: activateLink,
      hover: linkHandler.hover,
      leave: linkHandler.leave,
      allowNonHttpProtocols: true,
    },
  });

  // OSC 52 — let the program inside the terminal set the system clipboard (this is how
  // Claude Code copies). xterm doesn't wire this up itself, so we do.
  // Route through the main process — see writeClipboard — because the renderer clipboard
  // is unreliable on Wayland.
  terminal.parser.registerOscHandler(52, (payload) => {
    let text;
    try {
      text = decodeOsc52Payload(payload);
    } catch {
      return false;
    }
    // null = read-back query or empty payload: consumed, and deliberately not
    // answered. See decodeOsc52Payload.
    if (text === null) return true;
    copyText(text); // the program believes that it was copied: a failure is said
    return true;
  });

  const fitAddon = new FitAddon.FitAddon();
  terminal.loadAddon(fitAddon);
  // Before the addresses and the paths: xterm drops a link that touches one of
  // an earlier provider, and a command can have both in it.
  const commandLinks = window.RunCommand?.createProvider(terminal, { getEntry: () => entry, tooltip: linkTooltip });
  const commandLinkRegistration = commandLinks && terminal.registerLinkProvider(commandLinks);
  // Same handler as the OSC 8 path above, so a web link and a hyperlink the
  // program marked up itself are validated and opened identically, and both
  // get the destination tooltip.
  terminal.loadAddon(new WebLinksAddon.WebLinksAddon(activateLink, {
    hover: linkHandler.hover,
    leave: linkHandler.leave,
  }));
  const searchAddon = searchOnScreen(new SearchAddon.SearchAddon({ highlightLimit: MAX_MATCHES }));
  terminal.loadAddon(searchAddon);
  // Used to hand a session's full scrollback to another window when it is torn
  // off. Main's own replay buffer is a 256KB tail, so relying on it would
  // visibly truncate history on every move.
  const serializeAddon = new SerializeAddon.SerializeAddon();
  terminal.loadAddon(serializeAddon);
  if (typeof TerminalText !== 'undefined') TerminalText.attach(serializeAddon);
  terminal.loadAddon(new UnicodeGraphemesAddon.UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  if (typeof TerminalQueue !== 'undefined') TerminalQueue.attach(terminal);
  if (typeof ScrollbackPack !== 'undefined') ScrollbackPack.attach(terminal);
  if (typeof LineEnds !== 'undefined') LineEnds.attach(terminal);
  if (typeof ReplacedScreen !== 'undefined' && window.api.platform === 'win32') ReplacedScreen.attach(terminal); // first, so that it is asked last
  if (typeof ConsoleRedraw !== 'undefined' && window.api.platform === 'win32') ConsoleRedraw.attach(terminal);
  terminal.open(container);
  if (typeof TerminalDraw !== 'undefined') TerminalDraw.attach(terminal);
  if (sameCell) sameCell.attach(terminal, fitAddon);
  container.style.backgroundColor = TERMINAL_THEME.background;

  // --- Terminal search bar (Cmd/Ctrl+F) ---
  const searchBar = document.createElement('div');
  searchBar.className = 'terminal-search-bar';
  searchBar.style.display = 'none';
  searchBar.innerHTML = `
    <input type="text" class="terminal-search-input" aria-label="Find in the terminal" placeholder="Find…" />
    <span class="terminal-search-count" role="status"></span>
    <button class="terminal-search-prev" aria-label="Previous" title="Previous (Shift+Enter)">&#x25B2;</button>
    <button class="terminal-search-next" aria-label="Next" title="Next (Enter)">&#x25BC;</button>
    <button class="terminal-search-close" aria-label="Close" title="Close (Esc)">&times;</button>
  `;
  container.appendChild(searchBar);
  const searchInput = searchBar.querySelector('.terminal-search-input');
  const searchCount = searchBar.querySelector('.terminal-search-count');
  // Asked for at each search: the theme can have changed.
  const searchOpts = {
    get decorations() {
      const { matchBackground = '#515C6A', activeMatchBackground = '#EAA549' } = TERMINAL_THEME;
      return { matchBackground, activeMatchBackground, matchOverviewRuler: matchBackground, activeMatchColorOverviewRuler: activeMatchBackground };
    },
  };

  let unmarkMatch = () => {};
  searchAddon.onDidChangeResults(({ resultIndex, resultCount }) => {
    unmarkMatch();
    if (searchBar.style.display === 'none') return;
    if (resultCount) unmarkMatch = markCurrentMatch(terminal);
    searchCount.textContent = matchCountText(searchInput.value, resultIndex, resultCount);
  });

  function openSearchBar() {
    searchBar.style.display = 'flex';
    searchInput.focus();
    const sel = terminal.getSelection();
    if (sel) { searchInput.value = sel; searchAddon.findNext(sel, searchOpts); }
  }
  function closeSearchBar() {
    searchBar.style.display = 'none';
    unmarkMatch();
    searchAddon.clearDecorations();
    searchInput.value = '';
    searchCount.textContent = '';
    terminal.focus();
  }
  searchInput.addEventListener('input', () => {
    const q = searchInput.value;
    if (q) { searchAddon.findNext(q, searchOpts); } else { unmarkMatch(); searchAddon.clearDecorations(); searchCount.textContent = ''; }
  });
  searchInput.addEventListener('keydown', (e) => {
    // Held, it would go on into the session and interrupt it.
    if (e.key === 'Escape') { ignoreHeldKey(); closeSearchBar(); e.preventDefault(); }
    else if (e.key === 'Enter' && e.shiftKey) { searchAddon.findPrevious(searchInput.value, searchOpts); e.preventDefault(); }
    else if (e.key === 'Enter') { searchAddon.findNext(searchInput.value, searchOpts); e.preventDefault(); }
  });
  searchBar.querySelector('.terminal-search-next').addEventListener('click', () => searchAddon.findNext(searchInput.value, searchOpts));
  searchBar.querySelector('.terminal-search-prev').addEventListener('click', () => searchAddon.findPrevious(searchInput.value, searchOpts));
  searchBar.querySelector('.terminal-search-close').addEventListener('click', closeSearchBar);

  const entry = { terminal, element: container, fitAddon, searchAddon, serializeAddon, openSearchBar, closeSearchBar, session, closed: false };

  // GPU-accelerated rendering via WebGL — drops renderer+compositor CPU ~50-70%.
  // Must come after terminal.open() (needs attached DOM). The terminal gets a
  // context when it is first shown, not here: see webgl-pool.js.
  if (webglPool) webglPool.add(entry);

  // Registered only now, because the provider reads `entry.session` when a
  // link is clicked. OSC 8 and web links keep precedence over paths detected
  // in the buffer text.
  const fileLinks = TerminalFileLinks.createFileLinkProvider(terminal, {
    getSession: () => entry.session, ...linkActions,
  });
  const fileLinkRegistration = terminal.registerLinkProvider(fileLinks);
  // One of its own: the one above keeps what was asked last, by the pointer.
  entry.linkColors = window.LinkColors?.attach(terminal, {
    provider: TerminalFileLinks.createFileLinkProvider(terminal, { getSession: () => entry.session, getContext: linkActions.getContext, resolve: linkActions.resolve }),
    color: () => terminal.options.theme.blue, element: container,
  });
  const folderReports = watchTerminalFolder(terminal, entry, window.api.platform === 'win32');
  // A tooltip is positioned in viewport coordinates, so anything that moves
  // the text out from under the pointer without a mouseout has to dismiss it.
  const linkScroll = terminal.onScroll(linkHandler.leave);
  const linkResize = terminal.onResize(linkHandler.leave);
  container.addEventListener('mouseleave', linkHandler.leave);
  container.addEventListener('wheel', linkHandler.leave, { passive: true });
  window.addEventListener('blur', linkHandler.leave);
  // Tear-down rides on the terminal: teardownSessionView() calls
  // terminal.dispose() (see below), which disposes every loaded addon. That is
  // the only teardown path, and it is shared by destroySession and the
  // tear-off release, so nothing here needs a second call site.
  terminal.loadAddon({
    activate() {},
    dispose() {
      fileLinks.dispose(); fileLinkRegistration.dispose(); folderReports?.dispose(); commandLinkRegistration?.dispose();
      linkScroll.dispose(); linkResize.dispose();
      container.removeEventListener('mouseleave', linkHandler.leave);
      container.removeEventListener('wheel', linkHandler.leave);
      window.removeEventListener('blur', linkHandler.leave);
      linkHandler.dispose(); linkTooltip.dispose();
    },
  });

  // Refit whenever the pane's box actually changes, instead of trying to guess
  // the right moment to measure.
  //
  // The callers that fit on demand — showSession, the file panel, the window
  // resize handler — all measure at a moment they hope is settled, and around a
  // session switch it is not. #terminal-header changes height when the PTY-title
  // span appears (onTitleChange arrives asynchronously), #terminals moves with
  // it, and a fit that lands while the header is short computes one row too
  // many. Measured live: the same window produced 46, 47 and 48 rows from
  // consecutive fits, and the final layout change happened after the last fit,
  // so the extra row stayed and its text was clipped by overflow:hidden.
  //
  // No feedback loop: the container is `position: absolute` with `inset`, so it
  // is sized by its offset parent, never by the terminal inside it. Resizing the
  // terminal cannot resize the container and re-trigger this.
  if (typeof ResizeObserver === 'function') {
    entry.resizeObserver = new ResizeObserver(() => {
      if (!entry.closed) fitWhenSettled(entry);
    });
    entry.resizeObserver.observe(container);
  }
  openSessions.set(sessionId, entry);

  // Wire up IPC (use entry.session.sessionId so fork re-keying works)
  terminal.onData(data => {
    if (data === '\x1b[I' || data === '\x1b[O') return;
    try { window.TermDiag && window.TermDiag.recordInput(entry.session.sessionId, data); } catch {}
    window.PromptTyping?.noteKey(entry, data);
    window.api.sendInput(entry.session.sessionId, data);
  });
  setupTerminalKeyBindings(terminal, container, {
    onFind: openSearchBar, onMenu: () => window.TerminalMenu?.open(entry), isPlainTerminal: () => entry.session.type === 'terminal',
  });
  setupDragAndDrop(container, entry);
  window.SessionPaste.attach(entry);
  window.TerminalMenu?.attach(entry);
  takeHistorySizes(entry);
  terminal.onResize(() => tellSize(entry));
  terminal.onTitleChange(title => {
    entry.ptyTitle = title;
    if (activeSessionId === entry.session.sessionId) updatePtyTitle();
  });
  window.CrashCopy?.attach(entry);
  return entry;
}

// The grid card count was written from four places with two different sources
// and not written at all by destroySession. One helper, one source of truth.
function updateGridCount() {
  if (typeof gridViewerCount === 'undefined' || !gridViewerCount) return;
  const n = gridCards.size;
  gridViewerCount.textContent = n + ' session' + (n !== 1 ? 's' : '');
  if (typeof window !== 'undefined') window.FirstStart?.gridCount(n);
}

// Drop this window's view of a session without touching the session itself.
//
// This is NOT destroySession: that sends close-terminal, which detaches the
// session in the main process. During a tear-off the destination window is
// already attached, so detaching here would pull the session out from under it.
// (main's close-terminal is owner-guarded too, but the source window should not
// be sending it at all.)
function teardownSessionView(sessionId, { notifyMain }) {
  const entry = openSessions.get(sessionId);
  if (!entry) return false;

  // A queued repaint would refresh a disposed terminal.
  clearTimeout(entry._repaintTimer);
  entry._repaintTimer = 0;

  // A queued rAF/timeout flush would write into a disposed terminal, and its
  // buffered chunks would be lost either way. Drop it deliberately.
  const buf = terminalWriteBuffers.get(sessionId);
  if (buf) {
    clearTimeout(buf.timerId);
    cancelScheduledFlush(buf);
    terminalWriteBuffers.delete(sessionId);
  }

  if (notifyMain) {
    // Of one that has ended main knows. Told of it now, it could take the close for a program that has the id since (/resume).
    if (!entry.closed) window.api.closeTerminal(sessionId);
    window.speech?.hush?.(sessionId); // it is closed, and its reply is not read on
  }

  // Put the container back where it belongs before removing it, so grid teardown
  // does not leave an orphaned card wrapper behind.
  const card = gridCards.get(sessionId);
  if (card) {
    if (card.parentNode && entry.element.parentNode === card) {
      card.parentNode.insertBefore(entry.element, card);
    }
    card.remove();
    gridCards.delete(sessionId);
  }

  // Stop observing before the element goes, or the observer keeps the detached
  // container (and the whole entry) alive.
  if (entry.resizeObserver) {
    try { entry.resizeObserver.disconnect(); } catch {}
    entry.resizeObserver = null;
  }
  clearTimeout(entry._fitTimer);

  try { entry.terminal.dispose(); } catch {}
  if (webglPool) webglPool.remove(entry);
  entry.element.remove();
  openSessions.delete(sessionId);
  // Drop this session's recorded PTY tail. It is bounded per session, so
  // leaving them would not run away, but a window open all day would still
  // carry a tail for every session it ever showed.
  try { window.TermDiag && window.TermDiag.forgetSession(sessionId); } catch {}
  if (typeof releaseFilePanel === 'function') releaseFilePanel(sessionId);
  updateGridCount();
  return true;
}

// Did the user end this session, or did it die on its own? An exit the user
// asked for tears the session down; anything else keeps the terminal mounted
// behind an exit banner so the error output stays readable.
//
// `userStopped` covers the UI stop button (main marks the kill as requested).
// A clean code-0 exit with no signal covers `/exit` and ctrl-D. Everything
// else — a non-zero code, or a signal we didn't send (SIGSEGV, an OOM kill) —
// is a death. The exit code alone can't decide this: node-pty reports a
// signal kill as code 0, so the stop button would look exactly like a crash.
function wasIntentionalExit({ exitCode, signal, userStopped }) {
  if (userStopped) return true;
  return exitCode === 0 && !signal;
}

// Clean up a closed session entry (dispose terminal, remove DOM, remove from maps).
function destroySession(sessionId) {
  return teardownSessionView(sessionId, { notifyMain: true });
}

// Hand this session's view over: same teardown, but the session stays attached
// (to whichever window is taking it).
function releaseSessionView(sessionId) {
  return teardownSessionView(sessionId, { notifyMain: false });
}

// Make a session visible in the current view mode (grid or single).
// Handles sidebar highlight, notifications, header, fit, and focus.
function showSession(sessionId) {
  // A reply that is being read belongs to the session you are leaving.
  if (window.speech) window.speech.show(sessionId);
  // And a task log, if one is open, is a view you are leaving too.
  // showTaskLog() is the inverse of this function -- it calls
  // setActiveSession(null) and drops the sidebar highlight -- but nothing
  // performed the inverse on the way back, so activeTaskView survived into
  // session mode. It must not: #terminal-stop-btn carries both app.js:802's
  // session handler and task-runner.js's task handler, each guarded only by its
  // own mode flag, so with both flags set one click stops the task AND prompts
  // to stop the session. (task-runner.js also documents the rest.)
  //
  // Guarded by typeof because this file is require()d by the unit tests, where
  // task-runner.js is not loaded. In the renderer it is always defined:
  // task-runner.js is a classic script loaded at index.html:154, before any
  // call can reach here.
  if (typeof leaveTaskLogView === 'function') leaveTaskLogView();
  const entry = openSessions.get(sessionId);
  const session = sessionMap.get(sessionId) || (entry && entry.session);

  // Update sidebar active state
  document.querySelectorAll('.session-item.active').forEach(el => el.classList.remove('active'));
  const item = document.querySelector(`[data-session-id="${sessionId}"]`);
  if (item) item.classList.add('active');
  setActiveSession(sessionId);
  if (typeof ListPlace !== 'undefined') ListPlace.follow(sessionId);
  clearNotifications(sessionId);

  if (gridViewActive) {
    // Ensure grid layout is set up (e.g. on first session after startup restore)
    if (!terminalsEl.classList.contains('grid-layout')) {
      showGridView();
    }
    if (entry && gridCards.has(sessionId)) {
      // Already in grid — just focus it
      focusGridCard(sessionId);
    } else if (entry) {
      // New entry not yet in grid — wrap and focus
      wrapInGridCard(sessionId);
      fitAndScroll(entry);
      requestAnimationFrame(() => focusGridCard(sessionId));
      updateGridCount();
    }
  } else {
    // Single terminal view
    document.querySelectorAll('.terminal-container').forEach(el => el.classList.remove('visible'));
    placeholder.style.display = 'none';
    hidePlanViewer();
    if (session) showTerminalHeader(session);
    if (entry) {
      entry.element.classList.add('visible');
      focusSessionView(entry);
      fitAndScroll(entry);
    }
  }
  // On the Projects tab the project goes around it, or makes room for it (projects-view.js).
  if (typeof onSessionShown === 'function') onSessionShown(sessionId);
}

function setupDragAndDrop(container, entry) {
  let dragCounter = 0;
  container.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    container.classList.add('drag-over');
  });
  container.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  container.addEventListener('dragleave', () => {
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      container.classList.remove('drag-over');
    }
  });
  container.addEventListener('drop', (e) => {
    e.preventDefault();
    dragCounter = 0;
    container.classList.remove('drag-over');
    const files = e.dataTransfer.files;
    if (files.length) window.SessionPaste.dropFiles(entry, files);
  });
}

// Expose pure key-handling predicates to Node for unit testing. No-op in the
// browser, where this file is loaded as a plain <script> and `module` is undefined.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { wasIntentionalExit, osc7Folder, watchTerminalFolder, linkContext,
    shouldSendSpaceDirectly, modifiedEnterSequence, setupTerminalKeyBindings, decodeOsc52Payload,
    safeFit, fitAllAndScroll, rowsThatActuallyFit, fitWhenSettled, RESIZE_SETTLE_MS,
    forceRepaint, scheduleSettledRepaint, SETTLE_REPAINT_MS, MAX_REPAINT_WAIT_MS,
    applySyncMarkers, ESC_SYNC_START, ESC_SYNC_END };
}

// Console handles for the raw recorder. Deliberately short — they get typed by
// hand at the moment something has just gone wrong on screen.
if (typeof window !== 'undefined') {
  window.__rawStart = startRawRecording;
  window.__rawStop = stopRawRecording;
  window.__find = findGarbled;
}
