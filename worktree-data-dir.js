'use strict';
// worktree-data-dir.js: a copy of the app started from a git worktree does not
// open the real data folder.
//
// Without SWITCHBOARD_DATA_DIR every start uses ~/.switchboard, so a trial start
// of a branch would write to the database the everyday app is using. In a linked
// worktree `.git` is a file; in the main checkout it is a folder, and a packaged
// app has none. Only the first is given a folder of its own.
//
// It is called like the worktree. Two worktrees of the same name, in different
// places, would share it, and the second start would only bring the window of the
// first to the front: so a note in it says whose it is, and the other gets a longer name.

const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');

const FOLDER = 'switchboard-worktrees';
const NOTE = 'worktree.txt';
const same = (place) => (process.platform === 'win32' ? place.toLowerCase() : place);

/** Whether the folder is this worktree's, or nobody's and now is. One that cannot be asked counts as its own, as before. */
function isMine(dir, appDir, fs) {
  const note = path.join(dir, NOTE);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(note, appDir, { flag: 'wx' });
    return true;
  } catch { /* it is there */ }
  try {
    const whose = fs.readFileSync(note, 'utf8').trim();
    return !whose || same(whose) === same(appDir);
  } catch {
    return true;
  }
}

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
  const place = path.resolve(appDir);
  let dir = path.join(tmpdir, FOLDER, path.basename(place));
  if (!isMine(dir, place, fs)) dir += `-${createHash('sha256').update(same(place)).digest('hex').slice(0, 8)}`;
  env.SWITCHBOARD_DATA_DIR = dir;
  return dir;
}

/** Whether a data folder was named above, and not by the user. It is for that one app (pty-env.js). */
function isOwnDataDir(dir, { tmpdir = os.tmpdir() } = {}) {
  return !!dir && path.dirname(dir) === path.join(tmpdir, FOLDER);
}

module.exports = { useOwnDataDir, isOwnDataDir };
