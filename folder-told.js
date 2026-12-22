'use strict';
// folder-told.js: one window has changed something in a folder (a commit, a stage, a
// file that was saved, a merge), and the other windows may show that folder. Each is
// told once and reads again what it has on screen (public/folder-told.js). The window
// that did it knows already: it is not told.

/** registry: window-registry.js */
function createFolderTold({ registry }) {
  /**
   * place: the folder or the file that changed. wide: more than that place can have
   * changed: a commit or a merge moves branches, which every worktree shares.
   */
  function tell(event, place, { wide = false } = {}) {
    if (typeof place !== 'string' || !place) return;
    let from = null;
    try { from = registry.windowIdOf(event); } catch { /* it was closed meanwhile: then all others are told */ }
    for (const { id } of registry.allWindows()) if (id !== from) registry.sendTo(id, 'folder-changed-elsewhere', { path: place, wide });
  }

  /** A handler that tells once it is done, and not when it failed. placeOf(...args): what changed; as it is for (projectId, folderPath, …). */
  const after = (handler, { wide = false, placeOf = (_projectId, folderPath) => folderPath } = {}) => async (event, ...args) => {
    const answer = await handler(event, ...args);
    if (answer && !answer.error) tell(event, placeOf(...args), { wide });
    return answer;
  };

  return { tell, after };
}

module.exports = { createFolderTold };
