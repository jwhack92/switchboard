'use strict';
// The end of a session's output, which main keeps for a window that has to draw
// the terminal anew.

const crypto = require('crypto');
const { unfinishedEscape } = require('./escape-tail');

// Longer than any colour or title. What goes on longer (a picture) is let go,
// or the buffer could not get smaller.
const MAX_BEGUN = 4096;

// The size of the terminal from here on, between the pieces. Only a page that draws
// the terminal anew acts on it (history in public/terminal-manager.js), and only with
// this number in it, which no program knows: some thousand sizes in a file that was
// shown held the page for minutes when it was loaded again.
// The Windows console draws its whole screen again after a new size: written into a
// terminal with more rows, that went over lines that had been above the screen, and
// with fewer rows the screen came twice.
const SIZE_KEY = crypto.randomInt(1, 2 ** 31 - 1); // the largest number xterm reads is above it
const sizeMark = (cols, rows) => `\x1b[=${rows};${cols};${SIZE_KEY}t`;
const IS_SIZE = new RegExp(`^\\x1b\\[=\\d+;\\d+;${SIZE_KEY}t$`);

/** Adds a piece. The oldest pieces go when there are more than `max` characters. */
function keepOutput(session, data, max) {
  const { outputBuffer } = session;
  outputBuffer.push(data);
  session.outputBufferSize += data.length;
  while (session.outputBufferSize > max && outputBuffer.length > 1) {
    const gone = outputBuffer.shift();
    session.outputDropped = (session.outputDropped || 0) + 1; // so many: a page that shows it has more than main (session-handover.js leave())
    if (IS_SIZE.test(gone)) session.sizeBefore = gone;
    // It can end in the middle of a colour, and the other half would show up as text.
    // Not before a size, which comes after a title without its last character: that would no longer be one.
    const begun = unfinishedEscape(gone);
    const kept = begun.length <= MAX_BEGUN && !IS_SIZE.test(outputBuffer[0]) ? begun : '';
    if (kept) outputBuffer[0] = kept + outputBuffer[0];
    session.outputBufferSize += kept.length - gone.length;
  }
}

/** Notes the size the page has given the terminal. */
function keepSize(session, cols, rows) {
  const mark = sizeMark(cols, rows);
  if (mark === session.lastSize) return;
  session.lastSize = mark;
  noteWhere(session, cols, rows);
  session.copy?.sizes.push({ after: session.outputMark || 0, mark }); // terminal-copy.js
  const { outputBuffer } = session;
  const pieces = outputBuffer.length;
  // It would cut a sequence that is only half there, so it goes before that. The last
  // ESC decides, however long ago it was (a picture): what is before it is not joined.
  const begins = outputBuffer.findLastIndex((piece) => piece.includes('\x1b'));
  let left = begins < 0 ? 0 : unfinishedEscape(outputBuffer.slice(begins).join('')).length;
  let at = outputBuffer.length;
  while (left > 0 && outputBuffer[at - 1].length <= left) left -= outputBuffer[--at].length;
  if (left > 0) {
    const piece = outputBuffer[at - 1];
    outputBuffer.splice(at - 1, 1, piece.slice(0, -left), piece.slice(-left));
  }
  const again = at > 0 && IS_SIZE.test(outputBuffer[at - 1]); // nothing was printed at that one
  if (again) session.outputBufferSize -= outputBuffer[at - 1].length;
  outputBuffer.splice(again ? at - 1 : at, again ? 1 : 0, mark);
  session.outputBufferSize += mark.length;
  if (session.move) session.move.unseen += outputBuffer.length - pieces; // counted from the end (session-handover.js)
}

// A terminal that outlives the app has its last output, and what main knew of its sizes is gone when
// the app is killed. So they are in its note (kept-note.js), each with where in the output it came.
const MOST_NOTED = 50; // as many as a window gets that is dragged for a while

function noteWhere(session, cols, rows) {
  const position = session.pty?.position;
  if (position === undefined) return;
  const had = session.sizesAt || [];
  const last = had.at(-1);
  const at = Math.max(position, last?.[0] ?? 0); // while a new start reads the old output again, this is the newest all the same
  if (last && last[1] === cols && last[2] === rows) return;
  session.sizesAt = [...(last?.[0] === at ? had.slice(0, -1) : had), [at, cols, rows]].slice(-MOST_NOTED);
}

const isNoted = (one) => Array.isArray(one) && one.length === 3 && one.every((n) => Number.isInteger(n) && n >= 0) && one[1] > 0 && one[2] > 0;

// What a title, a picture or a copy ends with (escape-tail.js). They can be long: letter by letter main stood still for seconds.
const ENDS_STRING = /[\x07\x18\x1a\x80-\x9f]|\x1b\\?/; // eslint-disable-line no-control-regex

/** So many bytes after `from` the sequence that `half` is the beginning of can be over. */
function stepAfter(half, bytes, from) {
  if (!/^\x1b[\]PX^_]/.test(half)) return 1; // eslint-disable-line no-control-regex
  const rest = bytes.toString('utf8', from);
  const end = ENDS_STRING.exec(rest);
  return end ? Buffer.byteLength(rest.slice(0, end.index + end[0].length)) : Math.max(1, bytes.length - from);
}

/** The sizes of a note, for the output from the byte `from` on: { first, put }. first: the size it begins with, or null. */
function notedSizes(sizesAt, from) {
  const sizes = (Array.isArray(sizesAt) ? sizesAt : []).filter(isNoted).sort((a, b) => a[0] - b[0]);
  const first = sizes.findLast(([at]) => at <= from);
  const next = sizes.filter(([at]) => at > from).map((one) => [...one]);
  /** One piece, that ends at the byte `end`, with the sizes that came in it. before: the piece before it. */
  function put(data, end, before = '') {
    if (!next.length || next[0][0] >= end) return data;
    const bytes = Buffer.from(data);
    const start = end - bytes.length;
    let text = '';
    let done = 0;
    while (next.length && next[0][0] < end) {
      const [at, cols, rows] = next[0];
      const until = Math.max(done, at - start);
      const more = text + bytes.toString('utf8', done, until);
      const half = unfinishedEscape(before.slice(-MAX_BEGUN) + more); // the size would cut it in two
      if (half.length > more.length) { next[0][0] += stepAfter(half, bytes, until); continue; } // it began in the piece before: after it, then
      text = more.slice(0, more.length - half.length) + sizeMark(cols, rows) + half;
      done = until;
      next.shift();
    }
    return text + bytes.toString('utf8', done);
  }
  return { first: first ? sizeMark(first[1], first[2]) : null, put };
}

module.exports = { keepOutput, keepSize, notedSizes, sizeMark, SIZE_KEY };
