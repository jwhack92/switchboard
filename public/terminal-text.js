'use strict';
// --- The text of a terminal in one go ---
//
// xterm's serialize addon turns a terminal into text for another page: at a move to another
// window, a reload, a window that closes. It builds an object for every cell and asks it some
// thirty questions. For 10,000 lines that took 0.6 s, in which the page stood still, and at a
// reload that came once for each session. There the time ran out (leave-text.js), and the
// sessions that were left over lost what was above the last 256 KB.
//
// This reads the numbers of a line instead, and looks at the style only where it changes. The
// rules are those of StringSerializeHandler in @xterm/addon-serialize, and the text is the same
// to the letter but for two faults of it, which lost something of the screen (`repairs`).
// test/terminal-text.test.js compares the two. A packed line (scrollback-pack.js) is read
// without getting its cells back for good.
//
// When xterm looks other than expected, the addon does it as before.
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TerminalText = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  // How xterm keeps a cell: three numbers, `content`, `fg` and `bg` (common/buffer/Constants.ts).
  const CODE = 0x1fffff, COMBINED = 0x200000, WIDTH_SHIFT = 22;
  const MODE = 0x3000000, P16 = 0x1000000, P256 = 0x2000000, RGB = 0x3000000;
  const INVERSE = 0x4000000, BOLD = 0x8000000, UNDERLINE = 0x10000000, BLINK = 0x20000000, INVISIBLE = 0x40000000, STRIKE = 0x80000000;
  const ITALIC = 0x4000000, DIM = 0x8000000, EXTENDED = 0x10000000, OVERLINE = 0x40000000;

  /** Mode and color as one number, that is the same for the same color. */
  function colorOf(word) {
    const mode = word & MODE;
    if (mode === P16 || mode === P256) return mode | (word & 0xff);
    return mode === RGB ? mode | (word & 0xffffff) : 0;
  }
  // As xterm counts it: a style of the underline of its own is 1, a plain one is its bit.
  const underlineOf = (fg, bg, extended) => (bg & EXTENDED && extended?.underlineStyle ? 1 : fg & UNDERLINE);

  /** What a color becomes in a sequence. base: 30 for the text, 40 for the ground. */
  function colorCodes(color, base) {
    const mode = color & MODE;
    if (mode === RGB) return `${base + 8};2;${(color >>> 16) & 0xff};${(color >>> 8) & 0xff};${color & 0xff}`;
    const n = color & 0xff;
    if (!mode) return `${base + 9}`;
    if (n >= 16) return `${base + 8};5;${n}`;
    return `${n & 8 ? base + 60 + (n & 7) : base + (n & 7)}`;
  }

  // Where the addon is wrong. 22 ends bold and dim, also when only one of them ends. And a gap is a
  // move to the right, which does not leave a row that is full: what came after it was written over
  // the last character, in the next row or in a window of another width. Spaces go on in the next row.
  // False only to compare with the addon.
  let repairs = true;

  const fgFlags = INVERSE | BOLD | BLINK | INVISIBLE | STRIKE, bgFlags = OVERLINE | ITALIC | DIM;
  const looksSame = (from, fg, bg, underline) => underline === from.underline
    && !((fg ^ from.fg) & fgFlags) && !((bg ^ from.bg) & bgFlags) && colorOf(fg) === colorOf(from.fg) && colorOf(bg) === colorOf(from.bg);

  const fromPlain = new Map(); // fg → what leads to it from no style at all, which is asked for with every word in a color
  const MOST_KEPT = 5000;

  /** The numbers of the sequence that leads from one style to another, '' when they look the same. */
  function between(from, fg, bg, underline) {
    if (looksSame(from, fg, bg, underline)) return '';
    if (fg === 0 && bg === 0) return from.fg === 0 && from.bg === 0 ? '' : '0';
    if (bg !== 0 || from.fg !== 0 || from.bg !== 0 || from.underline) return codesOf(from, fg, bg, underline);
    let codes = fromPlain.get(fg);
    if (codes === undefined) {
      if (fromPlain.size >= MOST_KEPT) fromPlain.clear();
      fromPlain.set(fg, codes = codesOf(from, fg, bg, underline));
    }
    return codes;
  }

  function codesOf(from, fg, bg, underline) {
    const codes = [];
    const flag = (is, was, on, off) => { if (is !== was) codes.push(is ? on : off); };
    const [fgColor, bgColor] = [colorOf(fg), colorOf(bg)];
    if (fgColor !== colorOf(from.fg)) codes.push(colorCodes(fgColor, 30));
    if (bgColor !== colorOf(from.bg)) codes.push(colorCodes(bgColor, 40));
    flag(fg & INVERSE, from.fg & INVERSE, 7, 27);
    flag(fg & BOLD, from.fg & BOLD, 1, 22);
    flag(underline, from.underline, 4, 24);
    flag(bg & OVERLINE, from.bg & OVERLINE, 53, 55);
    flag(fg & BLINK, from.fg & BLINK, 5, 25);
    flag(fg & INVISIBLE, from.fg & INVISIBLE, 8, 28);
    flag(bg & ITALIC, from.bg & ITALIC, 3, 23);
    flag(bg & DIM, from.bg & DIM, 2, 22);
    flag(fg & STRIKE, from.fg & STRIKE, 9, 29);
    if (repairs && codes.includes(22)) { // it may have come after the 1, and the one that goes on was on before
      if (fg & BOLD) codes.push(1);
      if (bg & DIM) codes.push(2);
    }
    return codes.join(';');
  }

  /** What of a style one sees on a space as well, as the numbers that turn it on. */
  const seenOnSpace = ({ fg, bg, underline }) => [underline && 4, fg & INVERSE && 7, fg & STRIKE && 9, bg & OVERLINE && 53].filter(Boolean).join(';');

  /** Runs read(line) while the line has its cells: a packed one has them only for that time. */
  const withCells = (line, read) => (line._read ? line._read(read, []) : read());

  const cellAt = (line, at) => withCells(line, () => {
    const { _data, _combined } = line;
    const content = _data[at * 3];
    return { width: content >> WIDTH_SHIFT, hasText: content & COMBINED ? !!_combined[at] : (content & CODE) !== 0, ground: colorOf(_data[at * 3 + 2]) };
  });

  // The text as it grows, one number for each UTF-16 unit: as a string that grows it left so much
  // behind that cleaning up took longer than the reading.
  let units = new Uint16Array(0);
  let size = 0;
  let letGo = 0;
  function room(more) {
    if (size + more <= units.length) return;
    const larger = new Uint16Array(Math.max((size + more) * 2, 1 << 20));
    larger.set(units.subarray(0, size));
    units = larger;
  }
  function put(text) {
    room(text.length);
    for (let i = 0; i < text.length; i++) units[size++] = text.charCodeAt(i);
  }

  const decoder = new TextDecoder('utf-16le', { ignoreBOM: true });
  /** For half a character, which the decoder would replace. */
  function inPieces() {
    let text = '';
    for (let from = 0; from < size; from += 8192) text += String.fromCharCode.apply(null, units.subarray(from, Math.min(size, from + 8192)));
    return text;
  }

  const PLAIN = { fg: 0, bg: 0, underline: 0 };
  const linkCodes = (link) => `\x1b]8;${link?.id ? `id=${link.id}` : ''};${link?.uri || ''}\x07`;
  /** The sequences for a kind of underline and its color, '' for a plain one. A link is underlined in its own way. */
  function kindCodes(extended) {
    if (!extended?.kind || extended.link) return '';
    const color = colorOf(extended.color);
    const n = color & MODE && (color & MODE) !== RGB ? `58;5;${color & 0xff}` : colorCodes(color, 50); // it has no short form
    return (extended.kind > 1 ? `\x1b[4:${extended.kind}m` : '') + (color ? `\x1b[${n}m` : '');
  }

  /**
   * Rows `first` to `last` of the buffer. The names are those of the addon where there is one.
   * more: for a terminal of another width (terminal-carry.js), also what the addon leaves out:
   *   extendedAt(line, x)   { kind, color, link: { uri, id } } of the underline and the link of a cell that has one
   *   now                   the same for what is printed next
   * The cursor gets to its character there and not to its row, as lines take more rows. It is
   * saved there: ESC 8 can't take it behind a full row.
   */
  function textOfRows(terminal, buffer, lines, first, last, more = null) {
    const { rows, cols } = terminal;
    const style = { fg: 0, bg: 0, underline: 0 }; // the one the text has reached
    let styled = false;
    let ground = 0; // of the cells that a new line begins with
    let empty = 0; // cells without a character since the last one with
    let cursorRow = first, cursorCol = 0, contentRow = first, contentCol = 0;
    const ends = []; // where the text of each row ends, before the break
    let isWhole = true; // no half of a character in it
    let link = null, kind = '', isTouched = false; // only with `more`. isTouched: a style came after the kind of underline
    const goesOn = (y) => y < last && lines.get(y + 1).isWrapped;
    const cursorAt = more ? buffer.baseY + buffer.cursorY : -1;
    let isSaved = false;
    size = 0;

    function putMore(fg, bg, underline, extended) {
      if ((extended?.link || null) !== link) put(linkCodes(link = extended?.link || null));
      const codes = kindCodes(extended);
      if (codes !== kind || (kind && isTouched)) put(`\x1b[0m\x1b[${codesOf(PLAIN, fg, bg, underline)}m${codes}`);
      kind = codes;
      isTouched = false;
    }

    /** The cursor is `behind` cells to the right of what is written. */
    function saveCursor(behind = 0) {
      put(`${behind ? `\x1b[${behind}C` : ''}\x1b7`);
      isSaved = true;
    }

    const putEmpty = () => {
      if (link) put(linkCodes(link = null));
      isTouched = true;
      if (repairs) {
        const seen = seenOnSpace(style);
        if (seen) put('\x1b[24;27;29;55m');
        room(empty);
        units.fill(32, size, size += empty);
        if (seen) put(`\x1b[${seen}m`);
        empty = 0;
        return;
      }
      if (colorOf(style.bg) !== ground) put(`\x1b[${empty}X`);
      put(`\x1b[${empty}C`);
      empty = 0;
    };

    function readRow(line, y, end) {
      const cells = line._data;
      room(end * 2);
      // After a return a new line comes next, and that must leave the line, however many rows it takes.
      const cursorX = y === cursorAt && (buffer.cursorX > 0 || goesOn(y)) ? buffer.cursorX : -1;
      const isSomeLeft = (x) => { for (; x < end; x++) if (cells[x * 3] & (CODE | COMBINED)) return true; return false; };
      for (let x = 0, at = 0; x < end; x++, at += 3) {
        const content = cells[at];
        const width = content >> WIDTH_SHIFT;
        if (x === cursorX && isSomeLeft(x)) { if (empty > 0) putEmpty(); saveCursor(); room((end - x) * 2); }
        if (width === 0) continue; // behind a wide character
        const fg = cells[at + 1] | 0, bg = cells[at + 2] | 0;
        const isEmpty = (content & (CODE | COMBINED)) === 0;
        if (fg !== style.fg || bg !== style.bg || bg & EXTENDED) {
          const underline = underlineOf(fg, bg, bg & EXTENDED ? line._extendedAttrs[x] : null);
          const isOther = isEmpty ? colorOf(bg) !== colorOf(style.bg) : !looksSame(style, fg, bg, underline);
          const codes = isOther ? between(style, fg, bg, underline) : '';
          if (isEmpty ? isOther : codes !== '') {
            if (empty > 0) putEmpty();
            contentRow = cursorRow = y;
            contentCol = cursorCol = x;
            put(`\x1b[${codes}m`);
            room((end - x) * 2);
            style.fg = fg;
            style.bg = bg;
            style.underline = underline;
            styled = isTouched = true;
          }
        }
        if (isEmpty) { empty += width; continue; }
        if (empty > 0) { putEmpty(); room((end - x) * 2); }
        if (more) { putMore(fg, bg, style.underline, bg & EXTENDED ? more.extendedAt(line, x) : null); room((end - x) * 2); }
        const code = content & CODE;
        if (content & COMBINED) { const chars = line._combined[x]; put(chars); if (!chars.isWellFormed()) isWhole = false; room((end - x) * 2); }
        else if (code < 0x10000) { units[size++] = code; if ((code & 0xf800) === 0xd800) isWhole = false; }
        else { units[size++] = 0xd7c0 + (code >> 10); units[size++] = 0xdc00 + (code & 0x3ff); }
        contentRow = cursorRow = y;
        contentCol = cursorCol = x + width;
      }
    }

    for (let y = first; y <= last; y++) {
      const line = lines.get(y);
      const end = y === last && !more ? Math.min(cols, line.length) : line.length;
      withCells(line, () => readRow(line, y, end));
      if (empty > 0 && colorOf(style.bg) !== ground) put(`\x1b[${empty}X`);
      if (y === cursorAt && !isSaved) {
        if (!buffer.cursorX && !goesOn(y)) put('\r');
        saveCursor(goesOn(y) || !buffer.cursorX ? 0 : Math.max(0, buffer.cursorX - (end - empty)));
      }
      ends.push(size);
      if (y < last) {
        if (y - first >= rows) ground = styled ? colorOf(style.bg) : cellAt(lines.get(0), 0).ground;
        const next = lines.get(y + 1);
        if (!next.isWrapped) {
          put('\r\n');
          cursorRow = y + 1;
          cursorCol = 0;
        } else {
          const [end, beforeEnd, begin] = [cellAt(line, line.length - 1), cellAt(line, line.length - 2), cellAt(next, 0)];
          const isWide = begin.width > 1;
          const fits = begin.hasText && isWide ? empty <= 1 : empty <= 0;
          const holds = (cell) => (cell.hasText || cell.width === 0) && end.ground === begin.ground;
          const isFull = fits && (holds(end) || (isWide && holds(beforeEnd) && beforeEnd.ground === begin.ground));
          if (!isFull) {
            put(`${'-'.repeat(empty + 1)}\x1b[1D\x1b[1X`);
            if (empty > 0) put(`\x1b[A\x1b[${line.length - empty}C\x1b[${empty}X\x1b[${line.length - empty}D\x1b[B`);
            contentRow = cursorRow = y + 1;
            contentCol = cursorCol = 0;
          }
        }
      }
      empty = 0;
    }

    if (more || buffer.length - first <= rows) { // the empty rows at the end are left out
      const count = Math.min(ends.length, contentRow + 1 - first);
      size = count > 0 ? ends[count - 1] : 0;
      cursorCol = contentCol;
      cursorRow = contentRow;
    }
    if (more) {
      const below = cursorAt - contentRow;
      if (link) put(linkCodes(null));
      put(below > 0 ? `${'\r\n'.repeat(below)}\x1b[${buffer.cursorX + 1}G\x1b7` : '\x1b8');
      const now = terminal._core._inputHandler._curAttrData;
      const underline = underlineOf(now.fg, now.bg, more.now && { underlineStyle: more.now.kind });
      link = null;
      kind = '';
      put(`\x1b[0m\x1b[${codesOf(PLAIN, now.fg, now.bg, underline)}m`);
      putMore(now.fg, now.bg, underline, more.now);
      return textSoFar(isWhole);
    }
    const down = buffer.baseY + buffer.cursorY - cursorRow;
    const right = buffer.cursorX - cursorCol;
    if (down) put(`\x1b[${Math.abs(down)}${down > 0 ? 'B' : 'A'}`);
    if (right) put(`\x1b[${Math.abs(right)}${right > 0 ? 'C' : 'D'}`);
    const now = terminal._core._inputHandler._curAttrData;
    const codes = between(style, now.fg | 0, now.bg | 0, underlineOf(now.fg, now.bg, now.extended));
    if (codes) put(`\x1b[${codes}m`);

    return textSoFar(isWhole);
  }

  function textSoFar(isWhole) {
    const text = isWhole ? decoder.decode(units.subarray(0, size)) : inPieces();
    // The next terminal of a page that goes comes in the same moment. After that the memory is given back.
    letGo ||= setTimeout(() => { letGo = 0; units = new Uint16Array(0); });
    return text;
  }

  /** The sequence for the colors and styles that what comes next is printed in, '' when it is none. */
  function styleNow(terminal) {
    const { fg, bg, extended } = terminal._core._inputHandler._curAttrData;
    const codes = between({ fg: 0, bg: 0, underline: 0 }, fg | 0, bg | 0, underlineOf(fg, bg, extended));
    return codes && `\x1b[${codes}m`;
  }

  /** The serialize addon of one terminal, once it is loaded. False when it is another one than expected. */
  function attach(addon, { asAddon = false } = {}) {
    const slow = addon?._serializeBufferByRange;
    if (typeof slow !== 'function') return false;
    addon._serializeBufferByRange = function (terminal, buffer, range, ...more) {
      const lines = buffer._buffer?.lines;
      const { start, end } = range;
      // The last line is on the screen, and so never packed.
      const isKnown = typeof lines?.get === 'function' && lines.get(lines.length - 1)?._data instanceof Uint32Array
        && terminal._core?._inputHandler?._curAttrData && Number.isInteger(start) && Number.isInteger(end) && !more[0];
      if (isKnown) {
        repairs = !asAddon;
        try { return textOfRows(terminal, buffer, lines, start, end); } catch (err) { console.warn('[terminal] its text is read by xterm', err); }
      }
      return slow.call(this, terminal, buffer, range, ...more);
    };
    return true;
  }

  return { attach, textOfRows, styleNow };
});
