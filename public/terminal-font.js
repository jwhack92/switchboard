'use strict';
// --- Terminal font ---
//
// The font family, size and line height every terminal in this window uses:
// session terminals and task logs. They are global settings (terminalFontFamily,
// terminalFontSize, terminalLineHeight), changed in the settings panel or, the
// size alone, with Ctrl+wheel over a terminal. Main tells every window when they are saved
// ('terminal-font-changed'), so there is one way in for a saved change.
//
// Only terminals on screen are changed at once. Each one costs xterm about 5 ms,
// and a fit resizes its PTY, which the CLI answers by redrawing everything. A
// hidden one catches up when it is shown (sync(), called by safeFit).
// The WebGL glyph atlas needs no help: it is looked up by font (see
// test/no-atlas-clear.test.js).

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TerminalFont = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const DEFAULT_SIZE = 12;
  const MIN_SIZE = 8;
  const MAX_SIZE = 32;
  const MAX_LINE_HEIGHT = 1.6; // of the height of the font; xterm takes none below 1
  const DEFAULT_FAMILY = "'SF Mono', 'Fira Code', 'Cascadia Code', Menlo, monospace";
  const GENERIC = /^(monospace|serif|sans-serif|system-ui|ui-monospace)$/i;

  // A mouse notch is about 100 pixels of wheel, a touchpad sends many small
  // events. One step per STEP_PX, and never more than one per event.
  const STEP_PX = 40;
  const SAVE_DELAY_MS = 300;

  function cleanSize(value) {
    const n = Math.round(Number(value));
    return value !== '' && value != null && Number.isFinite(n)
      ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, n)) : DEFAULT_SIZE;
  }

  function cleanLineHeight(value) {
    const n = Math.round(Number(value) * 100) / 100;
    return Number.isFinite(n) ? Math.min(MAX_LINE_HEIGHT, Math.max(1, n)) : 1;
  }

  /**
   * The CSS font list for what the user typed: a name or a comma list, quoted
   * or not. Every name is quoted, since a bare one with a digit in front is not
   * valid CSS, and what could end the string is dropped: xterm writes the
   * family into a style sheet. The default list follows, so that a font that is
   * not installed falls back to a monospaced one.
   */
  function cleanFamily(value) {
    const names = String(value ?? '').slice(0, 300).split(',')
      .map(name => name.replace(/["'\\;{}<>]|[\x00-\x1f]/g, '').trim()).filter(Boolean)
      .map(name => (GENERIC.test(name) ? name : `'${name}'`));
    return names.length ? `${names.join(', ')}, ${DEFAULT_FAMILY}` : DEFAULT_FAMILY;
  }

  /**
   * @param {object} deps
   * @param {() => Iterable<{terminal: object, element: Element}>} deps.entries  this window's terminals
   * @param {(entry: object) => void} deps.refit   fit one that is on screen
   * @param {(size: number) => any} deps.save      store the size (Ctrl+wheel)
   */
  function createTerminalFont({
    entries, refit, save,
    onScreen = entry => entry.element.getClientRects().length > 0,
    setTimer = setTimeout, clearTimer = clearTimeout,
  }) {
    const font = { fontSize: DEFAULT_SIZE, fontFamily: DEFAULT_FAMILY, lineHeight: 1 };
    let saveTimer = 0;
    let wheel = 0;

    function use(next) {
      if (Object.keys(font).every((name) => next[name] === font[name])) return;
      Object.assign(font, next);
      for (const entry of entries()) {
        if (!onScreen(entry)) continue;
        sync(entry);
        refit(entry);
      }
    }

    /** Give one terminal the current font. The caller fits it. */
    function sync({ terminal: { options } }) {
      // Each assignment makes xterm measure the font again.
      for (const name of Object.keys(font)) if (options[name] !== font[name]) options[name] = font[name];
    }

    return {
      /** For `new Terminal({...})`. */
      options: () => ({ ...font }),
      sync,

      /** Take over the saved settings: at startup, and whenever they were saved in any window. */
      apply(settings) {
        // A wheel turn in progress is newer than what was just saved, and is
        // saved itself in a moment.
        use({
          fontSize: saveTimer ? font.fontSize : cleanSize(settings?.terminalFontSize),
          fontFamily: cleanFamily(settings?.terminalFontFamily),
          lineHeight: cleanLineHeight(settings?.terminalLineHeight),
        });
      },

      /** Ctrl+wheel over a terminal. True when the event was one. */
      onWheel(e) {
        if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return false;
        if (!e.deltaY) return true;
        if (Math.sign(e.deltaY) !== Math.sign(wheel)) wheel = 0;
        wheel += e.deltaMode ? Math.sign(e.deltaY) * STEP_PX : e.deltaY;
        if (Math.abs(wheel) < STEP_PX) return true;
        const size = cleanSize(font.fontSize + (wheel < 0 ? 1 : -1));
        wheel = 0;
        if (size === font.fontSize) return true;
        use({ ...font, fontSize: size });
        clearTimer(saveTimer);
        saveTimer = setTimer(() => {
          saveTimer = 0;
          save(font.fontSize);
        }, SAVE_DELAY_MS);
        return true;
      },
    };
  }

  return { createTerminalFont, cleanSize, cleanFamily, cleanLineHeight, DEFAULT_SIZE, MIN_SIZE, MAX_SIZE, DEFAULT_FAMILY, SAVE_DELAY_MS };
});
