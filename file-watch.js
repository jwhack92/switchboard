'use strict';
// file-watch.js: tells the windows when a file they show has changed.
//
// One fs.watch per file, shared by the windows that show it: viewer panels are
// per window, so two windows can show the same file, and one of them closing it
// must not end the other's. One window can show it twice too, on the Files tab
// and beside a terminal, so its viewers are counted.
//
// Many programs save by writing a new file and renaming it over the old one.
// fs.watch reports that as 'rename', which used to be ignored, so the viewer
// went on showing the old text. On Linux and macOS the watch also stays with the
// old file, which nobody writes to any more. So after such a change the file is
// watched anew, and the windows are told either way.
//
// A session can write a file without a pause, so a burst is reported at least
// once a second and not only when it ends. A file that stays away is reported as
// gone, once. Its folder is watched then, so that its return is seen too: a
// branch that is switched back brings it back after any time.
//
// fs.watch and the timers' lengths can be given, for the tests. No Electron.

const fs = require('fs');
const path = require('path');
const { createFolderWatch } = require('./folder-watch');

/**
 * send(windowId, filePath) is called once after a burst of changes, and during a
 * long one every maxWaitMs, when the file is there; send(windowId, filePath,
 * { gone: true }) when it is not. Paths are taken as they are: the caller
 * resolves them.
 * answers(filePath) is folder-access.js's: a promise of whether its share may be looked at. With it
 * watch() gives a promise too. A viewer counts from the call on, so one that closes meanwhile is not forgotten.
 */
function createFileWatchers({ send, answers = null, watch = fs.watch, settleMs = 300, maxWaitMs = 1000, retryMs = 200, retries = 10 }) {
  // filePath -> { watcher, inode, real, timer, since, gone, asked, lost, windows: Map<windowId, viewers> }
  // since: when the burst that is not reported yet began, or null.
  // lost: its share did not answer when it was to be looked at.
  const entries = new Map();
  const watchPath = createFolderWatch({ watch });

  const whenAsked = (filePath, act) => (answers ? answers(filePath).then(act) : act(true));

  const inodeOf = (filePath) => { try { return fs.statSync(filePath, { bigint: true }).ino; } catch { return null; } };

  function start(filePath, entry) {
    const inode = inodeOf(filePath);
    const watcher = watchPath(filePath, (eventType) => {
      if (eventType === 'rename') entry.inode = null;
      heard(filePath, entry);
    });
    // Windows reports a deleted folder this way. Unheard, it is an uncaught error.
    watcher.on('error', () => {
      entry.inode = null;
      heard(filePath, entry);
    });
    try { entry.watcher?.close(); } catch { /* it had ended by itself */ }
    entry.watcher = watcher;
    entry.inode = inode;
    try { entry.real = fs.realpathSync(filePath); } catch { /* gone again */ }
    entry.gone = false;
  }

  /** The file is gone: hear of it when something of its name appears in its folder. */
  function awaitReturn(filePath, entry) {
    try { entry.watcher?.close(); } catch { /* it had ended by itself */ }
    entry.watcher = null;
    entry.gone = true;
    const key = (name) => (process.platform === 'linux' ? name : name.toLowerCase());
    const wanted = key(path.basename(filePath));
    try {
      entry.watcher = watchPath(path.dirname(filePath), (_eventType, name) => {
        // Not every system names the file.
        if (!name || key(String(name)) === wanted) heard(filePath, entry);
      });
      entry.watcher.on('error', () => {}); // the folder went too: the watch has ended
    } catch { /* the folder is gone as well */ }
  }

  function heard(filePath, entry) {
    entry.since ??= Date.now();
    later(filePath, entry, Math.max(0, Math.min(settleMs, entry.since + maxWaitMs - Date.now())), retries);
  }

  function later(filePath, entry, ms, left) {
    if (entries.get(filePath) !== entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => settled(filePath, entry, left), ms);
  }

  function settled(filePath, entry, left) {
    const { timer } = entry;
    whenAsked(filePath, (there) => {
      // Closed meanwhile, or something newer is on its way.
      if (entries.get(filePath) !== entry || entry.timer !== timer) return;
      if (there) report(filePath, entry, left);
      else entry.lost = true;
    });
  }

  function report(filePath, entry, left) {
    const inode = inodeOf(filePath);
    try {
      // Null: between the two steps of a replace, or deleted for good.
      if (inode === null) throw new Error('not there');
      if (inode !== entry.inode) start(filePath, entry);
    } catch {
      if (left > 0) { later(filePath, entry, retryMs, left - 1); return; }
      entry.since = null;
      if (entry.gone) return;   // said already
      awaitReturn(filePath, entry);
      for (const windowId of entry.windows.keys()) send(windowId, filePath, { gone: true });
      return;
    }
    entry.since = null;
    for (const windowId of entry.windows.keys()) send(windowId, filePath);
  }

  function drop(filePath, entry, windowId) {
    entry.windows.delete(windowId);
    // Only the last interested window tears the watcher down.
    if (entry.windows.size) return;
    entries.delete(filePath);
    clearTimeout(entry.timer);
    try { entry.watcher?.close(); } catch { /* it had ended by itself */ }
  }

  /** Is the file `top`, or somewhere below it? By its real path too: it may be watched through a link. */
  function isAtOrBelow(filePath, real, top) {
    const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    return [filePath, real].some((p) => key(p) === key(top) || key(p).startsWith(key(top + path.sep)));
  }

  return {
    /**
     * Run act(), which renames or trashes `top`. On Windows an open watch keeps
     * the folders above it from being renamed (EPERM), so the watches at and
     * below `top` are closed for that time. What is still there afterwards is
     * watched again and reported: a change meanwhile was not seen.
     */
    async without(top, act) {
      const held = [...entries].filter(([filePath, entry]) => (entry.watcher || entry.gone) && isAtOrBelow(filePath, entry.real, top));
      for (const [, entry] of held) {
        clearTimeout(entry.timer);
        try { entry.watcher?.close(); } catch { /* it had ended by itself */ }
      }
      try { return await act(); } finally {
        for (const [filePath, entry] of held) {
          if (entries.get(filePath) !== entry) continue;   // nobody shows it any more
          if (entry.gone) { awaitReturn(filePath, entry); continue; }
          try {
            start(filePath, entry);
            later(filePath, entry, settleMs, retries);
          } catch { later(filePath, entry, retryMs, retries); }   // gone: said when it stays away. After a rename nobody watches the old path by then.
        }
      }
    },
    watch(filePath, windowId) {
      if (windowId == null) return { ok: false, error: 'no window' };
      const known = entries.get(filePath);
      if (known) { known.windows.set(windowId, (known.windows.get(windowId) || 0) + 1); return known.asked; }
      const entry = { watcher: null, inode: null, real: filePath, timer: null, since: null, gone: false, asked: null, lost: false, windows: new Map([[windowId, 1]]) };
      entries.set(filePath, entry);
      entry.asked = whenAsked(filePath, (there) => {
        if (entries.get(filePath) !== entry) return { ok: true };   // nobody shows it any more
        try {
          if (!there) throw new Error('its drive or share does not answer');
          start(filePath, entry);
          return { ok: true };
        } catch (err) {
          // A viewer can show typed text of a file that is gone: it is told when the file is there again.
          if (there && err.code === 'ENOENT') awaitReturn(filePath, entry);
          if (!entry.watcher) entries.delete(filePath);
          return { ok: false, error: err.message };
        }
      });
      return entry.asked;
    },
    /** A share answers again: what was watched there is looked at and watched anew. */
    again() {
      for (const [filePath, entry] of entries) {
        if (!entry.lost) continue;
        entry.lost = false;
        later(filePath, entry, settleMs, retries);
      }
    },
    unwatch(filePath, windowId) {
      const entry = entries.get(filePath);
      const viewers = entry?.windows.get(windowId);
      if (viewers > 1) entry.windows.set(windowId, viewers - 1);
      else if (entry) drop(filePath, entry, windowId);
      return { ok: true };
    },
    /** A window closed: drop everything it watched. */
    release(windowId) {
      for (const [filePath, entry] of [...entries]) drop(filePath, entry, windowId);
    },
  };
}

module.exports = { createFileWatchers };
