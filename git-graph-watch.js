// git-graph-watch.js: tells the History view that its repository has changed.
//
// Ported from doctly/switchboard fedffd5 (the repo watcher in its
// git-graph-service.js), and changed on the way: upstream polls with
// synchronous stats and a synchronous walk of refs/, goes on for up to 15
// minutes after the last read, and sends to the one main window. Here a watch
// belongs to one view in one window. It ends when the view says so (hidden or
// closed), when the window closes or loads another page, and it does not poll
// while the window is minimized or hidden.
//
// It looks at a few files instead of asking git: a look costs no process.

const path = require('path');
const folderAccess = require('./folder-access');

const POLL_MS = 2000;
const MAX_PER_WINDOW = 4;
const MAX_REF_DIRS = 2000;

/**
 * One string for "the refs, HEAD and the index are as they were". Throws when the share does not
 * answer: that is no change, and each view would hold a thread that every file operation needs.
 */
async function repoStamp({ gitDir, commonDir }, { access = folderAccess } = {}) {
  const { fsp } = access;
  if (!access.mayLook(gitDir, { tell: false })) throw new Error('its drive or share does not answer');
  const unlessSilent = (instead) => (err) => { if (err.code === 'NOT_REACHABLE') throw err; return instead; };
  const parts = [];
  const note = async (file, time = true) => {
    const stat = await fsp.stat(file).catch(unlessSilent(null));
    parts.push(stat ? `${stat.size}:${time ? stat.mtimeMs : ''}` : '-');
  };
  await note(path.join(gitDir, 'HEAD'));
  await note(path.join(gitDir, 'logs', 'HEAD'));
  // The size only: every "git status" in the terminal gives it a new time.
  await note(path.join(gitDir, 'index'), false);
  await note(path.join(commonDir, 'packed-refs'));
  await note(path.join(commonDir, 'logs', 'refs', 'stash'));
  await note(path.join(commonDir, 'reftable', 'tables.list'));
  // "git fetch --deepen" brings older commits and moves no ref.
  await note(path.join(commonDir, 'shallow'));
  // git writes a ref by renaming a file into place, which gives the FOLDER a
  // new time. So the folders are enough, however many branches there are.
  const dirs = [path.join(commonDir, 'refs')];
  for (let i = 0; i < dirs.length && i < MAX_REF_DIRS; i += 1) {
    parts.push(dirs[i]);
    await note(dirs[i]);
    const entries = await fsp.readdir(dirs[i], { withFileTypes: true }).catch(unlessSilent([]));
    for (const entry of entries) if (entry.isDirectory()) dirs.push(path.join(dirs[i], entry.name));
  }
  return parts.join('|');
}

function createGitGraphWatches({ stampOf = repoStamp, pollMs = POLL_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const windows = new Map(); // window id -> { win, views: Map(view id -> watch), dispose }

  const canBeSeen = (win) => !win.isDestroyed() && win.isVisible() && !win.isMinimized();

  function pause(watch) {
    if (watch.timer) clearTimer(watch.timer);
    watch.timer = null;
  }

  function arm(watch) {
    if (watch.ended || watch.timer || watch.looking || !canBeSeen(watch.win)) return;
    watch.timer = setTimer(() => { watch.timer = null; look(watch); }, pollMs);
  }

  async function look(watch) {
    if (watch.ended || watch.looking) return;
    watch.looking = true;
    // The next look is set only when this one is done: a slow share is asked
    // one thing at a time.
    const stamp = await stampOf(watch.dirs).catch(() => null);
    watch.looking = false;
    if (watch.ended) return;
    if (stamp !== null && stamp !== watch.stamp) {
      watch.stamp = stamp;
      try { watch.win.webContents.send('git-graph-changed', watch.viewId, stamp); } catch {}
    }
    arm(watch);
  }

  function listen(win) {
    const views = new Map();
    const hide = () => { for (const watch of views.values()) pause(watch); };
    // Back on screen: look now, not in two seconds.
    const show = () => { for (const watch of views.values()) if (!watch.timer && canBeSeen(win)) look(watch); };
    const end = () => stopWindow(win.id);
    const heard = [
      [win, 'minimize', hide], [win, 'hide', hide], [win, 'restore', show], [win, 'show', show], [win, 'closed', end],
      [win, 'maximize', show], // all that Windows says of a minimized window that was maximized before
      // A reload: the page that asked is gone, and nobody else will say stop.
      [win.webContents, 'did-navigate', end], [win.webContents, 'render-process-gone', end],
    ];
    for (const [target, name, fn] of heard) target.on(name, fn);
    const dispose = () => {
      for (const [target, name, fn] of heard) { try { target.removeListener(name, fn); } catch {} }
    };
    const entry = { win, views, dispose };
    windows.set(win.id, entry);
    return entry;
  }

  function endWatch(watch) {
    watch.ended = true;
    pause(watch);
  }

  /**
   * Watch a repository for one view of one window. `dirs` may be a promise: the
   * watch is there from now on, so a stop that comes first is not lost.
   * Resolves with the stamp as it is now, or null when there is nothing to watch.
   */
  async function start(win, viewId, dirs) {
    stop(win.id, viewId);
    const { views } = windows.get(win.id) || listen(win);
    while (views.size >= MAX_PER_WINDOW) {
      const [oldest] = views.keys();
      endWatch(views.get(oldest));
      views.delete(oldest);
    }
    const watch = { win, viewId, dirs: null, stamp: null, timer: null, looking: true, ended: false };
    views.set(viewId, watch);
    watch.dirs = await Promise.resolve(dirs).catch(() => null);
    if (watch.ended) return null;
    if (!watch.dirs) { stop(win.id, viewId); return null; }
    watch.stamp = await stampOf(watch.dirs).catch(() => null);
    watch.looking = false;
    arm(watch);
    return watch.stamp;
  }

  function stop(windowId, viewId) {
    const entry = windows.get(windowId);
    const watch = entry && entry.views.get(viewId);
    if (!watch) return;
    endWatch(watch);
    entry.views.delete(viewId);
    if (!entry.views.size) stopWindow(windowId);
  }

  function stopWindow(windowId) {
    const entry = windows.get(windowId);
    if (!entry) return;
    windows.delete(windowId);
    for (const watch of entry.views.values()) endWatch(watch);
    entry.dispose();
  }

  return { start, stop, stopWindow };
}

module.exports = { createGitGraphWatches, repoStamp };
