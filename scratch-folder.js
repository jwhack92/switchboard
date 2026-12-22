'use strict';
// The one folder for sessions that belong to no project, shown as "Scratch".
// It lies in the home folder and is made when it is first used.

const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRATCH_DIR_NAME = 'claude-tmp';
const SCRATCH_LABEL = 'Scratch';

function scratchPath(homeDir = os.homedir()) {
  return path.join(homeDir, SCRATCH_DIR_NAME);
}

function isScratchPath(p, homeDir = os.homedir(), platform = process.platform) {
  if (typeof p !== 'string' || !p) return false;
  const rules = platform === 'win32' ? path.win32 : path.posix;
  const spelling = (folder) => {
    const resolved = rules.resolve(folder);
    return platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return spelling(p) === spelling(rules.join(homeDir, SCRATCH_DIR_NAME));
}

/** { ok: true, path } or { ok: false, error }: a file may stand in its place. */
function ensureScratchFolder({ homeDir = os.homedir() } = {}) {
  const folder = scratchPath(homeDir);
  try {
    fs.mkdirSync(folder, { recursive: true });
    return { ok: true, path: folder };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** The folders the hiddenProjects setting hides. Never Scratch: "+" would start sessions nobody sees. */
function visibleHiddenSet(hiddenList, homeDir = os.homedir()) {
  return new Set((hiddenList || []).filter((p) => !isScratchPath(p, homeDir)));
}

module.exports = { SCRATCH_DIR_NAME, SCRATCH_LABEL, scratchPath, isScratchPath, ensureScratchFolder, visibleHiddenSet };
