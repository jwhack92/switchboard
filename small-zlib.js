'use strict';
const zlib = require('zlib');

/**
 * zlib.deflateRawSync and zlib.inflateRawSync for thousands of small texts in a row. Those make a new
 * engine for each text. That costs up to a hundred times as much as the text itself, and the memory
 * of all those engines can stop the thread for seconds. These keep one engine.
 *
 * _processChunk is not documented. minizlib (in npm's tar) uses it in the same way: it keeps it from
 * closing the engine. So the first engine has to prove itself (`proves`), and if it does not, or fails
 * later where zlib's own function does not, that function does all the work from then on. Damaged
 * bytes are an error of zlib's own function too: only that engine is given up.
 */
function keepEngine(create, direct, proves) {
  let engine = null, handle = null, proven = false, broken = false;

  function through(input) {
    const output = Buffer.from(engine._processChunk(input, zlib.constants.Z_FINISH));   // a copy: the next call writes over it
    engine._handle = handle;
    engine.reset();
    engine.removeAllListeners('error');   // each call adds one
    return output;
  }

  function begin() {
    engine = create({ chunkSize: 65536 });
    handle = engine._handle;
    handle.close = () => {};
    if (!proven && !proves(through)) throw new Error('it answers something else');
    proven = true;
  }

  function end() {
    const old = handle;
    engine = handle = null;
    if (!old) return;
    delete old.close;   // zlib's own is behind it
    try { old.close(); } catch {}
  }

  return function run(input) {
    if (broken) return direct(input);
    try {
      if (!engine) begin();
      return through(input);
    } catch {
      end();
      const output = direct(input);
      broken = true;   // the bytes were good
      return output;
    }
  };
}

// The second is longer than one chunk once it is unpacked. Each has to be right after another one.
const PROOFS = ['proof', 'a longer proof '.repeat(6000), 'last'].map((text) => Buffer.from(text));

/** Text → raw deflated bytes. A few differ from what deflateRawSync gives; the text in them does not. */
function createDeflate() {
  const run = keepEngine(zlib.createDeflateRaw, zlib.deflateRawSync,
    (through) => PROOFS.every((proof) => zlib.inflateRawSync(through(proof)).equals(proof)));
  return (text) => run(Buffer.from(text));
}

/** Raw deflated bytes → the text. */
function createInflate() {
  const run = keepEngine(zlib.createInflateRaw, zlib.inflateRawSync,
    (through) => PROOFS.every((proof) => through(zlib.deflateRawSync(proof)).equals(proof)));
  return (bytes) => run(bytes).toString('utf8');
}

module.exports = { createDeflate, createInflate };
