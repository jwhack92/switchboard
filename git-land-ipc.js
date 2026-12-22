'use strict';
// git-land-ipc.js: the channel of "Merge into…" (git-land.js).
//
// The page names a place: { projectId, folderPath }, a folder attached to a project,
// or { folder }, one that a session was in, for the menu of a worktree in the list of
// sessions. Main looks it up. Every answer is an object: { ok: true, ... } or
// { ok: false, error, stale }. stale: look again, something has moved.

const fs = require('fs');
const { withoutFolders } = require('./log-detail');

/** sessionFolders(): the folders of all sessions the app knows. */
function registerGitLandIpc({ ipcMain, log, projects, sessionFolders, worktrees, create = require('./git-land').createGitLand }) {
  const land = create({ worktrees, log });

  function folderOf(place) {
    if (typeof place?.folder !== 'string') return projects.attachedFolder(place?.projectId, place?.folderPath).path;
    if (!sessionFolders().includes(place.folder)) throw new Error('This folder is not known.');
    return place.folder;
  }

  const actions = {
    /** Without branches: the one that is checked out in the folder. */
    async look(folder, _by, request) {
      if (request?.branches?.length) return land.look(folder, request);
      const { branch } = await require('./git').folderBranch(folder) || {};
      if (!branch) throw new Error('This folder is on no branch, so there is nothing to merge. Make a branch in it first.');
      return land.look(folder, { ...request, branches: [branch] });
    },
    merge: (folder, by, request) => land.merge(folder, request, { by }),
    merges: async (folder) => ({ merges: await land.merges(folder) }),
    undo: (folder, _by, id) => land.undo(folder, id),
  };

  ipcMain.handle('git-land', async (event, action, place, ...args) => {
    const by = event.sender.id;
    try {
      if (action === 'stop') { land.stop(by); return { ok: true }; }
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown action');
      return { ok: true, ...await actions[action](folderOf(place), by, ...args) };
    } catch (err) {
      log.warn(`[merge] ${action}: ${withoutFolders(err.message)}`);
      // git says the same when it is not installed and when the folder is not there.
      const isGone = err.message === 'spawn git ENOENT' && typeof place?.folder === 'string' && !fs.existsSync(place.folder);
      return { ok: false, error: isGone ? `This folder is not there any more: ${place.folder}` : err.message, stale: !!err.stale };
    }
  });
  return land;
}

module.exports = { registerGitLandIpc };
