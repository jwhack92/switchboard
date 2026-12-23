const fs = require('fs');

// Session .jsonl files routinely reach tens or hundreds of MB. Reading one into
// a JS string costs ~2x its size in RAM (V8 stores non-latin1 text as UTF-16),
// so any code that wants the first line — or one field — must not use
// readFileSync. These helpers are the supported way to walk such a file.

const CHUNK_BYTES = 256 * 1024;
const SMALLEST_READ = 64 * 1024;
const KEPT_BYTES = 4 * 1024 * 1024;

/**
 * This thread's buffer, while no scan has it. A new one for every chunk took nearly half of
 * a scan: each time the system hands out fresh memory, and the garbage collector takes it back.
 */
let spare = null;

/**
 * Threads that scan at the same time take turns at lines longer than this, or four of them hold a
 * line of 150 MB each. Who has waited TURN_MS goes on without a turn: another thread may have died
 * in its own.
 */
const TURN_BYTES = 32 * 1024 * 1024;
const TURN_MS = 10 * 1000;
let turns = null; // an Int32Array of one number in shared memory, 1 while a thread has its turn
const takeTurns = (shared) => { turns = shared; };

/** Whether this thread has the turn now, and so has to give it back. */
function waitForTurn() {
  const until = Date.now() + TURN_MS;
  while (Atomics.compareExchange(turns, 0, 0, 1) !== 0) {
    if (Date.now() >= until) return false;
    Atomics.wait(turns, 0, 1, until - Date.now());
  }
  return true;
}

function endTurn() {
  Atomics.store(turns, 0, 0);
  Atomics.notify(turns, 0, 1);
}

/**
 * Walk the lines of a file from `startByte`, holding at most one chunk, or about
 * twice the longest line, in memory.
 *
 * `onLine(data, from, to, whole)` gets the bytes of one line that is not empty. They are valid
 * during the call only. It may return false to stop early. whole is false for bytes at the end
 * that have no newline yet.
 *
 * Returns:
 *   consumed — offset just past the last complete line (a resume point)
 *   read     — bytes actually pulled off disk
 *   tail     — whether there were bytes with no newline; NOT counted in
 *              `consumed`, because a partial line will be re-read on the next pass
 *   stopped  — whether onLine asked to stop
 *
 * Accepts a path or an already-open descriptor. Reads only through endByte
 * (default: the size at entry), so appends cannot make a scan run forever.
 * I/O errors propagate: callers must not persist a partial scan as complete.
 */
function scanLineRanges(filePath, startByte, onLine, endByte) {
  const ownsFd = typeof filePath !== 'number';
  const fd = ownsFd ? fs.openSync(filePath, 'r') : filePath;
  let buf = spare || Buffer.allocUnsafeSlow(CHUNK_BYTES);
  spare = null;
  let consumed = startByte;
  let read = 0;
  let myTurn = null; // null: not needed so far
  try {
    if (endByte === undefined) endByte = fs.fstatSync(fd).size;
    let held = 0; // bytes of a line without its end, at the start of buf
    let pos = startByte;
    while (pos < endByte) {
      if (buf.length - held < SMALLEST_READ) {
        if (turns && myTurn === null && buf.length >= TURN_BYTES) myTurn = waitForTurn();
        const larger = Buffer.allocUnsafeSlow(buf.length * 2);
        buf.copy(larger, 0, 0, held);
        buf = larger;
      }
      const n = fs.readSync(fd, buf, held, Math.min(buf.length - held, endByte - pos), pos);
      if (n === 0) throw new Error('JSONL file truncated during scan');
      read += n;
      pos += n;
      const data = buf.subarray(0, held + n);
      let from = 0;
      let nl = data.indexOf(0x0A, held);
      for (; nl !== -1; nl = data.indexOf(0x0A, from)) {
        const start = from;
        from = nl + 1;
        consumed = pos - data.length + from;
        if (nl > start && onLine(data, start, nl, true) === false) return { consumed, read, tail: false, stopped: true };
      }
      held = data.length - from;
      if (from) buf.copyWithin(0, from, data.length);
    }
    if (held) onLine(buf, 0, held, false);
    return { consumed, read, tail: held > 0, stopped: false };
  } finally {
    if (buf.length <= KEPT_BYTES) spare = buf;
    if (myTurn) endTurn();
    if (ownsFd) fs.closeSync(fd);
  }
}

/** The same for who needs only whole lines, `onLine(line)` with the bytes of one, also valid during the call only. */
function scanLineBytes(filePath, startByte, onLine, endByte) {
  return scanLineRanges(filePath, startByte, (data, from, to, whole) => (whole ? onLine(data.subarray(from, to)) : true), endByte);
}

/** The same with each line as a string, `onLine(line)`, and `tail` as the text without a newline. */
function scanLines(filePath, startByte, onLine, endByte) {
  let tail = '';
  const result = scanLineRanges(filePath, startByte, (data, from, to, whole) => {
    const line = data.toString('utf8', from, to);
    if (whole) return onLine(line);
    tail = line;
  }, endByte);
  return { ...result, tail };
}

const CUT = '\u0001cut';
const CUT_BYTES = 256;

const table = (chars) => Uint8Array.from({ length: 256 }, (_, c) => (chars.includes(String.fromCharCode(c)) ? 1 : 0));
const HEX = table('0123456789abcdefABCDEF');
const ESCAPE = table('"\\/bfnrt');

/** The first of these four-byte words that holds a quote, a backslash or a control character. */
function plainUntil(words, i, end) {
  for (; i < end; i++) {
    const word = words[i];
    const quote = word ^ 0x22222222;
    const slash = word ^ 0x5C5C5C5C;
    // The usual trick for "one of these bytes is less than n", for all four at once.
    if ((((word - 0x20202020) & ~word) | ((quote - 0x01010101) & ~quote) | ((slash - 0x01010101) & ~slash)) & 0x80808080) break;
  }
  return i;
}

/**
 * One line of JSON with every long text in it replaced by CUT, so that JSON.parse need not read a
 * picture or the output of a command to get at the few fields beside it. Each text is checked as
 * JSON.parse does: what comes out is valid exactly when the line is, and the same but for the texts.
 * Null when nothing was cut, or when a text is not valid JSON.
 * The bytes have to come from scanLineRanges, whose buffer starts at a whole word.
 */
function withoutLongTexts(data, from, to) {
  const words = new Int32Array(data.buffer, data.byteOffset, data.length >>> 2);
  let out = '';
  let kept = from;
  let i = from;
  for (;;) {
    while (i < to && data[i] !== 0x22) i++;
    if (i >= to) break;
    const start = ++i;
    for (;;) {
      if (i >= to) return null;
      const c = data[i];
      if (c === 0x22) break;
      if (c < 0x20) return null;
      if (c !== 0x5C) i++;
      else if (ESCAPE[data[i + 1]]) i += 2;
      else if (data[i + 1] === 0x75 && HEX[data[i + 2]] && HEX[data[i + 3]] && HEX[data[i + 4]] && HEX[data[i + 5]]) i += 6;
      else return null;
      if ((i & 3) === 0) i = plainUntil(words, i >>> 2, to >>> 2) * 4;
    }
    if (i - start >= CUT_BYTES) {
      out += data.toString('utf8', kept, start) + '\\u0001cut';
      kept = i;
    }
    i++;
  }
  return kept === from ? null : out + data.toString('utf8', kept, to);
}

/** Read at most `maxBytes` from the start of a file. Returns '' on failure. */
function readHead(filePath, maxBytes) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(maxBytes);
    const n = fs.readSync(fd, buf, 0, maxBytes, 0);
    return buf.toString('utf8', 0, n);
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

module.exports = { takeTurns, scanLineRanges, scanLineBytes, scanLines, withoutLongTexts, CUT, readHead };
