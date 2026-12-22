// Which project each transcript of one ~/.claude/projects folder belongs to.
//
// Claude Code names the folder after the project's path, with every character
// that is not a letter or a digit turned into "-". "my app" and "my-app", or two
// names in another script, so share a folder. The folder's own path is then only
// that of one of them, and a session must resume in the directory it ran in.
// Used by session-cache.js on the main thread and by workers/scan-projects.js.
const fs = require('fs');
const path = require('path');
const { firstCwd } = require('./derive-project-path');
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
const emptyProjectPath = (filePath, folder, pick) => projectOfEmpty(firstCwd(filePath), folder, pick);
/** The same for one whose directory was read already. */
const projectOfEmpty = (cwd, folder, pick) => (belongsToFolder(cwd, folder) ? pick(cwd) : null);

/** One transcript as folder-scan.js wants it: { session, emptyCwd, mtimeMs }. session: null when it holds no conversation. */
function readTranscript(filePath, folder) {
  // Before the read, never after: see refreshNow in session-cache.js.
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(filePath).mtimeMs; } catch {}
  const session = readSessionFile(filePath, folder, null);
  return { session, emptyCwd: session ? null : firstCwd(filePath), mtimeMs };
}

/** Whether a transcript in this folder started in the project `isThisProject` tells. */
function folderHasProject(folderPath, isThisProject) {
  try {
    return fs.readdirSync(folderPath)
      .some(f => f.endsWith('.jsonl') && isThisProject(firstCwd(path.join(folderPath, f))));
  } catch { return false; }
}

module.exports = { projectPathPicker, emptyProjectPath, projectOfEmpty, readTranscript, folderHasProject };
