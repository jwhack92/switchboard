const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { getFolderIndexMtimeMs } = require('./folder-index-state');
const { deriveProjectPath } = require('./derive-project-path');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { readSessionFile } = getHarness(DEFAULT_HARNESS);
const { encodeProjectPath } = require('./encode-project-path');

/**
 * Session cache module.
 * Call init(ctx) once with the shared context object.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */
let PROJECTS_DIR, activeSessions, broadcast, log;
let deleteCachedFolder, getCachedByFolder, getCachedSession, upsertCachedSessions, deleteCachedSession;
let deleteSearchFolder, deleteSearchSession, upsertSearchEntries;
let setFolderMeta, getFolderMeta, getAllFolderMeta, getAllMeta, getAllCached, getSetting, getMeta, setName, getWriteCount;

/**
 * folder → the newest time up to which every transcript in it is indexed, for folders checked whole
 * in this run. Refreshing single transcripts moves this time and never the stored one: a change the
 * watcher did not report is then still found by the next start or by a recheck.
 */
const checkedTimes = new Map();
/** Folders a reconcile changed. It has no broadcast of its own, so the next refreshFolder answers for it. */
const unannounced = new Set();
/** How many times the windows were told of a change. */
let announced = 0;

function init(ctx) {
  checkedTimes.clear();
  unannounced.clear();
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
  getMeta = ctx.db.getMeta;
  setName = ctx.db.setName;
  getWriteCount = ctx.db.getWriteCount;
}

// readSessionFile comes from the Claude harness, which owns the transcript
// format. workers/scan-projects.js takes it from the same place.

/** Read one folder from filesystem by scanning .jsonl files directly */
function readFolderFromFilesystem(folder) {
  const folderPath = path.join(PROJECTS_DIR, folder);
  const projectPath = deriveProjectPath(folderPath, folder);
  if (!projectPath) return { projectPath: null, sessions: [] };
  const sessions = [];

  try {
    const jsonlFiles = fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'));
    for (const file of jsonlFiles) {
      const s = readSessionFile(path.join(folderPath, file), folder, projectPath);
      if (s) sessions.push(s);
    }
  } catch {}

  return { projectPath, sessions };
}

/**
 * The title typed in the CLI (/title), when it should become the saved name, else null.
 * A saved name may be a rename made in the app, and the transcript keeps its old title for good, so
 * only a title that differs from the cached one replaces a name. A row with no headHash was written
 * before the title was cached: it cannot say whether the title is new.
 */
function typedTitleToSave(s, prev, savedName) {
  if (!s.customTitle) return null;
  if (!savedName) return s.customTitle;
  return prev?.headHash && prev.customTitle !== s.customTitle ? s.customTitle : null;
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
  const changed = refreshNow(folder, changedIds);
  return unannounced.delete(folder) || changed;
}

function refreshNow(folder, changedIds = null) {
  const folderPath = path.join(PROJECTS_DIR, folder);
  const known = getFolderMeta(folder);
  if (!fs.existsSync(folderPath)) {
    const wasListed = !!known?.projectPath || getCachedByFolder(folder).length > 0;
    deleteCachedFolder(folder);
    checkedTimes.delete(folder);
    return wasListed;
  }

  const partial = !!changedIds && checkedTimes.has(folder) && !!known?.projectPath && known.indexMtimeMs > 0;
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

  const knownPath = known?.projectPath;
  const projectPath = knownPath && fs.existsSync(knownPath) ? knownPath : deriveProjectPath(folderPath, folder);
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
  const cachedRows = new Map(); // only what a partial refresh read already
  if (partial) {
    for (const sessionId of ids) {
      const row = getCachedSession(sessionId);
      cachedRows.set(sessionId, row);
      if (row && row.folder === folder) cachedMap.set(sessionId, row.fileMtime);
    }
  } else {
    const inFolder = new Set(ids);
    for (const row of getCachedByFolder(folder)) {
      cachedMap.set(row.sessionId, row.fileMtime);
      if (!inFolder.has(row.sessionId)) goneIds.add(row.sessionId);
    }
  }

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
      sessionsToUpsert.push(s);
      // Title precedence: user rename (session_meta.name) > JSONL custom-title > JSONL ai-title.
      // Only customTitle (Claude /title) promotes to session_meta.name — AI titles must NEVER
      // be written there or they'd overwrite the user's UI rename on the next index pass.
      const savedName = getMeta(s.sessionId)?.name;
      const typedTitle = typedTitleToSave(s, prev, savedName);
      const name = typedTitle || savedName || s.aiTitle || '';
      searchEntriesToUpsert.push({
        id: s.sessionId, type: 'session', folder: s.folder,
        title: (name ? name + ' ' : '') + s.summary, body: s.textContent,
      });
      if (typedTitle) namesToSet.push({ id: s.sessionId, name: typedTitle });
      if (!prev || typedTitle || looksDifferent(prev, s)) changed = true;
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

  if (!partial) setFolderMeta(folder, projectPath, indexMtimeMs);
  else if (projectPath !== knownPath) setFolderMeta(folder, projectPath, known.indexMtimeMs);
  checkedTimes.set(folder, partial ? Math.max(indexMtimeMs, checkedTimes.get(folder)) : indexMtimeMs);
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
 * recheck: the watcher missed changes, so nothing learned from it counts, and folders that are gone
 * are dropped. Answers whether the project list may look different now.
 */
function reconcileCacheFromFilesystem({ recheck = false } = {}) {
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
    const folders = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name !== '.git')
      .map(d => d.name);

    for (const folder of folders) {
      try {
        const meta = metaMap.get(folder);
        const newest = getFolderIndexMtimeMs(path.join(PROJECTS_DIR, folder));
        // No index time: the rows were removed (remove-project) or never made, whatever was checked before.
        if (!meta?.indexMtimeMs || newest > Math.max(meta.indexMtimeMs, checkedTimes.get(folder) || 0)) {
          refresh(folder);
        } else if (!checkedTimes.has(folder)) {
          checkedTimes.set(folder, newest);
        }
      } catch (err) {
        failed++;
        firstError = firstError || err;
      }
    }
    if (recheck) {
      const onDisk = new Set(folders);
      for (const folder of metaMap.keys()) if (!onDisk.has(folder)) refresh(folder);
    }
  } catch (err) {
    console.error('Error reconciling cache:', err);
  }
  if (failed) console.error(`Error reconciling cache: ${failed} folder(s) failed, the first with:`, firstError);
  return changed;
}

const timeOf = (row) => new Date(row?.modified || 0).getTime() || 0;

/**
 * The lists every window shows, from one read of the database: { projects, allProjects }, without
 * and with the archived sessions. A session is one object in both. The project entries are not
 * shared: a window adds to them per list.
 */
function buildProjectLists() {
  const metaMap = getAllMeta();
  const hiddenProjects = new Set((getSetting('global') || {}).hiddenProjects || []);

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
  for (const row of getAllCached()) {
    if (!row.projectPath) continue;
    if (hiddenProjects.has(row.projectPath)) continue;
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
  try {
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
      if (!projectPath) continue;
      if (hiddenProjects.has(projectPath)) continue;
      entry(all, projectPath);
      // Archiving the last session in a project must make the project go away.
      // The directory outlives the archive (the .jsonl is still on disk), so
      // without this the loop re-adds the very entry the archive filter above
      // just removed, leaving an empty phantom project in the sidebar.
      if (!archiveFiltered.has(projectPath)) entry(shown, projectPath);
    }
  } catch {}

  // Inject active plain terminal sessions so they participate in sorting
  for (const [sessionId, session] of activeSessions) {
    if (session.exited || !session.isPlainTerminal) continue;
    if (!session.projectPath) continue;
    if (hiddenProjects.has(session.projectPath)) continue;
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

// --- Worker-based cache population (non-blocking) ---
let populatingCache = false;

function populateCacheViaWorker() {
  if (populatingCache) return;
  populatingCache = true;
  sendStatus('Scanning projects\u2026', 'active');

  const worker = new Worker(path.join(__dirname, 'workers', 'scan-projects.js'), {
    workerData: { projectsDir: PROJECTS_DIR },
  });

  worker.on('message', (msg) => {
    // Progress updates from worker
    if (msg.type === 'progress') {
      sendStatus(msg.text, 'active');
      return;
    }

    if (!msg.ok) {
      console.error('Worker scan error:', msg.error);
      sendStatus('Scan failed: ' + msg.error, 'error');
      populatingCache = false;
      return;
    }

    sendStatus(`Indexing ${msg.results.length} projects\u2026`, 'active');

    // Write results to DB on main thread (fast)
    let sessionCount = 0;
    for (const { folder, projectPath, sessions, indexMtimeMs } of msg.results) {
      // Asked before the cached rows go: they say which titles are new.
      const typedTitles = new Map();
      for (const s of sessions) {
        if (s.customTitle) typedTitles.set(s.sessionId, typedTitleToSave(s, getCachedSession(s.sessionId), getMeta(s.sessionId)?.name));
      }
      deleteCachedFolder(folder);
      deleteSearchFolder(folder);
      if (sessions.length > 0) {
        sessionCount += sessions.length;
        upsertCachedSessions(sessions);
        // Only JSONL custom-title (genuine user title) promotes to the DB name column.
        // AI titles must not — see refreshFolder for the rationale.
        for (const [id, typedTitle] of typedTitles) {
          if (typedTitle) setName(id, typedTitle);
        }
        upsertSearchEntries(sessions.map(s => {
          // Search title precedence matches the sidebar: user rename > custom-title > ai-title.
          const name = getMeta(s.sessionId)?.name || s.customTitle || s.aiTitle || '';
          return {
            id: s.sessionId, type: 'session', folder: s.folder,
            title: (name ? name + ' ' : '') + s.summary,
            body: s.textContent,
          };
        }));
      }
      setFolderMeta(folder, projectPath, indexMtimeMs);
      checkedTimes.delete(folder);
    }

    populatingCache = false;
    sendStatus(`Indexed ${sessionCount} sessions across ${msg.results.length} projects`, 'done');
    // Clear status after a few seconds
    setTimeout(() => sendStatus(''), 5000);
    notifyRendererProjectsChanged();
  });

  worker.on('error', (err) => {
    console.error('Worker error:', err);
    sendStatus('Worker error: ' + err.message, 'error');
    populatingCache = false;
  });

  // If the worker exits abnormally (SIGSEGV, OOM, uncaught exception) without
  // sending a message, neither the 'message' nor 'error' handler will fire.
  // Reset the flag here to prevent a permanent lockout where the session list
  // stays empty because populateCacheViaWorker() returns immediately.
  worker.on('exit', (code) => {
    if (populatingCache) {
      populatingCache = false;
      if (code !== 0) {
        sendStatus('Scan worker exited unexpectedly', 'error');
      }
    }
  });
}

module.exports = {
  init,
  readSessionFile,
  readFolderFromFilesystem,
  refreshFolder,
  reconcileCacheFromFilesystem,
  buildProjectLists,
  buildProjectsFromCache,
  listStamp,
  notifyRendererProjectsChanged,
  sendStatus,
  populateCacheViaWorker,
};
