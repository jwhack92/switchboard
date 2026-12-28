'use strict';
// git-land-ipc.js: the channel of "Merge into…" and "Bring in main…" (git-land.js), and
// of how far a branch is behind (branch-behind.js).
//
// The page names a place: { projectId, folderPath }, a folder attached to a project,
// { folder }, one that a session was in, for the menu of a worktree in the list of
// sessions, or { session }. Main looks it up. Every answer is an object: { ok: true, ... }
// or { ok: false, error, stale }. stale: look again, something has moved. output: what
// git printed. conflicts: the files that do not fit.
// partly: a fetch failed that may have brought something.

const fs = require('fs');
const { withoutFolders } = require('./log-detail');
const { sessionFolder } = require('./session-branch');

/**
 * sessionFolders(): the folders of all sessions the app knows.
 * cachedFolder(id), liveFolder(id): where a session wrote its transcript, and where it was started
 * told(event, folder, { wide }): the other windows read it again (folder-told.js)
 */
function registerGitLandIpc({ ipcMain, log, projects, sessionFolders, worktrees, cachedFolder = () => null, liveFolder = () => null, told = () => {},
  create = require('./git-land').createGitLand, createBehind = require('./branch-behind').createBranchBehind }) {
  const land = create({ worktrees, log });
  const main = createBehind({ worktrees, log });

  function folderOf(place) {
    if (typeof place?.session === 'string') {
      const folder = sessionFolder(cachedFolder(place.session), liveFolder(place.session));
      if (!folder) throw new Error('The folder of this session is not known.');
      return folder;
    }
    if (typeof place?.folder !== 'string') return projects.attachedFolder(place?.projectId, place?.folderPath).path;
    if (!sessionFolders().includes(place.folder)) throw new Error('This folder is not known.');
    return place.folder;
  }

  /** What asks whether Git still answers for the checkout of this place. Rejects when it does not now (projects.js). */
  const hold = (place, folder) => (typeof place?.session === 'string' || typeof place?.folder === 'string' ? projects.holdCheckout(null, folder) : projects.holdCheckout(place.projectId, place.folderPath));

  const actions = {
    /** Without branches: the one that is checked out in the folder. */
    async look(folder, _by, _own, request) {
      if (request?.branches?.length || (request?.bring && request.into)) return land.look(folder, request);
      const { branch } = await require('./git').folderBranch(folder) || {};
      if (!branch) throw new Error('This folder is on no branch, so there is nothing to merge. Make a branch in it first.');
      return land.look(folder, request?.bring ? { bring: true, into: branch } : { ...request, branches: [branch] });
    },
    merge: (folder, by, own, request) => land.merge(folder, request, { by, own }),
    merges: async (folder) => ({ merges: await land.merges(folder) }),
    undo: (folder, _by, own, id) => land.undo(folder, id, { own }),
    behind: (folder, _by, _own, request) => main.behind(folder, { branches: request?.branches }),
    fetch: (folder, by, own) => main.fetch(folder, { by, own }),
  };

  const CHANGES = new Set(['merge', 'undo', 'fetch']);

  ipcMain.handle('git-land', async (event, action, place, ...args) => {
    const by = event.sender.id;
    let folder;
    try {
      if (action === 'stop') { land.stop(by); return { ok: true }; }
      if (action === 'stop-fetch') { main.stop(by); return { ok: true }; }
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown action');
      folder = folderOf(place);
      const own = await hold(place, folder);
      const answer = await actions[action](folder, by, own, ...args);
      if (CHANGES.has(action)) told(event, folder, { wide: true }); else await own.look(); // a look takes its time
      return { ok: true, ...answer };
    } catch (err) {
      if (err.partly) told(event, folder, { wide: true });
      log.warn(`[merge] ${action}: ${withoutFolders(err.message)}`);
      // git says the same when it is not installed and when the folder is not there.
      const isGone = err.message === 'spawn git ENOENT' && typeof place?.folder === 'string' && !fs.existsSync(place.folder);
      return { ok: false, error: isGone ? `This folder is not there any more: ${place.folder}` : err.message, stale: !!err.stale, ...(err.output && { output: err.output }), ...(err.partly && { partly: true }), ...(err.conflicts && { conflicts: err.conflicts }) };
    }
  });
  return land;
}

module.exports = { registerGitLandIpc };
