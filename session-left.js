'use strict';
// session-left.js: what the running sessions still have open in files: those a session
// changed and that are not committed. For the column "Still open" of Processes
// (public/process-left.js), so that nobody opens the page of each session in the evening.
//
// Read when a page asks, and never by itself: the transcripts by the thread of
// session-files.js, and one `git status` for each repository the files are in, however many
// sessions work there. A change made before the last commit of its file is in that commit
// and does not count. What a shell command changed is in no transcript.
//
// Pure Node: the ipc is wired by registerIpc().

const path = require('path');
const { fileKey } = require('./file-identity');
const { topOf } = require('./changed-by');
const { withoutFolders } = require('./log-detail');

const FILES_MAX = 2000;        // of one session, its latest changes
const REPOSITORIES_AT_ONCE = 3;
const REPOSITORY_MS = 20000;   // a folder on a share that is gone holds up no other
const SECOND_MS = 1000;        // git gives whole seconds
const NAMED = 10;
const NO_ANSWER = 'git does not answer';
const isShare = (name) => /^[\\/]{2}/.test(name); // never asked: it is only a name in a transcript

/** One after the other in `lanes` lanes. */
async function each(list, lanes, act) {
  const left = [...list];
  await Promise.all(Array.from({ length: Math.min(lanes, left.length) }, async () => {
    while (left.length) await act(left.shift());
  }));
}

/**
 * createSessionLeft({ sessionFiles, git, runningSessions, log })
 *   sessionFiles       list(id) of session-files.js
 *   git                { changedFiles(top), lastCommits(top, names, sinceMs) }, of git.js
 *   runningSessions()  [{ key, id }]: the name main has for it, and that of its transcript. Without the terminals
 */
function createSessionLeft({ sessionFiles, git, runningSessions, log, repositoryMs = REPOSITORY_MS, findTop = topOf, keyOf = fileKey }) {
  let asking = null; // three windows can ask the same

  const within = (promise, ms) => {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(reject, ms, new Error(NO_ANSWER)); })]).finally(() => clearTimeout(timer));
  };

  /** The files of one repository that are not committed, as [{ path, key, name }]: only those that a session may have changed. */
  async function openIn(top, names) {
    const { changes } = await git.changedFiles(top);
    // One that was renamed since is also the old one.
    return changes.flatMap((change) => [change.path, change.oldPath].filter((name) => name && names.has(path.basename(name)))
      .map((name) => ({ path: change.path, key: keyOf(path.join(top, name)) })));
  }

  /** { key: { count, names } }, or { key: null } where it is not known. */
  async function read() {
    const sessions = runningSessions();
    const left = Object.fromEntries(sessions.map(({ key }) => [key, { count: 0, names: [] }]));
    const known = new Map(); // folder -> the top of its repository
    const tops = new Map();  // top -> [{ key of the session, path, ms }]
    await Promise.all(sessions.map(async ({ key, id }) => {
      const got = await sessionFiles.list(id);
      if (got.error) { left[key] = null; return; }
      const changed = got.files.filter((file) => file.changed).sort((a, b) => b.changedMs - a.changedMs).slice(0, FILES_MAX);
      if (changed.some((file) => isShare(file.path))) { left[key] = null; return; }
      for (const file of changed) {
        const top = await findTop(file.path, known);
        if (!top) continue; // of no repository: there is nothing to commit
        if (!tops.has(top)) tops.set(top, []);
        tops.get(top).push({ key, path: file.path, ms: file.changedMs });
      }
    }));
    await each(tops, REPOSITORIES_AT_ONCE, async ([top, files]) => {
      try {
        const open = await within(openIn(top, new Set(files.map((file) => path.basename(file.path)))), repositoryMs);
        if (!open.length) return;
        const byKey = new Map(open.map((one) => [one.key, one.path]));
        const mine = files.map((file) => ({ ...file, at: byKey.get(keyOf(file.path)) })).filter((file) => file.at);
        if (!mine.length) return;
        // A repository without a commit has no last one.
        const commits = await within(git.lastCommits(top, [...new Set(mine.map((file) => file.at))], Math.min(...mine.map((file) => file.ms))), repositoryMs)
          .catch((err) => { if (err.timedOut || err.message === NO_ANSWER) throw err; return new Map(); });
        for (const { key, at, ms } of mine) {
          if (ms && ms < (commits.get(at) || 0) + SECOND_MS) continue;
          if (!left[key]) continue;
          left[key].count++;
          if (left[key].names.length < NAMED) left[key].names.push(at);
        }
      } catch (err) {
        log.info(`[session-left] ${withoutFolders(err.message)}`);
        for (const { key } of files) left[key] = null;
      }
    });
    return left;
  }

  function look() {
    asking ||= read().finally(() => { asking = null; });
    return asking;
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('sessions-left', () => look().catch((err) => {
      log.warn(`[session-left] ${withoutFolders(err.message)}`);
      return null;
    }));
  }

  return { look, registerIpc };
}

module.exports = { createSessionLeft };
