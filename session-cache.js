const path = require('path');
const fs = require('fs');
const { Worker } = require('worker_threads');
const { getFolderIndexMtimeMs, notAhead } = require('./folder-index-state');
const { deriveProjectPath } = require('./derive-project-path');
const { visibleHiddenSet } = require('./scratch-folder');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { readSessionFile } = getHarness(DEFAULT_HARNESS);
const { encodeProjectPath } = require('./encode-project-path');
const { projectPathPicker, emptyProjectPath } = require('./folder-projects');
const folderAccess = require('./folder-access');
const { titleToStore } = require('./session-title');
const { timeOf, newestFirst } = require('./newest-first');
const { inSlices, atOnce } = require('./slices');
const { hiddenTest } = require('./public/worktree-groups');
const { readLabels } = require('./public/session-labels');
const { nearestParts } = require('./session-links');
const { read: readStartOptions } = require('./public/start-options');
const CloudLink = require('./public/cloud-link');

/**
 * Session cache module.
 * Call init(ctx) once with the shared context object.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */
let PROJECTS_DIR, activeSessions, broadcast, log;
let deleteCachedFolder, getCachedByFolder, getCachedSession, upsertCachedSessions, deleteCachedSession;
let deleteSearchFolder, deleteSearchSession, upsertSearchEntries, keepSearchEntries;
let keptRows, onScanned, withMade;
let setFolderMeta, getFolderMeta, getAllFolderMeta, getAllMeta, getAllCached, getSetting, setSetting, getMeta, setName, getWriteCount, listSessionLinks;

/**
 * folder → the newest time up to which every transcript in it is indexed, for folders checked whole
 * in this run. Refreshing single transcripts moves this time and never the stored one: a change the
 * watcher did not report is then still found by the next start or by a recheck.
 */
const checkedTimes = new Map();
/** Folders a reconcile changed. It has no broadcast of its own, so the next refreshFolder answers for it. */
const unannounced = new Set();
/** The app quits, and the database closes. */
let closed = false;
/** How many times the windows were told of a change. */
let announced = 0;

function init(ctx) {
  checkedTimes.clear();
  unannounced.clear();
  populatingCache = false;
  scanned = false;
  closed = false;
  wantsRecheck = false;
  checking = null;
  checkedAt = -Infinity;
  listIsOut = new Promise((resolve) => { listGiven = resolve; });
  PROJECTS_DIR = ctx.PROJECTS_DIR;
  activeSessions = ctx.activeSessions;
  // The project list and status line are rendered by every window, so these are
  // broadcasts. `getMainWindow` used to make them single-window by construction.
  // Fall back to a no-op so the unit tests can init without an Electron app.
  broadcast = ctx.broadcast || (() => {});
  withMade = ctx.withMade || ((_id, kept) => kept || null); // pull requests that were made in the app: pulls-made.js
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
  keepSearchEntries = ctx.db.keepSearchEntries;
  setFolderMeta = ctx.db.setFolderMeta;
  // Without it every refresh reads the project path out of a transcript again.
  getFolderMeta = ctx.db.getFolderMeta || (() => null);
  getAllFolderMeta = ctx.db.getAllFolderMeta;
  getAllMeta = ctx.db.getAllMeta;
  getAllCached = ctx.db.getAllCached;
  getSetting = ctx.db.getSetting;
  setSetting = ctx.db.setSetting;
  getMeta = ctx.db.getMeta;
  setName = ctx.db.setName;
  getWriteCount = ctx.db.getWriteCount;
  // Sessions whose transcript Claude Code has deleted, and of which there is a copy (session-keep.js).
  keptRows = ctx.keptRows || (() => []);
  onScanned = ctx.onScanned || (() => {}); // the list was empty before, or old: what goes by it can begin
  listSessionLinks = ctx.db.listSessionLinks || (() => []);
  ({ scanWorker = path.join(__dirname, 'workers', 'scan-projects.js'), scanSilentMs = SCAN_SILENT_MS, scanAgainMs = AGAIN_MS } = ctx);
  clearTimeout(again);
  failures = 0;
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

/** The whole projects folder is not there, on a drive that went away: that no folder and no file is found says nothing. */
const isAway = () => !fs.existsSync(PROJECTS_DIR);
/** The other folders that hold a transcript of one of these sessions: a copy, whose row was not kept. */
function foldersWithCopies(folder, sessionIds) {
  if (!sessionIds.length) return [];
  const files = new Set(sessionIds.map((id) => id + '.jsonl'));
  try {
    return fs.readdirSync(PROJECTS_DIR).filter((name) => {
      if (name === folder || name === '.git') return false;
      try { return fs.readdirSync(path.join(PROJECTS_DIR, name)).some((file) => files.has(file)); } catch { return false; }
    });
  } catch { return []; }
}

/** The folder is gone from disk. What the user gave its sessions (name, pin) stays, in case it comes back. */
function forgetFolder(folder) {
  deleteCachedFolder(folder);
  deleteSearchFolder(folder);
  checkedTimes.delete(folder);
}

/** The cached row goes last: without it nobody would know of a search row that is left. */
function forgetSession(sessionId) {
  deleteSearchSession(sessionId);
  deleteCachedSession(sessionId);
}

/** Rows without a transcript, in a folder of no known project. Older versions left them there, and nothing changes in it any more. */
const holdsGone = (folder) => getCachedByFolder(folder)
  .some(({ sessionId }) => !fs.existsSync(path.join(PROJECTS_DIR, folder, sessionId + '.jsonl')));

/** What the sidebar shows of a cached row. */
const SHOWN = ['projectPath', 'summary', 'firstPrompt', 'created', 'slug', 'aiTitle', 'scripted', 'pulls', 'forkedFrom'];
const ACTIVITY = ['modified', 'messageCount'];
const differIn = (fields, a, b) => fields.some((field) => (a[field] || null) !== (b[field] || null));
const looksDifferent = (a, b) => differIn(SHOWN, a, b);
/** Only that changed in these, and no window was told of it: { sessionId, modified, messageCount } by id. */
const used = new Map();

/**
 * Refresh a single folder incrementally: only re-read changed/new .jsonl files.
 * changedIds: the session ids the watcher reported, so that only those files are looked at. Without
 * them, or when the folder has not been checked whole in this run, every file is.
 * Answers whether the project list may look different now: 'activity' when only the times and the
 * numbers of messages do, which notifyActivity() tells the windows.
 */
function refreshFolder(folder, changedIds = null) {
  // The scan worker is reading every folder. Until it is done the cache holds
  // no resume state, and all transcripts here would be read in full on the main
  // thread. What changes now is newer than its result: the check after it finds it.
  if (populatingCache) return false;
  if (!getFolderMeta(folder)) folder = nameOnDisk(folder);
  const changed = refreshNow(folder, changedIds);
  return unannounced.delete(folder) || changed;
}

function refreshNow(folder, changedIds = null) {
  const folderPath = path.join(PROJECTS_DIR, folder);
  const known = getFolderMeta(folder);
  if (!fs.existsSync(folderPath)) {
    if (isAway()) return false;
    const rows = getCachedByFolder(folder);
    const wasListed = !!known?.projectPath || rows.length > 0;
    forgetFolder(folder);
    for (const other of foldersWithCopies(folder, rows.map((row) => row.sessionId))) refreshNow(other);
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
  let unread = false; // a transcript could not be looked at: the folder is not checked whole
  try { indexMtimeMs = notAhead(fs.statSync(folderPath).mtimeMs); } catch {}
  const fileMtimes = new Map(); // sessionId → fileMtime ISO string
  const goneIds = new Set();
  for (const sessionId of ids) {
    try {
      const stat = fs.statSync(path.join(folderPath, sessionId + '.jsonl'));
      fileMtimes.set(sessionId, stat.mtime.toISOString());
      indexMtimeMs = Math.max(indexMtimeMs, notAhead(stat.mtimeMs));
    } catch (err) {
      if (err.code === 'ENOENT') goneIds.add(sessionId);
      else unread = true;
    }
  }
  if (goneIds.size > 0 && isAway()) return false;
  // Older than any transcript, so that the next check comes back. Not 0: that is a folder no window was told of.
  if (unread) indexMtimeMs = Math.min(indexMtimeMs, 1);
  // With its last transcript a project leaves the list: a question to the whole folder.
  if (partial && goneIds.size > 0) return refreshNow(folder);

  const knownPath = known?.projectPath;
  // On a share that is not answering it counts as there: to look would stop the app for half a minute.
  const isThere = knownPath && (!folderAccess.mayLook(knownPath, { tell: false }) || fs.existsSync(knownPath));
  let projectPath = isThere ? knownPath : deriveProjectPath(folderPath);
  // A row with no index time was only written by buildProjectsFromCache: no window was told of it.
  const listedPath = (known?.indexMtimeMs && knownPath) || null;
  let changed = projectPath !== listedPath;
  if (!projectPath) {
    // Its transcripts can be gone while the folder stays, for the notes in it.
    if (!partial) {
      for (const { sessionId } of getCachedByFolder(folder)) {
        if (ids.includes(sessionId)) continue;
        forgetSession(sessionId);
        changed = true;
      }
    }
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
    // A copy in another folder is newer: the session went on there.
    if (prev && prev.folder !== folder && prev.fileMtime >= fileMtime
      && fs.existsSync(path.join(PROJECTS_DIR, prev.folder, sessionId + '.jsonl'))) continue;
    // Not read: the folder stays older than this transcript, so that the next check comes back to it.
    let wasRead = true;
    const s = readSessionFile(path.join(folderPath, sessionId + '.jsonl'), folder, projectPath, prev, () => {
      wasRead = false;
      unread = true;
      indexMtimeMs = Math.min(indexMtimeMs, Date.parse(fileMtime) - 1);
    });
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
        title: (name ? name + ' ' : '') + s.summary, body: '', // the text is in its row: session-starts.js
      });
      if (typedTitle) namesToSet.push({ id: s.sessionId, name: typedTitle });
      if (!prev || typedTitle || looksDifferent(prev, s)) changed = true;
      else if (differIn(ACTIVITY, prev, s)) {
        used.set(sessionId, { sessionId, modified: s.modified, messageCount: s.messageCount || 0 });
        changed ||= 'activity';
      }
    } else {
      const emptyPath = emptyProjectPath(path.join(folderPath, sessionId + '.jsonl'), folder, pick);
      if (emptyPath) emptyPaths.add(emptyPath);
      // Replaced by one without a conversation: there is no session any more.
      if (wasRead) goneIds.add(sessionId);
    }
  }

  // Remove sessions whose .jsonl files were deleted
  for (const sessionId of goneIds) {
    if (cachedMap.has(sessionId)) {
      sessionsToDelete.push(sessionId);
      changed = true;
    }
  }

  // Batch all DB writes to reduce lock contention. The cached rows come last: they say that a
  // transcript is indexed and its title known. Should a write before them fail, it is all done again.
  // The folder comes first: rows of one nobody knows would stay for good if it were deleted after a crash here.
  if (!known && sessionsToUpsert.length > 0) setFolderMeta(folder, null, 0);
  for (const { id, name } of namesToSet) {
    setName(id, name);
  }
  if (searchEntriesToUpsert.length > 0) {
    upsertSearchEntries(searchEntriesToUpsert);
  }
  if (sessionsToUpsert.length > 0) {
    upsertCachedSessions(sessionsToUpsert);
  }
  for (const sessionId of sessionsToDelete) forgetSession(sessionId);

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
  if (projectPath && !unread) checkedTimes.set(folder, partial ? Math.max(indexMtimeMs, checkedTimes.get(folder)) : indexMtimeMs);
  else checkedTimes.delete(folder);
  for (const other of foldersWithCopies(folder, sessionsToDelete)) refreshNow(other);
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
 * Answers whether the project list may look different now.
 */
function reconcileCacheFromFilesystem(options) {
  return atOnce(reconcileSteps(options));
}

let checking = null;
/** When every folder was looked at last. */
let checkedAt = -Infinity;

/** folder → the time reconcileSteps wants of it, from a worker: asking for 3000 files takes up to a second. */
function folderTimes() {
  return new Promise((resolve, reject) => {
    new Worker(path.join(__dirname, 'workers', 'folder-times.js'), { workerData: { projectsDir: PROJECTS_DIR } })
      .on('message', resolve).on('error', reject).on('exit', () => reject(new Error('the worker ended early')));
  });
}

/** The same without holding the main thread. Who asks while it runs shares it. */
function checkFolders() {
  if (populatingCache) return Promise.resolve(false); // see refreshFolder
  if (checking) return checking;
  const mine = checking = (async () => {
    let times = null;
    try { times = await folderTimes(); } catch (err) { log.warn(`[projects] the folders are looked at on the main thread: ${err.message}`); }
    const changed = await inSlices(reconcileSteps({ times }), { stopped: () => closed });
    checkedAt = performance.now();
    // Every folder was read, in place of a first scan that failed: from now on there is a list to show.
    if (!closed && getSetting(SCAN_WANTED) === 'list') noteStored(true);
    return !!changed;
  })().finally(() => { if (checking === mine) checking = null; });
  return mine;
}

let telling = false;
let wantsRecheck = false;
/** For a check nobody waits for: tells the windows when the list may look different. */
async function reconcileInBackground() {
  if (telling) return; // the one that runs sees to a recheck as well
  telling = true;
  try {
    do {
      if (wantsRecheck) {
        await checking?.catch(() => {}); // what it knows of the disk can be from before the change that was missed
        wantsRecheck = false;
        checkedTimes.clear();
      }
      if (!await checkFolders() || closed) continue;
      unannounced.clear(); // every window reads the list again now
      notifyRendererProjectsChanged('sessions');
    } while (wantsRecheck && !closed);
  } catch (err) {
    log.error('[projects] the check of the projects folder failed', err);
  } finally {
    telling = false;
  }
}

/**
 * The watcher missed changes, so nothing learned from it counts: every folder is asked again. In a
 * worker: while agents write a lot that comes about once a minute, and took 100 to 240 ms each time.
 */
function recheckInBackground() {
  wantsRecheck = true;
  return reconcileInBackground();
}

/** One step is one folder. times: of folderTimes, or null. */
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
        if (!meta?.indexMtimeMs || newest > Math.max(notAhead(meta.indexMtimeMs), checkedTimes.get(folder) || 0)
          || (!meta.projectPath && holdsGone(folder))) {
          refresh(folder);
        } else if (!checkedTimes.has(folder)) {
          checkedTimes.set(folder, newest);
        }
      } catch (err) {
        failed++;
        firstError = firstError || err;
      }
      yield;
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

/**
 * The lists every window shows, from one read of the database: { projects, allProjects }, without
 * and with the archived sessions. A session is one object in both. The project entries are not
 * shared: a window adds to them per list.
 */
function buildProjectLists() {
  const metaMap = getAllMeta();
  // While every transcript is read again, a row that is not there yet says nothing.
  const cachedRows = [...getAllCached(), ...(populatingCache ? [] : keptRows())];
  const isHidden = hiddenTest(visibleHiddenSet((getSetting('global') || {}).hiddenProjects));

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
  const isListed = (row) => !!row.projectPath && !isHidden(row.projectPath);
  const links = listSessionLinks();
  const listedIds = new Set(links.length ? cachedRows.filter(isListed).map((row) => row.sessionId) : []);
  const goesOn = nearestParts(links, (id) => listedIds.has(id));
  for (const row of cachedRows) {
    if (!isListed(row)) continue;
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
      scripted: row.scripted === 1,
      // null too: a window lays this over what it has.
      pulls: withMade(row.sessionId, row.pulls),
      forkedFrom: row.forkedFrom || null,
      name: meta?.name || null,
      starred: meta?.starred || 0,
      color: meta?.color || null, // of the pin
      archived: meta?.archived || 0,
      labels: readLabels(meta?.labels),
      keepCopy: meta?.keepCopy || 0,
      onlyCopy: !!row.onlyCopy,
      startOptions: readStartOptions(meta?.startOptions),
      scheduleId: meta?.scheduleId || null,
      scheduledAt: meta?.scheduledAt || null,
      // Where it was filed (projects.js fileSessions puts it there).
      projectId: meta?.projectId || null,
      trackId: meta?.trackId || null,
      formerTrackName: meta?.formerTrackName || null,
      goesOn: goesOn.get(row.sessionId) || null, // the part before it (public/session-chains.js)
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
      sessionId, summary: session.cloud ? CloudLink.titleOf(session.cloud) : 'Terminal', firstPrompt: '', projectPath: session.projectPath,
      name: meta?.name || null, starred: meta?.starred || 0, color: meta?.color || null, archived: 0, messageCount: 0,
      modified: openedAt, created: openedAt,
      type: 'terminal',
      ...(session.cloud && { cloud: session.cloud }),
      ...(session.projectId && { projectId: session.projectId, trackId: session.trackId || null }),
    };
    for (const map of [shown, all]) {
      const { sessions } = entry(map, session.projectPath);
      if (!sessions.some(other => other.sessionId === sessionId)) sessions.push(s);
    }
  }

  const sorted = (map) => {
    const projects = [...map.values()];
    for (const { sessions } of projects) newestFirst(sessions);
    // Empty projects go to the bottom
    return projects.sort((a, b) =>
      (a.sessions.length === 0) - (b.sessions.length === 0) || timeOf(b.sessions[0]) - timeOf(a.sessions[0]));
  };
  listGiven();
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
  used.clear(); // every window reads the lists again
  broadcast('projects-changed', reason);
}

/** Some sessions were used and nothing else changed: the windows need not read all lists for that (public/session-activity.js). */
function notifyActivity() {
  const sessions = [...used.values()];
  used.clear();
  if (sessions.length) broadcast('projects-changed', 'activity', sessions);
}

function sendStatus(text, type) {
  if (text) log[type === 'error' ? 'warn' : 'info'](`[status] (${type || 'info'}) ${text}`);
  broadcast('status-update', text, type || 'info');
}

// --- The scan of all folders, and the search entries of what it found ---

let populatingCache = false;
// The scan says something for every transcript. A minute would be enough for a slow
// disk; five are for one of several gigabytes on it.
const SCAN_SILENT_MS = 5 * 60 * 1000;
const AGAIN_MS = 60 * 1000;
const AGAIN_MOST = 30; // times that: a scan reads every transcript, so one that keeps failing is made less often
let scanWorker, scanSilentMs, scanAgainMs;
let again = null;
let failures = 0;
/** Whether the rows of a full scan were stored in this run: an index without sessions is then an answer, not a gap. */
let scanned = false;

/**
 * Setting: what the index still lacks, for a start after a quit or a crash.
 *   true      every transcript has to be read. The rows there are old ones, and shown (db.js sets it too)
 *   'list'    the same, but the rows there are only a part of a first list
 *   'search'  the rows are right, search entries are missing
 */
const SCAN_WANTED = 'sessionScanWanted';
const ROWS_AT_ONCE = 20;
const ENTRIES_AT_ONCE = 5; // a search entry takes one or two milliseconds to write
const LIST_WAIT_MS = 20 * 1000;
/** Settled once a window has the list. The search entries wait for that: written before, they held its page up for seconds. */
let listIsOut, listGiven;

const noteScan = () => setSetting(SCAN_WANTED, getSetting(SCAN_WANTED) !== 'list' && getAllCached().length > 0 ? true : 'list');
/** Never throws: a note that cannot be written costs one more scan at most, and must not stop this one. */
function noteStored(left) {
  try { setSetting(SCAN_WANTED, left); } catch {}
}

/**
 * Whether there is a whole list to show, if only an old one. known(): the database holds an index.
 * The search does not count when only its entries are missing.
 * After a first scan that failed one session is enough: the check before the list reads all the others.
 */
function indexed(known) {
  if (scanned) return true;
  const wanted = getSetting(SCAN_WANTED);
  if (wanted === 'list') return failures > 0 && !populatingCache && getAllCached().length > 0;
  return wanted === 'search' || known();
}

/**
 * At app start, before the first window: most of it is done while that loads.
 * empty: the database holds no index. Else what a quit or a crash cut off is finished, and what
 * changed while the app was closed is looked for.
 */
function startIndexing({ empty }) {
  const wanted = getSetting(SCAN_WANTED);
  if (empty || (wanted && wanted !== 'search')) return populateCacheViaWorker();
  if (wanted) fillSearch('The search is ready');
  checkFolders().catch((err) => log.error('[projects] the check of the projects folder failed', err));
}

/**
 * Stores the rows of a full scan. Old ones are on screen meanwhile and are replaced a few at a time;
 * of a first list nothing is shown before all of it is there.
 */
function* writeRows(results) {
  // Asked before the cached rows go: they say which titles are new.
  const typedTitles = new Map(); // sessionId → { title, before }: the name it had then
  const storedName = (sessionId) => getMeta(sessionId)?.name || null;
  const newest = new Map(); // sessionId → the one to keep, when two folders hold a copy
  for (const { sessions } of results) {
    for (const s of sessions) {
      if (!(newest.get(s.sessionId)?.fileMtime >= s.fileMtime)) newest.set(s.sessionId, s);
      if (!s.customTitle) continue;
      const before = storedName(s.sessionId);
      typedTitles.set(s.sessionId, { title: titleToStore(s, getCachedSession(s.sessionId), before), before });
    }
    yield;
  }

  // From here on the note has to be there: a quit on the way would leave rows nobody goes on with.
  if (!getSetting(SCAN_WANTED)) noteScan();
  for (const { folder, projectPath, sessions, indexMtimeMs, emptyPaths, unread } of results) {
    const gone = new Set(getCachedByFolder(folder).map((row) => row.sessionId));
    if (!getFolderMeta(folder)) setFolderMeta(folder, projectPath, 0); // before its rows: see refreshNow
    for (let i = 0; i < sessions.length; i += ROWS_AT_ONCE) {
      const some = sessions.slice(i, i + ROWS_AT_ONCE);
      for (const { sessionId } of some) {
        gone.delete(sessionId);
        // Only JSONL custom-title (genuine user title) promotes to the DB name column.
        // AI titles must not — see refreshFolder for the rationale. Before its row, which
        // says from then on that the title is known. Writing takes a while: a name the
        // user has given meanwhile is newer than the title.
        const typed = typedTitles.get(sessionId);
        if (typed?.title && typed.before === storedName(sessionId)) setName(sessionId, typed.title);
      }
      upsertCachedSessions(some.filter((s) => newest.get(s.sessionId) === s));
      yield;
    }
    for (const sessionId of unread) {
      // Its old row stays, without the time that would say it is up to date.
      if (gone.delete(sessionId)) upsertCachedSessions([{ ...getCachedSession(sessionId), fileMtime: null }]);
    }
    for (const sessionId of gone) deleteCachedSession(sessionId);
    setFolderMeta(folder, projectPath, indexMtimeMs, emptyPaths);
    checkedTimes.delete(folder);
  }
}

/** Gives every row its search entry, the newest session first. One that is right already costs next to nothing. */
function* writeSearch() {
  const ids = newestFirst(getAllCached()).map((row) => row.sessionId);
  let saidAt = -Infinity;
  for (let i = 0; i < ids.length; i += ENTRIES_AT_ONCE) {
    if (performance.now() - saidAt >= 500) {
      saidAt = performance.now();
      sendStatus(`Preparing the search (${i}/${ids.length})\u2026`, 'active');
    }
    // Read now and not before: a session may have been written on, renamed or deleted since.
    const rows = ids.slice(i, i + ENTRIES_AT_ONCE).map((id) => getCachedSession(id)).filter(Boolean);
    upsertSearchEntries(rows.map((s) => {
      // Search title precedence matches the sidebar: user rename > custom-title > ai-title.
      const name = getMeta(s.sessionId)?.name || s.customTitle || s.aiTitle || '';
      return { id: s.sessionId, type: 'session', folder: s.folder, title: (name ? name + ' ' : '') + s.summary, body: '' };
    }));
    yield;
  }
  keepSearchEntries('session', getAllCached().map((row) => row.sessionId)); // not those of sessions that are gone
}

/** Once the first window has the list, or after a while without one. What can wait for it does not make it wait. */
const whenListed = () => Promise.race([listIsOut, new Promise((resolve) => { setTimeout(resolve, LIST_WAIT_MS).unref?.(); })]);

async function fillSearch(doneText) {
  await whenListed();
  try {
    await inSlices(writeSearch(), { stopped: () => closed });
    if (closed) return;
    noteStored(false);
    failures = 0;
  } catch (err) {
    if (closed) return;
    log.error('[index] the search entries could not all be written', err);
    later(sayFailed('The search could not be prepared', err.message), () => fillSearch(doneText));
    return;
  }
  sendStatus(doneText, 'done');
}

/** Says why, and when it is tried again: nothing else fills the list of a first start. Answers in how many ms. */
function sayFailed(what, why) {
  const times = Math.min(2 ** failures++, AGAIN_MOST);
  sendStatus(`${what} (${why}). Trying again in ${times === 1 ? 'a minute' : times + ' minutes'}.`, 'error');
  return times * scanAgainMs;
}
const sayScanFailed = (why) => sayFailed('The projects could not be read', why);

function later(ms, run) {
  clearTimeout(again);
  again = setTimeout(() => { if (!closed) run(); }, ms);
  again.unref?.();
}

/** The way is open for another scan, and one is made after that time. A window that asks for the list may be quicker. */
function scanLater(ms) {
  populatingCache = false;
  // What changed during the scan was left to it. Of a first list there is nothing yet to bring up to date.
  try { if (getSetting(SCAN_WANTED) !== 'list') reconcileInBackground(); } catch {}
  later(ms, async () => {
    await checking?.catch(() => {}); // it may be reading every folder itself
    if (!scanned && !closed) populateCacheViaWorker();
  });
}

/** Reads every transcript in worker threads. The windows are told as soon as the list is complete; the search entries follow. */
function populateCacheViaWorker() {
  if (populatingCache) return;
  populatingCache = true;
  let answered = false; // the worker is done, and ends while its result is still being written
  // Taken back at the end. A scan that is cut off begins again with the next start.
  try { noteScan(); } catch {} // writeRows does it again
  sendStatus('Scanning sessions\u2026', 'active');

  const worker = new Worker(scanWorker, {
    workerData: { projectsDir: PROJECTS_DIR },
  });

  let againMs = null; // set once this scan has failed
  const fail = (why) => { if (againMs === null && !answered && !closed) againMs = sayScanFailed(why); };
  let silent = null;
  const heard = () => {
    clearTimeout(silent);
    silent = setTimeout(() => {
      fail('the disk does not answer');
      worker.terminate(); // takes until the read that hangs is over; until then no other thread is sent after it
    }, scanSilentMs);
    silent.unref?.();
  };
  heard();

  const results = [];
  worker.on('message', async (msg) => {
    if (againMs !== null || answered) return;
    heard();
    if (msg.type === 'alive') return;
    if (msg.type === 'progress') {
      sendStatus(msg.text, 'active');
      return;
    }
    if (msg.type === 'folder') {
      results[msg.n] = msg.result; // in the order of the folders, whichever is read first
      return;
    }

    clearTimeout(silent);
    if (closed) return;
    if (!msg.ok) {
      console.error('Worker scan error:', msg.error);
      fail(msg.error);
      return;
    }
    answered = true;

    const counted = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
    const found = `Indexed ${counted(results.reduce((sum, { sessions }) => sum + sessions.length, 0), 'session')} in ${counted(results.length, 'folder')}`;
    try {
      await inSlices(writeRows(results), { stopped: () => closed });
    } catch (err) {
      console.error('Scan could not be stored:', err);
      if (!closed) scanLater(sayScanFailed(err.message));
      return;
    }
    if (closed) return;
    results.length = 0; // the texts are stored
    noteStored('search');
    populatingCache = false;
    scanned = true;
    checkedAt = performance.now(); // the window that is told now need not wait for the check below
    notifyRendererProjectsChanged();
    onScanned();
    reconcileInBackground(); // what changed during the scan
    fillSearch(found);
  });

  worker.on('error', (err) => {
    console.error('Worker error:', err);
    fail(err.message);
  });

  // Every scan that failed ends here, also one whose worker went without a word
  // (SIGSEGV, out of memory): neither 'message' nor 'error' comes then. Without
  // the reset the list would stay empty, for populateCacheViaWorker() returns at once.
  worker.on('exit', () => {
    clearTimeout(silent);
    if (answered || closed) return;
    fail('the scan ended early');
    scanLater(againMs);
  });
}

module.exports = {
  init,
  refreshFolder,
  reconcileCacheFromFilesystem,
  checkFolders,
  checkedAt: () => checkedAt,
  hasScanned: () => scanned,
  whenListed,
  reconcileInBackground,
  recheckInBackground,
  buildProjectLists,
  buildProjectsFromCache,
  listStamp,
  notifyRendererProjectsChanged,
  notifyActivity,
  sendStatus,
  populateCacheViaWorker,
  startIndexing,
  indexed,
  /** Nothing is written after this: the database closes right behind it. */
  close() { closed = true; },
};
