const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { getFolderIndexMtimeMs } = require('./folder-index-state');
const { deriveProjectPath } = require('./derive-project-path');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { readSessionFile } = getHarness(DEFAULT_HARNESS);
const { encodeProjectPath } = require('./encode-project-path');
const { readFolder, projectPathPicker, emptyProjectPath } = require('./folder-projects');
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
let setFolderMeta, getAllFolderMeta, getAllMeta, getAllCached, getSetting, getMeta, setName;

function init(ctx) {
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
  getAllFolderMeta = ctx.db.getAllFolderMeta;
  getAllMeta = ctx.db.getAllMeta;
  getAllCached = ctx.db.getAllCached;
  getSetting = ctx.db.getSetting;
  getMeta = ctx.db.getMeta;
  setName = ctx.db.setName;
}

// readSessionFile comes from the Claude harness, which owns the transcript
// format. folder-projects.js, which the scan worker uses, takes it from the same place.

/** Read one folder from filesystem by scanning .jsonl files directly */
function readFolderFromFilesystem(folder) {
  return readFolder(PROJECTS_DIR, folder) || { projectPath: null, sessions: [] };
}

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
}

/** Refresh a single folder incrementally: only re-read changed/new .jsonl files */
function refreshFolder(folder) {
  // The scan worker is reading every folder. Until it is done the cache holds
  // no resume state, and all transcripts here would be read in full on the main
  // thread. What changes now is newer than its result: reconcile finds it.
  if (populatingCache) return;
  folder = nameOnDisk(folder);
  const folderPath = path.join(PROJECTS_DIR, folder);
  if (!fs.existsSync(folderPath)) {
    forgetFolder(folder);
    return;
  }

  // Read before parsing, never after. The parser deliberately stops at the file
  // size it saw on entry, so a write that lands during this pass is NOT indexed
  // — recording a post-scan mtime would mark it as already done and reconcile
  // would never revisit it.
  const indexMtimeMs = getFolderIndexMtimeMs(folderPath);
  const projectPath = deriveProjectPath(folderPath, folder);
  if (!projectPath) {
    setFolderMeta(folder, null, indexMtimeMs);
    return;
  }

  // Get what's currently cached for this folder
  const cachedSessions = getCachedByFolder(folder);
  const cachedMap = new Map(); // sessionId → fileMtime ISO string (invalidation key)
  for (const row of cachedSessions) {
    cachedMap.set(row.sessionId, row.fileMtime);
  }
  const pick = projectPathPicker(folder, projectPath, cachedSessions.map(row => row.projectPath));
  const emptyPaths = new Set();

  // Scan current .jsonl files
  let jsonlFiles;
  try {
    jsonlFiles = fs.readdirSync(folderPath).filter(f => f.endsWith('.jsonl'));
  } catch { return; }

  const currentIds = new Set();
  let changed = false;

  // Collect all changes first, then batch DB writes to minimize lock duration
  const sessionsToUpsert = [];
  const searchEntriesToUpsert = [];
  const namesToSet = [];
  const sessionsToDelete = [];

  for (const file of jsonlFiles) {
    const filePath = path.join(folderPath, file);
    const sessionId = path.basename(file, '.jsonl');
    currentIds.add(sessionId);

    // Check if file mtime changed
    let fileMtime;
    try { fileMtime = fs.statSync(filePath).mtime.toISOString(); } catch { continue; }

    if (cachedMap.has(sessionId) && cachedMap.get(sessionId) === fileMtime) {
      continue; // unchanged, skip
    }

    // File is new or modified — re-read it. The cached row carries the resume
    // state, so an append costs the size of the append rather than the size of
    // the whole file. Fetched per changed session on purpose: a folder holds
    // many sessions and only a couple change per flush.
    const prev = getCachedSession(sessionId);
    const s = readSessionFile(filePath, folder, projectPath, prev);
    if (s) {
      s.projectPath = pick(s.cwd);
      sessionsToUpsert.push(s);
      // Title precedence: user rename (session_meta.name) > JSONL custom-title > JSONL ai-title.
      // Only customTitle (Claude /title) promotes to session_meta.name — AI titles must NEVER
      // be written there or they'd overwrite the user's UI rename on the next index pass.
      const storedName = getMeta(s.sessionId)?.name;
      const newName = titleToStore(s, prev, storedName);
      const name = newName || storedName || s.aiTitle || '';
      searchEntriesToUpsert.push({
        id: s.sessionId, type: 'session', folder: s.folder,
        title: (name ? name + ' ' : '') + s.summary, body: s.textContent,
      });
      if (newName) namesToSet.push({ id: s.sessionId, name: newName });
    } else {
      const emptyPath = emptyProjectPath(filePath, folder, pick);
      if (emptyPath) emptyPaths.add(emptyPath);
    }
    changed = true;
  }

  // Remove sessions whose .jsonl files were deleted
  for (const sessionId of cachedMap.keys()) {
    if (!currentIds.has(sessionId)) {
      sessionsToDelete.push(sessionId);
      changed = true;
    }
  }

  // Batch all DB writes to reduce lock contention
  if (sessionsToUpsert.length > 0) {
    upsertCachedSessions(sessionsToUpsert);
  }
  for (const entry of searchEntriesToUpsert) {
    deleteSearchSession(entry.id);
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

  // Update folder mtime
  setFolderMeta(folder, projectPath, indexMtimeMs, [...emptyPaths]);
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
 */
function reconcileCacheFromFilesystem() {
  if (populatingCache) return; // see refreshFolder
  try {
    const metaMap = getAllFolderMeta();
    const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
    const folders = entries
      .filter(d => d.isDirectory() && d.name !== '.git')
      .map(d => d.name);

    for (const folder of folders) {
      const meta = metaMap.get(folder);
      const folderPath = path.join(PROJECTS_DIR, folder);
      if (!meta || getFolderIndexMtimeMs(folderPath) > (meta.indexMtimeMs || 0)) {
        refreshFolder(folder);
      }
    }

    // A link counts as there, also while the drive it points to is not. And the
    // disk is asked by name before anything is forgotten: where it ignores case,
    // a folder can be cached under another spelling than its own.
    const onDisk = new Set(entries.map(d => d.name));
    for (const folder of metaMap.keys()) {
      if (!onDisk.has(folder) && !fs.existsSync(path.join(PROJECTS_DIR, folder))) forgetFolder(folder);
    }
  } catch (err) {
    console.error('Error reconciling cache:', err);
  }
}

/** Build projects response from cached data */
function buildProjectsFromCache(showArchived) {
  const metaMap = getAllMeta();
  const cachedRows = getAllCached();
  const global = getSetting('global') || {};
  const isHidden = hiddenTest(global.hiddenProjects);

  // Group by projectPath, not on-disk folder name. Multiple ~/.claude/projects/<folder>/
  // directories can resolve to the same projectPath (Claude Code's folder-name encoding
  // scheme has changed over time, leaving legacy stragglers around), so we merge them into
  // a single sidebar group to avoid duplicate-id collisions in the morphdom render.
  // Only insert a project entry once we have a session that survives the archive filter —
  // otherwise folders whose sessions are all archived would appear in the sidebar as
  // undismissable phantom entries.
  const projectMap = new Map();
  // projectPaths that own at least one session the archive filter removed. Used
  // below to tell "a project with no sessions yet" (show it) apart from "a
  // project whose sessions you archived" (hide it).
  const archiveFiltered = new Set();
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
    if (!showArchived && s.archived) { archiveFiltered.add(row.projectPath); continue; }
    if (!projectMap.has(row.projectPath)) {
      projectMap.set(row.projectPath, {
        folder: encodeProjectPath(row.projectPath),
        projectPath: row.projectPath,
        sessions: [],
      });
    }
    projectMap.get(row.projectPath).sessions.push(s);
  }

  // Include empty project directories (no sessions yet). Resolve folder→projectPath
  // through cache_meta (populated by the indexer) instead of re-reading a JSONL off
  // disk for every directory on every render. Fall back to deriveProjectPath only
  // for folders the indexer hasn't seen yet, and backfill cache_meta so subsequent
  // renders are pure DB reads.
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
      let projectPath = folderMeta.get(d.name)?.projectPath;
      if (!projectPath) {
        projectPath = deriveProjectPath(path.join(PROJECTS_DIR, d.name), d.name);
        if (projectPath) setFolderMeta(d.name, projectPath, 0);
      }
      const paths = new Set(folderMeta.get(d.name)?.emptyPaths);
      if (projectPath && !foldersWithSessions.has(d.name)) paths.add(projectPath);
      for (const emptyPath of paths) {
        if (isHidden(emptyPath)) continue;
        // Archiving the last session in a project must make the project go away.
        // The directory outlives the archive (the .jsonl is still on disk), so
        // without this the loop re-adds the very entry the archive filter above
        // just removed, leaving an empty phantom project in the sidebar.
        if (projectMap.has(emptyPath) || archiveFiltered.has(emptyPath)) continue;
        projectMap.set(emptyPath, {
          folder: encodeProjectPath(emptyPath),
          projectPath: emptyPath,
          sessions: [],
        });
      }
    }
  } catch {}

  // Inject active plain terminal sessions so they participate in sorting
  for (const [sessionId, session] of activeSessions) {
    if (session.exited || !session.isPlainTerminal) continue;
    if (!session.projectPath) continue;
    if (isHidden(session.projectPath)) continue;
    if (!projectMap.has(session.projectPath)) {
      projectMap.set(session.projectPath, {
        folder: encodeProjectPath(session.projectPath),
        projectPath: session.projectPath,
        sessions: [],
      });
    }
    const proj = projectMap.get(session.projectPath);
    if (!proj.sessions.some(s => s.sessionId === sessionId)) {
      const meta = metaMap.get(sessionId);
      proj.sessions.push({
        sessionId, summary: 'Terminal', firstPrompt: '', projectPath: session.projectPath,
        name: meta?.name || null, starred: meta?.starred || 0, archived: 0, messageCount: 0,
        modified: new Date(session._openedAt).toISOString(),
        created: new Date(session._openedAt).toISOString(),
        type: 'terminal',
      });
    }
  }

  const projects = [];
  for (const proj of projectMap.values()) {
    proj.sessions.sort((a, b) => new Date(b.modified) - new Date(a.modified));
    projects.push(proj);
  }

  projects.sort((a, b) => {
    // Empty projects go to the bottom
    if (a.sessions.length === 0 && b.sessions.length > 0) return 1;
    if (b.sessions.length === 0 && a.sessions.length > 0) return -1;
    const aDate = a.sessions[0]?.modified || '';
    const bDate = b.sessions[0]?.modified || '';
    return new Date(bDate) - new Date(aDate);
  });

  return projects;
}


function notifyRendererProjectsChanged() {
  broadcast('projects-changed');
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
    for (const { folder, projectPath, sessions, indexMtimeMs, emptyPaths } of msg.results) {
      deleteCachedFolder(folder);
      deleteSearchFolder(folder);
      if (sessions.length > 0) {
        sessionCount += sessions.length;
        upsertCachedSessions(sessions);
        for (const s of sessions) {
          // Only JSONL custom-title (genuine user title) promotes to the DB name column.
          // AI titles must not — see refreshFolder for the rationale.
          const newName = titleToStore(s, null, getMeta(s.sessionId)?.name);
          if (newName) setName(s.sessionId, newName);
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
      setFolderMeta(folder, projectPath, indexMtimeMs, emptyPaths);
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
  buildProjectsFromCache,
  notifyRendererProjectsChanged,
  sendStatus,
  populateCacheViaWorker,
};
