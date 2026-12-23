'use strict';
// compile-cache.js: the main process loads some two hundred files before the first
// window, and V8 compiled each of them anew at every start. Node keeps what V8 made of
// them in a folder and takes it from there, as long as the file and V8 are the same.
//
// Not by NODE_COMPILE_CACHE: the programs in the terminals would inherit it.

const path = require('path');
const Module = require('module');

const WRITE_AFTER_MS = 10000; // at the exit as well, but an app that is killed has none

/** dir: the folder of this app's own data. Called before the other files are loaded. Never throws: without it the start only takes longer. */
function useCompileCache(dir, { node = Module, setTimer = setTimeout } = {}) {
  try {
    if (!node.enableCompileCache) return false;
    const { status } = node.enableCompileCache(path.join(dir, 'compiled'));
    if (status !== node.constants.compileCacheStatus.ENABLED) return false;
    setTimer(() => { try { node.flushCompileCache(); } catch { /* the next start compiles again */ } }, WRITE_AFTER_MS)?.unref?.();
    return true;
  } catch { return false; }
}

module.exports = { useCompileCache };
