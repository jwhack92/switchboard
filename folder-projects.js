// Which project each transcript of one ~/.claude/projects folder belongs to.
//
// Claude Code names the folder after the project's path, with every character
// that is not a letter or a digit turned into "-". "my app" and "my-app", or two
// names in another script, so share a folder. The folder's own path is then only
// that of one of them, and a session must resume in the directory it ran in.
// Used by session-cache.js on the main thread and by workers/scan-projects.js.
const fs = require('fs');
const path = require('path');
const { getFolderIndexMtimeMs } = require('./folder-index-state');
const { deriveProjectPath, firstCwd } = require('./derive-project-path');
const { belongsToFolder } = require('./encode-project-path');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { readSessionFile } = getHarness(DEFAULT_HARNESS);

/**
 * A function from a transcript's directory to the project path to store.
 *   folderPath  the path for a directory that does not fit the folder's name:
 *               a folder renamed by hand, or by an older naming scheme
 *   known       paths already stored for this folder. On Windows C:\app and
 *               c:\app are one project, and the spelling that is known stays.
 */
function projectPathPicker(folder, folderPath, known = [], platform = process.platform) {
  const key = (p) => (platform === 'win32' ? p.replace(/\//g, '\\').toLowerCase() : p);
  const spellings = new Map();
  const spell = (p) => {
    if (!spellings.has(key(p))) spellings.set(key(p), p);
    return spellings.get(key(p));
  };
  for (const p of [...known, folderPath]) if (p) spell(p);
  return (cwd) => (belongsToFolder(cwd, folder, platform) ? spell(cwd) : folderPath);
}

/**
 * The project of a transcript that holds no conversation, or null: a project
 * that was added and not used yet has only its seed.
 */
function emptyProjectPath(filePath, folder, pick) {
  const cwd = firstCwd(filePath);
  return belongsToFolder(cwd, folder) ? pick(cwd) : null;
}

/** Everything the cache keeps of one folder, read in full. Null when no transcript names a directory. */
function readFolder(projectsDir, folder) {
  const folderPath = path.join(projectsDir, folder);
  const projectPath = deriveProjectPath(folderPath);
  if (!projectPath) return null;
  // Before the transcripts, never after: see refreshFolder in session-cache.js.
  let indexMtimeMs = getFolderIndexMtimeMs(folderPath);
  const pick = projectPathPicker(folder, projectPath);
  const sessions = [];
  const emptyPaths = new Set();

  try {
    for (const file of fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'))) {
      const filePath = path.join(folderPath, file);
      // Not read: the folder stays older than this transcript, so that the next check comes back to it.
      const s = readSessionFile(filePath, folder, projectPath, null, () => {
        try { indexMtimeMs = Math.min(indexMtimeMs, fs.statSync(filePath).mtimeMs - 1); } catch { indexMtimeMs = 0; }
      });
      if (s) sessions.push({ ...s, projectPath: pick(s.cwd) });
      else emptyPaths.add(emptyProjectPath(filePath, folder, pick));
    }
  } catch { indexMtimeMs = 0; } // not all of them: the folder is read again
  emptyPaths.delete(null);

  return { folder, projectPath, sessions, indexMtimeMs, emptyPaths: [...emptyPaths] };
}

/** Whether a transcript in this folder started in the project `isThisProject` tells. */
function folderHasProject(folderPath, isThisProject) {
  try {
    return fs.readdirSync(folderPath)
      .some(f => f.endsWith('.jsonl') && isThisProject(firstCwd(path.join(folderPath, f))));
  } catch { return false; }
}

module.exports = { projectPathPicker, emptyProjectPath, readFolder, folderHasProject };
