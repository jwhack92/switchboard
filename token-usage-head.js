'use strict';
// The head hash of a transcript: what the token store knows a file by. The
// parser makes it, token-usage-moved.js compares with it, so it is here once.

const crypto = require('crypto');

const HEAD_BYTES = 4096;        // same guard window as harnesses/claude.js

/** Exactly `len` bytes at `pos`, or null when the file ends first. */
function readExactly(io, fd, len, pos) {
  const buf = Buffer.allocUnsafe(len);
  let got = 0;
  while (got < len) {
    const n = io.readSync(fd, buf, got, len - got, pos + got);
    if (n === 0) return null;
    got += n;
  }
  return buf;
}

// Byte for byte what harnesses/claude.js hashHead produces, 'v1:' tag
// included. Returns null (not a throw) when the head could not be read in
// full, which means the file shrank after the fstat.
function hashHead(io, fd, st) {
  const n = Math.min(HEAD_BYTES, st.size);
  if (n === 0) return '';
  const buf = readExactly(io, fd, n, 0);
  if (!buf) return null;
  // dev:ino is in the hash so an atomic replacement with the same first 4 KB
  // still resets the offset.
  return 'v1:' + crypto.createHash('sha1')
    .update(`${st.dev}:${st.ino}:`).update(buf).digest('hex');
}

module.exports = { HEAD_BYTES, readExactly, hashHead };
