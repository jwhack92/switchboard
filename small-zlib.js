'use strict';
const zlib = require('zlib');

/**
 * zlib.deflateRawSync and zlib.inflateRawSync for thousands of small texts in a row. Those make a new
 * engine for each text. That costs up to a hundred times as much as the text itself, and the memory
 * of all those engines can stop the thread for seconds. These keep one engine.
 *
 * _processChunk is not documented. minizlib (in npm's tar) uses it in the same way: it keeps it from
 * closing the engine. If that ever stops working, or the bytes are damaged, zlib's own function
 * answers, or throws its error.
 */
function keepEngine(create, direct) {
  let engine = null, handle = null;
  return function run(input) {
    try {
      if (!engine) {
        engine = create({ chunkSize: 65536 });
        handle = engine._handle;
        handle.close = () => {};
      }
      const output = Buffer.from(engine._processChunk(input, zlib.constants.Z_FINISH));   // a copy: the next call writes over it
      engine._handle = handle;
      engine.reset();
      engine.removeAllListeners('error');   // each call adds one
      return output;
    } catch {
      engine = null;
      return direct(input);
    }
  };
}

/** Text → raw deflated bytes. A few differ from what deflateRawSync gives; the text in them does not. */
function createDeflate() {
  const run = keepEngine(zlib.createDeflateRaw, zlib.deflateRawSync);
  return (text) => run(Buffer.from(text));
}

/** Raw deflated bytes → the text. */
function createInflate() {
  const run = keepEngine(zlib.createInflateRaw, zlib.inflateRawSync);
  return (bytes) => run(bytes).toString('utf8');
}

module.exports = { createDeflate, createInflate };
