'use strict';
// changed-folders.js: main's half of the page Changes (public/changes-page.js): every
// folder and worktree with changes that are not committed, and its files.
//
// Looked at are the repositories of the folders that had a session in the last 30 days
// (the rule of the list of sessions, public/sidebar-model.js), with all their worktrees.
// Two folders of one repository are one. Nothing looks by itself: a page asks when it is
// opened, for "Refresh", and for the few folders of the sessions that changed something
// meanwhile.
//
// Git runs on its own thread (git-off-main.js), a few folders at a time, and each folder is
// told as it answers. A drive that does not answer is asked by itself (folder-access.js),
// so that it holds up no other one.
//
// What a repository says of its worktrees is only a file in it, which somebody else may have
// written. A folder counts as one when its own .git leads back to the same repository, and
// one on another share is not looked at.
//
// The page never names a folder. What is found here gets an id (known-folders.js), and
// with that id the Changes view can show the folder, stage, commit and discard in it.

const fsp = require('fs/promises');
const path = require('path');
const { withoutFolders } = require('./log-detail');
const { mustBeOwn, isSame, isElsewhere, commonDirOf, worktreesNamed } = require('./own-checkout');
const SidebarModel = require('./public/sidebar-model');

const AT_ONCE = 3;         // folders that git looks at
const FILES_TOLD = 300;    // of one folder; the count says how many there are
const SESSIONS_READ = 15;  // of one folder, for who changed what: those used last
const WALK_MAX = 64;

const isShare = (folder) => /^[\\/]{2}/.test(folder);
const NO_REPOSITORY = /not a git repository|holds no files of a Git repository/i;

/** The same folder in another spelling has the same key. It never looks at the disk: that could hang on a dead drive. */
function plainKey(folder, platform = process.platform) {
  const full = path.resolve(folder);
  return platform === 'win32' || platform === 'darwin' ? full.toLowerCase() : full;
}
const isWithin = (key, top) => key === top || (key.startsWith(top) && (/[\\/]$/.test(top) || /[\\/]/.test(key[top.length])));

/** few(job): no more than `most` jobs at a time, in their order. */
function createFew(most) {
  const waiting = [];
  let busy = 0;
  return async (job) => {
    if (busy >= most) await new Promise((resolve) => waiting.push(resolve)); else busy += 1;
    try { return await job(); } finally {
      const next = waiting.shift();
      if (next) next(); else busy -= 1;
    }
  };
}

/** The folders that had a session in the last 30 days, without those for one task, the one used last first. */
function recentFolders(sessions, { tempFolder = '', nowMs = Date.now() } = {}) {
  const newest = new Map();
  for (const { projectPath, modified } of sessions) {
    if (typeof projectPath !== 'string' || !path.isAbsolute(projectPath)) continue;
    const ms = Date.parse(modified) || 0;
    const key = plainKey(projectPath);
    if (!(newest.get(key)?.ms >= ms)) newest.set(key, { folder: projectPath, ms });
  }
  return [...newest.values()].filter(({ folder, ms }) => nowMs - ms <= SidebarModel.RECENT_CLOSED_MS && !SidebarModel.isTemporaryFolder(folder, tempFolder))
    .sort((a, b) => b.ms - a.ms).map(({ folder }) => folder);
}

/**
 *   sessions()    [{ sessionId, projectPath, modified }], every session the app knows
 *   git           { worktrees(dir), folderChanges(dir) }, of git.js
 *   access        folder-access.js
 *   known         known-folders.js
 *   whoChanged({ root, roots, head, files, sinceMs, max })   { by: [[path, [{ sessionId, ms }]]], ids }, of changed-by.js
 *   changedIn(sessionId)      the full paths of the files a session changed
 *   setRepoView(key, view)    of session-files.js: it tells of sessions that change files
 */
function createChangedFolders({ sessions, tempFolder = '', git, access, known, whoChanged, changedIn = async () => [], setRepoView = () => {}, registry, log, now = Date.now, atOnce = AT_ONCE, fs = fsp }) {
  const views = new Map(); // window id → { turn, rootsOf: session id → Set of folders, repos: folder → every folder of its repository }
  const admitted = new Set(); // folders that were opened with "Review" and have no session of their own
  const few = createFew(atOnce);
  const heard = new WeakSet();

  const isThere = (name) => fs.stat(name).then(() => true, () => false);

  /** The top of the repository a folder is in, or null. Without a git: most folders are no repository's or share one. */
  async function topOf(folder, seen) {
    if (isShare(folder)) return folder; // git says so itself
    const passed = [];
    let top = null;
    for (let dir = path.resolve(folder), steps = 0; steps < WALK_MAX; dir = path.dirname(dir), steps += 1) {
      const key = plainKey(dir);
      if (seen.has(key)) { top = seen.get(key); break; }
      passed.push(key);
      if (await isThere(path.join(dir, '.git'))) { top = dir; break; }
      if (path.dirname(dir) === dir) break;
    }
    for (const key of passed) seen.set(key, top);
    return top;
  }

  /** The first checkout of a repository, whose worktrees the others are: it has the repository in it. */
  async function mainOf(roots) {
    if (roots.length < 2) return roots[0];
    for (const root of roots) if (await fs.lstat(path.join(root, '.git')).then((stat) => stat.isDirectory(), () => false)) return root;
    return roots[0];
  }

  /** When something in this folder was changed last, of the files git lists. One that is gone counts with its folder. */
  async function timesOf(root, changes) {
    const timeOf = async (name) => {
      const full = path.join(root, name);
      const own = await fs.lstat(full).catch(() => null);
      if (own) return own.mtimeMs;
      return (await fs.lstat(path.dirname(full)).catch(() => null))?.mtimeMs || 0;
    };
    const times = [];
    for (let at = 0; at < changes.length; at += 32) times.push(...await Promise.all(changes.slice(at, at + 32).map((change) => timeOf(change.path))));
    return times;
  }

  /** One folder as the page gets it, or with count 0 when all is committed. Null when it is no checkout of its own (own-checkout.js). */
  async function rowOf(root) {
    const readMs = now(); // what the page has learned since then is newer
    const { root: top, head, changes } = await git.folderChanges(root);
    if (!isSame(top, root)) return null;
    const folder = known.add(root);
    const times = await timesOf(root, changes);
    const files = changes.map((change, i) => ({ path: change.path, oldPath: change.oldPath || null, status: change.status, ms: times[i] }));
    files.sort((a, b) => b.ms - a.ms || (a.path < b.path ? -1 : 1));
    return {
      id: known.idOf(folder), path: folder, branch: head.detached ? '' : head.branch || '', head: head.oid || '',
      readMs, count: files.length, ms: files[0]?.ms || 0, files: files.slice(0, FILES_TOLD),
    };
  }

  const asked = new Map(); // folder → { now, next }: the look at it that runs, and the one after that
  /**
   * rowOf(), undefined when nobody waits for it by then. Sessions write faster than a large repository answers: whoever asks
   * while a look runs gets the one after it, and all of them the same one.
   */
  function lookAt(root, wanted) {
    const key = plainKey(root);
    const running = asked.get(key);
    if (running) return running.next ??= running.now.then(() => {}, () => {}).then(() => lookAt(root, wanted));
    const now = few(async () => {
      if (!wanted()) return undefined;
      return await isThere(root) ? rowOf(root) : null; // a worktree whose folder was deleted by hand
    }).finally(() => asked.delete(key));
    asked.set(key, { now, next: null });
    return now;
  }

  /** Of the folders a repository names as its worktrees: { own, silent }. silent: on a drive that does not answer. The first is where git was asked. */
  async function checkoutsOf(root, roots) {
    const near = roots.filter((one) => one === root || !isShare(one) || !isElsewhere(one, root));
    const answering = new Set(await access.reachable(near));
    const common = await commonDirOf(root);
    const own = await Promise.all(near.map(async (one) => {
      if (one === root) return true;
      if (!common || !answering.has(one) || isElsewhere(one, root)) return false;
      const its = await commonDirOf(one, root);
      return !!its && isSame(its, common);
    }));
    return { own: near.filter((_one, i) => own[i]), silent: near.filter((one) => one !== root && !answering.has(one)) };
  }

  /**
   * Looks at the folders, and tells each: tell({ row }), and later tell({ path, by }) with the session that changed each file last.
   *   only     paths of folders that were found before: only those
   *   wanted() false: nobody waits for it any more
   * Answers { paths, unread: [{ folder, why }] }: every folder that was looked at, and those that could not be.
   */
  async function look({ tell, only = null, wanted = () => true, view = { rootsOf: new Map(), repos: new Map() } }) {
    const seen = new Set();   // folders git has looked at, or is about to
    const paths = [];
    const unread = [];
    const names = [];         // what is asked about the sessions, after the folders

    async function folder(root, roots) {
      try {
        let seenNow;
        // Another one asked, and does not want it any more.
        do seenNow = await lookAt(root, wanted); while (seenNow === undefined && wanted());
        if (seenNow === undefined) return;
        if (!seenNow) { gone(root); return; }
        const row = { ...seenNow, repo: await mainOf(roots) };
        paths.push(row.path);
        view.repos.set(row.path, roots);
        if (!wanted()) return;
        tell({ row });
        if (row.count) names.push({ row, roots });
      } catch (err) {
        if (NO_REPOSITORY.test(err.message)) { gone(root); return; }
        log.info?.(`[changes] a folder was not read: ${withoutFolders(err.message)}`);
        unread.push({ folder: root, why: err.message });
      }
    }

    /** The page has had it, and there is nothing to look at any more. */
    function gone(root) {
      if (view.repos.delete(root) && wanted()) tell({ row: { id: known.idOf(root), path: root, repo: root, branch: '', head: '', count: 0, ms: 0, files: [], gone: true } });
    }

    async function repository(top) {
      let roots;
      try {
        const named = await few(() => (wanted() ? git.worktrees(top) : null));
        if (!named) return;
        const { own, silent } = await checkoutsOf(named.root, named.roots);
        for (const one of silent) unread.push({ folder: one, why: access.whyNot(one) });
        roots = own;
      } catch (err) {
        if (!NO_REPOSITORY.test(err.message)) unread.push({ folder: top, why: err.message });
        return;
      }
      const fresh = roots.filter((root) => !seen.has(plainKey(root)));
      for (const root of fresh) seen.add(plainKey(root));
      await Promise.all(fresh.map((root) => folder(root, roots)));
    }

    if (only) {
      const mine = only.map((one) => known.pathOf(known.idOf(String(one)))).filter(Boolean);
      const answering = new Set(await access.reachable(mine));
      await Promise.all(mine.map((root) => (answering.has(root) ? folder(root, view.repos.get(root) || [root])
        : unread.push({ folder: root, why: access.whyNot(root) }))));
    } else {
      const byDrive = new Map();
      for (const one of [...recentFolders(sessions(), { tempFolder, nowMs: now() }), ...admitted]) {
        const drive = isShare(one) ? path.win32.parse(one).root.toLowerCase() : path.parse(path.resolve(one)).root.toLowerCase();
        if (!byDrive.has(drive)) byDrive.set(drive, []);
        byDrive.get(drive).push(one);
      }
      await Promise.all([...byDrive.values()].map(async (folders) => {
        const answering = await access.reachable(folders);
        for (const one of folders) if (!answering.includes(one)) unread.push({ folder: one, why: access.whyNot(one) });
        const walked = new Map();
        const tops = new Set();
        for (const one of answering) {
          const top = await topOf(one, walked);
          if (top) tops.add(top);
        }
        await Promise.all([...tops].map(repository));
      }));
    }
    void tellNames(names, { tell, wanted, view });
    return { paths, unread: [...new Map(unread.map((one) => [plainKey(one.folder), one])).values()] };
  }

  /** One folder after the other: the thread that reads the transcripts has other questions too. */
  async function tellNames(names, { tell, wanted, view }) {
    names.sort((a, b) => b.row.ms - a.row.ms);
    for (const { row, roots } of names) {
      if (!wanted()) return;
      try {
        const sinceMs = Math.min(...row.files.map((file) => file.ms));
        const { by, ids } = await whoChanged({ root: row.path, roots, head: row.head, files: row.files, sinceMs, max: SESSIONS_READ });
        for (const id of ids) {
          if (!view.rootsOf.has(id)) view.rootsOf.set(id, new Set());
          view.rootsOf.get(id).add(row.path);
        }
        view.listen?.();
        if (wanted()) tell({ path: row.path, by: by.map(([name, list]) => [name, list[0].sessionId]) });
      } catch (err) {
        log.info?.(`[changes] who changed the files is not known: ${withoutFolders(err.message)}`);
      }
    }
  }

  /**
   * For "Review changes" of a session: this repository as a folder of the page, { id, path }, or null when main knows it
   * from no session. It does when a session ran in it or in another worktree of it, or when this session changed a file there.
   */
  async function admit(top, sessionId = null) {
    if (typeof top !== 'string' || !path.isAbsolute(top) || isShare(top)) return null;
    const topKey = plainKey(top);
    const walked = new Map();
    const isOf = async (name) => { const own = await topOf(name, walked); return !!own && plainKey(own) === topKey; };
    const folders = [...new Set(sessions().map(({ projectPath }) => projectPath).filter((one) => typeof one === 'string' && path.isAbsolute(one)))];
    const anyOf = async (names) => {
      for (const name of names) if (isWithin(plainKey(name), topKey) && await isOf(name)) return true;
      return false;
    };
    let ran = await anyOf(folders);
    if (!ran && typeof sessionId === 'string' && await anyOf(await changedIn(sessionId))) ran = true;
    if (!ran && folders.length) {
      // Another worktree of it that a session ran in, by the files of both: no git runs in a repository that no session has to do with.
      const common = await commonDirOf(top);
      const named = common ? [path.dirname(common), ...await worktreesNamed(common)].filter((one) => !isShare(one)) : [];
      const keys = folders.map((one) => plainKey(one));
      const used = await access.reachable(named.filter((one) => keys.some((key) => isWithin(key, plainKey(one)))));
      for (const one of used) {
        const its = !ran && !isElsewhere(one, top) && await commonDirOf(one, top);
        if (its && isSame(its, common)) ran = true;
      }
    }
    if (!ran) return null;
    const { root } = await git.worktrees(top);
    if (!isSame(root, top)) return null;
    const folder = known.add(root);
    admitted.add(folder);
    return { id: known.idOf(folder), path: folder };
  }

  /** For the page of a folder of the list: { id, path, count } of its repository, or null. */
  async function stateOf(folder) {
    if (typeof folder !== 'string' || !sessions().some(({ projectPath }) => projectPath === folder)) return null;
    await access.mustAnswer(folder);
    try {
      const { root, changes } = await git.folderChanges(folder);
      await mustBeOwn(folder, { read: root });
      const top = known.add(root);
      return { id: known.idOf(top), path: top, count: changes.length };
    } catch (err) {
      if (err.code !== 'NOT_OWN' && !NO_REPOSITORY.test(err.message)) log.info?.(`[changes] a folder was not read: ${withoutFolders(err.message)}`);
      return null;
    }
  }

  // --- For the windows ---

  const keyOf = (windowId) => `${windowId}:changes`; // beside the Changes view, which has the number alone

  function close(windowId) {
    const view = views.get(windowId);
    if (!view) return;
    view.turn += 1;
    views.delete(windowId);
    setRepoView(keyOf(windowId), null);
  }

  function viewOf(windowId) {
    if (views.has(windowId)) return views.get(windowId);
    const view = { turn: 0, rootsOf: new Map(), repos: new Map() };
    /** These sessions, or one that is new, changed files. The page asks for their folders. */
    view.told = {
      visible: true, ids: new Set(), outside: new Set(),
      tell({ ids, again = false }) {
        if (views.get(windowId) !== view) return;
        const paths = new Set(ids.flatMap((id) => [...(view.rootsOf.get(id) || [])]));
        const unknown = ids.filter((id) => !view.rootsOf.has(id));
        if (unknown.length) {
          const ran = sessions().filter(({ sessionId }) => unknown.includes(sessionId)).map(({ projectPath }) => plainKey(projectPath || ''));
          for (const root of view.repos.keys()) if (ran.some((key) => isWithin(key, plainKey(root)))) paths.add(root);
        }
        if (paths.size || again) registry.sendTo(windowId, 'changed-folders-touched', { paths: [...paths], again });
      },
    };
    view.listen = () => {
      if (views.get(windowId) !== view) return;
      view.told.ids = new Set(view.rootsOf.keys());
      setRepoView(keyOf(windowId), view.told);
    };
    views.set(windowId, view);
    view.listen();
    return view;
  }

  function hear(event, windowId) {
    const page = event.sender;
    if (heard.has(page)) return;
    heard.add(page);
    for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => close(windowId));
  }

  /** only: the paths of some folders the page has. Without it all are looked at, and an older look ends. */
  async function lookFor(event, { only = null } = {}) {
    const windowId = registry.windowIdOf(event);
    if (windowId == null) throw new Error('This window is closed');
    hear(event, windowId);
    const view = viewOf(windowId);
    if (!only) view.turn += 1;
    const { turn } = view;
    return {
      ok: true, ...await look({
        view, only: Array.isArray(only) ? only.slice(0, 200) : null,
        wanted: () => views.get(windowId) === view && view.turn === turn,
        tell: (more) => registry.sendTo(windowId, 'changed-folder', more),
      }),
    };
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('changed-folders', async (event, options) => {
      try { return await lookFor(event, options || {}); } catch (err) {
        log.warn(`[changes] ${withoutFolders(err.message)}`);
        return { ok: false, error: err.message };
      }
    });
    ipcMain.handle('folder-changes', (_event, folder) => stateOf(folder).catch(() => null)); // a drive that does not answer: nothing is said of it
    ipcMain.handle('changed-folders-close', (event) => { close(registry.windowIdOf(event)); });
  }

  return { look, admit, stateOf, lookFor, close, registerIpc };
}

module.exports = { createChangedFolders, recentFolders, createFew, plainKey };
