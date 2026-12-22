const path = require('path');
const fs = require('fs');
const { getFolderIndexMtimeMs } = require('./folder-index-state');
const { deriveProjectPath } = require('./derive-project-path');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { readSessionFile } = getHarness(DEFAULT_HARNESS);
const { encodeProjectPath } = require('./encode-project-path');
const { projectPathPicker, emptyProjectPath } = require('./folder-projects');
const { scanFolders, folderTimes } = require('./folder-scan');
const { titleToStore } = require('./session-title');
const { hiddenTest } = require('./public/worktree-groups');

/**
 * Session cache module.
 * Call init(ctx) once with the shared context object.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */
let PROJECTS_DIR, activeSessions, broadcast, log;
let deleteCachedFolder, getCachedByFolder, getCachedSession, upsertCachedSessions, deleteCachedSession;
let deleteSearchFolder, deleteSearchSession, upsertSearchEntries;
let setFolderMeta, getFolderMeta, getAllFolderMeta, getAllMeta, getAllCached, getSetting, setSetting, deleteSetting, getMeta, setName, getWriteCount;

/**
 * folder → the newest time up to which every transcript in it is indexed, for folders checked whole
 * in this run. Refreshing single transcripts moves this time and never the stored one: a change the
 * watcher did not report is then still found by the next start or by a recheck.
 */
const checkedTimes = new Map();
/** Folders a reconcile changed. It has no broadcast of its own, so the next refreshFolder answers for it. */
const unannounced = new Set();
/** Folders that were reported while the scan of all of them ran. */
const skipped = new Set();
/** How many times the windows were told of a change. */
let announced = 0;
/** Another number after init() and close(): background work begun before then stops. */
let run = 0;

function init(ctx) {
  checkedTimes.clear();
  unannounced.clear();
  skipped.clear();
  run++;
  populatingCache = scanned = false;
  checking = null;
  checkedAt = -Infinity;
  PROJECTS_DIR = ctx.PROJECTS_DIR;
  activeSessions = ctx.activeSessions;
  // The project list and status line are rendered by every window, so these are
  // broadcasts. `getMainWindow` used to make them single-window by construction.
  // Fall back to a no-op so the unit tests can init without an Electron app.
  broadcast = ctx.broadcast || (() => {});
  log = ctx.log;
  // DB functions
  deleteCachedFolder = ctx.db.deleteCachedFolder;
  getCachedByFolder = ctx.db.getCachedByFolder;
  // Degrade to a full read rather than throwing if a caller has not wired this
  // up. Losing the resume state costs speed; losing indexing costs correctness.
  getCachedSession = ctx.db.getCachedSession || (() => null);
  upsertCachedSessions = ctx.db.upsertCachedSessions;
  deleteCachedSession = ctx.db.deleteCachedSession;
  deleteSearchFolder = ctx.db.deleteSearchFolder;
  deleteSearchSession = ctx.db.deleteSearchSession;
  upsertSearchEntries = ctx.db.upsertSearchEntries;
  setFolderMeta = ctx.db.setFolderMeta;
  // Without it every refresh reads the project path out of a transcript again.
  getFolderMeta = ctx.db.getFolderMeta || (() => null);
  getAllFolderMeta = ctx.db.getAllFolderMeta;
  getAllMeta = ctx.db.getAllMeta;
  getAllCached = ctx.db.getAllCached;
  getSetting = ctx.db.getSetting;
  setSetting = ctx.db.setSetting || (() => {});
  deleteSetting = ctx.db.deleteSetting || (() => {});
  getMeta = ctx.db.getMeta;
  setName = ctx.db.setName;
  getWriteCount = ctx.db.getWriteCount;
}

/** At quit. Nothing is written after this: the database closes right behind it. */
function close() { run++; }

const breathe = () => new Promise(setImmediate);

/**
 * The folder's name as it is on disk. add-project makes it out of a typed path,
 * and where the disk ignores case (Windows, most Macs) C--app and c--app are one
 * folder that must not be cached twice.
 */
function nameOnDisk(folder) {
  try {
    const names = fs.readdirSync(PROJECTS_DIR);
    if (names.includes(folder) || !fs.existsSync(path.join(PROJECTS_DIR, folder))) return folder;
    return names.find((name) => name.toLowerCase() === folder.toLowerCase()) || folder;
  } catch { return folder; }
}

/** The folder is gone from disk. What the user gave its sessions (name, pin) stays, in case it comes back. */
function forgetFolder(folder) {
  deleteCachedFolder(folder);
  deleteSearchFolder(folder);
  checkedTimes.delete(folder);
}

/** What the sidebar shows of a cached row. */
const SHOWN = ['projectPath', 'summary', 'firstPrompt', 'created', 'modified', 'messageCount', 'slug', 'aiTitle'];
const looksDifferent = (a, b) => SHOWN.some((field) => (a[field] || null) !== (b[field] || null));

/**
 * Refresh a single folder incrementally: only re-read changed/new .jsonl files.
 * changedIds: the session ids the watcher reported, so that only those files are looked at. Without
 * them, or when the folder has not been checked whole in this run, every file is.
 * Answers whether the project list may look different now.
 */
function refreshFolder(folder, changedIds = null) {
  // The scan worker is reading every folder. Until it is done the cache holds
  // no resume state, and all transcripts here would be read in full on the main
  // thread. This folder is looked at right after it.
  if (populatingCache) { skipped.add(folder); return false; }
  if (!getFolderMeta(folder)) folder = nameOnDisk(folder);
  const changed = refreshNow(folder, changedIds);
  return unannounced.delete(folder) || changed;
}

function refreshNow(folder, changedIds = null) {
  const folderPath = path.join(PROJECTS_DIR, folder);
  const known = getFolderMeta(folder);
  if (!fs.existsSync(folderPath)) {
    const wasListed = !!known?.projectPath || getCachedByFolder(folder).length > 0;
    forgetFolder(folder);
    return wasListed;
  }

  let partial = !!changedIds && checkedTimes.has(folder) && !!known?.projectPath && known.indexMtimeMs > 0;
  const cachedRows = new Map(); // sessionId → row, of the reported transcripts
  if (partial) for (const sessionId of changedIds) cachedRows.set(sessionId, getCachedSession(sessionId));
  const someNew = [...cachedRows.values()].some((row) => row?.folder !== folder);
  // A project without a session is listed because of a transcript without a conversation. This may be
  // that one, begun or deleted: only all of them together say which projects are still empty.
  if (someNew && known.emptyPaths?.length) partial = false;
  let ids;
  try {
    ids = partial ? [...changedIds] : fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl')).map(f => path.basename(f, '.jsonl'));
  } catch { return false; }

  // Read before parsing, never after. The parser deliberately stops at the file
  // size it saw on entry, so a write that lands during this pass is NOT indexed
  // — recording a post-scan mtime would mark it as already done and reconcile
  // would never revisit it.
  let indexMtimeMs = 0;
  try { indexMtimeMs = fs.statSync(folderPath).mtimeMs; } catch {}
  const fileMtimes = new Map(); // sessionId → fileMtime ISO string
  const goneIds = new Set();
  for (const sessionId of ids) {
    try {
      const stat = fs.statSync(path.join(folderPath, sessionId + '.jsonl'));
      fileMtimes.set(sessionId, stat.mtime.toISOString());
      if (stat.mtimeMs > indexMtimeMs) indexMtimeMs = stat.mtimeMs;
    } catch (err) {
      if (err.code === 'ENOENT') goneIds.add(sessionId);
    }
  }
  // With its last transcript a project leaves the list: a question to the whole folder.
  if (partial && goneIds.size > 0) return refreshNow(folder);

  const knownPath = known?.projectPath;
  let projectPath = knownPath && fs.existsSync(knownPath) ? knownPath : deriveProjectPath(folderPath);
  // A row with no index time was only written by buildProjectsFromCache: no window was told of it.
  const listedPath = (known?.indexMtimeMs && knownPath) || null;
  let changed = projectPath !== listedPath;
  if (!projectPath) {
    setFolderMeta(folder, null, indexMtimeMs);
    checkedTimes.delete(folder);
    return changed;
  }

  // Get what's currently cached for this folder
  const cachedMap = new Map(); // sessionId → fileMtime ISO string (invalidation key)
  if (partial) {
    for (const [sessionId, row] of cachedRows) if (row?.folder === folder) cachedMap.set(sessionId, row.fileMtime);
  }
  // A partial refresh needs the folder's other rows only for how the project of a new session is spelled.
  const folderRows = partial && !someNew ? [...cachedRows.values()] : getCachedByFolder(folder);
  if (!partial) {
    const inFolder = new Set(ids);
    for (const row of folderRows) {
      cachedMap.set(row.sessionId, row.fileMtime);
      if (!inFolder.has(row.sessionId)) goneIds.add(row.sessionId);
    }
  }
  const pick = projectPathPicker(folder, projectPath, folderRows.map(row => row.projectPath));
  const emptyPaths = new Set();

  // Collect all changes first, then batch DB writes to minimize lock duration
  const sessionsToUpsert = [];
  const searchEntriesToUpsert = [];
  const namesToSet = [];
  const sessionsToDelete = [];

  for (const [sessionId, fileMtime] of fileMtimes) {
    if (cachedMap.has(sessionId) && cachedMap.get(sessionId) === fileMtime) {
      continue; // unchanged, skip
    }

    // File is new or modified — re-read it. The cached row carries the resume
    // state, so an append costs the size of the append rather than the size of
    // the whole file. Fetched per changed session on purpose: a folder holds
    // many sessions and only a couple change per flush.
    const prev = cachedRows.has(sessionId) ? cachedRows.get(sessionId) : getCachedSession(sessionId);
    const s = readSessionFile(path.join(folderPath, sessionId + '.jsonl'), folder, projectPath, prev);
    if (s) {
      s.projectPath = pick(s.cwd);
      sessionsToUpsert.push(s);
      // Title precedence: user rename (session_meta.name) > JSONL custom-title > JSONL ai-title.
      // Only customTitle (Claude /title) promotes to session_meta.name — AI titles must NEVER
      // be written there or they'd overwrite the user's UI rename on the next index pass.
      const savedName = getMeta(s.sessionId)?.name;
      const typedTitle = titleToStore(s, prev, savedName);
      const name = typedTitle || savedName || s.aiTitle || '';
      searchEntriesToUpsert.push({
        id: s.sessionId, type: 'session', folder: s.folder,
        title: (name ? name + ' ' : '') + s.summary, body: s.textContent,
      });
      if (typedTitle) namesToSet.push({ id: s.sessionId, name: typedTitle });
      if (!prev || typedTitle || looksDifferent(prev, s)) changed = true;
    } else {
      const emptyPath = emptyProjectPath(path.join(folderPath, sessionId + '.jsonl'), folder, pick);
      if (emptyPath) emptyPaths.add(emptyPath);
    }
  }

  // Remove sessions whose .jsonl files were deleted
  for (const sessionId of goneIds) {
    if (cachedMap.has(sessionId)) {
      sessionsToDelete.push(sessionId);
      changed = true;
    }
  }

  // Batch all DB writes to reduce lock contention
  if (sessionsToUpsert.length > 0) {
    upsertCachedSessions(sessionsToUpsert);
  }
  if (searchEntriesToUpsert.length > 0) {
    upsertSearchEntries(searchEntriesToUpsert);
  }
  for (const { id, name } of namesToSet) {
    setName(id, name);
  }
  for (const sessionId of sessionsToDelete) {
    deleteCachedSession(sessionId);
    deleteSearchSession(sessionId);
  }

  if (!partial) {
    // The path the folder is known by may be that of a project whose transcripts are all gone.
    const held = new Set([...emptyPaths, ...sessionsToUpsert.map((s) => s.projectPath)]);
    for (const row of folderRows) if (!goneIds.has(row.sessionId)) held.add(row.projectPath);
    if (projectPath === knownPath && !held.has(projectPath)) {
      projectPath = deriveProjectPath(folderPath);
      if (projectPath !== knownPath) changed = true;
    }
  }
  const knownEmpty = known?.emptyPaths || [];
  const nowEmpty = [...new Set(partial ? [...knownEmpty, ...emptyPaths] : emptyPaths)];
  const sameEmpty = nowEmpty.length === knownEmpty.length && nowEmpty.every((p) => knownEmpty.includes(p));
  if (!sameEmpty) changed = true;

  if (!partial) setFolderMeta(folder, projectPath, indexMtimeMs, nowEmpty);
  else if (projectPath !== knownPath || !sameEmpty) setFolderMeta(folder, projectPath, known.indexMtimeMs, nowEmpty);
  if (projectPath) checkedTimes.set(folder, partial ? Math.max(indexMtimeMs, checkedTimes.get(folder)) : indexMtimeMs);
  else checkedTimes.delete(folder);
  return changed;
}

/**
 * Reconcile the cache with the filesystem.
 *
 * Re-indexes only folders that are new or whose newest .jsonl is newer than what
 * we last indexed — a cheap, stat-only gate when nothing changed. This is what
 * keeps sessions from silently going missing: a project folder that changed while
 * the app was closed, or that predates the build which first indexed it, is
 * otherwise never picked up, because the cold-start full scan
 * (populateCacheViaWorker) only runs when the cache is completely empty.
 *
 * And forgets the folders that were deleted in the meantime. When the projects
 * folder cannot be read (a drive that is not there), nothing is forgotten.
 *
 * recheck: the watcher missed changes, so nothing learned from it counts.
 * times: the times of the folders when they were looked at already (checkFolders).
 * Answers whether the project list may look different now.
 */
function reconcileCacheFromFilesystem(options) {
  const steps = reconcileSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** The same in steps: after each folder that was read. */
function* reconcileSteps({ recheck = false, times = null } = {}) {
  if (populatingCache) return false; // see refreshFolder
  if (recheck) checkedTimes.clear();
  let changed = false;
  let failed = 0, firstError = null;
  const refresh = (folder) => {
    if (!refreshNow(folder)) return;
    unannounced.add(folder);
    changed = true;
  };
  try {
    const metaMap = getAllFolderMeta();
    const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
    const folders = entries
      .filter(d => d.isDirectory() && d.name !== '.git')
      .map(d => d.name);

    for (const folder of folders) {
      try {
        const meta = metaMap.get(folder);
        const newest = times?.get(folder) ?? getFolderIndexMtimeMs(path.join(PROJECTS_DIR, folder));
        // No index time: the rows were removed (remove-project) or never made, whatever was checked before.
        if (!meta?.indexMtimeMs || newest > Math.max(meta.indexMtimeMs, checkedTimes.get(folder) || 0)) {
          refresh(folder);
          yield;
        } else if (!checkedTimes.has(folder)) {
          checkedTimes.set(folder, newest);
        }
      } catch (err) {
        failed++;
        firstError = firstError || err;
      }
    }

    // A link counts as there, also while the drive it points to is not. And the
    // disk is asked by name before anything is forgotten: where it ignores case,
    // a folder can be cached under another spelling than its own.
    const onDisk = new Set(entries.map(d => d.name));
    for (const folder of metaMap.keys()) {
      if (!onDisk.has(folder) && !fs.existsSync(path.join(PROJECTS_DIR, folder))) refresh(folder);
    }
  } catch (err) {
    // ENOENT: Claude Code has not made the folder yet, or it is on a drive that is not there.
    if (err.code !== 'ENOENT') console.error('Error reconciling cache:', err);
  }
  if (failed) console.error(`Error reconciling cache: ${failed} folder(s) failed, the first with:`, firstError);
  return changed;
}

let checking = null;
let checkedAt = -Infinity;

/**
 * The check above without holding the main thread: the files are looked at in a worker, and other
 * work gets its turn after each folder that changed. Who asks while one runs shares it.
 */
function checkFolders() {
  if (checking) return checking;
  const mine = checking = (async () => {
    const started = run;
    let times = null;
    try { times = await folderTimes(PROJECTS_DIR); } catch (err) { log.warn('[index] the folders are looked at on the main thread: ' + err.message); }
    let changed = false;
    if (run !== started) return changed;
    const steps = reconcileSteps({ times });
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) { changed = step.value; break; }
      await breathe();
      if (run !== started) return changed;
    }
    checkedAt = performance.now();
    return changed;
  })().finally(() => { if (checking === mine) checking = null; });
  return mine;
}

const timeOf = (row) => new Date(row?.modified || 0).getTime() || 0;

/**
 * The lists every window shows, from one read of the database: { projects, allProjects }, without
 * and with the archived sessions. A session is one object in both. The project entries are not
 * shared: a window adds to them per list.
 */
function buildProjectLists() {
  const metaMap = getAllMeta();
  const cachedRows = getAllCached();
  const isHidden = hiddenTest((getSetting('global') || {}).hiddenProjects);

  // Group by projectPath, not on-disk folder name. Multiple ~/.claude/projects/<folder>/
  // directories can resolve to the same projectPath (Claude Code's folder-name encoding
  // scheme has changed over time, leaving legacy stragglers around), so we merge them into
  // a single sidebar group to avoid duplicate-id collisions in the morphdom render.
  // Only insert a project entry once we have a session that survives the archive filter —
  // otherwise folders whose sessions are all archived would appear in the sidebar as
  // undismissable phantom entries.
  const shown = new Map();
  const all = new Map();
  // projectPaths that own at least one session the archive filter removed. Used
  // below to tell "a project with no sessions yet" (show it) apart from "a
  // project whose sessions you archived" (hide it).
  const archiveFiltered = new Set();
  const entry = (map, projectPath) => {
    let project = map.get(projectPath);
    if (!project) {
      project = { folder: encodeProjectPath(projectPath), projectPath, sessions: [] };
      map.set(projectPath, project);
    }
    return project;
  };
  for (const row of cachedRows) {
    if (!row.projectPath) continue;
    if (isHidden(row.projectPath)) continue;
    const meta = metaMap.get(row.sessionId);
    const s = {
      sessionId: row.sessionId,
      summary: row.summary,
      firstPrompt: row.firstPrompt,
      created: row.created,
      modified: row.modified,
      messageCount: row.messageCount,
      projectPath: row.projectPath,
      slug: row.slug || null,
      aiTitle: row.aiTitle || null,
      name: meta?.name || null,
      starred: meta?.starred || 0,
      archived: meta?.archived || 0,
    };
    entry(all, row.projectPath).sessions.push(s);
    if (s.archived) archiveFiltered.add(row.projectPath);
    else entry(shown, row.projectPath).sessions.push(s);
  }

  // Include empty project directories (no sessions yet). Resolve folder→projectPath
  // through cache_meta (populated by the indexer) instead of re-reading a JSONL off
  // disk for every directory on every render. Fall back to deriveProjectPath only
  // for folders the indexer hasn't seen yet, and backfill cache_meta so subsequent
  // renders are pure DB reads. A row with no path is an answer too (a folder that
  // holds only memory files, say): refreshFolder looks again when the folder changes.
  //
  // A folder that has sessions is listed under their paths. Next to those it can
  // hold projects without a session (emptyPaths); its own path is then only that
  // of one transcript or another, and says nothing new.
  try {
    const foldersWithSessions = new Set(cachedRows.map(row => row.folder));
    const folderMeta = getAllFolderMeta();
    const dirs = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name !== '.git');
    for (const d of dirs) {
      const known = folderMeta.get(d.name);
      let projectPath = known?.projectPath;
      if (!known) {
        projectPath = deriveProjectPath(path.join(PROJECTS_DIR, d.name), d.name);
        setFolderMeta(d.name, projectPath, 0);
      }
      const paths = new Set(known?.emptyPaths);
      if (projectPath && !foldersWithSessions.has(d.name)) paths.add(projectPath);
      for (const emptyPath of paths) {
        if (isHidden(emptyPath)) continue;
        entry(all, emptyPath);
        // Archiving the last session in a project must make the project go away.
        // The directory outlives the archive (the .jsonl is still on disk), so
        // without this the loop re-adds the very entry the archive filter above
        // just removed, leaving an empty phantom project in the sidebar.
        if (!archiveFiltered.has(emptyPath)) entry(shown, emptyPath);
      }
    }
  } catch {}

  // Inject active plain terminal sessions so they participate in sorting
  for (const [sessionId, session] of activeSessions) {
    if (session.exited || !session.isPlainTerminal) continue;
    if (!session.projectPath) continue;
    if (isHidden(session.projectPath)) continue;
    const meta = metaMap.get(sessionId);
    const openedAt = new Date(session._openedAt).toISOString();
    const s = {
      sessionId, summary: 'Terminal', firstPrompt: '', projectPath: session.projectPath,
      name: meta?.name || null, starred: meta?.starred || 0, archived: 0, messageCount: 0,
      modified: openedAt, created: openedAt,
      type: 'terminal',
    };
    for (const map of [shown, all]) {
      const { sessions } = entry(map, session.projectPath);
      if (!sessions.some(other => other.sessionId === sessionId)) sessions.push(s);
    }
  }

  const sorted = (map) => {
    const projects = [...map.values()];
    for (const { sessions } of projects) sessions.sort((a, b) => timeOf(b) - timeOf(a));
    // Empty projects go to the bottom
    return projects.sort((a, b) =>
      (a.sessions.length === 0) - (b.sessions.length === 0) || timeOf(b.sessions[0]) - timeOf(a.sessions[0]));
  };
  return { projects: sorted(shown), allProjects: sorted(all) };
}

function buildProjectsFromCache(showArchived) {
  const { projects, allProjects } = buildProjectLists();
  return showArchived ? allProjects : projects;
}

/** Another value once anything the lists are built from may have moved: a database write, an announced change, a plain terminal. */
function listStamp() {
  const terminals = [...activeSessions]
    .filter(([, session]) => session.isPlainTerminal && !session.exited)
    .map(([sessionId, session]) => [sessionId, session.projectPath, session._openedAt]);
  return JSON.stringify([getWriteCount(), announced, terminals]);
}

/** reason 'sessions': only sessions moved, so an open project page is patched and not built again. */
function notifyRendererProjectsChanged(reason = 'project') {
  announced++;
  broadcast('projects-changed', reason);
}

function sendStatus(text, type) {
  if (text) log.info(`[status] (${type || 'info'}) ${text}`);
  broadcast('status-update', text, type || 'info');
}

// --- The first scan, and the search entries of what it found ---

let populatingCache = false;
/** Whether a full scan came to its end in this run: an index without sessions is then an answer, not a gap. */
let scanned = false;

/** Setting: how far the index is when it is not complete. 'scan': rows are missing. 'search': only search entries are. */
const UNFINISHED = 'indexUnfinished';
const ROWS_AT_ONCE = 100;   // some 10 ms
const ENTRIES_AT_ONCE = 5;  // an entry in the trigram index takes one or two

/**
 * At app start, before the first window: it runs in worker threads while that loads.
 * empty: the database holds no index. Else what a quit or a crash interrupted is finished, and what
 * changed while the app was closed is found.
 */
function startIndexing({ empty }) {
  const left = getSetting(UNFINISHED);
  if (empty || left === 'scan') return populateCacheViaWorker();
  if (left === 'search') fillSearch('The search is ready');
  return checkFolders();
}

async function storeFolder({ folder, projectPath, sessions, indexMtimeMs, emptyPaths }) {
  // Asked before the cached rows go: they say which titles are new.
  const typedTitles = new Map();
  for (const s of sessions) {
    if (s.customTitle) typedTitles.set(s.sessionId, titleToStore(s, getCachedSession(s.sessionId), getMeta(s.sessionId)?.name));
  }
  deleteCachedFolder(folder);
  deleteSearchFolder(folder);
  const started = run;
  for (let i = 0; i < sessions.length; i += ROWS_AT_ONCE) {
    if (i) await breathe();
    if (run !== started) return;
    upsertCachedSessions(sessions.slice(i, i + ROWS_AT_ONCE));
  }
  // Only JSONL custom-title (genuine user title) promotes to the DB name column.
  // AI titles must not — see refreshFolder for the rationale.
  for (const [id, typedTitle] of typedTitles) if (typedTitle) setName(id, typedTitle);
  setFolderMeta(folder, projectPath, indexMtimeMs, emptyPaths);
  checkedTimes.delete(folder);
}

/** Reads every transcript in worker threads. The windows are told as soon as the list is complete; the search entries follow. */
async function populateCacheViaWorker() {
  if (populatingCache) return;
  populatingCache = true;
  const started = run;
  const stopped = () => run !== started;
  let found;
  try {
    setSetting(UNFINISHED, 'scan');
    sendStatus('Scanning sessions\u2026', 'active');
    let saidAt = 0;
    const folders = await scanFolders({
      projectsDir: PROJECTS_DIR,
      onProgress(done, all) {
        if (stopped() || performance.now() - saidAt < 200) return;
        saidAt = performance.now();
        sendStatus(`Scanning sessions (${done}/${all})\u2026`, 'active');
      },
    });
    if (stopped()) return;
    found = `${folders.reduce((sum, { sessions }) => sum + sessions.length, 0)} sessions across ${folders.length} projects`;
    // What changed during the scan, looked for while the rows are written.
    const times = folderTimes(PROJECTS_DIR).catch(() => null);
    for (const folder of folders) {
      await storeFolder(folder);
      if (stopped()) return;
      await breathe();
    }
    setSetting(UNFINISHED, 'search');
    const known = await times;
    if (stopped()) return;
    populatingCache = false;
    scanned = true;
    reconcileCacheFromFilesystem({ times: known });
    for (const folder of skipped) refreshFolder(folder);
    skipped.clear();
    checkedAt = performance.now();
  } catch (err) {
    if (stopped()) return;
    populatingCache = false;
    console.error('Worker scan error:', err);
    sendStatus('Scan failed: ' + err.message, 'error');
    return;
  }
  notifyRendererProjectsChanged();
  await fillSearch(`Indexed ${found}`);
}

/**
 * Gives every session its search entry, the newest first, a few at a time. An entry that is right
 * already costs next to nothing. The status line says so all the while, again and again: at a start
 * there is no window yet that could show the first one.
 */
async function fillSearch(doneText) {
  const started = run;
  let saidAt = -Infinity;
  try {
    const ids = getAllCached().sort((a, b) => timeOf(b) - timeOf(a)).map((row) => row.sessionId);
    for (let i = 0; i < ids.length; i += ENTRIES_AT_ONCE) {
      if (performance.now() - saidAt >= 1000) {
        saidAt = performance.now();
        sendStatus(`Preparing the search (${i}/${ids.length})\u2026`, 'active');
      }
      // Read now and not before: a session may have been written on, renamed or deleted since.
      const rows = ids.slice(i, i + ENTRIES_AT_ONCE).map((id) => getCachedSession(id)).filter(Boolean);
      upsertSearchEntries(rows.map((s) => {
        // Search title precedence matches the sidebar: user rename > custom-title > ai-title.
        const name = getMeta(s.sessionId)?.name || s.customTitle || s.aiTitle || '';
        return { id: s.sessionId, type: 'session', folder: s.folder, title: (name ? name + ' ' : '') + s.summary, body: s.textContent };
      }));
      await breathe();
      if (run !== started) return;
    }
    deleteSetting(UNFINISHED);
    sendStatus(doneText, 'done');
  } catch (err) {
    if (run !== started) return;
    log.error('[index] the search entries could not all be written, the next start goes on', err);
    sendStatus(`The search is incomplete until the next start: ${err.message}`, 'error');
  }
}

module.exports = {
  init,
  refreshFolder,
  reconcileCacheFromFilesystem,
  buildProjectLists,
  buildProjectsFromCache,
  listStamp,
  notifyRendererProjectsChanged,
  sendStatus,
  populateCacheViaWorker,
  startIndexing,
  checkFolders,
  checkedAt: () => checkedAt,
  /** Whether there is a whole list to show. known: the database holds one. */
  indexed: (known) => !populatingCache && (scanned || known()),
  close,
};
