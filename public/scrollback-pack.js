'use strict';
// --- Scrollback in little memory ---
//
// xterm keeps twelve bytes for every column of every line, used or not: 18 MB
// for the 10,000 lines of one session at 150 columns. Nearly all of it is text
// that has scrolled out of view. Those lines are kept packed here, in about a
// tenth of that, and unpacked when something reads them.
//
// A packed line takes the place of xterm's own in the buffer and is one to all
// that use it (it inherits from it). It has no cells until its first cell is
// asked for (`_data`). Reading its text, as the search does, needs none at all.
// Nothing is rounded or dropped: a line that is unpacked is the line it was.
//
// Lines on the screen are left alone, and so is the alternate screen, which has
// no scrollback. Packing waits until the output has been parsed, and is done in
// short pieces. There is no public way to do this in xterm: when it looks other
// than expected, nothing is packed and the terminal works as before.
//
// Loaded before terminal-manager.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ScrollbackPack = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const PACK_AFTER_MS = 1000;
  // Each piece of work gives one block of memory, so a few lines are not worth one.
  const MIN_LINES = 64;
  const LINES_AT_ONCE = 500; // about 2 ms
  const SPARE_LINES = 500;   // under 1 MB at 150 columns, for all terminals together

  const EMPTY = 1 << 22;     // the content of a cell nothing was written to: no character, one column wide
  const REPEAT_FROM = 8;

  // What follows in a packed line. All but ATTRS and AGAIN have a count of two bytes after them.
  const ATTRS = 0;           // the colours from here on, twice four bytes
  const BYTES = 1;           // characters of one column, one byte each
  const SHORTS = 2;          // the same with two bytes
  const CELLS = 3;           // anything else (wide, combined, emoji), four bytes each
  const REPEAT = 4;          // one cell, that many times
  const AGAIN = 5;           // colours this line has had before, by their number in it, one byte: a few alternate in a line of code

  // The colours of the line that is packed or unpacked right now, by their number. None at all are number 0.
  const MOST_STYLES = 32; // each is compared with all of them: for a picture made of colored cells more would cost time and win nothing
  const fgs = new Uint32Array(MOST_STYLES), bgs = new Uint32Array(MOST_STYLES);
  let styles = 1;
  const noteStyle = (fg, bg) => { if (styles < MOST_STYLES) { fgs[styles] = fg; bgs[styles++] = bg; } };
  function styleNumber(fg, bg) {
    for (let i = 0; i < styles; i++) if (fgs[i] === fg && bgs[i] === bg) return i;
    return -1;
  }

  let bytes = new Uint8Array(64 * 1024);
  let size = 0;

  const put16 = (n) => { bytes[size++] = n; bytes[size++] = n >>> 8; };
  const put32 = (n) => { put16(n); put16(n >>> 16); };
  const get16 = (from, at) => from[at] | (from[at + 1] << 8);
  const get32 = (from, at) => (from[at] | (from[at + 1] << 8) | (from[at + 2] << 16) | (from[at + 3] << 24)) >>> 0;

  const kindOf = (content) => {
    if (content >>> 22 !== 1) return CELLS;
    const code = content & 0x3fffff;
    return code < 0x100 ? BYTES : code < 0x10000 ? SHORTS : CELLS;
  };

  /** Adds the cells to `bytes`. The empty ones at the end are only left out: the length of the line says they are there. */
  function encode(cells, length) {
    let end = length;
    while (end > 0 && cells[end * 3 - 3] === EMPTY && cells[end * 3 - 2] === 0 && cells[end * 3 - 1] === 0) end--;
    // At worst every cell has colours of its own.
    const most = size + 2 + end * 16;
    if (most > bytes.length) { const larger = new Uint8Array(most * 2); larger.set(bytes.subarray(0, size)); bytes = larger; }
    put16(end);
    let fg = 0;
    let bg = 0;
    styles = 1;
    for (let i = 0; i < end;) {
      if (cells[i * 3 + 1] !== fg || cells[i * 3 + 2] !== bg) {
        fg = cells[i * 3 + 1];
        bg = cells[i * 3 + 2];
        const known = styleNumber(fg, bg);
        if (known >= 0) { bytes[size++] = AGAIN; bytes[size++] = known; } else {
          bytes[size++] = ATTRS;
          put32(fg);
          put32(bg);
          noteStyle(fg, bg);
        }
      }
      const first = cells[i * 3];
      let kind = kindOf(first);
      let same = 1; // so many equal cells up to `to`
      let to = i + 1;
      for (; to < end && cells[to * 3 + 1] === fg && cells[to * 3 + 2] === bg; to++) {
        const content = cells[to * 3];
        if (content === cells[to * 3 - 3]) {
          if (++same < REPEAT_FROM) continue;
          to -= REPEAT_FROM - 1;
          break;
        }
        if (kindOf(content) !== kind) break;
        same = 1;
      }
      if (to === i) { // it begins with a repeated one
        kind = REPEAT;
        to = i + REPEAT_FROM;
        while (to < end && cells[to * 3] === first && cells[to * 3 + 1] === fg && cells[to * 3 + 2] === bg) to++;
      }
      bytes[size++] = kind;
      put16(to - i);
      if (kind === REPEAT) put32(first);
      else if (kind === BYTES) for (let n = i; n < to; n++) bytes[size++] = cells[n * 3];
      else if (kind === SHORTS) for (let n = i; n < to; n++) put16(cells[n * 3]);
      else for (let n = i; n < to; n++) put32(cells[n * 3]);
      i = to;
    }
  }

  /** The cells of the line that is packed at `at`, into `cells`. */
  function decode(from, at, length, cells) {
    const end = get16(from, at);
    at += 2;
    let fg = 0;
    let bg = 0;
    let to = 0;
    styles = 1;
    const cell = (content) => { cells[to++] = content; cells[to++] = fg; cells[to++] = bg; };
    while (to < end * 3) {
      const kind = from[at++];
      if (kind === ATTRS) { fg = get32(from, at); bg = get32(from, at + 4); at += 8; noteStyle(fg, bg); continue; }
      if (kind === AGAIN) { fg = fgs[from[at]]; bg = bgs[from[at++]]; continue; }
      const count = get16(from, at);
      at += 2;
      if (kind === REPEAT) { const content = get32(from, at); at += 4; for (let n = 0; n < count; n++) cell(content); }
      else if (kind === BYTES) for (let n = 0; n < count; n++) cell(EMPTY | from[at++]);
      else if (kind === SHORTS) for (let n = 0; n < count; n++, at += 2) cell(EMPTY | get16(from, at));
      else for (let n = 0; n < count; n++, at += 4) cell(get32(from, at));
    }
    fg = bg = 0;
    while (to < length * 3) cell(EMPTY);
    return cells;
  }

  const isBare = (object) => { for (const _ in object) return false; return true; };

  const terminals = new Set(); // the ones that are looked after
  const awake = new Set();     // packed lines that have their cells again
  const spare = [];            // lines that were packed, for the next ones: xterm writes over all of a recycled line
  let timer = 0;

  /** xterm's class of a line, or null when it is not the one this was written for. */
  let Line = null;
  let PackedLine = null;
  function learn(line) {
    if (Line) return line instanceof Line;
    const Base = line && line.constructor;
    try {
      const probe = new Base(3);
      const own = ['_data', '_combined', '_extendedAttrs', 'length', 'isWrapped'];
      if (Object.keys(probe).sort().join() !== own.sort().join() || !(probe._data instanceof Uint32Array) || probe._data.length !== 9) return false;
      if ([0, 3, 6].some((i) => probe._data[i] !== EMPTY || probe._data[i + 1] || probe._data[i + 2])) return false;
      for (const name of ['resize', 'cleanupMemory', 'copyFrom', 'translateToString', 'getTrimmedLength', 'getNoBgTrimmedLength']) {
        if (typeof Base.prototype[name] !== 'function') return false;
      }
    } catch { return false; }
    Line = Base;
    PackedLine = definePackedLine(Base);
    return true;
  }

  function definePackedLine(Base) {
    let scratch = new Uint32Array(0);

    class Packed {
      constructor(line, block, at) {
        this._block = block;
        this._at = at;
        this._cells = null;
        this._some = isBare(line._combined) ? null : line._combined;
        this._more = isBare(line._extendedAttrs) ? null : line._extendedAttrs;
        this._token = 0; // changed()
        this.length = line.length;
        this.isWrapped = line.isWrapped;
      }

      get _data() {
        if (!this._cells) {
          this._cells = decode(this._block, this._at, this.length, new Uint32Array(this.length * 3));
          noteAwake(this);
        }
        return this._cells;
      }
      set _data(cells) { this._cells = cells; noteAwake(this); }
      get _combined() { return this._some || (this._some = {}); }
      set _combined(object) { this._some = object; }
      get _extendedAttrs() { return this._more || (this._more = {}); }
      set _extendedAttrs(object) { this._more = object; }

      /** Only for as long as xterm reads the whole line: nothing is left behind. */
      _read(method, args) {
        if (this._cells) return method.apply(this, args);
        if (scratch.length < this.length * 3) scratch = new Uint32Array(this.length * 3);
        this._cells = decode(this._block, this._at, this.length, scratch);
        try { return method.apply(this, args); } finally { this._cells = null; }
      }
      translateToString(...args) { return this._read(Base.prototype.translateToString, args); }
      getTrimmedLength() { return this._read(Base.prototype.getTrimmedLength, []); }
      getNoBgTrimmedLength() { return this._read(Base.prototype.getNoBgTrimmedLength, []); }

      /** A wider window gives every line more empty cells, and those take no room. */
      resize(cols, fill) {
        if (!this._cells && cols === this.length) return false;
        const isPlain = fill.content === EMPTY && fill.fg === 0 && fill.bg === 0;
        if (this._cells || cols < this.length || !isPlain) return Base.prototype.resize.call(this, cols, fill);
        this.length = cols;
        return false;
      }
      cleanupMemory() { return this._cells ? Base.prototype.cleanupMemory.call(this) : 0; }

      _repack(block, at) {
        this._block = block;
        this._at = at;
        this._token = 0;
        this._sleep();
      }
      _sleep() {
        this._cells = null;
        if (this._some && isBare(this._some)) this._some = null;
        if (this._more && isBare(this._more)) this._more = null;
      }
    }
    Object.setPrototypeOf(Packed.prototype, Base.prototype);
    return Packed;
  }

  function noteAwake(line) {
    awake.add(line);
    schedule();
  }

  function schedule(ms = PACK_AFTER_MS) {
    if (!timer) timer = setTimeout(work, ms);
  }

  const normalOf = (terminal) => terminal._core?._bufferService?.buffers?.normal;

  /**
   * Once the buffer is full, xterm writes the next line into the one that has
   * gone out at the top. That is a packed one, so it gets one of its own: one
   * that was packed since. New memory for each line cost more than all the
   * packing. With more output than work() keeps up with, the lines that have
   * just left the screen are packed here.
   */
  function handOutFreshLines(buffer) {
    const { lines } = buffer;
    if (Object.hasOwn(lines, 'recycle')) return;
    const { recycle } = lines;
    lines.recycle = function () {
      const line = recycle.call(this);
      if (!(line instanceof PackedLine)) return line;
      awake.delete(line);
      if (!spare.length) packNew(buffer, LINES_AT_ONCE);
      const fresh = spare.pop() || new Line(0);
      this.set(this.length - 1, fresh);
      return fresh;
    };
  }

  /** The first of the lines above the screen that are not packed yet, and the one after the last. */
  function unpacked({ lines, ybase }) {
    let from = ybase;
    while (from > 0 && lines.get(from - 1) instanceof Line && !(lines.get(from - 1) instanceof PackedLine)) from--;
    return { from, to: ybase };
  }

  /** Packs up to `most` lines of one terminal. How many it packed. */
  function packNew(buffer, most) {
    const { from, to } = unpacked(buffer);
    if (to - from < MIN_LINES) return 0;
    const { lines } = buffer;
    handOutFreshLines(buffer);
    const count = Math.min(most, to - from);
    const places = new Array(count);
    size = 0;
    for (let i = 0; i < count; i++) {
      const line = lines.get(from + i);
      places[i] = size;
      encode(line._data, line.length);
    }
    const block = bytes.slice(0, size);
    for (let i = 0; i < count; i++) {
      const line = lines.get(from + i);
      lines.set(from + i, new PackedLine(line, block, places[i]));
      if (spare.length < SPARE_LINES) spare.push(line);
    }
    return count;
  }

  /** The lines around what each terminal shows: they would be asked for again at once. */
  function linesInView() {
    const near = new Set();
    for (const terminal of terminals) {
      const { lines, ydisp } = normalOf(terminal);
      const to = Math.min(lines.length, ydisp + 2 * terminal.rows);
      for (let i = Math.max(0, ydisp - terminal.rows); i < to; i++) near.add(lines.get(i));
    }
    return near;
  }

  function packAwake(most) {
    if (!awake.size) return 0;
    const near = linesInView();
    const lines = [];
    for (const line of awake) {
      if (near.has(line)) continue;
      lines.push(line);
      if (lines.length === most) break;
    }
    const places = [];
    size = 0;
    for (const line of lines) {
      const at = size;
      const isSame = isAsPacked(line);
      if (isSame) size = at; // it was only read
      places.push(isSame ? -1 : at);
    }
    const block = bytes.slice(0, size);
    lines.forEach((line, i) => { if (places[i] < 0) line._sleep(); else line._repack(block, places[i]); awake.delete(line); });
    return lines.length;
  }

  /** Has a packed line that has its cells again still those it was packed with? They are in `bytes` afterwards, from `size` on. */
  function isAsPacked(line) {
    const start = size;
    encode(line._cells, line.length);
    const { _block: block, _at: at } = line;
    for (let i = start; i < size; i++) if (bytes[i] !== block[at + i - start]) return false;
    return true;
  }

  function work() {
    timer = 0;
    let left = LINES_AT_ONCE;
    for (const terminal of terminals) {
      if (left <= 0) break;
      left -= packNew(normalOf(terminal), left);
    }
    if (left > 0) left -= packAwake(left);
    if (left <= 0) schedule(0);
  }

  /** Looks after the scrollback of this terminal until it is disposed of. False when its xterm is another one than expected. */
  function attach(terminal) {
    const buffer = normalOf(terminal);
    if (!buffer?.lines?.get || typeof buffer.lines.recycle !== 'function' || !learn(buffer.lines.get(0))) return false;
    terminals.add(terminal);
    terminal.onWriteParsed(() => {
      if (timer) return;
      const { lines, ybase } = normalOf(terminal);
      if (ybase >= MIN_LINES && !(lines.get(ybase - MIN_LINES) instanceof PackedLine)) schedule();
    });
    terminal.loadAddon({ activate() {}, dispose() { terminals.delete(terminal); } });
    return true;
  }

  // --- Lines for the terminal of another page (terminal-carry.js) ---

  /** Where the packed line that begins at `at` ends. */
  function endOf(from, at) {
    let left = get16(from, at);
    at += 2;
    while (left > 0) {
      const kind = from[at++];
      if (kind === ATTRS) { at += 8; continue; }
      if (kind === AGAIN) { at++; continue; }
      const count = get16(from, at);
      left -= count;
      at += 2 + (kind === REPEAT ? 4 : kind === BYTES ? count : kind === SHORTS ? count * 2 : count * 4);
    }
    return at;
  }

  const isAsleep = (line) => line instanceof PackedLine && !line._cells;
  const MOST_KEPT_BYTES = 1024 * 1024;

  /**
   * These lines as numbers and text alone, or null when they are not xterm's as it was
   * expected. at: where each begins in `bytes`; some, more: [line, { column: … }] of characters
   * that are several, and of [style, link] of cells with a style of the underline or a link.
   */
  function collect(lines) {
    if (!Line || !lines.every((line) => line instanceof Line)) return null;
    const count = lines.length;
    const at = new Uint32Array(count), lengths = new Uint32Array(count), wrapped = new Uint8Array(count);
    const some = [], more = [];
    size = 0;
    for (let i = 0; i < count;) {
      const first = lines[i];
      if (!isAsleep(first)) { at[i++] = size; encode(first._data, first.length); continue; }
      // They lie one behind the other in their block, and are copied in one go.
      let to = i;
      let last = first;
      do { at[to] = size + last._at - first._at; to++; } while (to < count && isAsleep(lines[to]) && lines[to]._block === first._block && lines[to]._at > last._at && (last = lines[to]));
      const part = first._block.subarray(first._at, endOf(last._block, last._at));
      if (size + part.length > bytes.length) { const larger = new Uint8Array((size + part.length) * 2); larger.set(bytes.subarray(0, size)); bytes = larger; }
      bytes.set(part, size);
      size += part.length;
      i = to;
    }
    lines.forEach((line, i) => {
      lengths[i] = line.length;
      wrapped[i] = line.isWrapped ? 1 : 0;
      const isPacked = line instanceof PackedLine;
      const [combined, extended] = isPacked ? [line._some, line._more] : [line._combined, line._extendedAttrs];
      if (combined && !isBare(combined)) some.push([i, { ...combined }]);
      if (extended && !isBare(extended)) more.push([i, Object.fromEntries(Object.entries(extended).map(([x, one]) => [x, [one.ext, one.urlId]]))]);
    });
    const all = bytes.slice(0, size);
    if (bytes.length > MOST_KEPT_BYTES) bytes = new Uint8Array(64 * 1024);
    return { bytes: all, at, lengths, wrapped, some, more };
  }

  // Each packed line that was told of has a number of its own, for as long as nothing is written into it.
  let lastToken = 0;
  const signOf = (line) => (line._token ? line._token * 2 + (line.isWrapped ? 1 : 0) : 0);

  /**
   * Which lines above the screen are new since the last time (public/crash-copy.js). had: the signs of
   * those of then. Returns { gone, same, to, signs }: so many have left at the top, so many after them are
   * as they were, and those from there up to line `to` are new. signs: `had` for the next time. The lines
   * from `to` on are not packed yet. Null when the terminal is not looked after.
   */
  function changed(terminal, had) {
    if (!terminals.has(terminal)) return null;
    const { lines, ybase } = normalOf(terminal);
    let to = 0;
    for (; to < ybase && lines.get(to) instanceof PackedLine; to++) {
      const line = lines.get(to);
      if (!line._cells) continue;
      size = 0;
      if (!isAsPacked(line)) { line._block = bytes.slice(0, size); line._at = 0; line._token = 0; }
    }
    const first = to ? signOf(lines.get(0)) : 0;
    let gone = first ? had.indexOf(first) : -1;
    if (gone < 0) gone = had.length;
    let same = 0;
    while (same < to && gone + same < had.length && signOf(lines.get(same)) === had[gone + same]) same++;
    const signs = had.slice(gone, gone + same);
    for (let i = same; i < to; i++) {
      const line = lines.get(i);
      if (!line._token) line._token = ++lastToken;
      signs.push(signOf(line));
    }
    return { gone, same, to, signs };
  }

  /** Packs some of the lines that have left the screen now, and not when it is time. How many are left. */
  function packSome(terminal) {
    const buffer = normalOf(terminal);
    packNew(buffer, LINES_AT_ONCE);
    const { from, to } = unpacked(buffer);
    return to - from;
  }

  /** The lines of collect() for this terminal: packed before line `screen`, and with their cells from there on. Null when it is not looked after. */
  function restore(terminal, { bytes: from, at, lengths, wrapped, some, more }, screen, makeExtended) {
    if (!terminals.has(terminal)) return null;
    const combined = new Map(some);
    const extended = new Map(more.map(([i, cells]) => [i, Object.fromEntries(Object.entries(cells).map(([x, [ext, link]]) => [x, makeExtended(ext, link)]))]));
    const made = new Array(at.length);
    let block = null;
    let start = 0;
    for (let i = 0; i < at.length; i++) {
      const line = { length: lengths[i], isWrapped: !!wrapped[i], _combined: combined.get(i) || {}, _extendedAttrs: extended.get(i) || {} };
      if (i >= screen) { made[i] = Object.assign(new Line(0), line, { _data: decode(from, at[i], line.length, new Uint32Array(line.length * 3)) }); continue; }
      // In blocks as work() makes them: one goes when the last of its lines is gone.
      if (i % LINES_AT_ONCE === 0) { start = at[i]; block = from.slice(start, at[i + LINES_AT_ONCE] ?? from.length); }
      made[i] = new PackedLine(line, block, at[i] - start);
    }
    handOutFreshLines(normalOf(terminal));
    return made;
  }

  /** The lines of collect() that stand in no buffer: what console-redraw.js and replaced-screen.js remember. linkOf: the number here of a link. */
  function remembered(terminal, carried, linkOf = () => 0) {
    const Extended = terminal._core._inputHandler?._curAttrData?.extended?.constructor;
    return Extended && carried ? restore(terminal, carried, 0, (ext, id) => new Extended(ext, linkOf(id))) : null;
  }

  /** Reads the lines of collect() one by one, by their number. */
  function reader({ bytes: from, at, lengths, wrapped, some, more }) {
    const [combined, extended] = [new Map(some), new Map(more)];
    return (i) => ({
      length: lengths[i], isWrapped: !!wrapped[i], _data: decode(from, at[i], lengths[i], new Uint32Array(lengths[i] * 3)), _combined: combined.get(i) || {},
      _extendedAttrs: Object.fromEntries(Object.entries(extended.get(i) || {}).map(([x, [ext, link]]) => [x, { underlineStyle: (ext >> 26) & 7, underlineColor: ext & 0x3ffffff, urlId: link }])),
    });
  }

  /** What the lines above the screen take, for a measurement: { lines, packed, awake }. */
  function count(terminal) {
    const { lines, ybase } = normalOf(terminal);
    const found = { lines: ybase, packed: 0, awake: 0 };
    for (let i = 0; i < ybase; i++) {
      const line = lines.get(i);
      if (PackedLine && line instanceof PackedLine) { found.packed++; if (awake.has(line)) found.awake++; }
    }
    return found;
  }

  return { attach, collect, restore, remembered, reader, changed, packSome, count, work, PACK_AFTER_MS, MIN_LINES, LINES_AT_ONCE };
});
