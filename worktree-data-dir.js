'use strict';
// worktree-data-dir.js: a copy of the app started from a git worktree does not
// open the real data folder.
//
// Without SWITCHBOARD_DATA_DIR every start uses ~/.switchboard, so a trial start
// of a branch would write to the database the everyday app is using. In a linked
// worktree `.git` is a file; in the main checkout it is a folder, and a packaged
// app has none. Only the first is given a folder of its own.

const nodeFs = require('fs');
const os = require('os');
const path = require('path');

const FOLDER = 'switchboard-worktrees';

/**
 * Names a data folder in env.SWITCHBOARD_DATA_DIR for a start from a worktree that
 * has none. Returns that folder, or null when env was left as it is.
 */
function useOwnDataDir({ appDir, env = process.env, tmpdir = os.tmpdir(), fs = nodeFs } = {}) {
  if (env.SWITCHBOARD_DATA_DIR) return null;
  try {
    if (!fs.statSync(path.join(appDir, '.git')).isFile()) return null;
  } catch {
    return null;
  }
  const dir = path.join(tmpdir, FOLDER, path.basename(appDir));
  env.SWITCHBOARD_DATA_DIR = dir;
  return dir;
}

/** Whether a data folder was named above, and not by the user. It is for that one app (pty-env.js). */
function isOwnDataDir(dir, { tmpdir = os.tmpdir() } = {}) {
  return !!dir && path.dirname(dir) === path.join(tmpdir, FOLDER);
}

module.exports = { useOwnDataDir, isOwnDataDir };
