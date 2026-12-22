'use strict';
// write-whole.js: a file is written whole or not at all. The new text goes into
// a file beside it, and that one is renamed over the old, so nobody reads half.
//
// For files of the app's own. One that somebody else wrote keeps its owner, its
// rights and its links with writeTextInPlace (text-file.js).

const nodeFs = require('fs');
const path = require('path');
const { begin } = require('./unfinished');

// On Windows a scanner, a backup or a reader can have the old file open for a
// moment, and the rename is refused: a few tries, a quarter of a second in all.
const RETRY_AFTER_MS = [10, 25, 60, 150];
const RENAME_TRIES = RETRY_AFTER_MS.length + 1;
const HELD = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Stops this thread for that long. No loop on a clock: it would burn a core, and never end under a frozen clock in a test. */
function pauseThread(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Throws what fs throws when it cannot. The old file is as it was then, and nothing is left beside it. */
function writeWhole(file, text, fs = nodeFs) {
  const made = `${file}.${process.pid}.tmp`;
  const end = fs === nodeFs ? begin([path.resolve(made)]) : () => {};
  try {
    fs.writeFileSync(made, text, 'utf8');
    for (let tries = 0; ; tries++) {
      try { return fs.renameSync(made, file); } catch (err) {
        if (!HELD.has(err.code) || tries === RETRY_AFTER_MS.length) throw err;
        pauseThread(RETRY_AFTER_MS[tries]);
      }
    }
  } catch (err) {
    try { fs.unlinkSync(made); } catch {}
    throw err;
  } finally { end(); }
}

module.exports = { writeWhole, pauseThread, RENAME_TRIES };
