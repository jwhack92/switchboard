'use strict';
// changed-by.js: main's half of "which session changed what": the Changes view
// asks it about the files of one repository, the note in the terminal header
// about the last turn of a session, and "Review" where that can be looked at.
//
// The transcripts are read by the thread of session-files.js. What they say is
// what the sessions reported: a file that a shell command changed is not in
// there. A change that was made before the last commit of its file is in that
// commit and not in the list, so it does not count.
//
// The page names a project and a folder attached to it, or a session, and
// never gets to say where something is read: its paths are only compared.
//
// Pure Node: the ipc is wired by registerIpc().

const fsp = require('fs/promises');
const path = require('path');
const { fileKey } = require('./file-identity');
const { withoutFolders } = require('./log-detail');
const { sessionsNear } = require('./session-changed-by');

const FILES_MAX = 5000;
const PATHS_MAX = 5000;
const PATH_MAX = 4096;

const isPath = (value) => typeof value === 'string' && value !== '' && value.length <= PATH_MAX && !value.includes('\0');
const isShare = (name) => /^[\\/]{2}/.test(name);
const COMMITS_MAX = 100;
const MADE_KEPT = 1000;
const isCommit = (one) => /^[0-9a-f]{40,64}$/.test(one?.hash) && Number.isFinite(one.ms);
const pathsOf = (value) => (Array.isArray(value) ? value.filter(isPath).slice(0, PATHS_MAX) : []);

/** The top of the repository a file is in, or null. Never asks a network share a transcript names. */
async function topOf(file, known) {
  if (isShare(file) || !path.isAbsolute(file)) return null;
  const passed = [];
  let top = null;
  for (let dir = file; ; dir = path.dirname(dir)) {
    if (known.has(dir)) { top = known.get(dir); break; }
    passed.push(dir);
    if (await fsp.stat(path.join(dir, '.git')).then(() => true, () => false)) { top = dir; break; }
    if (path.dirname(dir) === dir) break;
  }
  for (const dir of passed) known.set(dir, top);
  return top;
}

/**
 * createChangedBy({ projectsDir, registry, log, sessionFiles, git, projectFolder, allSessions, runningIds, projectOf, allFolders })
 *   sessionFiles              session-files.js
 *   git                       { worktrees(dir), lastCommits(root, names, sinceMs) }, of git.js
 *   projectFolder(id, path)   the path of a folder attached to the project; throws for any other
 *   allSessions()             [{ sessionId, folder, projectPath, modified }]
 *   runningIds()              the sessions that run now
 *   projectOf(sessionId)      the project it is assigned to, or null
 *   allFolders()              [{ projectId, path }], every folder attached to a project
 *   admit(top, sessionId)     { id, path } of a repository for the page Changes, or null (changed-folders.js)
 */
function createChangedBy({ projectsDir, registry, log, sessionFiles, git, projectFolder, allSessions, runningIds, projectOf, allFolders, admit = async () => null }) {
  // window id -> what setRepoView() of session-files.js has of it, and { key, roots, sessions, commits }:
  // what is not asked for again while only the sessions it knows go on
  const views = new Map();
  const heard = new WeakSet();
  const madeBy = new Map(); // commit -> the session that made it, once found

  function sessionsFor(projectId) {
    const running = new Set(runningIds());
    return allSessions().filter(({ sessionId, folder }) => sessionId && folder).map(({ sessionId, folder, projectPath, created, modified }) => ({
      id: sessionId, dir: path.join(projectsDir, folder, sessionId), cwd: projectPath || null, modified: Date.parse(modified) || 0, createdMs: Date.parse(created) || 0,
      sure: running.has(sessionId) || projectOf(sessionId) === projectId,
    }));
  }

  function hear(event, windowId) {
    const page = event.sender;
    if (heard.has(page)) return;
    heard.add(page);
    for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => close(windowId));
  }

  function close(windowId) {
    if (views.delete(windowId)) sessionFiles.setRepoView(windowId, null);
  }

  /** path -> when its last commit was written, for the files somebody changed. Kept until the next commit. */
  async function commitsOf(view, head, files, by) {
    if (!head || !by.length) return new Map();
    const old = new Map(files.map((file) => [file.path, file.oldPath]));
    const names = [...new Set(by.flatMap(([name]) => [name, old.get(name)]).filter(Boolean))];
    const sinceMs = Math.min(...by.flatMap(([, sessions]) => sessions.map((one) => one.ms)));
    const known = view.commits;
    if (!known || known.head !== head || known.sinceMs > sinceMs || !names.every((name) => known.names.has(name))) {
      view.commits = { head, sinceMs, names: new Set(names), times: await git.lastCommits(view.roots.root, names, sinceMs) };
    }
    const { times } = view.commits;
    return new Map(by.map(([name]) => [name, Math.max(times.get(name) || 0, times.get(old.get(name)) || 0)]));
  }

  /**
   * { ok, by: [[path, [{ sessionId, ms }]]], listed, left }: the sessions that changed each file, the last
   * one first. The window hears 'changed-by-touched' from then on, until it says that the view is hidden.
   *   head    the commit the page's list was made at
   *   files   [{ path, oldPath }] of that list
   *   paths   full paths, of a turn: `listed` are the files of the list they mean
   *   again   changes may have been missed: whatever is new is read
   */
  async function ask(event, projectId, folderPath, { head, files, paths, again } = {}) {
    const windowId = registry.windowIdOf(event);
    if (windowId == null) throw new Error('This window is closed');
    const folder = projectFolder(projectId, folderPath);
    hear(event, windowId);
    const key = `${projectId}\n${folder}`;
    let view = views.get(windowId);
    if (!view || view.key !== key) view = { key, ids: new Set(), outside: new Set(), roots: null, sessions: null, commits: null };
    const missed = again === true || !view.visible;
    Object.assign(view, {
      visible: true,
      tell({ ids, again: all = false }) {
        if (ids.some((id) => !view.ids.has(id))) view.sessions = null; // one that is new
        registry.sendTo(windowId, 'changed-by-touched', { again: all });
      },
    });
    views.set(windowId, view);
    sessionFiles.setRepoView(windowId, view); // before the question: the thread stays for it
    if (!view.roots || missed) Object.assign(view, { roots: await git.worktrees(folder), sessions: null });
    const { root, roots } = view.roots;
    const names = (Array.isArray(files) ? files : []).filter((file) => isPath(file?.path)).slice(0, FILES_MAX)
      .map((file) => ({ path: file.path, oldPath: isPath(file.oldPath) ? file.oldPath : null }));
    const sessions = view.sessions ||= sessionsFor(projectId);
    const got = await sessionFiles.ask({ type: 'changed-by', root, roots, files: names, paths: pathsOf(paths), sessions, again: missed });
    if (got.error) throw new Error(got.error);
    const used = new Set(got.ids);
    view.ids = used;
    view.outside = new Set(sessions.map(({ id }) => id).filter((id) => !used.has(id)));
    if (views.get(windowId) === view) sessionFiles.setRepoView(windowId, view);
    let commits = new Map();
    try { commits = await commitsOf(view, typeof head === 'string' ? head : '', names, got.by); } catch (err) {
      log.warn(`[changed-by] the last commits are not known: ${withoutFolders(err.message)}`); // then older changes count too
    }
    return { ok: true, by: sinceCommit(got.by, commits), listed: got.listed, left: got.left };
  }

  /** Without what was changed before the last commit of its file. git gives whole seconds. */
  const sinceCommit = (by, commits) => by.map(([name, list]) => [name, list.filter((one) => !one.ms || one.ms >= (commits.get(name) || 0) + 1000)]).filter(([, list]) => list.length);

  /**
   * The same for one folder of many, in the list of the page Changes: { by, ids }. Of the sessions of its repository
   * only the `max` used last are read, and none that was last used before the oldest of these changes (sinceMs). What is
   * left of `max` goes to sessions that run now, wherever they are. ids: whose next change can be one here.
   */
  async function whoChanged({ root, roots, head, files, sinceMs, max }) {
    const recent = sessionsFor(null).filter((one) => one.modified >= sinceMs - 60000).map((one) => ({ ...one, sure: false }));
    const { used: near } = sessionsNear(recent, roots, (name) => (process.platform === 'win32' ? path.resolve(name).toLowerCase() : path.resolve(name)), max);
    const [here, running] = [new Set(near.map(({ id }) => id)), new Set(runningIds())];
    const others = recent.filter(({ id }) => running.has(id) && !here.has(id)).sort((a, b) => b.modified - a.modified);
    const used = [...near, ...others.slice(0, max - near.length)];
    if (!used.length) return { by: [], ids: [] };
    const names = files.map((file) => ({ path: file.path, oldPath: file.oldPath || null }));
    const got = await sessionFiles.ask({ type: 'changed-by', root, roots, files: names, paths: [], sessions: used.map((one) => ({ ...one, sure: true })), again: true });
    if (got.error) throw new Error(got.error);
    const commits = await commitsOf({ roots: { root } }, head, names, got.by).catch(() => new Map());
    const by = sinceCommit(got.by, commits);
    return { by, ids: [...new Set([...here, ...by.flatMap(([, list]) => list.map(({ sessionId }) => sessionId))])] };
  }

  /** The full paths of the files a session changed. */
  async function changedIn(sessionId) {
    const one = allSessions().find((session) => session.sessionId === sessionId && session.folder);
    const got = one && await sessionFiles.list(sessionId);
    return (got?.files || []).filter((file) => file.changed).map((file) => file.path);
  }

  /** { ok, by: [[hash, session id]] }: which sessions made these commits [{ hash, ms }] of a folder's repository, where that is known. */
  async function committedBy(projectId, folderPath, given) {
    const folder = projectFolder(projectId, folderPath);
    const commits = (Array.isArray(given) ? given : []).filter(isCommit).slice(0, COMMITS_MAX).map(({ hash, ms }) => ({ hash, ms }));
    const unknown = commits.filter(({ hash }) => !madeBy.has(hash));
    if (unknown.length) {
      const { roots } = await git.worktrees(folder);
      const found = await sessionFiles.ask({ type: 'committed-by', commits: unknown, roots, sessions: sessionsFor(projectId) });
      if (found.error) throw new Error(found.error);
      if (madeBy.size >= MADE_KEPT) madeBy.clear();
      for (const [hash, id] of found) madeBy.set(hash, id);
    }
    return { ok: true, by: commits.filter(({ hash }) => madeBy.has(hash)).map(({ hash }) => [hash, madeBy.get(hash)]) };
  }

  /**
   * The sessions that changed a file, whenever that was: { ok, sessions, left, elsewhere, unread } of session-file-changes.js.
   * page: who asks. Its next question ends this one.
   * The page names the file, but it is only compared: what is read are the transcripts.
   */
  async function sessionsOfFile(file, page) {
    if (!isPath(file) || !path.isAbsolute(file)) throw new Error('No file is named');
    const top = await topOf(file, new Map());
    let roots = [];
    if (top) {
      try { ({ roots } = await git.worktrees(top)); } catch (err) {
        log.warn(`[changed-by] the worktrees are not known: ${withoutFolders(err.message)}`);
        roots = [top]; // then only this checkout counts
      }
    }
    const running = new Set(runningIds());
    const sessions = allSessions().filter(({ sessionId, folder }) => sessionId && folder).map(({ sessionId, folder, projectPath, modified }) => ({
      id: sessionId, dir: path.join(projectsDir, folder, sessionId), cwd: projectPath || null, modified: Date.parse(modified) || 0, running: running.has(sessionId),
    }));
    const got = await sessionFiles.ask({ type: 'file-changes', page, file, roots, sessions });
    if (got.error) throw new Error(got.error);
    return { ok: true, ...got };
  }

  /** What the page says about its view: 'hidden' with its window, or 'closed'. */
  function setView(event, state) {
    const windowId = registry.windowIdOf(event);
    const view = views.get(windowId);
    if (!view) return;
    if (state === 'hidden') view.visible = false; else close(windowId);
  }

  /**
   * Where these files can be reviewed: { projectId, folderPath, inside }, the attached folder whose
   * repository has the most of them, that of the session's own project first. Or null.
   */
  async function placeOf(sessionId, given) {
    const paths = pathsOf(given);
    const own = projectOf(sessionId);
    const known = new Map();
    const keys = new Map();
    const keyOf = (name) => { if (!keys.has(name)) keys.set(name, fileKey(name)); return keys.get(name); };
    const files = [];
    for (const name of paths) {
      const top = await topOf(name, known);
      files.push({ name, key: keyOf(name), top: top && keyOf(top) });
    }
    let best = null;
    const folders = allFolders();
    for (const { projectId, path: folderPath } of [...folders.filter((f) => f.projectId === own), ...folders.filter((f) => f.projectId !== own)]) {
      const top = await topOf(folderPath, known);
      const [topKey, folderKey] = [top && keyOf(top), keyOf(folderPath)];
      const inside = files.filter((file) => (topKey && file.top === topKey) || ((topKey || isShare(folderPath)) && /^[\\/]/.test(file.key.slice(folderKey.length)) && file.key.startsWith(folderKey)))
        .map((file) => file.name);
      if (inside.length > (best?.inside.length || 0)) best = { projectId, folderPath, inside };
    }
    return best;
  }

  /**
   * The repository most of these files are in, for files of no project: { projectId, folderPath, inside } for the page Changes
   * (known-folders.js), or null. { unknown: true } when no session known here has to do with it.
   */
  async function repoOf(given, sessionId) {
    const known = new Map();
    const repos = new Map();
    for (const name of pathsOf(given)) {
      const top = await topOf(name, known);
      if (top) repos.set(top, [...(repos.get(top) || []), name]);
    }
    const [best] = [...repos].sort((a, b) => b[1].length - a[1].length);
    if (!best) return null;
    const folder = await admit(best[0], sessionId);
    return folder ? { projectId: folder.id, folderPath: folder.path, inside: best[1] } : { unknown: true };
  }

  function registerIpc(ipcMain) {
    const handle = (channel, answer) => ipcMain.handle(channel, async (...args) => {
      try { return await answer(...args); } catch (err) {
        log.warn(`[changed-by] ${channel}: ${withoutFolders(err.message)}`);
        return { error: err.message };
      }
    });
    handle('changed-by', ask);
    handle('changed-by-view', setView);
    handle('committed-by', (_event, ...args) => committedBy(...args));
    handle('file-sessions', (event, file) => sessionsOfFile(file, registry.windowIdOf(event)));
    handle('session-turn-files', (_event, sessionId) => (typeof sessionId === 'string' ? sessionFiles.turn(sessionId) : null));
    handle('session-review-place', (_event, sessionId, paths) => (typeof sessionId === 'string' ? placeOf(sessionId, paths) : null));
    handle('session-review-repo', (_event, paths, sessionId) => repoOf(paths, sessionId));
  }

  return { ask, sessionsOfFile, setView, placeOf, repoOf, committedBy, whoChanged, changedIn, registerIpc };
}

module.exports = { createChangedBy, topOf };
