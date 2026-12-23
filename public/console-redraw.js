'use strict';
// --- The screen the console of Windows draws again after a new size ---
//
// After each new size the console draws its whole screen from the first cell on, and by
// then its first row is seldom the one that is on top here. The page has the new size a
// moment earlier: what is printed meanwhile fills the rows that came at the bottom here,
// and moves everything up there. At another width the console also wraps its lines anew.
// The rows it drew over were gone, also from what can be scrolled to, or a few lines were
// there twice when it began further up.
//
// So the text before the drawing is kept until that is complete, and the drawing is looked
// for in it by its characters alone, as its rows can be other ones. What comes before that
// place goes above the screen, and what is above the screen from there on goes away. When
// the place is not found, everything stays as xterm made it.
//
// There is no public way to do this in xterm: when it looks other than expected, it is
// left as it is. The alternate screen is left alone: it has nothing above it.
//
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ConsoleRedraw = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const ENOUGH = 60; // characters that have to be the same, or all there are
  const LEAST = 12;  // fewer say nothing
  const MOST_SIZES = 20;

  const bare = (text) => text.replace(/\s+/g, '');

  /** The characters of some lines in one piece, and where each line begins in it. */
  function textOf(lines) {
    let text = '';
    const starts = lines.map((line) => { const at = text.length; text += bare(line.translateToString(true)); return at; });
    return { text, starts };
  }

  /** Where in `before` the drawing begins, or -1. At two places with the same words it is the one that goes on the longest. */
  function placeOf(before, drawn) {
    if (drawn.length < LEAST) return -1;
    const first = drawn.slice(0, LEAST);
    let found = -1;
    let longest = 0;
    for (let at = before.indexOf(first); at >= 0; at = before.indexOf(first, at + 1)) {
      const most = Math.min(before.length - at, drawn.length);
      let same = LEAST;
      while (same < most && before[at + same] === drawn[same]) same++;
      if (same < Math.min(most, ENOUGH) || same < longest) continue;
      found = same === longest ? -1 : at;
      longest = same;
    }
    return found;
  }

  /** A line with only its first `count` characters. */
  function cut(line, count, nullCell) {
    const kept = line.clone();
    let x = 0;
    for (let seen = 0; x < kept.length && seen < count; x++) seen += bare(kept.getString(x)).length;
    while (x < kept.length && kept.getWidth(x) === 0) x++; // the second half of a wide character
    kept.replaceCells(x, kept.length, nullCell);
    return kept;
  }

  /** False when the xterm of this terminal is another one than expected. */
  function attach(terminal) {
    const core = terminal._core;
    const service = core?._bufferService;
    const buffers = service?.buffers;
    const line = buffers?.normal?.lines?.get?.(0);
    if (typeof buffers?.resize !== 'function' || typeof service.scroll !== 'function' || typeof buffers.normal.lines.splice !== 'function'
      || typeof line?.clone !== 'function' || typeof line.replaceCells !== 'function' || typeof core._inputHandler?._eraseAttrData !== 'function') return false;

    let sizes = 0;     // for which the console has yet to draw
    let before = null; // the lines before the drawing that is under way; above: so many of them were above the screen

    const linesFrom = ({ lines }, y) => Array.from({ length: lines.length - y }, (_, i) => lines.get(y + i));

    /** The drawing is complete: what is right above it is put right. */
    function settle() {
      if (!before) return;
      const { lines: old, above } = before;
      before = null;
      const { normal } = buffers;
      if (service.buffer !== normal) return;
      const was = textOf(old);
      const now = textOf(linesFrom(normal, normal.ybase));
      const at = placeOf(was.text, now.text);
      if (at < 0) return;
      let row = was.starts.findLastIndex((start) => start <= at);
      // It begins in the middle of a line that is wrapped another way now: the beginning stays above.
      const begun = at > was.starts[row] ? [cut(old[row], at - was.starts[row], normal.getNullCell())] : [];
      for (let y = 0; now.starts[y + 1] === 0 && row > 0 && was.starts[row - 1] === at; y++) row--; // rows without text on top
      if (row < above) {
        if (!now.text.startsWith(was.text.slice(at, was.starts[above]))) return;
        drop(normal, above - row);
      }
      add(normal, [...old.slice(above, row), ...begun]);
      if (begun.length) normal.lines.get(normal.ybase).isWrapped = true;
      if (row !== above || begun.length) terminal.refresh(0, terminal.rows - 1);
    }

    /** Lines that come between the screen and what is above it. */
    function add(normal, lines) {
      const screen = linesFrom(normal, normal.ybase);
      for (let i = 0; i < lines.length; i++) scroll.call(service, core._inputHandler._eraseAttrData());
      const from = normal.ybase - lines.length;
      [...lines, ...screen].forEach((one, i) => { if (from + i >= 0) normal.lines.set(from + i, one); });
    }

    function drop(normal, count) {
      normal.lines.splice(normal.ybase - count, count);
      normal.ybase -= count;
      normal.ydisp = Math.max(0, normal.ydisp - count);
    }

    const { resize } = buffers;
    buffers.resize = function (cols, rows) {
      settle();
      sizes = Math.min(sizes + 1, MOST_SIZES);
      return resize.call(this, cols, rows);
    };
    const { scroll } = service;
    service.scroll = function (...args) { settle(); return scroll.apply(this, args); };
    terminal.parser.registerCsiHandler({ final: 'H' }, ([row, col = 1]) => {
      settle();
      const { normal } = buffers;
      if (sizes && row <= 1 && col <= 1 && service.buffer === normal) {
        const from = Math.max(0, normal.ybase - 2 * terminal.rows);
        if (!linesFrom(normal, from).some((one) => bare(one.translateToString(true)))) return false; // the first of all, not the one for the size
        sizes--;
        before = { above: normal.ybase - from, lines: linesFrom(normal, from).map((one, i) => (from + i < normal.ybase ? one : one.clone())) };
      }
      return false;
    });
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => { if (params.includes(25)) settle(); return false; });
    return true;
  }

  return { attach };
});
