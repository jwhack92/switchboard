'use strict';
// Whether a new session can have a git worktree of its own. In a folder that is in
// no git repository, claude --worktree ends with an error and no session.

const fs = require('fs');
const path = require('path');

const isThere = (file) => { try { fs.statSync(file); return true; } catch (err) { return !['ENOENT', 'ENOTDIR'].includes(err.code); } };

/** By its files, as git looks for it: no program is started for it. A bare repository is one too. */
function isInRepository(folder) {
  let dir;
  try { dir = fs.realpathSync(folder); } catch { return true; }
  for (; ; dir = path.dirname(dir)) {
    if (isThere(path.join(dir, '.git'))) return true;
    if (['HEAD', 'objects', 'refs'].every((name) => isThere(path.join(dir, name)))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

/** A WorktreeCreate hook makes the worktree itself, and needs no git for it. */
function hasWorktreeHook(folder, claudeDir) {
  const files = [path.join(claudeDir, 'settings.json'), path.join(folder, '.claude', 'settings.json'), path.join(folder, '.claude', 'settings.local.json')];
  return files.some((file) => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')).hooks.WorktreeCreate.length > 0; } catch { return false; }
  });
}

/** False only when it is certain: whatever cannot be read is left to claude, which gives its reason. claudeDir: ~/.claude */
const canHaveWorktree = (folder, claudeDir) => isInRepository(folder) || hasWorktreeHook(folder, claudeDir);

module.exports = { canHaveWorktree };
