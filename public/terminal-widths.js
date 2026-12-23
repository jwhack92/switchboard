'use strict';
// --- Each character is measured once ---
//
// Without WebGL xterm needs the width of every character it draws: it writes it into the page
// and asks how wide it became, and for the answer the browser lays out all that has changed
// since. Each terminal had a list of its own, a new one with every WebGL context that it gave
// away. In a grid with 14 full screens that was thousands of layouts of the whole grid, one
// after the other, and the page stood still for 45 seconds.
//
// The width depends on the font alone. So there is one list for each font, for all terminals
// of the window, and the characters of usual text are measured together, in one layout.
// There is no public way to do this: when xterm looks other than expected, nothing is changed.
//
// Loaded before terminal-draw.js, which calls it.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TerminalWidths = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const REPEAT = 32; // as xterm measures: a width can be part of a pixel
  const FONTS = 4; // that are kept: the ones before that a user goes back to
  const MOST = 20000; // characters of one font
  // A font can come later than its name: installed while the app runs, it takes the place of the one
  // that stood in for it. Nothing tells. xterm asks for this one once for each list it begins, so it
  // is measured each time, and with another width all the others are out of date.
  const PROBE = '0W';
  // xterm's numbers: 0 regular, 1 bold, 2 italic, 3 both.
  const BOTH = [0, 1];
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));
  const USUAL = [
    [[0, 1, 2], range(0x21, 0x7e)],
    [BOTH, [...'─│┌┐└┘├┤┬┴┼╭╮╰╯═║█▌▐░▒▓▀▄●○◆◇■□▪▸▾▶▼✓✔✗✘✻✳⏺⎿❯→←↑↓…·•«»–—“”‘’']],
    [[0], range(0xa1, 0xff)],
  ];

  const fonts = new Map(); // the font → { widths: Map(variant + character → width), asked }

  function ofFont(cache) {
    // With another zoom or on another screen the same font has other widths.
    const key = [cache._font, cache._fontSize, cache._weight, cache._weightBold, globalThis.devicePixelRatio].join('|');
    let font = fonts.get(key);
    if (font) return font;
    font = { widths: new Map(), asked: false };
    fonts.set(key, font);
    if (fonts.size > FONTS) fonts.delete(fonts.keys().next().value);
    return font;
  }

  /** All that is usual, in one layout. */
  function measureUsual(cache, widths) {
    const place = cache._container.cloneNode(false);
    const all = [];
    for (const [variants, chars] of USUAL) {
      for (const variant of variants) {
        for (const c of chars) {
          const el = cache._measureElements[variant].cloneNode(false);
          el.textContent = c.repeat(REPEAT);
          place.appendChild(el);
          all.push([variant + c, el]);
        }
      }
    }
    cache._container.parentNode.appendChild(place);
    for (const [key, el] of all) {
      const width = el.offsetWidth / REPEAT;
      if (width > 0) widths.set(key, width);
    }
    place.remove();
  }

  /** cache: the WidthCache of one terminal. True when all of them use the common list from now on. */
  function share(cache) {
    const proto = cache && Object.getPrototypeOf(cache);
    if (typeof proto?._measure !== 'function' || !cache._container?.parentNode || cache._measureElements?.length !== 4 || !('_font' in cache)) return false;
    if (proto.isShared) return true;
    const { _measure } = proto;
    proto.isShared = true;
    proto._measure = function (c, variant) {
      const font = ofFont(this);
      const key = variant + c;
      const kept = font.widths.get(key);
      if (kept !== undefined && key !== PROBE) return kept;
      const width = _measure.call(this, c, variant);
      if (!(width > 0)) return kept ?? width; // it has no place on the page
      if (width === kept) return width;
      if (kept !== undefined) { font.widths.clear(); font.asked = false; }
      if (font.widths.size >= MOST) font.widths.clear();
      font.widths.set(key, width);
      if (!font.asked) {
        font.asked = true;
        measureUsual(this, font.widths);
      }
      return width;
    };
    return true;
  }

  return { share };
});
