'use strict';
// terminal-holder-ring.js: the last output of one terminal, numbered in bytes
// from its first one. What is kept starts where a piece of output started, so
// never in the middle of a character.
//
// The pieces go into blocks and not into buffers of their own: 4 MB of single
// keystrokes would be 200,000 buffers, each larger than what it holds.

const KEEP_BYTES = 4 * 1024 * 1024;
const BLOCK_BYTES = 64 * 1024;

const isInside = (byte) => (byte & 0xc0) === 0x80; // the second or a later byte of a character

function createRing({ keep = KEEP_BYTES, block = BLOCK_BYTES } = {}) {
  const blocks = []; // { at, bytes, used }
  let next = 0;

  /** The number of the oldest byte that is still there. */
  const from = () => (blocks.length ? blocks[0].at : next);

  function append(text) {
    const length = Buffer.byteLength(text);
    if (!length) return;
    let last = blocks[blocks.length - 1];
    if (!last || last.bytes.length - last.used < length) {
      last = { at: next, bytes: Buffer.allocUnsafeSlow(Math.max(block, length)), used: 0 };
      blocks.push(last);
    }
    last.bytes.write(text, last.used);
    last.used += length;
    next += length;
    while (blocks.length > 1 && next - blocks[1].at >= keep) blocks.shift();
  }

  /**
   * What follows from the number `at`, at most max bytes and only whole
   * characters. The bytes are not copied: nothing writes over them any more.
   */
  function read(at, max) {
    const found = blocks.find((b) => at >= b.at && at < b.at + b.used);
    if (!found) return Buffer.alloc(0);
    const start = at - found.at;
    let end = Math.min(found.used, start + max);
    while (end < found.used && end > start + 1 && isInside(found.bytes[end])) end--;
    return found.bytes.subarray(start, end);
  }

  /** The last max bytes as text: { from, text }. */
  function tail(max) {
    const parts = [];
    let at = Math.max(from(), next - max);
    const start = at;
    while (at < next) {
      const part = read(at, max);
      parts.push(part);
      at += part.length;
    }
    const bytes = Buffer.concat(parts);
    let skip = 0;
    while (skip < bytes.length && isInside(bytes[skip])) skip++;
    return { from: start + skip, text: bytes.toString('utf8', skip) };
  }

  return { append, read, tail, from, next: () => next };
}

module.exports = { createRing, KEEP_BYTES };
