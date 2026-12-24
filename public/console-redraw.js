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
// Until it draws, the console prints at the size it had. That of Windows 11 ends each full
// row with a new line, goes back to the last column of that row by its number, and prints
// from there on: ESC[40;164H in a console of 41 rows. In a terminal of 49 rows that was eight
// rows further up: each long line was printed over eight others, and the drawing was not
// found any more. So where the console's cursor is gets followed meanwhile, and when it goes
// back to the row it is in, or to the end of the one it just filled, the cursor goes there
// here. Every other place, and all of it when that row is not certain, stays as it was.
//
// A drawing for another width can come late. The console erases nothing behind a row that is
// full for it, and here such a row ends somewhere: the old text behind it goes when the next
// row begins, or it stood in the middle of a line that goes on there.
//
// There is no public way to do this in xterm: when it looks other than expected, it is
// left as it is. The alternate screen is left alone: it has nothing above it.
//
// Loaded before terminal-manager.js, after scrollback-pack.js.

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./scrollback-pack'));
  else root.ConsoleRedraw = factory(root.ScrollbackPack);
})(typeof window !== 'undefined' ? window : globalThis, function (pack) {
  const ENOUGH = 60; // characters that have to be the same, or all there are
  const LEAST = 12;  // fewer say nothing
  const MOST_SIZES = 20;
  const MOST_ROWS = 1000; // of a terminal

  const bare = (text) => text.replace(/\s+/g, '');

  /** The characters of some lines in one piece, and where each line begins in it. */
  function textOf(lines) {
    let text = '';
    const starts = lines.map((line) => { const at = text.length; text += bare(line.translateToString(true)); return at; });
    return { text, starts };
  }

  /**
   * Where in `before` the drawing begins: { at, same, isOnly }, same being for how many
   * characters it goes on like that. Null when it is nowhere, or when another place is
   * about as good: a program can print the same lines twice.
   */
  function placeOf(before, drawn) {
    if (drawn.length < LEAST) return null;
    const first = drawn.slice(0, LEAST);
    let best = null;
    let second = 0;
    for (let at = before.indexOf(first); at >= 0; at = before.indexOf(first, at + 1)) {
      const most = Math.min(before.length - at, drawn.length);
      let same = LEAST;
      while (same < most && before[at + same] === drawn[same]) same++;
      if (same < Math.min(most, ENOUGH)) continue;
      if (!best || same > best.same) { second = best ? best.same : 0; best = { at, same }; } else second = Math.max(second, same);
    }
    if (!best || (second && best.same < second + ENOUGH)) return null;
    return { ...best, isOnly: !second };
  }

  /** A line with only its first `x` cells. */
  function upTo(line, x, nullCell) {
    const kept = line.clone();
    kept.replaceCells(x, kept.length, nullCell);
    return kept;
  }

  /** A line with only its first `count` characters. */
  function cut(line, count, nullCell) {
    let x = 0;
    for (let seen = 0; x < line.length && seen < count; x++) seen += bare(line.getString(x)).length;
    while (x < line.length && line.getWidth(x) === 0) x++; // the second half of a wide character
    return upTo(line, x, nullCell);
  }

  const followed = new WeakMap(); // terminal → { stateOf, resume }

  /** False when the xterm of this terminal is another one than expected. */
  function attach(terminal) {
    const core = terminal._core;
    const service = core?._bufferService;
    const buffers = service?.buffers;
    const line = buffers?.normal?.lines?.get?.(0);
    if (typeof buffers?.resize !== 'function' || typeof service.scroll !== 'function' || typeof buffers.normal.lines.splice !== 'function'
      || typeof line?.clone !== 'function' || typeof line.replaceCells !== 'function'
      || ['_eraseAttrData', 'backspace', 'print', 'carriageReturn', 'lineFeed'].some((name) => typeof core._inputHandler?.[name] !== 'function')) return false;

    // The sizes the console can have: the last it drew for, and those it has yet to draw for.
    // row: in which its cursor is then, 0 the first, or at least that one when it is not sure.
    // isKnown: it drew for that one, or went back to the end of a full row at it. Or for a later one: while
    // a window is dragged this terminal gets sizes that the console never does.
    // isProven: it is that one and no other: rows are only counted by it then.
    let sizes = [{ cols: service.cols, rows: service.rows, row: 0, isSure: false, isKnown: false, isProven: false }];
    let before = null; // the lines before the drawing that is under way; above: so many of them were above the screen

    const linesFrom = ({ lines }, y) => Array.from({ length: lines.length - y }, (_, i) => lines.get(y + i));

    /** The drawing is complete: what is right above it is put right. */
    function settle() {
      if (!before) return;
      const { lines: old, above, ends } = before;
      before = null;
      const { normal } = buffers;
      if (service.buffer !== normal) return;
      const was = textOf(old);
      const screen = linesFrom(normal, normal.ybase);
      // A size before the last can be narrower and have fewer rows: then only what was printed is the drawing.
      const drawn = ends ? screen.map((one, y) => (bare(one.translateToString(true, ends[y] || 0)) ? upTo(one, ends[y] || 0, normal.getNullCell()) : one)) : screen;
      const now = textOf(drawn);
      const place = placeOf(was.text, now.text);
      if (!place) return;
      const { at } = place;
      const hasAll = at + place.same === was.text.length;
      if (ends && hasAll) drawn.forEach((one, y) => normal.lines.set(normal.ybase + y, one)); // what stood beside and below is in it
      let row = was.starts.findLastIndex((start) => start <= at);
      // It begins in the middle of a line that is wrapped another way now: the beginning stays above.
      const begun = at > was.starts[row] ? [cut(old[row], at - was.starts[row], normal.getNullCell())] : [];
      for (let y = 0; now.starts[y + 1] === 0 && row > 0 && was.starts[row - 1] === at; y++) row--; // rows without text on top
      if (row < above) {
        // Only what the drawing has as well. Where it does not have all the rest, a program has
        // drawn meanwhile: then some of the screen has to fit too, and the text be there once.
        if (!hasAll && (!place.isOnly || place.same < was.starts[above] - at + ENOUGH)) return;
        drop(normal, above - row);
      }
      add(normal, [...old.slice(above, row), ...begun]);
      if (begun.length) normal.lines.get(normal.ybase).isWrapped = true;
      if (row !== above || begun.length) terminal.refresh(0, terminal.rows - 1);
    }

    /** Lines that come between the screen and what is above it. */
    function add(normal, lines) {
      // Copies: in a full terminal scroll() packs lines that leave the screen, and they come back empty as new ones (scrollback-pack.js).
      const screen = linesFrom(normal, normal.ybase).map((one) => one.clone());
      for (let i = 0; i < lines.length; i++) scroll.call(service, core._inputHandler._eraseAttrData());
      const from = normal.ybase - lines.length;
      [...lines, ...screen].forEach((one, i) => { if (from + i >= 0) normal.lines.set(from + i, one); });
    }

    function drop(normal, count) {
      normal.lines.splice(normal.ybase - count, count);
      normal.ybase -= count;
      normal.ydisp = Math.max(0, normal.ydisp - count);
    }

    // --- Where the cursor of the console is, until it draws ---
    let seen = { x: 0, y: 0 }; // the cursor here, after the last thing that was followed
    let col = 0;         // so many characters since the console began the row; NaN: not known
    let filled = null;   // the row before a return: { x: its end here, count: its characters, isOver: the new line came too }
    let behind = 0;      // the column where the cursor would be, when a narrower terminal holds it at the edge
    let last = '';       // the character behind the edge, at the end of a full row, that comes once more
    let empty = NaN;     // rows since the first cell, while nothing is printed in them
    let scrolled = 0;
    let atStart = false; // it went to the beginning of a row, which is in the middle of a line here
    let isBack = false;  // it went back along the row it is in, to print the end of it again
    let goesBack = false; // this console goes back to the end of a full row, as that of Windows 11 does
    // The console has, or can have, another size than this terminal. Main gives it one for a moment that no terminal gets.
    let own = { cols: service.cols, rows: service.rows }; // of this terminal, up to its next one
    const isOther = () => sizes.length > 1 || sizes[0].cols !== own.cols || sizes[0].rows !== own.rows;
    const isAhead = () => isOther() && service.buffer === buffers.normal;
    const saw = ({ x, y } = buffers.normal) => { seen = { x, y }; atStart = false; };
    const down = (one, count) => { one.row = Math.min(one.row + count + Math.floor(Math.max(col - 1, 0) / one.cols), one.rows - 1); };
    const charAt = (y, x) => buffers.normal.lines.get(buffers.normal.ybase + y).getString(x);
    const isCertain = (one) => one.isSure || one.row === one.rows - 1; // no row is below the last

    /** Something that is not followed moved the cursor: along the row, or to one that is not known. */
    function follow() {
      const { x, y } = buffers.normal;
      if (x === seen.x && y === seen.y) return;
      filled = null;
      behind = 0;
      last = '';
      isBack = false;
      col += y === seen.y ? x - seen.x : NaN;
      if (y !== seen.y) for (const one of sizes) Object.assign(one, { row: 0, isSure: false });
    }

    // In the characters of a line that begins in row `first` of the buffer and ends in row `end`. Its rows
    // stay as long as they were printed: after a new size that is not the width of the terminal.
    const lengthOf = (y) => buffers.normal.lines.get(y).getTrimmedLength();
    const charsTo = (first, y, x) => { let count = x; for (let at = first; at < y; at++) count += lengthOf(at); return count; };
    const placeAt = (first, end, count) => {
      let y = first;
      for (; y < end && count >= lengthOf(y); y++) count -= lengthOf(y);
      return { x: Math.min(count, service.cols), y: y - buffers.normal.ybase };
    };

    /**
     * Where row `row` of the console stands here, counted from the one it is in: with other
     * rows here, or lines that take more or fewer of them, it has another number. Only for a
     * size it surely has, else null.
     */
    function rowHere(one, row, to) {
      if (!one.isProven || !isCertain(one) || row >= one.rows || to >= one.cols || (!row && !to)) return null;
      const { lines, ybase, x, y } = buffers.normal;
      const more = Math.floor(Math.max(col - 1, 0) / one.cols); // rows it filled since it began one
      let up = Math.min(one.row + more, one.rows - 1) - row;
      if (Number.isNaN(col)) return null;
      let end = ybase + y;
      let first = end;
      const toStart = () => { while (first > 0 && lines.get(first).isWrapped) first--; };
      toStart();
      let at = Math.max(0, charsTo(first, end, behind || x) - col + more * one.cols); // in the characters of the line
      for (; up > 0; up--) {
        if (at > 0) { at = Math.max(0, at - one.cols); continue; }
        end = first -= 1;
        if (first < 0) return null;
        toStart();
        const count = charsTo(first, end, lengthOf(end));
        at = Math.floor(Math.max(count - 1, 0) / one.cols) * one.cols;
      }
      for (; up < 0; up++) { // back down, as after a line further up was written over
        while (end + 1 < lines.length && lines.get(end + 1).isWrapped) end++;
        if (at + one.cols < charsTo(first, end, lengthOf(end))) { at += one.cols; continue; }
        first = end += 1;
        at = 0;
        if (first >= lines.length) return null;
      }
      while (end + 1 < lines.length && lines.get(end + 1).isWrapped) end++;
      const place = placeAt(first, end, at + to);
      return place.y < 0 ? null : place;
    }

    /**
     * The console goes to a row by its number. When that is the one it is in, with all of it
     * printed, or the end of the one it filled before a new line, the cursor goes there: true.
     */
    function goTo(row, to) {
      const { normal } = buffers;
      follow();
      const at = !row && !to ? -1 : sizes.findIndex((one) => {
        if (!isCertain(one)) return false;
        if (filled?.isOver) return row === one.row - 1 && to === one.cols - 1 && filled.count > 0 && filled.count % one.cols === 0 && normal.y > 0;
        // Along the row, only for a size it surely has: a program can go to such a place itself.
        const back = one.cols - to;
        if (!goesBack || !one.isKnown) return false;
        // From there to its beginning, and from the last column but one, in a row with an emoji.
        if (!to && row === one.row && col <= one.cols && (isBack || col === one.cols - 1)) return true;
        return col > 0 && col % one.cols === 0 && row === Math.min(one.row + col / one.cols - 1, one.rows - 1) && (to === 0 || (!behind && normal.x >= back));
      });
      isBack = at >= 0 && to > 0 && !filled?.isOver;
      const place = at < 0 ? rowHere(sizes[0], row, to) : null;
      if (at < 0) {
        last = '';
        for (const one of sizes) {
          if (row >= one.rows || to >= one.cols) one.isKnown = false;
          Object.assign(one, { row: Math.min(row, one.rows - 1), isSure: true });
        }
        empty = row || to ? NaN : 1;
        if (place) Object.assign(normal, place);
        saw(place || { x: Math.min(to, service.cols - 1), y: Math.min(row, service.rows - 1) });
        atStart = !!place && !to;
      } else {
        const { cols, rows } = sizes[at];
        sizes.splice(0, at); // it is past those before
        if (filled?.isOver) {
          goesBack = true;
          normal.y--;
          last = filled.x > service.cols ? charAt(normal.y, filled.x - 1) : '';
          normal.x = Math.min(service.cols, filled.x - 1);
        } else {
          last = '';
          normal.x = to && normal.x - (cols - to);
        }
        // The end of a full row is there in no other width.
        const isProven = sizes[0].isProven || sizes.every((one) => one.cols !== cols || one.rows === rows);
        Object.assign(sizes[0], { row, isSure: true, isKnown: true, isProven });
        saw();
      }
      col = to;
      behind = last ? filled.x - 1 : 0;
      filled = null;
      return at >= 0 || !!place;
    }

    /**
     * A new line from the beginning of its row. Of the last one of a line: here that line can go on for
     * some rows more, and the new one comes below them. Of another one: into the middle of the line, true.
     */
    function passLine() {
      const { normal } = buffers;
      const { lines, ybase, x, y } = normal;
      let end = y;
      while (end < service.rows - 1 && lines.get(ybase + end + 1).isWrapped) end++;
      const left = charsTo(ybase + y, ybase + end, lengthOf(ybase + end)) - x;
      const { cols } = sizes[0];
      if (left > cols) Object.assign(normal, placeAt(ybase + y, ybase + end, x + cols));
      else Object.assign(normal, { x: 0, y: end });
      return left > cols;
    }

    /** Where the cursor is now, for a console that has the size of this terminal: nothing was followed until here. */
    function lookNow() {
      const { normal } = buffers;
      Object.assign(sizes[0], { row: normal.y, isSure: true });
      saw();
      col = normal.x;
      empty = NaN;
      behind = 0;
      last = '';
      isBack = false;
      // The new size can come between the return or the new line and the way back to the full row.
      const x = sizes[0].cols;
      const isFull = (y) => normal.x === 0 && y >= 0 && charAt(y, x - 1) !== '';
      filled = isFull(normal.y) || isFull(normal.y - 1) ? { x, count: x, isOver: !isFull(normal.y) } : null;
    }

    /** The console gets another size next. From here on it is followed. */
    function begin() {
      settle();
      if (!isOther()) lookNow(); else follow();
    }

    const due = (cols, rows) => {
      if (sizes.length > MOST_SIZES) sizes.shift();
      sizes.push({ cols, rows, row: 0, isSure: false, isKnown: false, isProven: false });
    };

    // The drawing under way: the characters of each of its lines, and the size that was given up for it.
    // The console hides its cursor before it draws, and with a program that draws some rows by itself it stays.
    let drawn = null;
    let isHidden = false;
    function tookLine(count) {
      drawn.counts.push(count);
      drawn.ended = 0;
      if (drawn.counts.length > MOST_ROWS) drawn = null; // no drawing: a program prints on
    }
    /** So many characters since the row began, where the console has the size of this terminal. Above the screen is none of the drawing: its first row can go on from there. */
    function countHere() {
      const { lines, ybase, x, y } = buffers.normal;
      let from = ybase + y;
      while (from > ybase && lines.get(from).isWrapped) from--;
      return (ybase + y - from) * service.cols + x;
    }
    /** It is complete. The console draws once for sizes that come close together: its rows say for which of them. */
    function reveal() {
      if (!drawn) return;
      const { counts, dropped } = drawn;
      drawn = null;
      if (!counts.length) return;
      const ended = isAhead() ? col : countHere(); // the last line has no end
      const all = [...counts, Number.isNaN(ended) ? 0 : ended];
      const isFor = (one) => all.reduce((sum, count) => sum + Math.max(1, Math.ceil(count / one.cols)), 0) === one.rows;
      const at = sizes.findIndex(isFor);
      // For the size of before, when a program has cleared the screen or comes back to it: the new one is waited for still.
      if (at < 0 && dropped && isFor(dropped)) sizes.unshift({ ...dropped, row: Math.min(sizes[0].row, dropped.rows - 1), isSure: sizes[0].isSure, isKnown: true, isProven: true });
      if (at < 0) return;
      if (at > 0) { sizes.splice(0, at); sizes[0].isKnown = true; }
      // A program that clears the screen makes it draw as well, for the size it has had all along.
      const [{ cols, rows }] = sizes;
      sizes[0].isProven = [dropped || sizes[0], ...sizes].every((one) => !isFor(one) || (one.cols === cols && one.rows === rows));
    }

    const { resize } = buffers;
    buffers.resize = function (cols, rows) {
      begin();
      const { normal } = this;
      const x = behind || normal.x;
      last = x >= cols && sizes.some((one) => one.cols === x + 1) ? charAt(normal.y, x) : '';
      due(cols, rows);
      own = { cols, rows };
      const result = resize.call(this, cols, rows);
      if (behind) normal.x = Math.min(x, cols);
      behind = x > cols ? x : 0;
      saw();
      return result;
    };
    /** Printed for the drawing: the rows from `y` on in full, and the one the cursor is in up to `x`. */
    const drew = (y, x) => {
      if (before?.ends) for (let at = y; at <= buffers.normal.y; at++) before.ends[at] = Math.max(before.ends[at] || 0, at < buffers.normal.y ? service.cols : x);
    };
    /** A row of the drawing ended in column `x` here. Was it full where it was drawn for? */
    function dropOld(x) {
      const { lines, ybase, y } = buffers.normal;
      if (!before?.ends || x >= service.cols) return;
      let count = x;
      for (let at = ybase + y; at > ybase && lines.get(at).isWrapped; at--) {
        const above = lines.get(at - 1);
        const isGap = !above.getString(service.cols - 1) && above.getWidth(service.cols - 1) > 0; // no room for a wide character
        count += service.cols - (isGap ? 1 : 0);
      }
      const line = lines.get(ybase + y);
      if (sizes.some((one) => one.cols === count)) line.replaceCells(x, line.length, buffers.normal.getNullCell());
    }

    let printing = null; // the row where the text began that is being printed
    const { scroll } = service;
    service.scroll = function (...args) {
      // A line made for a wider size can fill the last row: what it has printed by now is not old text.
      if (printing !== null) drew(printing, service.cols);
      settle();
      scrolled++;
      return scroll.apply(this, args);
    };
    terminal.parser.registerCsiHandler({ final: 'H' }, ([row, col = 1]) => {
      settle();
      const { normal } = buffers;
      if (!isAhead()) {
        const [one] = sizes;
        if (service.buffer === normal) reveal();
        if (service.buffer !== normal) for (const any of sizes) any.isKnown = false; // it can draw for a size there
        else if (normal.x === 0 && normal.y === one.rows - 1 && row === normal.y && col === one.cols && charAt(row - 1, col - 1)) goesBack = one.isKnown = true;
        return false;
      }
      const emptyRows = empty;
      reveal();
      if (goTo(Math.max(row, 1) - 1, Math.max(col, 1) - 1)) return true;
      if (row <= 1 && col <= 1 && sizes.length > 1) {
        const from = Math.max(0, normal.ybase - 2 * terminal.rows);
        if (!linesFrom(normal, from).some((one) => bare(one.translateToString(true)))) {
          // The first of all, not the one for the size. But one that drew as many empty rows as a size has was for that.
          const at = sizes.findIndex((one, i) => i > 0 && one.rows === emptyRows);
          if (at > 0) sizes.splice(0, at);
          drawn = isHidden ? { counts: [], dropped: null } : null; // its rows say it here too
          return false;
        }
        const dropped = sizes.shift();
        drawn = isHidden ? { counts: [], dropped } : null;
        Object.assign(sizes[0], { isKnown: true, isProven: false });
        before = { above: normal.ybase - from, lines: linesFrom(normal, from).map((one, i) => (from + i < normal.ybase ? one : one.clone())), ends: isOther() ? [] : null };
      }
      return false;
    });
    // The console writes a blank into the last column, goes one back, and writes there what
    // belongs there. xterm stands on that column still, so one back was the one before it: a
    // letter there was written over, and the last column stayed blank.
    const input = core._inputHandler;
    const { backspace, print, carriageReturn, lineFeed } = input;
    input.backspace = function () {
      const { buffer, cols } = service;
      if (buffer.x < cols || buffer.lines.get(buffer.ybase + buffer.y).getString(cols - 1).trim()) return backspace.call(this);
      buffer.x = cols - 1;
      return true;
    };
    input.print = function (data, start, end) {
      if (!isAhead()) return print.call(this, data, start, end);
      follow();
      const { normal } = buffers;
      const { x, y } = normal;
      const already = scrolled;
      if (last && end > start) {
        if (String.fromCodePoint(data[start]) === last) { start++; col++; }
        last = '';
      }
      printing = y;
      print.call(this, data, start, end);
      printing = null;
      drew(y, normal.x);
      empty = NaN;
      col += (normal.y - y + scrolled - already) * service.cols + normal.x - x;
      filled = null;
      behind = 0;
      saw();
    };
    input.carriageReturn = function () {
      if (!isAhead()) {
        if (drawn && service.buffer === buffers.normal) drawn.ended = countHere();
        return carriageReturn.call(this);
      }
      follow();
      filled = { x: behind || buffers.normal.x, count: col, isOver: false };
      behind = 0;
      last = '';
      isBack = false;
      for (const one of sizes) down(one, 0);
      col = 0;
      const result = carriageReturn.call(this);
      saw();
      return result;
    };
    input.lineFeed = function () {
      if (!isAhead()) {
        if (drawn && service.buffer === buffers.normal) tookLine(buffers.normal.x ? 0 : drawn.ended || 0);
        return lineFeed.call(this);
      }
      follow();
      const isThere = atStart && passLine();
      if (drawn) tookLine(filled && !filled.isOver ? filled.count : 0);
      if (filled && !filled.isOver) dropOld(filled.x);
      filled = filled && !filled.isOver ? { ...filled, isOver: true } : null;
      for (const one of sizes) down(one, 1);
      isBack = false;
      empty++;
      const result = isThere || lineFeed.call(this);
      saw();
      return result;
    };
    terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => { if (params.includes(25)) { isHidden = false; settle(); reveal(); } return false; });
    // The console of Windows 10 leaves out the question mark.
    for (const prefix of ['?', '']) terminal.parser.registerCsiHandler({ prefix, final: 'l' }, (params) => { if (params.includes(25)) isHidden = true; return false; });

    followed.set(terminal, {
      expect(cols, rows) {
        const next = sizes.length > 1 && sizes.at(-1);
        if (next && next.cols === cols && next.rows === rows) return; // that drawing is waited for already
        begin();
        last = '';
        due(cols, rows);
        // Main says it for a size it has from here, a column more, and back. A size that this terminal got since is on
        // its way there still: the console draws for that one later.
        const at = sizes.slice(0, -1).findLastIndex((one) => one.rows === rows && Math.abs(one.cols - cols) <= 1);
        sizes.splice(Math.max(at, 0) + 1, 0, sizes.pop());
      },
      stateOf: () => {
        if (!isOther()) lookNow();
        return { sizes: sizes.map((one) => ({ ...one })), seen, col, filled, behind, last, empty, atStart, isBack, goesBack, drawn, isHidden, before: before && { ...before, lines: pack.collect(before.lines) } };
      },
      resume(state, linkOf) {
        const { x, y } = buffers.normal;
        const atRest = { sizes: [{ cols: service.cols, rows: service.rows, row: y, isSure: true, isKnown: false, isProven: false }], seen: { x, y }, col: x, filled: null, behind: 0, last: '', empty: NaN, isBack: false, goesBack: false, before: null, drawn: null };
        ({ sizes, seen, col, filled, behind, last, empty, atStart = false, isBack, goesBack, before, drawn = null, isHidden = false } = state || atRest);
        const lines = before && pack.remembered(terminal, before.lines, linkOf);
        before = lines ? { ...before, lines } : null;
      },
    });
    return true;
  }

  // For a terminal whose lines go to another page as they are (terminal-carry.js), past all that
  // is followed here. The console knows nothing of it: it can still have the size of before,
  // so the page to come goes on where this one was, also in the middle of a drawing.
  const stateOf = (terminal) => followed.get(terminal)?.stateOf() || null;
  /** After the lines are in. state: from stateOf(), or null: the console has this size and draws nothing. linkOf: the number here of a link. */
  const resume = (terminal, state, linkOf) => { followed.get(terminal)?.resume(state, linkOf); };
  /**
   * The row that was on top is on top again. The text ends with its last line: where empty rows stood below
   * that, as after a clear, older lines were on the screen now, and the console drew over them.
   * before: { wrapped, ybase, y, cols } of the terminal it was in.
   */
  function keepTop(terminal, { wrapped, ybase, y, cols }) {
    const { _bufferService: service, _inputHandler: input } = terminal._core;
    const { normal } = service.buffers;
    if (service.buffer !== normal || normal.scrollTop > 0 || normal.scrollBottom < service.rows - 1) return;
    let lines = 0; // that begin below that row, down to the cursor
    for (let i = ybase + 1; i <= ybase + y; i++) if (!wrapped[i]) lines++;
    let top = normal.ybase + normal.y;
    for (;; top--) {
      while (top > 0 && normal.lines.get(top).isWrapped) top--;
      if (!lines-- || !top) break;
    }
    let first = ybase; // it can be in the middle of a line, which has other rows here
    while (first > 0 && wrapped[first]) first--;
    top += Math.floor((ybase - first) * cols / service.cols);
    for (let more = Math.min(top - normal.ybase, normal.y); more > 0; more--) {
      service.scroll(input._eraseAttrData());
      normal.y--;
    }
  }
  /** After they are in as text, where a drawing that is half done ends as xterm makes it, in a terminal of another width: the console prints on at the size of before until it hears of this one. */
  const resumeElsewhere = (terminal, state, before = null) => {
    if (!state) return;
    if (before && followed.has(terminal)) keepTop(terminal, before);
    const { cols, rows, buffer: { active: { cursorX: x, cursorY: y } } } = terminal;
    const due = { cols, rows, row: 0, isSure: false, isKnown: false, isProven: false };
    const isOnly = state.sizes.length === 1; // it has no other
    const sizes = state.sizes.map((one) => ({ ...one, isKnown: one.isKnown || isOnly, isProven: one.isProven || isOnly }));
    // The end of a full row is where that row ends here: its text takes several.
    const filled = state.filled && { ...state.filled, x: ((state.filled.x - 1) % cols) + 1 };
    resume(terminal, { ...state, sizes: [...sizes, due], seen: { x, y }, filled, behind: 0, last: '', atStart: !state.col, before: null, drawn: null });
  };

  /** Main gives the console a size that this terminal does not get: it draws for that one too. */
  const expect = (terminal, cols, rows) => { followed.get(terminal)?.expect(cols, rows); };

  return { attach, stateOf, resume, resumeElsewhere, expect, textOf, placeOf, cut };
});
