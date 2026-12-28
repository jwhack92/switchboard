'use strict';
// --- Links that look like links ---
//
// A file name in the terminal that a click opens is blue, whoever printed it. Claude Code
// colors only what stands between backticks, so other names looked like plain text until
// the pointer was on them.
//
// What is a link is asked of the same provider that makes the clicks (terminal-links.js), so
// what is blue opens. Only the rows that can be seen are asked, once the output has rested, one
// row after the other. Text that has a color of its own keeps it, as in a diff.
//
// The text in the buffer stays as it is: the color is a decoration of xterm over some cells.
// A program writes the same rows again and again. So after each write a mark goes when its row
// says something else, and a row that was asked before gets its marks at once.
//
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LinkColors = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const REST_MS = 200;       // without output, before rows are asked
  const MOST_WAIT_MS = 1000; // of a program that never rests
  const KEEP_MS = 10000;     // then a row is asked again: a file can be there now, or gone
  const MOST_KNOWN = 400;    // rows
  const MAYBE = /[\\/]|\.[a-z_]|README|LICENSE|Makefile|Dockerfile|CHANGELOG/i;
  const GRAY = 24;           // how far the parts of a color without one can lie apart

  const isGray = (rgb) => {
    const parts = [rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255];
    return Math.max(...parts) - Math.min(...parts) <= GRAY;
  };
  // Of the 256 colors: black, white and the grays.
  const isGrayNumber = (n) => [0, 7, 8, 15, 16, 231].includes(n) || n >= 232;

  /** Whether this cell is plain text: neither it nor its ground has a color. */
  function isPlain(cell) {
    if (cell.isInverse()) return false;
    const fg = cell.isFgDefault() || (cell.isFgRGB() ? isGray(cell.getFgColor()) : isGrayNumber(cell.getFgColor()));
    return fg && (cell.isBgDefault() || (cell.isBgRGB() ? isGray(cell.getBgColor()) : isGrayNumber(cell.getBgColor())));
  }

  /** The parts of `[from, to)` in a line that are plain text: `[{ x, width }]`. */
  function plainParts(line, from, to, cell) {
    const parts = [];
    for (let x = from; x < Math.min(to, line.length); x++) {
      line.getCell(x, cell);
      if (!isPlain(cell)) continue;
      const last = parts.at(-1);
      if (last && last.x + last.width === x) last.width++;
      else parts.push({ x, width: 1 });
    }
    return parts;
  }

  /** What a link covers of each of its rows: `[{ y, from, to }]`, y from 1. A row in between counts without its margins. */
  function rowsOf({ start, end }, textAt) {
    const rows = [];
    for (let y = start.y; y <= end.y; y++) {
      const text = textAt(y);
      const from = y === start.y ? start.x - 1 : text.search(/\S/);
      const to = y === end.y ? end.x : text.trimEnd().length;
      if (from >= 0 && to > from) rows.push({ y, from, to });
    }
    return rows;
  }

  /**
   * Colors the links of a terminal until that is disposed of.
   * provider: one of createFileLinkProvider, for this alone. color: () => the one of now.
   * element: what holds the terminal; nothing is asked while it is not on screen.
   */
  function attach(terminal, { provider, color, element, Observer = typeof IntersectionObserver === 'function' ? IntersectionObserver : null }) {
    const known = new Map(); // text of a row -> { parts: [{ from, to }], at }
    let marks = [];          // { marker, text, color, key, decorations }
    let isSeen = !Observer;
    let isOver = false;
    let isAsking = false;
    let isDue = false;
    let timer = 0;
    let waitsSince = 0;

    const active = () => terminal.buffer.active;
    const textAt = (y) => active().getLine(y - 1)?.translateToString(true) || '';

    function drop(mark) {
      // The marker last: xterm finds a decoration by its line, and a marker that is gone has none.
      for (const decoration of mark.decorations) decoration?.dispose();
      mark.marker.dispose();
    }
    function dropAll() { marks.forEach(drop); marks = []; }

    /** Brings the marks to what the rows on screen say now. `again`: also where the text is the same. */
    function paint(again = false) {
      if (!marks.length && !known.size) return;
      const buffer = active();
      const now = color();
      const top = buffer.viewportY;
      const kept = new Map();
      for (const mark of marks) {
        const { line } = mark.marker;
        const isRight = line >= top && line < top + terminal.rows && !kept.has(line) && mark.color === now && mark.text === textAt(line + 1);
        if (isRight) kept.set(line, mark); else drop(mark);
      }
      const cell = buffer.getNullCell();
      for (let line = top; line < top + terminal.rows; line++) {
        const has = kept.get(line);
        if (has && !again) continue;
        const text = has?.text ?? textAt(line + 1);
        const parts = (text && known.get(text)?.parts) || [];
        const wanted = parts.flatMap(({ from, to }) => plainParts(buffer.getLine(line), from, to, cell));
        const key = JSON.stringify(wanted);
        if (has?.key === key) continue;
        if (has) { drop(has); kept.delete(line); }
        if (!wanted.length) continue;
        const marker = terminal.registerMarker(line - buffer.baseY - buffer.cursorY);
        if (!marker) continue;
        // Below the selection and a found text, which have colors of their own.
        const decorations = wanted.map(({ x, width }) => terminal.registerDecoration({ marker, x, width, layer: 'bottom', foregroundColor: now }));
        kept.set(line, { marker, text, color: now, key, decorations });
      }
      marks = [...kept.values()];
    }

    /** Asks the rows on screen that are new, or were asked long ago. */
    async function ask() {
      const from = active().viewportY + 1;
      const found = new Map();
      const add = (text, { from, to }) => { if (!found.has(text)) found.set(text, new Map()); found.get(text).set(`${from} ${to}`, { from, to }); };
      for (let y = from; y < from + terminal.rows; y++) {
        const text = textAt(y);
        const before = known.get(text);
        if (!MAYBE.test(text) || (before && Date.now() - before.at < KEEP_MS)) continue;
        let links = [];
        await provider.provideLinks(y, (list) => { links = list || []; });
        if (isOver) return;
        if (textAt(y) !== text) continue; // written over meanwhile: the write asks anew
        if (!found.has(text)) found.set(text, new Map());
        // A row that is asked itself has its own answer. One with the words between two others is not: it looks like no file.
        for (const { range } of links) for (const row of rowsOf(range, textAt)) if (row.y === y || !MAYBE.test(textAt(row.y))) add(textAt(row.y), row);
        await new Promise((resolve) => setTimeout(resolve, 0)); // the page goes on between two rows
        if (isOver) return;
      }
      for (const [text, parts] of found) {
        known.delete(text);
        known.set(text, { parts: [...parts.values()], at: Date.now() });
      }
      while (known.size > MOST_KNOWN) known.delete(known.keys().next().value);
      paint(true);
    }

    async function run() {
      timer = 0;
      waitsSince = 0;
      if (isOver || !isSeen) return;
      if (isAsking) { isDue = true; return; }
      isAsking = true;
      try { await ask(); } catch (err) { console.warn('[link-colors]', err); }
      isAsking = false;
      if (isDue) { isDue = false; plan(); }
    }

    function plan() {
      if (isOver || !isSeen) return;
      waitsSince ||= Date.now();
      clearTimeout(timer);
      timer = setTimeout(run, Math.max(0, Math.min(REST_MS, waitsSince + MOST_WAIT_MS - Date.now())));
    }
    function look() {
      if (isOver || !isSeen) return;
      paint();
      plan();
    }

    const observer = Observer && new Observer((records) => {
      isSeen = records.at(-1).isIntersecting;
      if (isSeen) look(); else { clearTimeout(timer); timer = 0; waitsSince = 0; }
    });
    observer?.observe(element);
    const heard = [
      terminal.onWriteParsed(look),
      terminal.onScroll(look),
      terminal.onResize(look),
      // The other screen has lines of the same numbers.
      terminal.buffer.onBufferChange(() => { dropAll(); look(); }),
    ];
    terminal.loadAddon({
      activate() {},
      dispose() {
        isOver = true;
        clearTimeout(timer);
        observer?.disconnect();
        heard.forEach((one) => one.dispose());
        dropAll();
        provider.dispose();
      },
    });
    return { look };
  }

  return { attach, isPlain, rowsOf };
});
