'use strict';
// memory-read.js: what `read-memory` may hand the window.
//
// The handler used to read any path that ended in .md and existed ("Allow
// paths under ~/.claude/ or any .md file that exists"). A renderer bug, or
// anything that gets to run script in the renderer, such as a rendered
// preview, could then read every CLAUDE.md, plan and note on the machine.
// Its write twin `save-memory` was already contained to memoryPaths, the set
// main seeds from its own Memory scan (memory-index.js); the
// read now asks the same set. Only the Notes page calls it (openMemory, whose
// items come from that scan); the Projects view's side cards read through
// `read-project-side-file`, by project id.
//
// Pure: no Electron, no side effect on load. The guard is handed in, so main
// passes memoryPaths.allows and tests a stub.

const fs = require('fs');
const path = require('path');
const { readTextFile } = require('./text-file');

/**
 * readMemoryFile(filePath, { allows, readFile, log }) -> { content, notUtf8 }
 *   What readTextFile answers, or an empty text with `error` when it is not a .md
 *   the guard allows, or cannot be read. `missing: true` when there is no such file.
 *   `unlisted: true` with the error of one the guard does not allow.
 *   After a start of the app the guard does not know one that was deleted before.
 *   Never the empty text alone: the page would take it for what the file holds, and
 *   put it in the place of text that was typed there. A refusal writes one warn
 *   naming the resolved path. Never throws.
 */
function readMemoryFile(filePath, { allows, readFile = readTextFile, log } = {}) {
  const nothing = { content: '' };
  const refused = { ...nothing, unlisted: true, error: 'This file is not in the list of notes. Read the list again with F5, and open the file from there.' };
  if (typeof filePath !== 'string' || !filePath) return refused;
  let resolved;
  try { resolved = path.resolve(filePath); } catch { return refused; }
  if (!resolved.endsWith('.md')) return refused;
  if (!allows(resolved)) {
    try { log.warn(`[memory] refused a read of a file the memory list does not hold: ${resolved}`); } catch { /* a log that fails must not fail the read */ }
    return fs.existsSync(resolved) ? refused : { ...nothing, missing: true };
  }
  try {
    return readFile(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') return { ...nothing, missing: true };
    // Else an editor would open empty, as if nothing stood in the file.
    return { ...nothing, error: `This file could not be read (${err.code || err.message}). Another program may be using it. Try again in a moment.` };
  }
}

module.exports = { readMemoryFile };
