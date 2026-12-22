'use strict';
const zlib = require('zlib');

/**
 * zlib.inflateRawSync for thousands of small texts in a row: raw deflated bytes → the text. That
 * function makes a new engine for each text, which costs up to a hundred times as much as the
 * text itself. This one keeps its engine.
 *
 * _processChunk is not documented. minizlib (in npm's tar) uses it in the same way: it keeps it from
 * closing the engine. If that ever stops working, or the bytes are damaged, zlib's own function
 * answers, or throws its error.
 */
function createInflate() {
  let engine = null, handle = null;
  return function inflate(bytes) {
    try {
      if (!engine) {
        engine = zlib.createInflateRaw({ chunkSize: 65536 });
        handle = engine._handle;
        handle.close = () => {};
      }
      const text = engine._processChunk(bytes, zlib.constants.Z_FINISH).toString('utf8');   // the next call writes over its buffer
      engine._handle = handle;
      engine.reset();
      engine.removeAllListeners('error');   // each call adds one
      return text;
    } catch {
      engine = null;
      return zlib.inflateRawSync(bytes).toString('utf8');
    }
  };
}

module.exports = { createInflate };
