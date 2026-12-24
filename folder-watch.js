'use strict';
// folder-watch.js: fs.watch, but the watch on a folder that is deleted ends.
//
// On Windows the system says of a watched folder that is gone, or only on its way out, 'rename'
// with the whole path of the folder, without end: tens of thousands of calls a second, on the
// thread that every key typed goes through, until the watch is closed. A listener that looks for
// names it knows passes over them and never notices. So everything in this app that watches a
// folder does it through here: the watch is closed at the first of these, and its 'error' comes
// once, with isFolderGone, after which nothing more is heard.
//
// Linux says it once, with the last part of the path, which a file in the folder can have as well.
// So the folder is looked at then: is it still the one that was there when the watch began?
// macOS says nothing of the folder itself.
//
// A file can be watched too. That one was deleted or replaced is told like any other event.
//
// fs.watch and the look at the folder can be given, for the tests. No Electron.

const fs = require('fs');
const path = require('path');

const NO_FOLDER = 'no folder';

/** Tells a folder from another one that has its name later. null: there is nothing. */
function identityOfFolder(dir) {
  try {
    const stat = fs.statSync(dir, { bigint: true });
    return stat.isDirectory() ? `${stat.dev}:${stat.ino}:${stat.birthtimeNs}` : NO_FOLDER;
  } catch { return null; }
}

/** A function to call like fs.watch(dir, [options], listener). It gives the watcher that fs.watch gave. */
function createFolderWatch({ watch = (...args) => fs.watch(...args), platform = process.platform, identityOf = identityOfFolder } = {}) {
  const isWindows = platform === 'win32';

  return function watchFolder(dir, ...rest) {
    const listener = rest.pop();
    // Windows says it without a doubt: names of what is in the folder are never absolute there.
    const before = isWindows ? null : identityOf(dir);
    const isGone = (eventType, name) => {
      if (isWindows) return !!name && path.win32.isAbsolute(String(name));
      if (eventType !== 'rename' || before === NO_FOLDER) return false;
      if (name && String(name) !== path.basename(dir)) return false;
      // Without a name it can be anything, and what was there at the start is not known.
      if (!name && before === null) return false;
      const now = identityOf(dir);
      return now === null || now !== before;
    };

    let ended = false;
    const watcher = watch(dir, ...rest, (eventType, name) => {
      if (ended) return;
      if (!isGone(eventType, name)) { listener(eventType, name); return; }
      ended = true;
      watcher.close();
      watcher.emit('error', Object.assign(new Error(`The watched folder is gone: ${dir}`), { code: 'ENOENT', isFolderGone: true }));
    });
    return watcher;
  };
}

module.exports = { createFolderWatch, watchFolder: createFolderWatch() };
