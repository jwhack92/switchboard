'use strict';
// A stand-in ~/.claude/projects in a temp folder, with the real
// session-cache.js running on it and the database held in memory.
// No assertions here: the tests assert.

const fs = require('fs');
const os = require('os');
const path = require('path');
const sessionCache = require('../session-cache');

const line = (record) => JSON.stringify(record) + '\n';

/** The functions session-cache.js wants of db.js, on Maps. */
function memoryDb() {
  const rows = new Map();     // sessionId -> cached row
  const folders = new Map();  // folder -> cache_meta row
  const meta = new Map();     // sessionId -> { name, ... }
  const search = new Map();   // sessionId -> search entry
  const settings = {};
  const drop = (map, folder) => { for (const [id, v] of map) if (v.folder === folder) map.delete(id); };
  return {
    rows, folders, meta, search, settings,
    deleteCachedFolder: (folder) => { drop(rows, folder); folders.delete(folder); },
    getCachedByFolder: (folder) => [...rows.values()].filter((r) => r.folder === folder),
    getCachedSession: (id) => rows.get(id) || null,
    upsertCachedSessions: (list) => { for (const s of list) rows.set(s.sessionId, { ...s }); },
    deleteCachedSession: (id) => { rows.delete(id); },
    deleteSearchFolder: (folder) => drop(search, folder),
    deleteSearchSession: (id) => { search.delete(id); },
    keepSearchEntries: (_type, ids) => { for (const id of [...search.keys()]) if (!ids.includes(id)) search.delete(id); },
    upsertSearchEntries: (list) => { for (const e of list) search.set(e.id, e); },
    keepSearchEntries: (_type, ids) => { for (const id of search.keys()) if (!ids.includes(id)) search.delete(id); },
    setFolderMeta: (folder, projectPath, indexMtimeMs, emptyPaths) => { folders.set(folder, { folder, projectPath, indexMtimeMs, emptyPaths: emptyPaths || [] }); },
    getFolderMeta: (folder) => folders.get(folder) || null,
    getAllFolderMeta: () => new Map(folders),
    getAllMeta: () => new Map(meta),
    getAllCached: () => [...rows.values()],
    getSetting: (key) => settings[key] || null,
    setSetting: (key, value) => { settings[key] = value; },
    getMeta: (id) => meta.get(id) || null,
    setName: (id, name) => { meta.set(id, { ...meta.get(id), sessionId: id, name }); },
  };
}

/** `t` is the test's context: the folder is removed after it. */
function projectsFolder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-projects-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const db = memoryDb();
  const onChanged = [];
  // Ahead of the real clock, so that every write is also later than the folder itself.
  let clock = Date.now() + 60000;
  const boot = (more = {}) => sessionCache.init({
    PROJECTS_DIR: root, activeSessions: new Map(), db,
    log: { info() {}, debug() {}, warn() {}, error() {} },
    broadcast: (channel) => { if (channel === 'projects-changed') for (const fn of onChanged.splice(0)) fn(); },
    ...more,
  });
  boot();
  const scanWanted = () => db.settings.sessionScanWanted;

  const file = (folder, id) => path.join(root, folder, id + '.jsonl');
  /** Appends to a transcript. Every write is a second later than the last, whatever the disk's clock keeps. */
  const append = (folder, id, ...records) => {
    fs.mkdirSync(path.join(root, folder), { recursive: true });
    fs.appendFileSync(file(folder, id), records.map(line).join(''));
    clock += 1000;
    fs.utimesSync(file(folder, id), clock / 1000, clock / 1000);
  };
  return {
    root, db, cache: sessionCache, file, append,
    /** The next start of the app, on the same database. */
    reboot: boot,
    /** A conversation: a question that names the directory, and its answer. */
    session: (folder, id, cwd, text = 'question of ' + id) => append(folder, id,
      { type: 'user', cwd, message: { content: text } }, { type: 'assistant', cwd, message: { content: 'answer' } }),
    /** The first scan of all folders, in the real worker, to its very end: the list, what changed meanwhile, the search. */
    scan: async () => {
      await new Promise((resolve) => { onChanged.push(resolve); sessionCache.populateCacheViaWorker(); });
      sessionCache.buildProjectLists(); // as the window that was told does
      await sessionCache.checkFolders();
      while (scanWanted() !== false) await new Promise((resolve) => setTimeout(resolve, 5));
    },
    /** What get-projects answers: { project path: [session ids] }. */
    list: ({ archived = false } = {}) => {
      sessionCache.reconcileCacheFromFilesystem();
      return Object.fromEntries(sessionCache.buildProjectsFromCache(archived)
        .map((p) => [p.projectPath, p.sessions.map((s) => s.sessionId).sort()]));
    },
  };
}

module.exports = { projectsFolder, memoryDb, line };
