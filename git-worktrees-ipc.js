'use strict';
// git-worktrees-ipc.js: the one channel of the Worktrees view, and what the app
// knows of its sessions and projects for git-worktrees.js.
//
// The page names a project, a folder attached to it, and a worktree of the list
// it was given; main looks each of them up. Without a project the folder is one of the
// list of sessions, for the menu of a worktree in the list of sessions: that menu can only
// look and remove. Every answer is an object:
// { ok: true, ... } or { ok: false, error }.

const fsp = require('fs/promises');
const { fileKey, fullPath } = require('./file-identity');
const { withoutFolders } = require('./log-detail');

/** Without this git says that it is not installed: a program cannot start in a folder that is not there. */
const isGone = (folder) => fsp.stat(folder).then(() => false, (err) => err.code === 'ENOENT' || err.code === 'ENOTDIR');

/**
 * allSessions()     [{ sessionId, projectPath, modified }]: where each transcript was written
 * liveSessions()    [{ id, folder, working }]: every terminal that runs, and where it was started
 * elsewhereIds()    the sessions that run in another program
 * schedules()       [{ label, projectPath }] of the scheduled tasks that are on
 * unsaved()         a promise of the files with text that is typed and not saved
 * listedFolders()   the folders of the list of sessions, also those without a session
 * gone(path)        a worktree was removed
 * told(event, folder, { wide })   the other windows read it again (folder-told.js)
 * pulls(folder, entries)          which pull request each worktree has (worktree-pulls.js)
 * projects          projects.js; allFolders(): [{ projectId, path }]; projectName(id)
 */
function registerGitWorktreesIpc({
  ipcMain, log, projects, allFolders, projectName, allSessions, liveSessions, elsewhereIds, tasks, schedules, unsaved, withoutWatches, listedFolders = () => [], gone = () => {}, told = () => {},
  pulls = async () => ({}),
  create = require('./git-worktrees').createGitWorktrees,
}) {
  function uses() {
    const live = liveSessions();
    const running = new Set([...live.map(({ id }) => id), ...elsewhereIds()]);
    // What one does in another program is not known here.
    const working = new Set([...live.filter((one) => one.working).map(({ id }) => id), ...elsewhereIds()]);
    const known = allSessions();
    const written = new Map(known.map(({ sessionId, projectPath }) => [sessionId, projectPath]));
    return [
      ...known.map(({ sessionId, projectPath, modified }) => ({ id: sessionId, folder: projectPath, running: running.has(sessionId), working: working.has(sessionId), at: Date.parse(modified) || 0 })),
      // Claude can have gone on into a worktree: then it holds both folders.
      ...live.filter(({ id, folder }) => written.get(id) !== folder).map(({ id, folder, working: works }) => ({ id, folder, running: true, working: !!works, at: Date.now() })),
    ];
  }

  /** The folders attached to a project that are this worktree, or in it. */
  function attachedIn(place) {
    const keyOf = (name) => { const full = fullPath(name); return full ? fileKey(full) : ''; };
    const key = keyOf(place);
    return allFolders().filter(({ path }) => { const other = keyOf(path); return other === key || (other.startsWith(key) && /[\\/]/.test(other[key.length])); });
  }

  const attached = new Map(); // worktree → attachedIn(), from before it went: afterwards a link in its path leads nowhere
  const worktrees = create({
    log, uses, tasks, schedules, unsaved, withoutWatches,
    async onRemoved(place) {
      for (const { projectId, path } of attached.get(place) || []) await projects.detachFolder(projectId, path);
      gone(place);
    },
  });

  // own: asks whether Git still answers for the checkout of this folder (projects.js, holdCheckout).
  const actions = {
    list: async (folder) => ({ entries: await worktrees.list(folder) }),
    details: (folder, _by, _own, target) => worktrees.details(folder, target),
    size: (folder, by, _own, target) => worktrees.size(folder, target, by),
    async check(folder, by, _own, target, { atRest, seen } = {}) {
      return { ...await worktrees.check(folder, target, by, { atRest, seen }), attached: [...new Set(attachedIn(target).map(({ projectId }) => projectName(projectId)))] };
    },
    merged: (folder, by) => worktrees.mergedOnes(folder, by),
    async remove(folder, _by, own, target, seen) {
      attached.set(target, attachedIn(target));
      try { return await worktrees.remove(folder, target, seen, { own }); } finally { attached.delete(target); }
    },
    /** entries: those of the list, as the page has them. */
    pulls: async (folder, _by, _own, entries) => ({ pulls: await pulls(folder, (Array.isArray(entries) ? entries : []).filter((one) => typeof one?.path === 'string')) }),
    prune: (folder, _by, own, paths) => worktrees.prune(folder, paths, { own }),
    plan: (folder) => worktrees.plan(folder),
    add: (folder, _by, own, spec) => worktrees.add(folder, spec, { own }),
  };

  const CHANGES = new Set(['remove', 'prune', 'add']);
  const OF_SESSIONS = new Set(['check', 'remove']);

  function folderFor(action, projectId, folderPath) {
    if (projectId !== null) return projects.attachedFolder(projectId, folderPath).path;
    const isKnown = typeof folderPath === 'string' && (uses().some(({ folder }) => folder === folderPath) || listedFolders().includes(folderPath));
    if (!isKnown || !OF_SESSIONS.has(action)) throw new Error('This folder is not known.');
    return folderPath;
  }

  ipcMain.handle('git-worktrees', async (event, action, projectId, folderPath, ...args) => {
    const by = event.sender.id;
    try {
      if (action === 'stop') { worktrees.stop(by); return { ok: true }; }
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown action');
      const folder = folderFor(action, projectId, folderPath);
      if (projectId === null && await isGone(folder)) throw new Error('Its folder is gone already, so there is nothing to remove. Its sessions stay in the list: you can read them, and archive them.');
      const own = await projects.holdCheckout(projectId, folderPath);
      const answer = await actions[action](folder, by, own, ...args);
      if (CHANGES.has(action)) told(event, folderPath, { wide: true }); else await own.look(); // a look takes its time
      return { ok: true, ...answer };
    } catch (err) {
      if (err.message !== 'stopped') log.warn(`[worktrees] ${action}: ${withoutFolders(err.message)}`);
      return { ok: false, error: err.message };
    }
  });

  const hold = (folder) => projects.holdCheckout(null, folder);
  const held = (action) => async (folder, by, ...args) => actions[action](folder, by, await hold(folder), ...args);
  return {
    worktrees, // for git-land-ipc.js too
    /** For session-attempts.js, which knows the folder itself: (folder, windowId, worktree, …). */
    check: held('check'),
    remove: held('remove'),
    hold,
    /** For the History of a worktree: a folder attached to the project, or a worktree of one that was listed. */
    folderOf(projectId, folderPath) {
      try { return projects.attachedFolder(projectId, folderPath).path; } catch (err) {
        if (allFolders().some((folder) => folder.projectId === projectId && worktrees.knows(folder.path, folderPath))) return folderPath;
        throw err;
      }
    },
  };
}

module.exports = { registerGitWorktreesIpc };
