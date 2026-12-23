'use strict';
// compile-cache.js: the main process loads some two hundred files before the first
// window, and V8 compiled each of them anew at every start. Node keeps what V8 made of
// them in a folder and takes it from there, as long as the file and V8 are the same.
//
// Not by NODE_COMPILE_CACHE: the programs in the terminals would inherit it.
//
// Node writes them itself when the process ends, after the windows are gone. Not sooner,
// with flushCompileCache(): that is one piece, 0.8 s for three hundred files on Windows, in
// which no terminal gets its output. It came 10 s after the first start of each version. An
// app that is killed has written none, and its next start compiles once more.
//
// Node clears nothing there: not what an older Electron left, nor what it could not
// write to its end on a full disk. So that is done here, after each start.

const fsp = require('fs/promises');
const path = require('path');
const Module = require('module');

const TIDY_AFTER_MS = 10000;
const MOST_FILES = 1500;      // a start leaves some three hundred, and files of the app come and go with its versions
const HALF_WRITTEN_MS = 60000;

/** An AppImage is mounted at another place at each start. Files are kept by their place, so none would ever be found again. */
const isElsewhereEachTime = (env, appDir) => !!env.APPIMAGE && !!env.APPDIR && !path.relative(env.APPDIR, appDir).startsWith('..');

/** root: the folder of all versions. dir: what is used now in it. Takes out what nobody reads any more. Never throws. */
async function tidy(root, dir, { now = Date.now, most = MOST_FILES } = {}) {
  const gone = (file) => fsp.rm(file, { recursive: true, force: true }).catch(() => {});
  const namesIn = (folder) => fsp.readdir(folder).catch(() => []);
  if (!dir || path.dirname(dir) !== path.resolve(root)) return;
  for (const name of await namesIn(root)) if (name !== path.basename(dir)) await gone(path.join(root, name));
  const names = await namesIn(dir);
  // Which of them this version still reads nobody can tell. The next start writes those anew.
  if (names.length > most) { for (const name of names) await gone(path.join(dir, name)); return; }
  for (const name of names.filter((one) => one.includes('.'))) { // "1a2b3c4d.Xy12Zz", until it has its name
    const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (stat && now() - stat.mtimeMs > HALF_WRITTEN_MS) await gone(path.join(dir, name));
  }
}

/** dir: the folder of this app's own data. Called before the other files are loaded. Never throws: without it the start only takes longer. */
function useCompileCache(dir, { node = Module, setTimer = setTimeout, env = process.env, appDir = __dirname } = {}) {
  try {
    if (!node.enableCompileCache || isElsewhereEachTime(env, appDir)) return false;
    const root = path.join(dir, 'compiled');
    const { status } = node.enableCompileCache(root);
    if (status !== node.constants.compileCacheStatus.ENABLED) return false;
    setTimer(() => {
      try { tidy(root, node.getCompileCacheDir()).catch(() => {}); } catch { /* the next start tries again */ }
    }, TIDY_AFTER_MS)?.unref?.();
    return true;
  } catch { return false; }
}

module.exports = { useCompileCache, tidy };
