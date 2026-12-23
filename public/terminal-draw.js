'use strict';
// --- One drawing for one change ---
//
// With every scroll xterm draws the selection anew, also when nothing is
// selected. Without WebGL that is the whole screen, in a frame of its own beside
// the drawing the output asks for, and even of a terminal that is not on screen:
// the cards of the grid that are scrolled out of view have no WebGL context.
//
// Here a refresh without a selection becomes the usual drawing of all rows. That
// one is done once for all that asks for it before the next frame, and waits
// while the terminal is not on screen. A selection, and taking one away, goes the
// way of xterm. There is no public way to do this: when xterm looks other than
// expected, nothing is changed.
//
// A terminal that nobody sees was drawn too: when it gets another size, and when it gives
// its WebGL context to another one. Without WebGL xterm asks for the width of each character
// and keeps it, but not a width of 0, and in what has no place on the page all of them are 0:
// so it asked for every character of the screen, and the page stood still for two seconds. Now
// its rows are drawn once it is seen.
//
// To ask whether one can be seen makes the page work out its layout, and in a grid each card
// has just changed it for the next one. So in the usual drawing, which all of them do at the
// beginning of a frame, the first one asks for all. It has to be asked there too: that a
// terminal is hidden xterm hears a frame later.
//
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TerminalDraw = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  /** Call it after terminal.open(). False when this xterm is another one than expected. */
  function attach(terminal) {
    const selection = terminal._core?._selectionService;
    const render = terminal._core?._renderService;
    const model = selection?._model;
    const drawn = render?._selectionState; // what the renderer was last told
    if (typeof selection?.refresh !== 'function' || typeof render?.refreshRows !== 'function') return false;
    if (!model || !drawn || !('finalSelectionStart' in model) || !('finalSelectionEnd' in model) || !('start' in drawn) || !('end' in drawn)) return false;
    const { refresh } = selection;
    selection.refresh = function (...args) {
      if (model.finalSelectionStart || model.finalSelectionEnd || drawn.start || drawn.end) return refresh.apply(this, args);
      render.refreshRows(0, terminal.rows - 1);
    };
    drawOnlySeen(terminal, render);
    return true;
  }

  let frameAt = null;
  let seen = new Map(); // element -> whether it could be seen when this frame began; those that were drawn in the last one

  /** For what runs at the beginning of a frame: all that does so has the same time. */
  function isSeenInFrame(element) {
    const now = document.timeline.currentTime;
    if (now !== frameAt) {
      frameAt = now;
      seen = new Map([...seen.keys()].filter((el) => el.isConnected).map((el) => [el, el.checkVisibility()]));
    }
    if (!seen.has(element)) seen.set(element, element.checkVisibility());
    return seen.get(element);
  }

  /** For the renderer without WebGL, which a terminal can get again at any time. */
  function drawOnlySeen(terminal, render) {
    if (typeof render.setRenderer !== 'function' || !render._renderer) return;
    // One that is closed goes from the list at once: in a window where nothing is drawn any more it stayed whole in the memory.
    terminal.loadAddon?.({ activate() {}, dispose() { seen.delete(terminal.element); } });
    let isUsual = false;
    const { _renderRows: usual } = render;
    if (typeof usual === 'function') {
      render._renderRows = function (...rows) {
        isUsual = true;
        try { return usual.apply(this, rows); } finally { isUsual = false; }
      };
    }
    const isSeen = () => (isUsual ? isSeenInFrame(terminal.element) : terminal.element.checkVisibility());
    const prepare = (renderer) => {
      if (!renderer?._widthCache || typeof renderer.renderRows !== 'function') return;
      globalThis.TerminalWidths?.share(renderer._widthCache);
      const { renderRows } = renderer;
      renderer.renderRows = function (...rows) {
        // _isPaused: xterm has seen that it is not on screen, as a card of the grid further down.
        if (!render._isPaused && isSeen()) return renderRows.apply(this, rows);
        render.refreshRows(0, terminal.rows - 1); // waits until it is on screen
      };
    };
    prepare(render._renderer.value);
    const { setRenderer } = render;
    render.setRenderer = function (renderer, ...more) {
      prepare(renderer);
      return setRenderer.call(this, renderer, ...more);
    };
  }

  return { attach };
});
