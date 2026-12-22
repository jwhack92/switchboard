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
    return true;
  }

  return { attach };
});
