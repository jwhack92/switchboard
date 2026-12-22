'use strict';
// session-changed-by.js: which sessions changed the files git lists. Works on
// the calls session-files-read.js found; reads nothing but where a path leads.
//
// Runs in workers/session-files.js, never on the main thread.

const path = require('path');

/** Of the sessions of one repository, those used last. The others are only counted. */
const SESSIONS_MAX = 60;

const within = (key, top) => key === top || (key.startsWith(top) && (/[\\/]$/.test(top) || /[\\/]/.test(key[top.length])));

/**
 * The sessions to look at, the one used last first: those that ran in one of the worktrees or
 * below it, and the `sure` ones, wherever they ran. sessions: [{ id, dir, cwd, modified, sure }].
 */
function sessionsNear(sessions, roots, keyOf, max = SESSIONS_MAX) {
  const tops = roots.map(keyOf);
  const near = sessions.filter(({ sure, cwd }) => sure
    || (typeof cwd === 'string' && path.isAbsolute(cwd) && tops.some((top) => within(keyOf(cwd), top))))
    .sort((a, b) => b.modified - a.modified);
  return { used: near.slice(0, max), left: Math.max(0, near.length - max) };
}

/**
 * [[path, [{ sessionId, ms }]]] for the files a session changed, its last change, the latest first.
 *   files    [{ path, oldPath }], as git writes them, from root on. A renamed file is also the old one.
 *   changes  key -> Map(session id -> ms)
 * A folder (a repository inside this one, a submodule) has the changes of every file in it.
 */
function changedByOf({ root, files, changes, keyOf }) {
  const top = keyOf(root);
  const found = new Map(files.map((file) => [file.path, new Map()]));
  const wanted = new Map(); // key -> the paths it stands for
  for (const file of files) {
    for (const name of [file.path, file.oldPath]) {
      if (!name) continue;
      const key = keyOf(path.join(root, name)).replace(/[\\/]+$/, '');
      if (!wanted.has(key)) wanted.set(key, []);
      wanted.get(key).push(file.path);
    }
  }
  for (const [changed, sessions] of changes) {
    if (!within(changed, top)) continue;
    for (let key = changed; key.length > top.length; key = path.dirname(key)) {
      for (const name of wanted.get(key) || []) {
        const last = found.get(name);
        for (const [id, ms] of sessions) last.set(id, Math.max(last.get(id) || 0, ms));
      }
    }
  }
  return [...found].filter(([, last]) => last.size)
    .map(([name, last]) => [name, [...last].map(([sessionId, ms]) => ({ sessionId, ms })).sort((a, b) => b.ms - a.ms)]);
}

/** Which of git's files are meant by these full paths: [path], in the order of `files`. */
function listedOf({ root, files, paths, keyOf }) {
  const keys = new Set(paths.map(keyOf));
  return files.filter((file) => [file.path, file.oldPath].some((name) => name && keys.has(keyOf(path.join(root, name))))).map((file) => file.path);
}

module.exports = { SESSIONS_MAX, sessionsNear, changedByOf, listedOf };
