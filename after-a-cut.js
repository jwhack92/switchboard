'use strict';
// after-a-cut.js: for the start of the app: what the last run left because it was ended
// in the middle of something. Each part says itself what is its own; none waits for another.

const unfinished = require('./unfinished');
const { tidyOwnTemp } = require('./own-temp');
const { removeDeadLocks } = require('./mcp-bridge');

// Only the app can have been ended, and the git it had started goes on for a moment.
const GIT_ENDS_MS = 20000;

/** dir: where unfinished.js keeps its notes from now on. worktrees: of git-worktrees-ipc.js */
function clearUp({ dir, log, worktrees }) {
  unfinished.useFolder(dir);
  const parts = [unfinished.tidy({ log, worktree: (made) => worktrees.finishAdd(made, { waitMs: GIT_ENDS_MS }) }), tidyOwnTemp(), removeDeadLocks()];
  return Promise.all(parts.map((part) => part.catch((err) => log.warn(`[after-a-cut] ${err.message}`))));
}

module.exports = { clearUp };
