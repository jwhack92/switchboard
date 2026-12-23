'use strict';
// --- One width of a cell, with a WebGL context or without ---
//
// The WebGL drawing of xterm rounds the width of a cell down to whole pixels of the
// screen, the DOM one takes the font's width as it is: 6 and 6.6 px for a font of 12 px.
// Only some terminals have a context at a time (webgl-pool.js), so one without had up to
// 10 % fewer columns, and the console of Windows wrapped all its lines anew when it got one.
//
// Here xterm is given the font's width in whole pixels already, so both draw the same
// cell. For the WebGL drawing that changes nothing. The DOM one moves its letters
// together, as it does anyway for a width that is not the font's.
//
// Only from the first context on. Where WebGL can't be used all terminals have the same
// cell as it is, and nothing changes. A terminal asks for its context before it is
// measured, so this is known by then. Should the first context come only later, those on
// screen are fitted once more.
//
// There is no public way to do this in xterm: when it looks other than expected, it is
// left as it is.
//
// Loaded before terminal-manager.js, which creates the window's one.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SameCell = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  // 8 / 1.25 * 1.25 can come out below 8, and would be rounded down to 7.
  const A_LITTLE = 1e-6;

  /**
   * entries()     this window's terminals: { terminal, fitted }
   * refit(entry)  fit one again that had a size already
   */
  function createSameCell({ entries, refit }) {
    let isOn = false;

    const partsOf = (terminal) => {
      const core = terminal._core;
      return { size: core?._charSizeService, browser: core?._coreBrowserService, render: core?._renderService };
    };

    /** For a terminal that is open. False when its xterm is another one than expected. */
    function attach(terminal, fitAddon) {
      const { size, browser, render } = partsOf(terminal);
      const strategy = size?._measureStrategy;
      if (typeof size?.measure !== 'function' || typeof strategy?.measure !== 'function' || !(browser?.dpr > 0)) return false;

      const { measure } = strategy;
      strategy.measure = function () {
        const font = measure.call(this);
        const pixels = Math.floor(font.width * browser.dpr + A_LITTLE);
        return isOn && pixels > 0 ? { ...font, width: (pixels + A_LITTLE) / browser.dpr } : font;
      };

      // The DOM drawing rounds the width of a whole row, and its cell is a part of that:
      // at the edge that made one column more or less.
      const { proposeDimensions } = fitAddon;
      fitAddon.proposeDimensions = function () {
        const cell = isOn && render?.dimensions?.css?.cell;
        const width = cell && Math.round(size.width * browser.dpr) / browser.dpr;
        if (!(width > 0) || Math.abs(width - cell.width) > 0.05) return proposeDimensions.call(this);
        const drawn = cell.width;
        cell.width = width;
        try { return proposeDimensions.call(this); } finally { cell.width = drawn; }
      };

      if (isOn) size.measure();
      return true;
    }

    /** There is a WebGL context: it can be used here. */
    function start() {
      if (isOn) return;
      isOn = true;
      for (const entry of entries()) {
        const { size } = partsOf(entry.terminal);
        if (typeof size?.measure !== 'function') continue;
        size.measure();
        if (entry.fitted) refit(entry);
      }
    }

    return { attach, start };
  }

  return { createSameCell };
});
