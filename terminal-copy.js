'use strict';
// terminal-copy.js: what main has of a terminal for the time its page is gone without a word.
//
// A page that is loaded again hands its terminals over (public/leave-text.js). One that
// crashed, or hung and was ended, can't. So while it runs it tells main now and then what is
// new in them (public/crash-copy.js), as the lines are kept there anyway: packed. Here they
// are put behind those of before. With the output since then, which session-handover.js keeps,
// that is all of the terminal, and it goes to the next page like one that was handed over.
//
//   takeIn(session, message)   false: it does not fit what is here, and the page has to send all of it
//   snapshotOf(copy)           a snapshot as session-handover.js knows them
//
// A message is { isNew, had, gone, same, pieces, lengths, rows, text, isHalf, mark }:
//   had      so many lines main has by now; isNew: none that are worth anything
//   gone     so many of them have left the terminal at the top
//   same     so many after those are as they were. What came behind them here is another text now
//   pieces   the lines after them, at most some hundred in each: public/scrollback-pack.js collect(), and links
//   lengths  of all these lines, [length, how many]: a wider window changes each of them
//   rows     the lines that still change, and all else (public/terminal-carry.js)
//
// LOST: the next page has every line with its colors, links and breaks, the screen, the cursor and
// the modes. This alone can be another one after a crash, as only the page knew it since its last word:
//   - the place one had scrolled to is that of up to four seconds before, and what was selected that of then;
//   - a character of several parts, with a new size between them, is two: a sequence says the size;
//   - with line wrap off, parts of an emoji at the edge that came in several pieces: xterm itself
//     makes something else of them when they come as one;
//   - a size that main gave the console and not the terminal, so that a program draws itself again:
//     the page does not wait for that drawing (public/console-redraw.js expect());
//   - what a program asked the terminal while the page hung gets no answer: nobody knows whether it had one,
//     and a second one would be typed into the program.
// The random terminals of test-support/carried-terminals.js leave out the first four. Of some thousand others one
// differs, never in its text without insert mode: output comes in one piece now, and then a full row can keep blank
// cells behind the edge, and emoji in insert mode stand another way. A link that was left on over a cleared screen
// can lose its address.
// And when more than 4 MB were printed since its last word (a flood, or a page that hung), only the
// last 4 MB of them are there, below the lines of then. The program draws its screen again then.
//
// The lines are deflated on another thread, one piece at a time. That makes a third or less of them.

const zlib = require('zlib');
const { sizeMark } = require('./output-tail');

const WORTH_IT = 2048; // bytes
const MOST_LINES = 100000; // in one message, or in all: a terminal has 10,000

const isCount = (n) => Number.isInteger(n) && n >= 0 && n <= MOST_LINES;
const isPiece = (piece) => piece?.bytes instanceof Uint8Array && piece.at instanceof Uint32Array && piece.wrapped instanceof Uint8Array
  && piece.at.length === piece.wrapped.length && Array.isArray(piece.some) && Array.isArray(piece.more) && Array.isArray(piece.links);

const waiting = []; // pieces that are to be deflated
let isBusy = false;

function deflateNext() {
  if (isBusy) return;
  const piece = waiting.shift();
  if (!piece) return;
  if (piece.isGone) { deflateNext(); return; }
  isBusy = true;
  zlib.deflateRaw(piece.bytes, { level: 1 }, (err, packed) => {
    isBusy = false;
    if (!err && packed.length < piece.bytes.length) {
      piece.size = piece.bytes.length;
      // zlib's own can lie in a larger block, and so does what Buffer.from() makes: 64 KB for each since Electron 44.
      piece.packed = Buffer.allocUnsafeSlow(packed.length);
      packed.copy(piece.packed);
      piece.bytes = null;
    }
    deflateNext();
  });
}

const bytesOf = (piece) => piece.bytes || zlib.inflateRawSync(piece.packed, { maxOutputLength: piece.size });

/** first, last: which of its lines are still in the terminal. */
function makePiece({ bytes, at, wrapped, some, more, links }) {
  const piece = { bytes, packed: null, size: 0, at, wrapped, some, more, links, first: 0, last: at.length, isGone: false };
  if (bytes.length >= WORTH_IT) { waiting.push(piece); deflateNext(); }
  return piece;
}

function drop(pieces, count, { atEnd }) {
  while (count > 0) {
    const piece = atEnd ? pieces.at(-1) : pieces[0];
    const some = Math.min(count, piece.last - piece.first);
    if (atEnd) piece.last -= some; else piece.first += some;
    count -= some;
    if (piece.first < piece.last) return;
    piece.isGone = true;
    if (atEnd) pieces.pop(); else pieces.shift();
  }
}

/** Every piece can be let go of. */
function forget(copy) {
  for (const piece of copy?.pieces || []) piece.isGone = true;
}

function fits(copy, { isNew, had, gone, same, pieces, lengths, rows, text, mark }) {
  return (isNew || (!!copy?.pieces && copy.count === had && mark >= copy.mark))
    && isCount(gone) && isCount(same) && gone + same <= (isNew ? 0 : had)
    && Array.isArray(pieces) && pieces.every(isPiece) && isPiece(rows) && rows.lengths instanceof Uint32Array && rows.lengths.length === rows.at.length && isCount(rows.cols) && isCount(rows.rows) && typeof text === 'string'
    && Array.isArray(lengths) && lengths.every((run) => isCount(run?.[0]) && isCount(run[1]))
    && lengths.reduce((sum, [, count]) => sum + count, 0) === same + pieces.reduce((sum, { at }) => sum + at.length, 0);
}

/** begun: the sequence that the output up to `mark` ends in the middle of. */
function takeIn(session, message, begun) {
  const { copy } = session;
  if (!fits(copy, message)) { forget(copy); session.copy = null; return false; }
  const { isNew, had, gone, same, pieces, lengths, rows, text, isHalf, mark } = message;
  if (isNew) forget(copy);
  const kept = isNew ? [] : copy.pieces;
  if (!isNew) {
    drop(kept, gone, { atEnd: false });
    drop(kept, had - gone - same, { atEnd: true });
  }
  kept.push(...pieces.map(makePiece));
  // The page has every size by now that main was told of before this.
  session.copy = { pieces: kept, count: lengths.reduce((sum, [, count]) => sum + count, 0), lengths, rows, text, isHalf: !!isHalf, mark, begun, sizes: [] };
  return true;
}

/** All lines in one piece, as public/terminal-carry.js has them. */
function rowsOf({ pieces, count, lengths, rows }) {
  const tail = { ...rows, first: 0, last: rows.at.length };
  const all = [...pieces, tail];
  const total = count + tail.last;
  const made = { at: new Uint32Array(total), lengths: new Uint32Array(total), wrapped: new Uint8Array(total), some: [], more: [] };
  const parts = [];
  const links = new Map();
  let line = 0;
  let size = 0;
  for (const piece of all) {
    const { at, first, last } = piece;
    const [from, to] = [at[first], last < at.length ? at[last] : piece.bytes?.length ?? piece.size];
    parts.push(bytesOf(piece).subarray(from, to));
    for (let i = first; i < last; i++) made.at[line + i - first] = at[i] - from + size;
    made.wrapped.set(piece.wrapped.subarray(first, last), line);
    const place = (y) => y - first + line;
    for (const name of ['some', 'more']) for (const [y, cells] of piece[name]) if (y >= first && y < last) made[name].push([place(y), cells]);
    for (const { id, data, rows: inside } of piece.links) {
      // Of the rows with the screen all: the mark of a link that is on can be below the last one, after a new size with fewer.
      const at = (piece === tail ? inside : inside.filter((y) => y >= first && y < last)).map(place);
      if (!at.length && piece !== tail) continue; // that has those no line has: public/terminal-carry.js addLinks()
      if (links.has(id)) links.get(id).rows.push(...at); else links.set(id, { id, data, rows: at });
    }
    line += last - first;
    size += to - from;
  }
  let at = 0;
  for (const [length, many] of lengths) { made.lengths.fill(length, at, at + many); at += many; }
  made.lengths.set(rows.lengths, count);
  const bytes = new Uint8Array(size);
  let start = 0;
  for (const part of parts) { bytes.set(part, start); start += part.length; }
  return { ...rows, ...made, bytes, links: [...links.values()] };
}

/**
 * Its lines are put together when somebody asks for them: with 14 terminals each for itself.
 * seen: up to there the page that is gone had the output. sizes: those the console has got since `mark`.
 */
function snapshotOf(copy, seen) {
  if (copy.base) {
    const { base } = copy;
    return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(base), seen: { value: seen, enumerable: true, configurable: true }, sizes: { value: [...(base.sizes || []), ...copy.sizes], enumerable: true, configurable: true }, moved: { value: false, configurable: true }, size: { value: base.size || (base.rows ? sizeMark(base.rows.cols, base.rows.rows) : null), configurable: true } });
  }
  const { text, isHalf, mark, begun, sizes, rows: { cols, rows } } = copy;
  let made = null;
  return { text, isHalf, mark, begun, seen, sizes, size: sizeMark(cols, rows), get rows() { return (made ??= rowsOf(copy)); } };
}

/** What it takes here, in bytes, for a measurement. */
const sizeOf = (copy) => (copy?.pieces || []).reduce((sum, piece) => sum + (piece.packed || piece.bytes).length + piece.at.length * 5, 0);

module.exports = { takeIn, snapshotOf, forget, sizeOf };
