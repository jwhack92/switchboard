// Which project each transcript of one ~/.claude/projects folder belongs to.
//
// Claude Code names the folder after the project's path, with every character
// that is not a letter or a digit turned into "-". "my app" and "my-app", or two
// names in another script, so share a folder. The folder's own path is then only
// that of one of them, and a session must resume in the directory it ran in.
// Used by session-cache.js on the main thread and by workers/scan-projects.js.
const fs = require('fs');
const path = require('path');
const { notAhead } = require('./folder-index-state');
const { deriveProjectPath, firstCwd } = require('./derive-project-path');
const { belongsToFolder } = require('./encode-project-path');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { takeTurns } = require('./jsonl-scan');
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

/** The transcripts in one folder, for the scan of all of them. Null when none names a directory. */
function listFolder(projectsDir, folder) {
  const folderPath = path.join(projectsDir, folder);
  const projectPath = deriveProjectPath(folderPath);
  if (!projectPath) return null;
  try {
    const folderMtimeMs = fs.statSync(folderPath).mtimeMs; // before readdir: a transcript that comes later makes it newer
    return { folder, projectPath, folderMtimeMs, files: fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl')) };
  } catch { return { folder, projectPath, folderMtimeMs: 0, files: [] }; } // the folder is read again
}

/** What the threads of a scan share, for that many files. */
const sharedScan = (count) => ({
  times: new Float64Array(new SharedArrayBuffer(8 * count)), // of each file
  counts: new Int32Array(new SharedArrayBuffer(12)),         // files taken to be looked at, looked at, taken to be read
  turns: new Int32Array(new SharedArrayBuffer(4)),           // at very long lines: takeTurns in jsonl-scan.js
});

/**
 * One thread's part of a scan: yields [index in files, { session, emptyCwd, notAfter }]. Each file is
 * taken by one thread. The time of every file is known before the first one is read, never after:
 * see refreshFolder in session-cache.js.
 */
function* readShared({ projectsDir, files, times, counts, turns }) {
  takeTurns(turns);
  const pathOf = (n) => path.join(projectsDir, files[n].folder, files[n].file);
  for (let n; (n = Atomics.add(counts, 0, 1)) < files.length;) {
    try { times[n] = fs.statSync(pathOf(n)).mtimeMs; } catch {}
    if (Atomics.add(counts, 1, 1) + 1 === files.length) Atomics.notify(counts, 1);
  }
  for (let n; (n = Atomics.load(counts, 1)) < files.length;) Atomics.wait(counts, 1, n);

  for (let n; (n = Atomics.add(counts, 2, 1)) < files.length;) {
    // Not read: the folder stays older than this transcript, so that the next check comes back to it.
    let notAfter = Infinity;
    const session = readSessionFile(pathOf(n), files[n].folder, null, null, () => {
      try { notAfter = fs.statSync(pathOf(n)).mtimeMs - 1; } catch { notAfter = 0; }
    });
    yield [n, { session, emptyCwd: session ? null : firstCwd(pathOf(n)), notAfter }];
  }
}

/** Everything the cache keeps of one folder. times: those of its files; transcripts: what readShared yielded. */
function folderResult({ folder, projectPath, folderMtimeMs, files }, times, transcripts) {
  const pick = projectPathPicker(folder, projectPath);
  const sessions = [];
  const emptyPaths = new Set();
  const unread = []; // sessions whose transcript is there and could not be read
  let indexMtimeMs = times.reduce((newest, ms) => Math.max(newest, notAhead(ms)), notAhead(folderMtimeMs));
  for (const [n, { session, emptyCwd, notAfter }] of transcripts.entries()) {
    if (notAfter !== Infinity) unread.push(path.basename(files[n], '.jsonl'));
    indexMtimeMs = Math.min(indexMtimeMs, notAfter);
    if (session) sessions.push({ ...session, projectPath: pick(session.cwd) });
    else if (belongsToFolder(emptyCwd, folder)) emptyPaths.add(pick(emptyCwd));
  }
  return { folder, projectPath, sessions, indexMtimeMs, emptyPaths: [...emptyPaths], unread };
}

/** Whether a transcript in this folder started in the project `isThisProject` tells. */
function folderHasProject(folderPath, isThisProject) {
  try {
    return fs.readdirSync(folderPath)
      .some(f => f.endsWith('.jsonl') && isThisProject(firstCwd(path.join(folderPath, f))));
  } catch { return false; }
}

module.exports = { projectPathPicker, emptyProjectPath, listFolder, sharedScan, readShared, folderResult, folderHasProject };
