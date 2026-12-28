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
// says something else, and a row that was asked before gets its marks at once. A name that still
// stands in its place stays blue while the rest of its row changes, as beside a clock.
//
// What Claude Code runs, and what that prints, is not colored: it changes all the time while it
// works, and the blue came and went with it. A click opens the names there all the same.
//
// Loaded after cut-rows.js and before terminal-manager.js.

(function (root, factory) {
  const api = factory(typeof module !== 'undefined' && module.exports ? require('./cut-rows.js') : root.CutRows);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LinkColors = api;
})(typeof window !== 'undefined' ? window : globalThis, function ({ rowOf }) {
  const REST_MS = 200;       // without output, before rows are asked
  const MOST_WAIT_MS = 1000; // of a program that never rests
  const KEEP_MS = 10000;     // then a row is asked again: a file can be there now, or gone
  const MOST_KNOWN = 400;    // rows
  const MAYBE = /[\\/]|\.[a-z_]|README|LICENSE|Makefile|Dockerfile|CHANGELOG/i;
  const GRAY = 24;           // how far the parts of a color without one can lie apart

  const CALL = /^(?:[\u25cf\u23fa]| ) [A-Z][\w-]*(?: - [^(]{1,60})?\(/; // "\u25cf Bash(", and while its dot blinks
  const PRINTED = /^[\s\u2502]*\u23bf/;
  const DEEP = 5;            // cells before a row that goes on with what is above it
  const MOST_UP = 200;       // rows
  const MOST_DOWN = 12;

  /** Whether a row, from 0, is of a tool call or of what it printed. textOf: a row's text. */
  function isOfTool(textOf, line) {
    const goesOn = (text) => !PRINTED.test(text) && !/^.{0,4}\S/.test(text);
    let at = line;
    while (at > 0 && line - at < MOST_UP && goesOn(textOf(at))) at--;
    if (CALL.test(textOf(at))) return true;
    for (let down = 0; down < MOST_DOWN; down++) {
      const text = textOf(at + down);
      if (PRINTED.test(text)) return true;
      if (!text || (down && /^[\u25cf\u23fa]/.test(text))) return false;
    }
    return false;
  }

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

  /** What a link covers of the row `y`, from 1: `{ from, to }` in cells, or null. Neither the margin nor a frame. */
  function partIn(terminal, y, { start, end }) {
    const cells = (y > start.y || y < end.y) && rowOf(terminal, y)?.cells;
    const from = y === start.y ? start.x - 1 : cells?.[0].start.x - 1;
    const to = y === end.y ? end.x : cells?.at(-1).end.x;
    return from >= 0 && to > from ? { from, to } : null;
  }

  /**
   * What xterm asks of a marker, for a line that stays the number it is. A marker of xterm's own loses its
   * line when the row is erased, and xterm then no longer finds the decoration to take away, nor others beside
   * it. The text of the row is looked at after each write here, before it is drawn, so nobody has to follow it.
   */
  const markerAt = (line) => ({ line, isDisposed: false, onDispose: () => ({ dispose() {} }), dispose() {} });

  /**
   * Colors the links of a terminal until that is disposed of.
   * provider: one of createFileLinkProvider, for this alone. color: () => the one of now.
   * element: what holds the terminal; nothing is asked while it is not on screen.
   */
  function attach(terminal, { provider, color, element, keepMs = KEEP_MS, Observer = typeof IntersectionObserver === 'function' ? IntersectionObserver : null }) {
    const known = new Map(); // a row with the one above and below -> { parts: [{ from, to }], at }
    const last = new Map();  // the row alone -> the parts it had last: until it is asked where it stands now
    let marks = [];          // { line, text, color, key, words, decorations }
    let isSeen = !Observer;
    let isOver = false;
    let isAsking = false;
    let isDue = false;
    let isQueued = false;
    let timer = 0;
    let lateTimer = 0;
    let waitsSince = 0;

    const active = () => terminal.buffer.active;
    const textAt = (y) => active().getLine(y - 1)?.translateToString(true) || '';
    const rowText = (line) => textAt(line + 1);
    /** A name can go over two rows, so what a row says depends on those beside it. */
    const placeOf = (y) => `${textAt(y - 1)}\n${textAt(y)}\n${textAt(y + 1)}`;

    /** Some cells of a line with the ones beside them: a longer name is another one. */
    const wordsAt = (line, { x, width }) => active().getLine(line)?.translateToString(false, Math.max(0, x - 1), x + width + 1);
    const stands = ({ line, words }) => words.every((one) => wordsAt(line, one) === one.text);

    const drop = (mark) => { for (const decoration of mark.decorations) decoration?.dispose(); };
    function dropAll() { marks.forEach(drop); marks = []; }

    /** Brings the marks to what the rows on screen say now. `again`: also where the text is the same. */
    function paint(again = false) {
      if (!marks.length && !last.size) return;
      const buffer = active();
      const now = color();
      const top = buffer.viewportY;
      const kept = new Map();
      for (const mark of marks) {
        const { line } = mark;
        const text = textAt(line + 1);
        const isHere = line >= top && line < top + terminal.rows && mark.color === now;
        if (isHere && (mark.text === text || (!last.has(text) && stands(mark)))) kept.set(line, Object.assign(mark, { text }));
        else drop(mark);
      }
      const cell = buffer.getNullCell();
      for (let line = top; line < top + terminal.rows; line++) {
        const has = kept.get(line);
        if (has && !again) continue;
        const text = has?.text ?? textAt(line + 1);
        if (!last.has(text)) continue;
        const parts = known.get(placeOf(line + 1))?.parts || last.get(text);
        const wanted = isOfTool(rowText, line) ? [] : parts.flatMap(({ from, to }) => plainParts(buffer.getLine(line), from, to, cell));
        const key = JSON.stringify(wanted);
        if (has?.key === key) continue;
        if (has) { drop(has); kept.delete(line); }
        if (!wanted.length) continue;
        // Below the selection and a found text, which have colors of their own.
        const decorations = wanted.map(({ x, width }) => terminal.registerDecoration({ marker: markerAt(line), x, width, layer: 'bottom', foregroundColor: now }));
        const words = wanted.map((one) => ({ ...one, text: wordsAt(line, one) }));
        kept.set(line, { line, text, color: now, key, words, decorations });
      }
      marks = [...kept.values()];
    }

    const keep = (map, key, value) => {
      map.delete(key);
      map.set(key, value);
      if (map.size > MOST_KNOWN) map.delete(map.keys().next().value);
    };

    /** Asks the rows on screen that are new, or were asked long ago. */
    async function ask() {
      const from = active().viewportY + 1;
      for (let y = from; y < from + terminal.rows; y++) {
        const place = placeOf(y);
        const before = known.get(place);
        // The first half of a name over two rows can look like plain words.
        if (!textAt(y) || !MAYBE.test(place) || (before && Date.now() - before.at < keepMs) || isOfTool(rowText, y - 1)) continue;
        let links = null;
        await provider.provideLinks(y, (list) => { links = list; });
        if (isOver) return;
        if (placeOf(y) !== place) continue; // written over meanwhile: the write asks anew
        if (!links) { isDue = true; continue; } // a row further off was
        const parts = new Map();
        for (const { range } of links) {
          const part = partIn(terminal, y, range);
          if (part) parts.set(`${part.from} ${part.to}`, part);
        }
        keep(known, place, { parts: [...parts.values()], at: Date.now() });
        keep(last, textAt(y), [...parts.values()]);
        await new Promise((resolve) => setTimeout(resolve, 0)); // the page goes on between two rows
        if (isOver) return;
      }
      paint(true);
    }

    /** isLate: once more after a while without output, for a file that came or went meanwhile. */
    async function run(isLate = false) {
      clearTimeout(lateTimer);
      waitsSince = 0;
      if (isOver || !isSeen) return;
      if (isAsking) { isDue = true; return; }
      isAsking = true;
      try { await ask(); } catch (err) { console.warn('[link-colors]', err); }
      isAsking = false;
      if (isOver) return;
      if (isDue) { isDue = false; plan(); } else if (!isLate && last.size) lateTimer = setTimeout(run, keepMs + 100, true);
    }

    function plan() {
      if (isOver || !isSeen) return;
      waitsSince ||= Date.now();
      clearTimeout(timer);
      clearTimeout(lateTimer);
      timer = setTimeout(run, Math.max(0, Math.min(REST_MS, waitsSince + MOST_WAIT_MS - Date.now())));
    }
    function look() {
      isQueued = false;
      if (isOver || !isSeen) return;
      paint();
      plan();
    }

    // While output is read xterm tells of each line that scrolls. One look is enough for all of them.
    function scrolled() {
      if (isQueued) return;
      isQueued = true;
      void Promise.resolve().then(() => { if (isQueued) look(); });
    }

    const observer = Observer && new Observer((records) => {
      isSeen = records.at(-1).isIntersecting;
      if (isSeen) look(); else { clearTimeout(timer); clearTimeout(lateTimer); waitsSince = 0; }
    });
    observer?.observe(element);
    const heard = [
      terminal.onWriteParsed(look),
      terminal.onScroll(scrolled),
      terminal.onResize(look),
      // The other screen has lines of the same numbers.
      terminal.buffer.onBufferChange(() => { dropAll(); look(); }),
    ];
    terminal.loadAddon({
      activate() {},
      dispose() {
        isOver = true;
        clearTimeout(timer);
        clearTimeout(lateTimer);
        observer?.disconnect();
        heard.forEach((one) => one.dispose());
        dropAll();
        provider.dispose();
      },
    });
    return { look };
  }

  return { attach };
});
