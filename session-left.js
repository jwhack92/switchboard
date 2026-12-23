'use strict';
// session-left.js: what sessions still have open in files: those a session changed and that
// are not committed. Of the running ones for the column "Still open" of Processes
// (public/process-left.js), so that nobody opens the page of each session in the evening, and
// of those that ended in the last days for the line below it (public/ended-left.js).
//
// Read when a page asks, and never by itself: the transcripts by the thread of
// session-files.js, and one `git status` for each repository the files are in, however many
// sessions work there. A change made before the last commit of its file is in that commit
// and does not count. What a shell command changed is in no transcript.
//
// Pure Node: the ipc is wired by registerIpc().

const fsp = require('fs/promises');
const path = require('path');
const { fileKey } = require('./file-identity');
const { topOf } = require('./changed-by');
const { withoutFolders } = require('./log-detail');

const FILES_MAX = 2000;        // of one session, its latest changes
const REPOSITORIES_AT_ONCE = 3;
const REPOSITORY_MS = 20000;   // a folder on a share that is gone holds up no other
const PLACE_MS = 5000;         // the same for finding out which repository a file is in
const SECOND_MS = 1000;        // git gives whole seconds
const NAMED = 10;
const ENDED_DAYS = 7;
const ENDED_MAX = 100;         // the ones used last
const ENDED_AT_ONCE = 4;       // transcripts: the thread that reads them has other questions too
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
 *   reaches(file)      false when its drive or share does not answer (folder-access.js)
 *   allSessions()      [{ sessionId, projectPath, modified, scripted }] of all transcripts; elsewhereIds(): those that run in another program
 */
function createSessionLeft({ sessionFiles, git, runningSessions, allSessions = () => [], elsewhereIds = () => [], reaches = async () => true, log, repositoryMs = REPOSITORY_MS, placeMs = PLACE_MS, findTop = topOf, keyOf = fileKey }) {
  let asking = null; // three windows can ask the same
  let askingEnded = null;

  const within = (promise, ms) => {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(reject, ms, new Error(NO_ANSWER)); })]).finally(() => clearTimeout(timer));
  };

  const isThere = (folder) => fsp.stat(folder).then(() => true, () => false);
  const isIn = (folder, file) => { const below = path.relative(folder, file); return !!below && below.split(path.sep)[0] !== '..' && !path.isAbsolute(below); };

  /**
   * The top of the repository a file is in, null for one in none, or undefined when nobody can say: its drive
   * does not answer or is not there, or the folder its session worked in is gone, or has another name now.
   * silent: the places that did not answer. Each question to one holds a thread, so there is one.
   */
  async function topFor(file, folder, known, silent) {
    const root = path.parse(file).root;
    const place = root + file.slice(root.length).split(/[\\/]/).slice(0, root === '/' ? 2 : 0).join('/');
    if (silent.has(place)) return undefined;
    try {
      return await within((async () => {
        if (!await reaches(file)) throw new Error(NO_ANSWER);
        const top = await findTop(file, known);
        if (top || !path.isAbsolute(file)) return top;
        return await isThere(root) && (!folder || !isIn(folder, file) || await isThere(folder)) ? null : undefined;
      })(), placeMs);
    } catch (err) {
      silent.add(place);
      log.info(`[session-left] ${withoutFolders(err.message)}`);
      return undefined;
    }
  }

  /** The files of one repository that are not committed, as [{ path, key, name }]: only those that a session may have changed. */
  async function openIn(top, names) {
    const { changes } = await git.changedFiles(top);
    // One that was renamed since is also the old one.
    return changes.flatMap((change) => [change.path, change.oldPath].filter((name) => name && names.has(path.basename(name)))
      .map((name) => ({ path: change.path, key: keyOf(path.join(top, name)) })));
  }

  /** { key: { count, names } }, or { key: null } where it is not known. */
  async function read(sessions, atOnce = sessions.length) {
    const left = Object.fromEntries(sessions.map(({ key }) => [key, { count: 0, names: [] }]));
    const known = new Map(); // folder -> the top of its repository
    const tops = new Map();  // top -> [{ key of the session, path, ms }]
    const silent = new Set();
    await each(sessions, atOnce, async ({ key, id, folder }) => {
      const got = await sessionFiles.list(id);
      if (got.error) { left[key] = null; return; }
      const changed = got.files.filter((file) => file.changed).sort((a, b) => b.changedMs - a.changedMs).slice(0, FILES_MAX);
      if (changed.some((file) => isShare(file.path))) { left[key] = null; return; }
      for (const file of changed) {
        const top = await topFor(file.path, folder, known, silent);
        if (top === undefined) { left[key] = null; return; }
        if (!top) continue; // of no repository: there is nothing to commit
        if (!tops.has(top)) tops.set(top, []);
        tops.get(top).push({ key, path: file.path, ms: file.changedMs });
      }
    });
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
    asking ||= read(runningSessions()).finally(() => { asking = null; });
    return asking;
  }

  /** { list: [{ id, count, names }], looked, unknown, more, days }: of the sessions that ended in the last days, the last one first. */
  async function readEnded(now) {
    const runs = new Set([...runningSessions().flatMap(({ key, id }) => [key, id]), ...elsewhereIds()]);
    const since = now - ENDED_DAYS * 86400000;
    const all = allSessions().map(({ sessionId, projectPath, modified, scripted }) => ({ id: sessionId, folder: projectPath, ms: Date.parse(modified), scripted }))
      .filter(({ id, ms, scripted }) => id && ms >= since && !scripted && !runs.has(id)).sort((a, b) => b.ms - a.ms);
    const ended = all.slice(0, ENDED_MAX);
    const left = await read(ended.map(({ id, folder }) => ({ key: id, id, folder })), ENDED_AT_ONCE);
    return {
      list: ended.flatMap(({ id }) => (left[id]?.count ? [{ id, ...left[id] }] : [])),
      looked: ended.length, unknown: ended.filter(({ id }) => !left[id]).length, more: all.length - ended.length, days: ENDED_DAYS,
    };
  }

  function lookEnded(now = Date.now()) {
    askingEnded ||= readEnded(now).finally(() => { askingEnded = null; });
    return askingEnded;
  }

  function registerIpc(ipcMain) {
    const ended = () => lookEnded().catch((err) => {
      log.warn(`[session-left] ${withoutFolders(err.message)}`);
      return null;
    });
    ipcMain.handle('sessions-left-ended', ended);
    ipcMain.handle('sessions-left', () => look().catch((err) => {
      log.warn(`[session-left] ${withoutFolders(err.message)}`);
      return null;
    }));
  }

  return { look, lookEnded, registerIpc };
}

module.exports = { createSessionLeft };
