'use strict';
// session-branch.js: the branch of the folder a session works in, for the card
// beside its row. The page names a session, never a folder. One git for an
// answer, and none for a folder on a network share that only a transcript names.

const path = require('path');
const { withoutFolders } = require('./log-detail');

const isShare = (folder) => /^[\\/]{2}/.test(folder);

/** The folder of a session, or null. A share only when the user has opened the session there: else it is a name in a transcript. */
function sessionFolder(cached, live) {
  const usable = (folder) => typeof folder === 'string' && path.isAbsolute(folder);
  if (usable(cached) && (!isShare(cached) || cached === live)) return cached;
  return usable(live) ? live : null;
}

/**
 * branchOf(folder)   git.js folderBranch
 * cachedFolder(id)   where the transcript was written: the worktree, if it has one
 * liveFolder(id)     where its terminal was started
 */
function createSessionBranch({ branchOf, cachedFolder, liveFolder, log }) {
  const asked = new Map(); // folder -> the answer that is on its way
  const folderOf = (id) => sessionFolder(cachedFolder(id), liveFolder(id));

  /** { branch, detached, worktree }, or null when there is nothing to tell. */
  return function sessionBranch(id) {
    const folder = typeof id === 'string' ? folderOf(id) : null;
    if (!folder) return Promise.resolve(null);
    if (!asked.has(folder)) {
      asked.set(folder, Promise.resolve(branchOf(folder)).catch((err) => {
        log.info(`[session-branch] ${withoutFolders(err.message)}`); // the folder is gone, or there is no git
        return null;
      }).finally(() => asked.delete(folder)));
    }
    return asked.get(folder);
  };
}

function registerSessionBranch({ ipcMain, ...options }) {
  const sessionBranch = createSessionBranch(options);
  ipcMain.handle('session-branch', (_event, id) => sessionBranch(id));
}

module.exports = { createSessionBranch, registerSessionBranch, sessionFolder };
