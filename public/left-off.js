// left-off.js: "Scroll to where you left off" in the menu of a terminal (terminal-menu.js).
// Back at a session that printed 300 lines meanwhile, one stood at its end and went up
// screen by screen, looking for the last line one knew.
//
// The place is a marker of xterm: it stays with its line when more is printed, and goes when the
// program clears the screen and draws all of it anew. Then the entry is not there. It is taken
//   - when another session or page comes on screen, or another program or window gets the keyboard
//   - when nobody touched the window for AWAY_MS: where it was at the last touch
// The old one stays when it was out of sight and the user goes away again at once, or before
// anything more was printed: a look at a list, or at another program, is no reading.
// Nothing scrolls by itself, and nothing is looked at again and again.
//
// Reads when called: openSessions, isTerminalShown (app.js), isAtBottom, moveView (terminal-manager.js).

(function () {
  'use strict';

  const AWAY_MS = 60 * 1000;
  const GLANCE_MS = 10 * 1000;   // who goes away again sooner has not read on: the old place stays
  const DRAWN_MS = 500;          // what a session printed behind another one is drawn when it comes on screen
  const LOOK_MS = 1000;          // the place is not taken for every move of the mouse
  const CONTEXT_ROWS = 8;        // so much of what one knows already stands over it

  const left = new WeakMap();    // entry -> { marker, over }
  let shown = null;              // the entry on screen
  let last = null;               // its place at the last touch, while the user is here
  let end = null;                // a marker at the end of the text as the user found it
  let drawn = 0;
  let isBehind = true;           // the old place was above the screen then
  let touchedAt = 0;
  let backAt = 0;                // since when the user looks at it
  let isAway = false;            // another program or window has the keyboard
  let isCovered = false;         // a page such as Projects lies over it

  /** Not one that has gone to another window: its terminal is taken apart. */
  const isHere = (entry) => !!entry && !entry.closed && openSessions.get(entry.session.sessionId) === entry;
  /** Not one of a buffer that a reset of the terminal threw away: xterm does not take its markers back. The other screen has a list of its own. */
  const isAlive = (place, { terminal }) => !!place && !place.marker.isDisposed && place.marker.line >= 0
    && (terminal.buffer.active.type !== 'normal' || terminal.markers.includes(place.marker));

  /** Where the user is in it: the end of the text, or the first line in view when that is further up. */
  function placeOf(entry) {
    const { terminal } = entry;
    const buffer = terminal.buffer.active;
    if (buffer.type !== 'normal') return null;    // a program on the whole screen has nothing above it
    const isEnd = isAtBottom(terminal);
    let line = buffer.viewportY;
    while (!isEnd && line > 0 && buffer.getLine(line)?.isWrapped) line--;    // the rest of a long line is no line any more when the terminal gets wider
    const marker = terminal.registerMarker(isEnd ? 0 : line - buffer.baseY - buffer.cursorY);
    return marker ? { marker, over: isEnd ? Math.min(CONTEXT_ROWS, terminal.rows >> 2) : 0 } : null;
  }

  function drop(place) { place?.marker.dispose(); }

  function keep(entry, place) {
    if (!place || place === left.get(entry)) return;
    drop(left.get(entry));
    left.set(entry, place);
  }

  /** Whether more was printed since the user came back. */
  const isLonger = ({ terminal }) => !end || end.isDisposed || end.line !== terminal.buffer.active.baseY + terminal.buffer.active.cursorY;

  /** The user looks at it from now on. */
  function arrive(at) {
    backAt = touchedAt = at;
    end?.dispose();
    end = null;
    isBehind = true;
    clearTimeout(drawn);
    drawn = setTimeout(found, DRAWN_MS);
  }

  /** How the user finds it, once it is drawn. */
  function found() {
    if (!isHere(shown) || isAway || isCovered) return;
    end = shown.terminal.registerMarker(0) || null;
    const old = left.get(shown);
    isBehind = !isAlive(old, shown) || old.marker.line < shown.terminal.buffer.active.baseY;
  }

  /** The user goes away from what is on screen. */
  function leave(at) {
    if (!isHere(shown) || isAway || isCovered) return;
    const wasGone = at - touchedAt > AWAY_MS;   // the screen locks itself minutes after the last key
    if (wasGone && isAlive(last, shown)) { keep(shown, last); last = null; }
    else if (!isAlive(left.get(shown), shown) || !isBehind || (at - backAt > GLANCE_MS && isLonger(shown))) keep(shown, placeOf(shown));
    drop(last);
    last = null;
  }

  function screenChanged(id, at = Date.now()) {
    const entry = (id && openSessions.get(id)) || null;
    if (entry === shown) return;
    leave(at);
    drop(last); // of one that has ended or is gone, which leave() lets be: it is no place in the next one
    last = null;
    isCovered = false;
    shown = entry;
    arrive(at);
  }

  /** A key, a click, the wheel or a move of the mouse. */
  function touched(at = Date.now()) {
    if (!isHere(shown) || isAway) return;
    const wasGone = at - touchedAt > AWAY_MS;
    if (!wasGone && (last || isCovered) && at - touchedAt < LOOK_MS) return;
    if (!isTerminalShown(shown.session.sessionId)) {
      leave(at);
      isCovered = true;
      touchedAt = at;
      return;
    }
    if (isCovered) { isCovered = false; arrive(at); }
    else if (wasGone && isAlive(last, shown)) { keep(shown, last); last = null; arrive(at); }
    touchedAt = at;
    drop(last);
    last = placeOf(shown);
  }

  function wentAway(at = Date.now()) { leave(at); isAway = true; }
  function cameBack(at = Date.now()) {
    if (!isAway) return;
    isAway = false;
    arrive(at);
  }

  /** The entry of the menu, or null: nothing is left out of sight above, or the place is gone. */
  function item(entry) {
    const place = left.get(entry);
    const { terminal } = entry;
    const buffer = terminal.buffer.active;
    if (!isAlive(place, entry) || buffer.type !== 'normal' || place.marker.line >= buffer.viewportY) return null;
    return { label: 'Scroll to where you left off', onClick: () => {
      if (isAlive(place, entry)) moveView(terminal, Math.max(0, place.marker.line - place.over) - terminal.buffer.active.viewportY);
    } };
  }

  const api = { screenChanged, touched, wentAway, cameBack, item };
  if (typeof window !== 'undefined') {
    window.LeftOff = api;
    // Before the terminal sees them: a key can scroll it to its end.
    for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.addEventListener(type, () => touched(), { capture: true, passive: true });
    window.addEventListener('blur', () => { if (!document.hasFocus()) wentAway(); });   // not when a preview in the page takes it
    window.addEventListener('focus', () => cameBack());
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
