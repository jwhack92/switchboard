'use strict';
// folder-look.js: tells a window when something in the folder that its file panel lists has
// changed: a file more or less, another size or date. One folder to a window, and only while it
// is on screen.
//
// It looks every two seconds, and does not use fs.watch. An open watch on Windows keeps the
// folders above from being renamed, by anyone: a session that moves the folder it was told to
// move would be refused, because the list is open. It also needs care with a folder that is
// deleted (folder-watch.js). A look holds nothing open. It is one reading of the names and a stat
// of each, off the main thread; on a share it is the date of the folder alone.
//
// The disk and the timer can be given, for the tests. No Electron.

const path = require('path');

const EVERY_MS = 2000;
const MOST = 500;   // of a folder with more, the names of all and the sizes of these
const REST = 20;    // a slow disk is looked at for a twentieth of the time at most

/**
 * send(windowId, folder): something is different there, or the folder is gone, or back.
 * fsp: { lstat, readdir } as in fs.promises. isFar(folder): each question to it takes long.
 */
function createFolderLook({ send, fsp, isFar = () => false, everyMs = EVERY_MS, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const looks = new Map(); // windowId -> { folder, was, timer }

  async function stateOf(folder) {
    const line = async (name, file) => {
      try { const { mtimeMs, size } = await fsp.lstat(file); return `${name}|${mtimeMs}|${size}`; } catch { return `${name}|`; }
    };
    try {
      const top = await fsp.lstat(folder);
      if (isFar(folder)) return String(top.mtimeMs);
      const names = await fsp.readdir(folder);
      return [names.join('/'), ...await Promise.all(names.slice(0, MOST).map((name) => line(name, path.join(folder, name))))].join('\n');
    } catch { return null; } // gone, or not to be read now
  }

  async function round(windowId, look) {
    const began = now();
    const state = await stateOf(look.folder);
    if (looks.get(windowId) !== look) return; // it was left meanwhile
    if (look.was !== undefined && state !== look.was) send(windowId, look.folder);
    look.was = state;
    look.timer = setTimer(() => round(windowId, look), Math.max(everyMs, (now() - began) * REST));
  }

  function stop(windowId) {
    clearTimer(looks.get(windowId)?.timer);
    looks.delete(windowId);
  }

  return {
    /** The folder the window has on screen now, or null for none. */
    look(windowId, folder) {
      if (windowId == null) return;
      const isFolder = typeof folder === 'string' && path.isAbsolute(folder);
      if (isFolder && looks.get(windowId)?.folder === folder) return;
      stop(windowId);
      if (!isFolder) return;
      const look = { folder, was: undefined, timer: null };
      looks.set(windowId, look);
      round(windowId, look);
    },
    release: stop,
  };
}

module.exports = { createFolderLook };
