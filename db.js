const Database = require('better-sqlite3');
const path = require('path');
const os = require('os');
const { isShort, quoted } = require('./search-text');
const dbBackup = require('./db-backup');
const { meaningOf } = require('./db-trouble');
const { ROW_VERSION, WRITTEN_BY_OLDER } = require('./session-row-version');
const { packInThread, isDue: packIsDue, takeOverSessionRows, rowType, SESSION_ROWS } = require('./db-pack');

// SWITCHBOARD_DATA_DIR overrides the data dir so a dev/test instance can run
// alongside the installed app without sharing its DB (main.js also isolates
// Electron userData / the single-instance lock off the same variable).
const DATA_DIR = process.env.SWITCHBOARD_DATA_DIR
  ? path.resolve(process.env.SWITCHBOARD_DATA_DIR)
  : path.join(os.homedir(), '.switchboard');
const fs = require('fs');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'switchboard.db');

// Migrate from old locations if needed — never when running against an
// override dir, so a dev instance can't relocate the real app's legacy DB.
const OLD_LOCATIONS = process.env.SWITCHBOARD_DATA_DIR ? [] : [
  path.join(os.homedir(), '.claude', 'browser', 'switchboard.db'),
  path.join(os.homedir(), '.claude', 'browser', 'session-browser.db'),
  path.join(os.homedir(), '.claude', 'session-browser.db'),
];
if (!fs.existsSync(DB_PATH)) {
  for (const oldPath of OLD_LOCATIONS) {
    if (fs.existsSync(oldPath)) {
      fs.renameSync(oldPath, DB_PATH);
      try { fs.renameSync(oldPath + '-wal', DB_PATH + '-wal'); } catch {}
      try { fs.renameSync(oldPath + '-shm', DB_PATH + '-shm'); } catch {}
      break;
    }
  }
}
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
// Left when a query finds damage: the next start then repairs the file although
// it opens. Written at once, since not every end is a proper quit.
const REPAIR_MARK = DB_PATH + '.repair-at-start';

let db;
const BUSY_WAIT_MS = 5000;

/**
 * Tell the user the database is unusable, then throw.
 *
 * This is not a developer-only diagnostic. db.js is required at main.js top
 * level, so a bare throw here is an uncaught error during main-process module
 * load. main-faults.js, installed right after main.js's reloader line, takes
 * it: it logs the stack and, this early in a start, shows at most its one
 * start-up box, titled "A JavaScript error occurred in the main process",
 * with the raw stack, and then closes the app (the comment above main.js's
 * stdout guard describes the same path). That tells a user nothing about
 * which table is wrong or where the file is. Refusing to start is right — a
 * database this process cannot use must not be written to — but it has to
 * say why.
 *
 * dialog.showErrorBox is documented as callable before the app `ready` event
 * (node_modules/electron/electron.d.ts:7600-7607) and is the only API that can
 * speak this early, so the named message lands first and the start-up box with the stack, if one is shown,
 * follows it. It is resolved lazily and defensively: under
 * ELECTRON_RUN_AS_NODE — how the tests load this module — require('electron')
 * yields the binary's path, a string with no `dialog`, and on Linux before
 * ready the text goes to stderr rather than to a window.
 */
function fatalSchema(message) {
  try {
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.dialog) {
      electron.dialog.showErrorBox('Switchboard cannot open its database', message);
    }
  } catch {}
  throw new Error(message);
}

// Opening the file, its schema and every prepared statement, as one function:
// damage can show up in any of them, and then all of it is done again on a new
// file (the end of this file, and db-backup.js). The body is not indented.
function openStore() {
db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
// Without it every write waits for the disk, on the thread all terminals go through: seven times
// as long, and seconds while a scan reads. The file stays whole either way. A power cut can take
// the last changes with it; a crash or a quit of the app cannot.
db.pragma('synchronous = NORMAL');
// A long write leaves a large file beside the database, which would stay that large.
db.pragma('journal_size_limit = 16777216');
db.pragma(`busy_timeout = ${BUSY_WAIT_MS}`);

db.exec(`
  CREATE TABLE IF NOT EXISTS session_meta (
    sessionId TEXT PRIMARY KEY,
    name TEXT,
    starred INTEGER DEFAULT 0,
    archived INTEGER DEFAULT 0
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS session_cache (
    sessionId TEXT PRIMARY KEY,
    folder TEXT NOT NULL,
    projectPath TEXT,
    summary TEXT,
    firstPrompt TEXT,
    created TEXT,
    modified TEXT,
    messageCount INTEGER DEFAULT 0,
    slug TEXT,
    aiTitle TEXT,
    fileMtime TEXT,
    customTitle TEXT,
    textContent TEXT,
    headHash TEXT,
    indexedBytes INTEGER DEFAULT 0,
    firstTimestamp TEXT,
    lastTimestamp TEXT,
    cwd TEXT,
    scripted INTEGER,
    pulls TEXT,
    forkedFrom TEXT,
    cloud TEXT
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS cache_meta (
    folder TEXT PRIMARY KEY,
    projectPath TEXT,
    indexMtimeMs REAL,
    emptyPaths TEXT
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )
`);

// Index for fast folder lookups
db.exec('CREATE INDEX IF NOT EXISTS idx_session_cache_folder ON session_cache(folder)');
db.exec('CREATE INDEX IF NOT EXISTS idx_session_cache_slug ON session_cache(slug)');

// --- Migrations ---
// Each migration runs once, in order. Add new migrations to the end.
let searchFtsRecreated = false;
const migrations = [
  // v1: (superseded by v2)
  () => {},
  // v2: Clear session cache to re-index with corrected worktree paths
  (db) => {
    try { db.exec('DELETE FROM session_cache'); } catch {}
    try { db.exec('DELETE FROM cache_meta'); } catch {}
    try { db.exec('DELETE FROM search_map'); } catch {}
    try { db.exec('DROP TABLE IF EXISTS search_fts'); } catch {}
    searchFtsRecreated = true;
  },
  // v3: Add aiTitle column for AI-generated session titles. Clear cache so a
  // re-index repopulates the column. Also clear session_meta.name entries that
  // were clobbered by AI titles in v0.0.29 (when ai-title was written into the
  // user-name column). We cannot tell with certainty which names came from an
  // AI title vs a manual rename, but the safe heuristic is: drop names whose
  // value matches the JSONL aiTitle on next index. That post-index cleanup is
  // not done here — instead we accept that any pre-fix AI-title pollution
  // remains until the user renames manually, and only future indexes are clean.
  (db) => {
    try { db.exec('ALTER TABLE session_cache ADD COLUMN aiTitle TEXT'); } catch {}
    try { db.exec('DELETE FROM session_cache'); } catch {}
    try { db.exec('DELETE FROM cache_meta'); } catch {}
  },
  // v4: (superseded — fileMtime is added by the schema reconciliation below,
  // keyed on column presence rather than version number)
  () => {},
];

const currentDbVersion = (() => {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'db_version'").get();
    return row ? JSON.parse(row.value) : 0;
  } catch { return 0; }
})();

if (currentDbVersion < migrations.length) dbBackup.backupBeforeMigration(db, BACKUP_DIR);
for (let i = currentDbVersion; i < migrations.length; i++) {
  migrations[i](db);
}
if (migrations.length > currentDbVersion) {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('db_version', ?)").run(JSON.stringify(migrations.length));
}

// --- Schema reconciliation ---
// Version-numbered migrations cannot be trusted to add columns: a DB already
// migrated to a HIGHER version by a build from a parallel branch skips this
// branch's migrations entirely (a db_version-5 DB from the subagent branch
// never ran our v4, so the fileMtime ALTER never happened and every prepare()
// below crashed the app at startup). Required columns are therefore ensured by
// inspecting the actual schema, independent of db_version. Errors here are
// deliberately NOT swallowed: a transient failure (e.g. SQLITE_BUSY) must not
// be recorded as migrated — the next launch simply retries.
{
  const cols = new Set(db.prepare('PRAGMA table_info(session_cache)').all().map(c => c.name));
  if (!cols.has('aiTitle')) db.exec('ALTER TABLE session_cache ADD COLUMN aiTitle TEXT');
  if (!cols.has('fileMtime')) {
    db.exec('ALTER TABLE session_cache ADD COLUMN fileMtime TEXT');
    // fileMtime's introduction changed what `modified` means (file mtime →
    // last-message timestamp), so cached values written by pre-fileMtime code
    // are stale. Clear the cache to force a full re-index; without this,
    // dormant folders would keep mtime-based times indefinitely because the
    // folder-level index gate never re-reads them.
    db.exec('DELETE FROM session_cache');
    db.exec('DELETE FROM cache_meta');
  }
  // Resume state for the incremental transcript parser. Added by column
  // presence for the same reason as the above: a DB advanced by a parallel
  // branch must still gain them. Purely additive — no cache is cleared. Rows
  // that predate these columns simply have indexedBytes 0, which fails the
  // resume gate and gives them one full read on their next modification.
  // firstTimestamp/lastTimestamp are kept separate from created/modified,
  // whose fallback to file times must never become an accumulator value.
  for (const col of [
    'customTitle TEXT', 'textContent TEXT', 'headHash TEXT',
    'indexedBytes INTEGER DEFAULT 0', 'firstTimestamp TEXT', 'lastTimestamp TEXT',
  ]) {
    if (!cols.has(col.split(' ')[0])) db.exec(`ALTER TABLE session_cache ADD COLUMN ${col}`);
  }
  // cwd: the directory a session ran in. projectPath is made from it since two
  // projects can share one folder (folder-projects.js). Rows from before that
  // may name the other project, and a dormant one would never be read again, so
  // the worker reads everything once more. The rows stay on screen until then:
  // with a few GB of transcripts that takes a minute. In one transaction, or a
  // crash in between would keep those rows for good.
  ensureColumns('cache_meta', ['emptyPaths TEXT']);
  // scripted: 1 for a run of claude -p or the Agent SDK, 0 for another session,
  // null when the transcript does not say. The same goes for it, and for pulls:
  // the addresses of the pull requests it opened, as JSON (public/pull-requests.js),
  // for forkedFrom, the id of the session it was forked from, and for cloud, the
  // ids of the cloud sessions it reports, as JSON (public/cloud-link.js).
  const added = ['cwd TEXT', 'scripted INTEGER', 'pulls TEXT', 'forkedFrom TEXT', 'cloud TEXT'].filter((col) => !cols.has(col.split(' ')[0]));
  if (added.length) dbBackup.backupBeforeMigration(db, BACKUP_DIR);
  const wantScan = "INSERT OR REPLACE INTO settings (key, value) VALUES ('sessionScanWanted', 'true')";
  if (added.length) {
    db.transaction(() => {
      for (const col of added) db.exec(`ALTER TABLE session_cache ADD COLUMN ${col}`);
      db.prepare(wantScan).run();
    })();
  }
  // The same for rows of an older version that ran on this database since: they
  // lack what it does not know (session-row-version.js), and b5bfedf gives a
  // session the path of its folder. They are marked as seen, so that one the scan
  // does not come to is no reason for a scan at every start. The index holds only
  // such rows; an older version keeps it up to date too.
  db.exec('CREATE INDEX IF NOT EXISTS idx_session_cache_cloud ON session_cache(sessionId) WHERE cloud IS NOT NULL'); // few have one
  db.exec(`CREATE INDEX IF NOT EXISTS idx_session_cache_before_v${ROW_VERSION} ON session_cache(headHash) WHERE ${WRITTEN_BY_OLDER}`);
  const scanWanted = db.prepare("SELECT value FROM settings WHERE key = 'sessionScanWanted'").get()?.value;
  const wholeScanWanted = scanWanted === 'true' || scanWanted === '"list"'; // see session-cache.js
  if (!wholeScanWanted && db.prepare(`SELECT 1 FROM session_cache WHERE ${WRITTEN_BY_OLDER} LIMIT 1`).get()) {
    db.transaction(() => {
      db.exec(`UPDATE session_cache SET headHash = 'older ' || headHash WHERE ${WRITTEN_BY_OLDER}`);
      db.prepare(wantScan).run();
    })();
  }
  // Only search entries were missing, and they are written from the rows. A version from before
  // textContent that ran since has made or changed rows without it, and session-cache.js would put
  // no text or an old one over the search entry. In a row of ours modified follows from the others.
  if (scanWanted === '"search"' && db.prepare(`SELECT 1 FROM session_cache
    WHERE headHash IS NULL OR modified IS NOT COALESCE(lastTimestamp, fileMtime) LIMIT 1`).get()) db.prepare(wantScan).run();
}

// --- Project View schema ---
// A project is a piece of work with a folder on disk (`root`). It attaches
// zero or more folders (the cwds its sessions run in) and, later, tracks.
// Sessions are assigned through session_meta.projectId / trackId. These live in
// their own tables, never under the `project:<path>` settings key, because
// hiding a folder deletes that key (see remove-project in main.js).
//
// Same rule as the reconciliation above, for the same reason: tables and
// columns are ensured by inspecting the actual schema, never by db_version. A
// version-gated create would be skipped wholesale on a DB a parallel branch
// had already advanced past this point, and every prepare() below would then
// crash at startup. Presence-checking is also a no-op on re-run, so there is
// nothing here that looks inert and invites someone to "fix" it into running
// twice.

/**
 * Add each column in `specs` that `table` does not already have.
 *
 * Same shape as the session_cache block above — PRAGMA table_info, then ALTER
 * what is missing — factored out because six tables need it. `specs` entries
 * are `<name> <type...>` strings; only the first word is compared.
 *
 * Only columns SQLite can actually ADD belong here: nullable, or NOT NULL with
 * a non-null DEFAULT. A UNIQUE or PRIMARY KEY column cannot be added by ALTER
 * at all, so those are checked by requireShape instead.
 *
 * Errors are deliberately not swallowed, exactly as above: a transient failure
 * must not leave the process running against a schema it cannot use.
 */
function ensureColumns(table, specs) {
  const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
  for (const spec of specs) {
    if (!cols.has(spec.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${spec}`);
  }
}

/** True when `a` and `b` name the same columns, in any order. */
function sameColumns(a, b) {
  return a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
}

/** True when `table` has a UNIQUE index over exactly `cols`. */
function hasUniqueOn(table, cols) {
  for (const idx of db.prepare(`PRAGMA index_list(${table})`).all()) {
    if (!idx.unique) continue;
    const on = db.prepare(`PRAGMA index_info(${JSON.stringify(idx.name)})`).all().map(c => c.name);
    if (sameColumns(on, cols)) return true;
  }
  return false;
}

/**
 * Assert the parts of a table's shape that ALTER cannot repair.
 *
 * `CREATE TABLE IF NOT EXISTS` silently accepts a table of the wrong shape, so
 * a `projects` table created by a parallel branch without `slug` would sail
 * through the create, survive ensureColumns (slug is UNIQUE, hence unaddable)
 * and then fail at `db.prepare('... WHERE slug = ?')` with a bare "no such
 * column" during module load — the app simply would not start. The outcome is
 * the same either way; this only makes the reason name the table and column.
 *
 * Constraints are checked as well as columns, because on these tables the key
 * is the thing being relied on, and a guard that says "fine" about a table
 * that is not is worse than no guard. All four cases below were reproduced
 * against this file:
 *   - project_folders with both columns but no (projectId, path) PRIMARY KEY
 *     passes a presence check, then kills module load at the upsert's
 *     conflict target: "ON CONFLICT clause does not match any PRIMARY KEY or
 *     UNIQUE constraint" (the prepare at projectFolderUpsert below).
 *   - legacy_schedule_imports with no PRIMARY KEY on sourceFile is quieter and
 *     worse: everything loads, INSERT OR IGNORE stops ignoring, and
 *     importLegacySchedule reports a fresh import on every scan — the same
 *     schedule-*.md file is imported again and again.
 *   - projects with slug NOT NULL but not UNIQUE accepts two projects that
 *     collide on getProjectBySlug.
 *   - plan_links whose `id` is a plain INTEGER rather than the rowid alias
 *     writes NULL for every id.
 *
 * `primaryKey` and `unique` are column-name lists compared as sets: SQLite
 * enforces a key over a set of columns, and neither the conflict targets nor
 * the lookups here depend on the declared order.
 */
function requireShape(table, { columns = [], primaryKey = null, unique = [] } = {}) {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  const present = new Set(info.map(c => c.name));
  const missing = columns.filter(n => !present.has(n));
  if (missing.length) {
    fatalSchema(
      `Table ${table} is missing ${missing.join(', ')}, which ALTER cannot add. ` +
      `A database written by an incompatible build is at ${DB_PATH}.`
    );
  }
  const wrong = [];
  if (primaryKey) {
    // table_info's `pk` is the 1-based position within the PRIMARY KEY, 0 for
    // a column outside it. It is also the only PRAGMA that sees an INTEGER
    // PRIMARY KEY, which is a rowid alias and never appears in index_list.
    const actual = info.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name);
    if (!sameColumns(actual, primaryKey)) {
      wrong.push(`its PRIMARY KEY is (${actual.join(', ') || 'none'}), not (${primaryKey.join(', ')})`);
    }
  }
  for (const cols of unique) {
    if (!hasUniqueOn(table, cols)) wrong.push(`it has no UNIQUE constraint on (${cols.join(', ')})`);
  }
  if (wrong.length) {
    fatalSchema(
      `Table ${table} has the expected columns but the wrong constraints: ${wrong.join('; ')}. ` +
      `A constraint cannot be added by ALTER. A database written by an ` +
      `incompatible build is at ${DB_PATH}.`
    );
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    root TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    sharedBranch INTEGER NOT NULL DEFAULT 1,
    branchName TEXT,
    defaultCwd TEXT,
    snoozedUntil TEXT,
    snoozedAt TEXT,
    created TEXT NOT NULL,
    modified TEXT NOT NULL
  )
`);
// defaultCwd: where a project's sessions start by default (null = the project
// folder); tracks inherit it unless they set their own cwd.
// Snooze is an overlay on an active project: the row keeps status 'active' and
// is hidden while snoozedUntil is in the future. Nothing clears the columns at
// wake time — a past snoozedUntil simply stops counting, so the renderer can
// decide from the timestamp alone.
ensureColumns('projects', [
  "status TEXT NOT NULL DEFAULT 'active'", 'sharedBranch INTEGER NOT NULL DEFAULT 1',
  'branchName TEXT', 'defaultCwd TEXT', 'snoozedUntil TEXT', 'snoozedAt TEXT',
]);
requireShape('projects', {
  columns: ['id', 'name', 'slug', 'root', 'created', 'modified'],
  primaryKey: ['id'],
  // getProjectBySlug treats a slug as an identity, and insertProject leans on
  // the constraint rather than checking first.
  unique: [['slug']],
});

db.exec(`
  CREATE TABLE IF NOT EXISTS project_folders (
    projectId TEXT NOT NULL,
    path TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'in-place',
    sourcePath TEXT,
    branch TEXT,
    sortOrder INTEGER NOT NULL DEFAULT 0,
    ownTop INTEGER NOT NULL DEFAULT 0, -- Git has named this folder itself as the top of a checkout (own-checkout.js)
    PRIMARY KEY (projectId, path)
  )
`);
ensureColumns('project_folders', [
  "mode TEXT NOT NULL DEFAULT 'in-place'", 'sourcePath TEXT', 'branch TEXT',
  'sortOrder INTEGER NOT NULL DEFAULT 0', 'ownTop INTEGER NOT NULL DEFAULT 0',
]);
requireShape('project_folders', {
  columns: ['projectId', 'path'],
  // projectFolderUpsert's ON CONFLICT (projectId, path) does not even compile
  // without it.
  primaryKey: ['projectId', 'path'],
});

db.exec(`
  CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    name TEXT NOT NULL,
    cwd TEXT,
    cli TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    sortOrder INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL
  )
`);
ensureColumns('tracks', [
  'cwd TEXT', 'cli TEXT', "status TEXT NOT NULL DEFAULT 'active'",
  'sortOrder INTEGER NOT NULL DEFAULT 0',
]);
requireShape('tracks', {
  columns: ['id', 'projectId', 'name', 'created'],
  primaryKey: ['id'],
});

// A scheduled task: a saved prompt plus a time. It lives in exactly one place,
// decided by projectId — set, it is listed in the project view under trackId
// (null = General) and runs in the track's cwd; null, it is a folder schedule
// listed on the Sessions tab under `cwd`. Timing is stored as fields (`every`,
// atHour, atMinute, weekday); `every = 'cron'` keeps a raw cron string, which
// only schedules imported from the old schedule-*.md files use.
//
// `cli` names the harness that runs it. Only the Claude harness is registered
// in this fork, so it is 'claude' on every row we write; the column stays
// because the row shape is upstream's and a null reads as Claude anyway.
db.exec(`
  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    projectId TEXT,
    trackId TEXT,
    cwd TEXT,
    prompt TEXT NOT NULL,
    every TEXT NOT NULL,
    atHour INTEGER,
    atMinute INTEGER,
    weekday INTEGER,
    cron TEXT,
    cli TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    catchUp INTEGER NOT NULL DEFAULT 0,
    sourceFile TEXT,
    lastRunAt TEXT,
    lastSessionId TEXT,
    sessionConfig TEXT,
    armedAt TEXT,
    created TEXT NOT NULL
  )
`);
// armedAt: when it was last turned on or given its time (null = never since it
// was made). No run was missed before that.
ensureColumns('schedules', [
  'projectId TEXT', 'trackId TEXT', 'cwd TEXT', 'atHour INTEGER', 'atMinute INTEGER',
  'weekday INTEGER', 'cron TEXT', 'cli TEXT', 'enabled INTEGER NOT NULL DEFAULT 1',
  'catchUp INTEGER NOT NULL DEFAULT 0', 'sourceFile TEXT', 'lastRunAt TEXT',
  'lastSessionId TEXT', 'sessionConfig TEXT', 'armedAt TEXT',
]);
requireShape('schedules', {
  columns: ['id', 'name', 'prompt', 'every', 'created'],
  primaryKey: ['id'],
});
const scheduleRuns = require('./schedule-runs-db').scheduleRunsStore(db, { ensureColumns, requireShape });
const bookmarks = require('./session-bookmarks').createBookmarksTable(db);
const keepTable = require('./session-keep').createKeepTable(db, { ensureColumns });
const sessionLinks = require('./session-links-db').sessionLinksStore(db, { ensureColumns, requireShape });

// Record successful imports separately from schedule rows: deleting an
// imported task must not make its source file eligible for import again.
//
// This fork does still have file-based schedules to import — schedule-runner.js
// scanSchedules() reads <projectPath>/.claude/commands/schedule-*.md, and
// schedule-ipc.js ships the command that teaches users to write them — so this
// ledger is load-bearing here, not upstream-only baggage.
db.exec(`
  CREATE TABLE IF NOT EXISTS legacy_schedule_imports (
    sourceFile TEXT PRIMARY KEY,
    importedAt TEXT NOT NULL
  )
`);
requireShape('legacy_schedule_imports', {
  columns: ['sourceFile', 'importedAt'],
  // The ledger IS its PRIMARY KEY: without it the adoption INSERT below and
  // scheduleImportRecord silently stop ignoring, and every scan re-imports
  // every file. Asserted before that INSERT runs, for exactly that reason.
  primaryKey: ['sourceFile'],
});
// Adopt rows from builds that only stored a global import-completed flag.
// That flag cannot tell us which files an incomplete scan missed. Idempotent:
// on a fresh DB both tables are empty, and on a later run every row is already
// in the ledger.
db.exec(`
  INSERT OR IGNORE INTO legacy_schedule_imports (sourceFile, importedAt)
  SELECT sourceFile, created FROM schedules WHERE sourceFile IS NOT NULL AND sourceFile != ''
`);

// Which session started or finished a plan phase or a todo. Items are matched
// by their text, not their line, so editing the file above an item does not
// orphan its history.
db.exec(`
  CREATE TABLE IF NOT EXISTS plan_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    projectId TEXT NOT NULL,
    file TEXT NOT NULL,
    itemText TEXT NOT NULL,
    sessionId TEXT NOT NULL,
    kind TEXT NOT NULL,
    at TEXT NOT NULL
  )
`);
requireShape('plan_links', {
  columns: ['id', 'projectId', 'file', 'itemText', 'sessionId', 'kind', 'at'],
  // planLinkInsert never supplies an id, so it has to be the rowid alias.
  primaryKey: ['id'],
});

// Texts used again and again (saved-prompts.js). projectPath: the project folder
// whose sessions are offered it, null for all. sortOrder runs over the whole
// table: the order of one project is what is left of it.
db.exec(`
  CREATE TABLE IF NOT EXISTS saved_prompts (
    id TEXT PRIMARY KEY,
    projectPath TEXT,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    sortOrder INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL,
    modified TEXT NOT NULL
  )
`);
ensureColumns('saved_prompts', ['projectPath TEXT', 'sortOrder INTEGER NOT NULL DEFAULT 0']);
requireShape('saved_prompts', {
  columns: ['id', 'name', 'text', 'created', 'modified'],
  primaryKey: ['id'],
});

// Session → project/track assignment lives on session_meta so it survives a
// session_cache rebuild. name/starred/archived are never touched by the
// assignment statements. formerTrackName keeps the name of a deleted track so
// its orphaned sessions can still say where they came from. scheduleId /
// scheduledAt record which schedule started a session and when it fired; they
// are read by the session row's clock chip and nothing else depends on them.
ensureColumns('session_meta', [
  'projectId TEXT', 'trackId TEXT', 'formerTrackName TEXT',
  'scheduleId TEXT', 'scheduledAt TEXT',
  'labels TEXT', // a JSON list, null for none (public/session-labels.js)
  'startOptions TEXT', // JSON, null for none (public/start-options.js)
  'color TEXT', // of its pin, null for none (public/pin-colors.js)
]);

// Indexes last — after every CREATE TABLE, every ensureColumns and every
// requireShape above — never beside the table they index.
//
// CREATE INDEX resolves its columns immediately, so an index sitting next to
// its table runs against the shape the database already had, not the repaired
// one. idx_schedules_project sat directly above the ensureColumns('schedules',
// …) call that adds projectId, so on the one database shape this migration
// exists to fix — a schedules table present but without projectId — the index
// threw "no such column: projectId" and the repair underneath it never ran.
// The other three index columns are NOT NULL and therefore unaddable by ALTER,
// so their failure is genuine; running after requireShape only means the user
// is told which table and column are wrong instead of getting a bare SQLite
// error from an index.
db.exec('CREATE INDEX IF NOT EXISTS idx_project_folders_path ON project_folders(path)');
db.exec('CREATE INDEX IF NOT EXISTS idx_tracks_project ON tracks(projectId)');
db.exec('CREATE INDEX IF NOT EXISTS idx_schedules_project ON schedules(projectId)');
db.exec('CREATE INDEX IF NOT EXISTS idx_plan_links_project ON plan_links(projectId)');

// --- FTS5 full-text search ---
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
    title, body, tokenize='trigram case_sensitive 0'
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS search_map (
    rowid INTEGER PRIMARY KEY,
    id TEXT NOT NULL,
    type TEXT NOT NULL,
    folder TEXT
  )
`);

db.exec('CREATE INDEX IF NOT EXISTS idx_search_map_type_id ON search_map(type, id)');
takeOverSessionRows(db);

const stmts = {
  get: db.prepare('SELECT * FROM session_meta WHERE sessionId = ?'),
  getAll: db.prepare('SELECT * FROM session_meta'),
  upsertName: db.prepare(`
    INSERT INTO session_meta (sessionId, name) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET name = excluded.name
  `),
  upsertStar: db.prepare(`
    INSERT INTO session_meta (sessionId, starred) VALUES (?, 1)
    ON CONFLICT(sessionId) DO UPDATE SET starred = CASE WHEN starred = 1 THEN 0 ELSE 1 END
  `),
  upsertArchived: db.prepare(`
    INSERT INTO session_meta (sessionId, archived) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET archived = excluded.archived
  `),
  upsertLabels: db.prepare(`
    INSERT INTO session_meta (sessionId, labels) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET labels = excluded.labels
  `),
  upsertColor: db.prepare(`
    INSERT INTO session_meta (sessionId, color) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET color = excluded.color
  `),
  upsertStartOptions: db.prepare(`
    INSERT INTO session_meta (sessionId, startOptions) VALUES (?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET startOptions = excluded.startOptions
  `),
  // Session cache statements
  cacheCount: db.prepare('SELECT COUNT(*) as cnt FROM session_cache'),
  // Frequent sidebar/title refreshes do not need the potentially large search
  // text or the parser's resume state.
  cacheGetAll: db.prepare(`
    SELECT sessionId, folder, projectPath, summary, firstPrompt, created, modified,
           messageCount, slug, aiTitle, fileMtime, scripted, pulls, forkedFrom
    FROM session_cache
  `),
  cacheUpsert: db.prepare(`
    INSERT INTO session_cache (sessionId, folder, projectPath, summary, firstPrompt, created, modified, messageCount, slug, aiTitle, fileMtime, customTitle, textContent, headHash, indexedBytes, firstTimestamp, lastTimestamp, cwd, scripted, pulls, forkedFrom, cloud)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET
      folder = excluded.folder, projectPath = excluded.projectPath,
      summary = excluded.summary, firstPrompt = excluded.firstPrompt,
      created = excluded.created, modified = excluded.modified,
      messageCount = excluded.messageCount, slug = excluded.slug,
      aiTitle = excluded.aiTitle, fileMtime = excluded.fileMtime,
      customTitle = excluded.customTitle, textContent = excluded.textContent,
      headHash = excluded.headHash, indexedBytes = excluded.indexedBytes,
      firstTimestamp = excluded.firstTimestamp, lastTimestamp = excluded.lastTimestamp,
      cwd = excluded.cwd, scripted = excluded.scripted, pulls = excluded.pulls, forkedFrom = excluded.forkedFrom, cloud = excluded.cloud
  `),
  cacheCloudReports: db.prepare('SELECT sessionId, projectPath, modified, summary, aiTitle, customTitle, cloud FROM session_cache WHERE cloud IS NOT NULL'),
  cacheGetByFolder: db.prepare('SELECT sessionId, fileMtime, projectPath FROM session_cache WHERE folder = ?'),
  cacheGetFolder: db.prepare('SELECT folder FROM session_cache WHERE sessionId = ?'),
  cacheGetSession: db.prepare('SELECT * FROM session_cache WHERE sessionId = ?'),
  cachePathsBySlug: db.prepare('SELECT DISTINCT projectPath FROM session_cache WHERE slug = ?'),
  cacheTextsAfter: db.prepare('SELECT rowid, sessionId, textContent FROM session_cache WHERE rowid > ? ORDER BY rowid LIMIT ?'),
  cacheDeleteSession: db.prepare('DELETE FROM session_cache WHERE sessionId = ?'),
  cacheDeleteFolder: db.prepare('DELETE FROM session_cache WHERE folder = ?'),
  // Cache meta statements
  metaGet: db.prepare('SELECT * FROM cache_meta WHERE folder = ?'),
  metaGetAll: db.prepare('SELECT * FROM cache_meta'),
  metaUpsert: db.prepare(`
    INSERT INTO cache_meta (folder, projectPath, indexMtimeMs, emptyPaths)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(folder) DO UPDATE SET
      projectPath = excluded.projectPath, indexMtimeMs = excluded.indexMtimeMs,
      emptyPaths = excluded.emptyPaths
  `),
  metaDelete: db.prepare('DELETE FROM cache_meta WHERE folder = ?'),
  // FTS search statements
  searchDeleteBySession: db.prepare(`DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_map WHERE type = '${SESSION_ROWS}' AND id = ?)`),
  searchMapDeleteBySession: db.prepare(`DELETE FROM search_map WHERE type = '${SESSION_ROWS}' AND id = ?`),
  searchDeleteByFolder: db.prepare(`DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_map WHERE type = '${SESSION_ROWS}' AND folder = ?)`),
  searchMapDeleteByFolder: db.prepare(`DELETE FROM search_map WHERE type = '${SESSION_ROWS}' AND folder = ?`),
  searchMapByType: db.prepare('SELECT rowid, id FROM search_map WHERE type = ?'),
  searchInsertFts: db.prepare('INSERT OR REPLACE INTO search_fts(rowid, title, body) VALUES (?, ?, ?)'),
  searchInsertMap: db.prepare('INSERT OR REPLACE INTO search_map(id, type, folder) VALUES (?, ?, ?)'),
  searchMapLookup: db.prepare('SELECT rowid, folder FROM search_map WHERE id = ? AND type = ?'),
  searchContent: db.prepare('SELECT title, body FROM search_fts WHERE rowid = ?'),
  searchTitles: db.prepare('SELECT search_map.id, search_fts.title FROM search_map CROSS JOIN search_fts ON search_fts.rowid = search_map.rowid WHERE search_map.type = ?'),
  searchTexts: db.prepare('SELECT search_map.id, search_fts.title, search_fts.body FROM search_map CROSS JOIN search_fts ON search_fts.rowid = search_map.rowid WHERE search_map.type = ?'),
  searchUpdateTitle: db.prepare('UPDATE search_fts SET title = ? WHERE rowid = (SELECT rowid FROM search_map WHERE id = ? AND type = ?)'),
  searchDeleteByRowid: db.prepare('DELETE FROM search_fts WHERE rowid = ?'),
  searchMapDeleteByRowid: db.prepare('DELETE FROM search_map WHERE rowid = ?'),
  // Settings statements
  settingsGet: db.prepare('SELECT value FROM settings WHERE key = ?'),
  settingsUpsert: db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `),
  settingsDelete: db.prepare('DELETE FROM settings WHERE key = ?'),
  // Project statements
  projectList: db.prepare('SELECT * FROM projects ORDER BY created'),
  projectGet: db.prepare('SELECT * FROM projects WHERE id = ?'),
  projectGetBySlug: db.prepare('SELECT * FROM projects WHERE slug = ?'),
  projectInsert: db.prepare(`
    INSERT INTO projects (id, name, slug, root, status, sharedBranch, branchName, created, modified)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  projectDelete: db.prepare('DELETE FROM projects WHERE id = ?'),
  projectFoldersList: db.prepare('SELECT * FROM project_folders WHERE projectId = ? ORDER BY sortOrder, path'),
  worktreeSource: db.prepare("SELECT sourcePath FROM project_folders WHERE path = ? AND mode = 'worktree' ORDER BY projectId, sortOrder LIMIT 1").pluck(),
  projectFoldersListAll: db.prepare('SELECT * FROM project_folders ORDER BY projectId, sortOrder, path'),
  projectFolderUpsert: db.prepare(`
    INSERT INTO project_folders (projectId, path, mode, sourcePath, branch, sortOrder, ownTop)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(projectId, path) DO UPDATE SET
      mode = excluded.mode, sourcePath = excluded.sourcePath,
      branch = excluded.branch, sortOrder = excluded.sortOrder
  `),
  projectFolderOwnTop: db.prepare('UPDATE project_folders SET ownTop = 1 WHERE path = ? AND ownTop = 0'),
  projectFolderNew: db.prepare('SELECT 1 FROM project_folders WHERE path = ? AND ownTop = 0'),
  projectFolderDelete: db.prepare('DELETE FROM project_folders WHERE projectId = ? AND path = ?'),
  projectFoldersDeleteByProject: db.prepare('DELETE FROM project_folders WHERE projectId = ?'),
  // Track statements
  tracksList: db.prepare('SELECT * FROM tracks WHERE projectId = ? ORDER BY sortOrder, created'),
  tracksListAll: db.prepare('SELECT * FROM tracks ORDER BY projectId, sortOrder, created'),
  trackGet: db.prepare('SELECT * FROM tracks WHERE id = ?'),
  trackInsert: db.prepare(`
    INSERT INTO tracks (id, projectId, name, cwd, cli, status, sortOrder, created)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `),
  trackDelete: db.prepare('DELETE FROM tracks WHERE id = ?'),
  tracksDeleteByProject: db.prepare('DELETE FROM tracks WHERE projectId = ?'),
  trackSessionIds: db.prepare('SELECT sessionId FROM session_meta WHERE trackId = ?'),
  trackOrphanSessions: db.prepare(`
    UPDATE session_meta SET formerTrackName = ?, trackId = NULL,
      archived = CASE WHEN ? THEN 1 ELSE archived END
    WHERE trackId = ?
  `),
  // Schedule statements
  schedulesListAll: db.prepare('SELECT * FROM schedules ORDER BY created'),
  schedulesListByProject: db.prepare('SELECT * FROM schedules WHERE projectId = ? ORDER BY created'),
  scheduleGet: db.prepare('SELECT * FROM schedules WHERE id = ?'),
  scheduleInsert: db.prepare(`
    INSERT INTO schedules (id, name, projectId, trackId, cwd, prompt, every, atHour, atMinute, weekday, cron, cli, enabled, catchUp, sourceFile, lastRunAt, lastSessionId, created, sessionConfig)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `),
  scheduleDelete: db.prepare('DELETE FROM schedules WHERE id = ?'),
  savedPromptsList: db.prepare('SELECT * FROM saved_prompts ORDER BY sortOrder, created, id'),
  savedPromptPut: db.prepare(`
    INSERT INTO saved_prompts (id, projectPath, name, text, sortOrder, created, modified) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET projectPath = excluded.projectPath, name = excluded.name, text = excluded.text,
      sortOrder = excluded.sortOrder, modified = excluded.modified
  `),
  savedPromptDelete: db.prepare('DELETE FROM saved_prompts WHERE id = ?'),
  scheduleRecordRun: db.prepare('UPDATE schedules SET lastRunAt = ?, lastSessionId = ? WHERE id = ?'),
  scheduleImportList: db.prepare('SELECT sourceFile FROM legacy_schedule_imports'),
  scheduleImportRecord: db.prepare('INSERT OR IGNORE INTO legacy_schedule_imports (sourceFile, importedAt) VALUES (?, ?)'),
  schedulesDeleteByProject: db.prepare('DELETE FROM schedules WHERE projectId = ?'),
  schedulesClearTrack: db.prepare('UPDATE schedules SET trackId = NULL WHERE trackId = ?'),
  scheduleRekeySession: db.prepare('UPDATE schedules SET lastSessionId = ? WHERE lastSessionId = ?'),
  scheduleLinkSet: db.prepare(`
    INSERT INTO session_meta (sessionId, scheduleId, scheduledAt) VALUES (?, ?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET scheduleId = excluded.scheduleId, scheduledAt = excluded.scheduledAt
  `),
  scheduleLinkRekey: db.prepare('UPDATE session_meta SET scheduleId = ?, scheduledAt = ? WHERE sessionId = ?'),
  scheduleLinkClear: db.prepare('UPDATE session_meta SET scheduleId = NULL, scheduledAt = NULL WHERE scheduleId = ?'),
  // Session ↔ project assignment lives on session_meta so it survives cache
  // rebuilds. name/starred/archived are left untouched by these statements.
  assignmentSet: db.prepare(`
    INSERT INTO session_meta (sessionId, projectId, trackId) VALUES (?, ?, ?)
    ON CONFLICT(sessionId) DO UPDATE SET projectId = excluded.projectId, trackId = excluded.trackId
  `),
  assignmentClearProject: db.prepare('UPDATE session_meta SET projectId = NULL, trackId = NULL WHERE projectId = ?'),
  assignmentClearTrack: db.prepare('UPDATE session_meta SET trackId = NULL WHERE trackId = ?'),
  // Plan links
  planLinkInsert: db.prepare('INSERT INTO plan_links (projectId, file, itemText, sessionId, kind, at) VALUES (?, ?, ?, ?, ?, ?)'),
  planLinksByProject: db.prepare('SELECT * FROM plan_links WHERE projectId = ? ORDER BY at'),
  planLinksDeleteByProject: db.prepare('DELETE FROM plan_links WHERE projectId = ?'),
  planLinksRekey: db.prepare('UPDATE plan_links SET sessionId = ? WHERE sessionId = ?'),
};

/**
 * A transaction that takes the right to write at its start, and so waits for it
 * when another program has it. One that reads first and writes then does not
 * wait: SQLite refuses it at once, and a setting was lost to a lock of a moment.
 */
const writing = (fn) => db.transaction(fn).immediate;

/**
 * Waits for the disk, which other writes do not (synchronous = NORMAL). For what
 * would start a session again, or one that was turned off, if a power cut took it.
 */
const onDisk = (fn) => (...args) => {
  db.pragma('synchronous = FULL');
  try { return fn(...args); } finally { db.pragma('synchronous = NORMAL'); }
};

/**
 * What is deleted is overwritten too: SQLite only marks the place as free, and the text stays in the
 * file, for years perhaps. For notes: who takes a folder out does not expect its text to be kept.
 */
const wiping = (fn) => (...args) => {
  db.pragma('secure_delete = ON');
  try { return fn(...args); } finally { db.pragma('secure_delete = OFF'); }
};

function getMeta(sessionId) {
  return stmts.get.get(sessionId) || null;
}

function getAllMeta() {
  const rows = stmts.getAll.all();
  const map = new Map();
  for (const row of rows) map.set(row.sessionId, row);
  return map;
}

function setName(sessionId, name) {
  stmts.upsertName.run(sessionId, name);
}

function toggleStar(sessionId) {
  stmts.upsertStar.run(sessionId);
  const row = stmts.get.get(sessionId);
  return row.starred;
}

function setArchived(sessionId, archived) {
  stmts.upsertArchived.run(sessionId, archived ? 1 : 0);
}

function setLabels(sessionId, labels) {
  stmts.upsertLabels.run(sessionId, labels.length ? JSON.stringify(labels) : null);
}

/** The session goes on under another id, or was forked. Labels the new one has already stay. */
function copyLabels(fromId, toId) {
  const labels = stmts.get.get(fromId)?.labels;
  if (!labels || stmts.get.get(toId)?.labels) return false;
  stmts.upsertLabels.run(toId, labels);
  return true;
}

function setColor(sessionId, color) {
  stmts.upsertColor.run(sessionId, color);
}

function setStartOptions(sessionId, text) {
  stmts.upsertStartOptions.run(sessionId, text);
}

/** The session goes on under another id. */
function copyStartOptions(fromId, toId) {
  const text = stmts.get.get(fromId)?.startOptions;
  if (text) stmts.upsertStartOptions.run(toId, text);
}

// --- Session cache functions ---

function isCachePopulated() {
  return stmts.cacheCount.get().cnt > 0;
}

/** The sessions whose transcript reports a cloud session (cloud-sessions.js). */
function listCloudReports() {
  return stmts.cacheCloudReports.all();
}

function getAllCached() {
  return stmts.cacheGetAll.all();
}

const upsertCachedSessionsBatch = writing((sessions) => {
  for (const s of sessions) {
    stmts.cacheUpsert.run(
      s.sessionId, s.folder, s.projectPath, s.summary,
      s.firstPrompt, s.created, s.modified, s.messageCount || 0,
      s.slug || null, s.aiTitle || null, s.fileMtime || null,
      s.customTitle || null, s.textContent || null, s.headHash || null,
      s.indexedBytes || 0, s.firstTimestamp || null, s.lastTimestamp || null, s.cwd || null, s.scripted ?? null, s.pulls || null, s.forkedFrom || null, s.cloud || null
    );
  }
});

function upsertCachedSessions(sessions) {
  upsertCachedSessionsBatch(sessions);
}

function getCachedByFolder(folder) {
  return stmts.cacheGetByFolder.all(folder);
}

function getCachedFolder(sessionId) {
  const row = stmts.cacheGetFolder.get(sessionId);
  return row ? row.folder : null;
}

function getCachedSession(sessionId) {
  return stmts.cacheGetSession.get(sessionId) || null;
}

/** The next sessions after that rowid, with the start of their text (session-starts.js). */
function getTextsAfter(rowid, count) {
  return stmts.cacheTextsAfter.all(rowid, count);
}

function getProjectPathsBySlug(slug) {
  return stmts.cachePathsBySlug.all(slug).map(row => row.projectPath).filter(Boolean);
}

function deleteCachedSession(sessionId) {
  stmts.cacheDeleteSession.run(sessionId);
}

// Its search entries go too: one that is left is still found, and takes one of
// the places in the limited list of hits.
// All or nothing: without the first two nobody would look for what is left of the third.
const deleteCachedFolder = writing((folder) => {
  stmts.cacheDeleteFolder.run(folder);
  stmts.metaDelete.run(folder);
  deleteSearchFolder(folder);
});

const folderMetaOf = (row) => ({ ...row, emptyPaths: row.emptyPaths ? JSON.parse(row.emptyPaths) : [] });

function getFolderMeta(folder) {
  const row = stmts.metaGet.get(folder);
  return row ? folderMetaOf(row) : null;
}

function getAllFolderMeta() {
  return new Map(stmts.metaGetAll.all().map((row) => [row.folder, folderMetaOf(row)]));
}

/** emptyPaths: projects in this folder that have no session yet. */
function setFolderMeta(folder, projectPath, indexMtimeMs, emptyPaths = []) {
  stmts.metaUpsert.run(folder, projectPath, indexMtimeMs, emptyPaths.length ? JSON.stringify(emptyPaths) : null);
}

// --- FTS search functions ---

/** Whether the row already holds this entry. An FTS5 trigram rewrite costs tens of milliseconds, this read next to nothing. */
function searchContentMatches(existing, e) {
  if (existing.folder !== (e.folder || null)) return false;
  const row = stmts.searchContent.get(existing.rowid);
  // toWellFormed: half a surrogate pair (text cut at a length cap) is stored as U+FFFD.
  return !!row && row.title === (e.title || '').toWellFormed() && row.body === (e.body || '').toWellFormed();
}

const upsertSearchEntriesBatch = writing((entries) => {
  for (const e of entries) {
    // Delete any existing FTS row for this (id, type) pair before inserting.
    // search_map uses INSERT OR REPLACE which deletes the old row and creates
    // a new one with a new rowid, but the orphaned FTS5 row keyed to the old
    // rowid would never be cleaned up — causing duplicate search results and
    // unbounded FTS table growth.
    const type = rowType(e.type);
    const existing = stmts.searchMapLookup.get(e.id, type);
    if (existing) {
      if (searchContentMatches(existing, e)) continue;
      stmts.searchDeleteByRowid.run(existing.rowid);
      stmts.searchMapDeleteByRowid.run(existing.rowid);
    }
    const result = stmts.searchInsertMap.run(e.id, type, e.folder || null);
    stmts.searchInsertFts.run(result.lastInsertRowid, e.title || '', e.body || '');
  }
});

function deleteSearchSession(sessionId) {
  stmts.searchDeleteBySession.run(sessionId);
  stmts.searchMapDeleteBySession.run(sessionId);
}

function deleteSearchFolder(folder) {
  stmts.searchDeleteByFolder.run(folder);
  stmts.searchMapDeleteByFolder.run(folder);
}

/** Drops the search rows of one type whose id is not in `ids`. */
const keepSearchEntries = writing((type, ids) => {
  const keep = new Set(ids);
  for (const { rowid, id } of stmts.searchMapByType.all(rowType(type))) {
    if (keep.has(id)) continue;
    stmts.searchDeleteByRowid.run(rowid);
    stmts.searchMapDeleteByRowid.run(rowid);
  }
});

/** The ids of the search rows of one type, and dropping some of them: for lists too long to compare in one go (knowledge-index.js). */
const searchEntryIds = (type) => stmts.searchMapByType.all(rowType(type)).map((row) => row.id);
const deleteSearchEntries = wiping(writing((type, ids) => {
  for (const id of ids) {
    const row = stmts.searchMapLookup.get(id, rowType(type));
    if (!row) continue;
    stmts.searchDeleteByRowid.run(row.rowid);
    stmts.searchMapDeleteByRowid.run(row.rowid);
  }
}));

/** Makes the search rows of one type exactly `entries`, writing only what differs. Of two entries with one id the last counts. */
const syncSearchType = writing((type, entries) => {
  const byId = new Map(entries.map((e) => [e.id, e]));
  keepSearchEntries(type, byId.keys());
  upsertSearchEntriesBatch([...byId.values()]);
});

const upsertNotesBatch = wiping(upsertSearchEntriesBatch); // a changed note leaves its old text

function upsertSearchEntries(entries) {
  if (entries.some((e) => e.type === 'kb' || e.type === 'handoff')) upsertNotesBatch(entries);
  else upsertSearchEntriesBatch(entries);
}

function updateSearchTitle(id, type, title) {
  try {
    stmts.searchUpdateTitle.run(title, id, rowType(type));
  } catch {}
}

/**
 * The entries of a type that hold every one of the words (wordsOf in search-text.js), each word in
 * the title or the body: their ids. A word may be part of a longer one. Plans and files come with
 * the best match first. Sessions come in no order: their lists sort by time, and scoring every hit
 * of a common word takes many times as long as finding them.
 */
function searchByType(type, words, { titleOnly = false } = {}) {
  if (!words.length) return [];
  const match = words.filter((w) => !isShort(w)).map(quoted).join(' AND ');
  // The index cannot answer for one or two characters. These are looked for in every text of the
  // type, which is affordable because a session's text is capped (TEXT_CONTENT_CAP in harnesses/claude.js).
  const short = words.filter(isShort);
  const text = titleOnly ? 'search_fts.title' : "search_fts.title || ' ' || search_fts.body";
  const where = [
    'search_map.type = ?',
    ...(match ? ['search_fts MATCH ?'] : []),
    ...short.map(() => `instr(lower(${text}), ?) > 0`),
  ];
  // CROSS JOIN keeps the order of the tables. With a match the full-text index comes first, or SQLite
  // asks it once for every session. Without one search_map does, so that only rows of the wanted type are read.
  return db.prepare(`
    SELECT search_map.id
    FROM ${match ? 'search_fts CROSS JOIN search_map' : 'search_map CROSS JOIN search_fts'} ON search_fts.rowid = search_map.rowid
    WHERE ${where.join(' AND ')}
    ${match && type !== 'session' ? 'ORDER BY rank' : ''}
  `).pluck().all(rowType(type), ...(match ? [titleOnly ? `title : (${match})` : match] : []), ...short);
}

/** The titles of the entries of a type, as they are searched: [{ id, title }]. */
function getSearchTitles(type) {
  return stmts.searchTitles.all(rowType(type));
}

/** The same with the text, of these ids or of all. For plans and memory files: of sessions it would be a lot. */
function getSearchTexts(type, ids = null) {
  const rows = stmts.searchTexts.all(rowType(type));
  if (!ids) return rows;
  const wanted = new Set(ids);
  return rows.filter((row) => wanted.has(row.id));
}

function isSearchIndexPopulated() {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM search_map WHERE type = ?').get(SESSION_ROWS);
  return row.cnt > 0;
}

// --- Settings functions ---

function getSetting(key) {
  const row = stmts.settingsGet.get(key);
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function setSetting(key, value) {
  stmts.settingsUpsert.run(key, JSON.stringify(value));
}

/**
 * Merge a patch into an object-valued setting row, atomically.
 *
 * Every caller used to do getSetting → mutate → setSetting, which replaces the
 * whole JSON blob. With one window that was merely clumsy; with several it is
 * lost-update data loss, because two windows can interleave read/read/write/write
 * on the shared `global` row. Doing it inside one better-sqlite3 transaction
 * makes read-modify-write indivisible.
 *
 * `unset` lists keys to take out of the row, in the same write: a patch can only
 * add or change a key, and a key that is not there is what "use the broader
 * scope" means.
 */
const mergeSettingTxn = writing((key, patch, unset) => {
  const row = stmts.settingsGet.get(key);
  let current = {};
  if (row) {
    try {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed;
    } catch {}
  }
  const merged = { ...current, ...patch };
  for (const name of unset) delete merged[name];
  stmts.settingsUpsert.run(key, JSON.stringify(merged));
  return merged;
});

function mergeSetting(key, patch, unset = []) {
  if (!patch || typeof patch !== 'object') return getSetting(key);
  return mergeSettingTxn(key, patch, unset);
}

function deleteSetting(key) {
  stmts.settingsDelete.run(key);
}

// --- Project functions ---

const PROJECT_PATCH_KEYS = ['name', 'status', 'sharedBranch', 'branchName', 'defaultCwd', 'snoozedUntil', 'snoozedAt', 'modified'];
const TRACK_PATCH_KEYS = ['name', 'cwd', 'cli', 'status', 'sortOrder'];
const SCHEDULE_PATCH_KEYS = ['name', 'trackId', 'cwd', 'prompt', 'every', 'atHour', 'atMinute', 'weekday', 'cron', 'cli', 'enabled', 'catchUp', 'lastRunAt', 'lastSessionId', 'sessionConfig', 'armedAt'];

function listProjects() {
  return stmts.projectList.all();
}

function getProject(id) {
  return stmts.projectGet.get(id) || null;
}

function getProjectBySlug(slug) {
  return stmts.projectGetBySlug.get(slug) || null;
}

function insertProject(row) {
  stmts.projectInsert.run(
    row.id, row.name, row.slug, row.root,
    row.status || 'active', row.sharedBranch === false ? 0 : 1, row.branchName || null,
    row.created, row.modified
  );
}

/**
 * Apply a patch with one UPDATE, restricted to whitelisted columns.
 *
 * `table` and `allowed` are module constants, never caller input, so the only
 * thing interpolated into the SQL is a name from that fixed list; the values
 * are bound. Callers cannot rename `id`, `slug` or `root` by accident.
 */
function updatePatch(table, allowed, id, patch) {
  const sets = [];
  const values = [];
  for (const key of allowed) {
    if (!(key in patch)) continue;
    sets.push(`${key} = ?`);
    let value = patch[key];
    if (key === 'sharedBranch') value = value ? 1 : 0;
    values.push(value === undefined ? null : value);
  }
  if (!sets.length) return 0;
  values.push(id);
  return db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`).run(...values).changes;
}

function updateProject(id, patch) {
  return updatePatch('projects', PROJECT_PATCH_KEYS, id, patch);
}

const deleteProjectTx = writing((id) => {
  stmts.assignmentClearProject.run(id);
  stmts.tracksDeleteByProject.run(id);
  stmts.schedulesDeleteByProject.run(id);
  stmts.projectFoldersDeleteByProject.run(id);
  stmts.planLinksDeleteByProject.run(id);
  stmts.projectDelete.run(id);
});

function deleteProject(id) {
  deleteProjectTx(id);
}

function listProjectFolders(projectId) {
  return stmts.projectFoldersList.all(projectId);
}

function listAllProjectFolders() {
  return stmts.projectFoldersListAll.all();
}

/** The repository a worktree folder of a project was made from, or null: asked for each folder of the list, so not by reading all of them. */
function worktreeSourceOf(folderPath) {
  return stmts.worktreeSource.get(folderPath) || null;
}

function upsertProjectFolder(row) {
  stmts.projectFolderUpsert.run(
    row.projectId, row.path, row.mode || 'in-place',
    row.sourcePath || null, row.branch || null, row.sortOrder || 0, row.ownTop ? 1 : 0
  );
}

/** Git named this folder as the top of a checkout: from then on no repository around it stands in for it. Asked with every look, and written once. */
function noteOwnTop(folderPath) {
  if (stmts.projectFolderNew.get(folderPath)) stmts.projectFolderOwnTop.run(folderPath);
}

function deleteProjectFolder(projectId, folderPath) {
  stmts.projectFolderDelete.run(projectId, folderPath);
}

// --- Plan links ---

function insertPlanLink(row) {
  stmts.planLinkInsert.run(row.projectId, row.file, row.itemText, row.sessionId, row.kind, row.at || new Date().toISOString());
}

function listPlanLinks(projectId) {
  return stmts.planLinksByProject.all(projectId);
}

/** A session that started under a temporary id keeps its links once the real id is known. */
function rekeyPlanLinks(fromId, toId) {
  return stmts.planLinksRekey.run(toId, fromId).changes;
}

// --- Tracks ---

function listTracks(projectId) {
  return stmts.tracksList.all(projectId);
}

function listAllTracks() {
  return stmts.tracksListAll.all();
}

function getTrack(id) {
  return stmts.trackGet.get(id) || null;
}

function insertTrack(row) {
  stmts.trackInsert.run(
    row.id, row.projectId, row.name, row.cwd || null, row.cli || null,
    row.status || 'active', row.sortOrder || 0, row.created
  );
}

function updateTrack(id, patch) {
  return updatePatch('tracks', TRACK_PATCH_KEYS, id, patch);
}

const deleteTrackTx = writing((id, archiveSessions) => {
  const track = stmts.trackGet.get(id);
  if (!track) return [];
  const sessionIds = stmts.trackSessionIds.all(id).map(row => row.sessionId);
  stmts.trackOrphanSessions.run(track.name, archiveSessions ? 1 : 0, id);
  stmts.trackDelete.run(id);
  // Its schedules stay in the project, under General, like its sessions.
  stmts.schedulesClearTrack.run(id);
  return sessionIds;
});

function deleteTrack(id, { archiveSessions = false } = {}) {
  return deleteTrackTx(id, archiveSessions);
}

// --- Schedules ---

function scheduleFromRow(row) {
  return row ? { ...row, sessionConfig: row.sessionConfig ? JSON.parse(row.sessionConfig) : {} } : null;
}

function listSchedules() {
  return stmts.schedulesListAll.all().map(scheduleFromRow);
}

function listSchedulesByProject(projectId) {
  return stmts.schedulesListByProject.all(projectId).map(scheduleFromRow);
}

function getSchedule(id) {
  return scheduleFromRow(stmts.scheduleGet.get(id));
}

function insertSchedule(row) {
  stmts.scheduleInsert.run(
    row.id, row.name, row.projectId || null, row.trackId || null, row.cwd || null,
    row.prompt, row.every,
    row.atHour ?? null, row.atMinute ?? null, row.weekday ?? null, row.cron || null,
    row.cli || null, row.enabled === false ? 0 : 1, row.catchUp ? 1 : 0,
    row.sourceFile || null, row.lastRunAt || null, row.lastSessionId || null, row.created,
    JSON.stringify(row.sessionConfig || {})
  );
}

function getImportedScheduleFiles() {
  return stmts.scheduleImportList.all().map(row => row.sourceFile);
}

// Both writes commit together. A failed schedule insert leaves the file
// eligible for retry; a repeated scan cannot create a second schedule.
const importLegacySchedule = writing((row) => {
  if (!row.sourceFile) throw new Error('An imported schedule needs a source file');
  const recorded = stmts.scheduleImportRecord.run(row.sourceFile, row.created);
  if (!recorded.changes) return false;
  insertSchedule(row);
  return true;
});

const patchSchedule = onDisk((id, clean) => updatePatch('schedules', SCHEDULE_PATCH_KEYS, id, clean));

function updateSchedule(id, patch) {
  const clean = { ...patch };
  if ('sessionConfig' in clean) clean.sessionConfig = JSON.stringify(clean.sessionConfig || {});
  if ('enabled' in clean) clean.enabled = clean.enabled ? 1 : 0;
  if ('catchUp' in clean) clean.catchUp = clean.catchUp ? 1 : 0;
  return patchSchedule(id, clean);
}

const deleteScheduleTx = onDisk(writing((id) => {
  const row = stmts.scheduleGet.get(id);
  if (row?.sourceFile) stmts.scheduleImportRecord.run(row.sourceFile, row.created);
  stmts.scheduleLinkClear.run(id);
  stmts.scheduleDelete.run(id);
}));

function deleteSchedule(id) {
  deleteScheduleTx(id);
}

// --- Saved prompts ---

function listSavedPrompts() {
  return stmts.savedPromptsList.all();
}

/** Writes these rows, new or not, all or none. */
const putSavedPrompts = db.transaction((rows) => {
  for (const r of rows) stmts.savedPromptPut.run(r.id, r.projectPath || null, r.name, r.text, r.sortOrder, r.created, r.modified);
});

function deleteSavedPrompt(id) {
  return stmts.savedPromptDelete.run(id).changes;
}

/** A session started by a schedule: the row remembers it, and the schedule remembers the run. */
const recordScheduleRunTx = onDisk(writing((scheduleId, sessionId, at) => {
  stmts.scheduleLinkSet.run(sessionId, scheduleId, at);
  stmts.scheduleRecordRun.run(at, sessionId, scheduleId);
}));

function recordScheduleRun(scheduleId, sessionId, at) {
  recordScheduleRunTx(scheduleId, sessionId, at);
}

// A session that started under a temporary id keeps its schedule link once the
// real id is known. A session whose id changes while it runs takes that path
// here (rekey in session-transitions.js).
const rekeyScheduleSessionTx = writing((fromId, toId) => {
  const row = stmts.get.get(fromId);
  if (row?.scheduleId) {
    stmts.scheduleLinkSet.run(toId, row.scheduleId, row.scheduledAt);
    stmts.scheduleLinkRekey.run(null, null, fromId);
  }
  stmts.scheduleRekeySession.run(toId, fromId);
  scheduleRuns.rekeyScheduleRuns(fromId, toId);
});

function rekeyScheduleSession(fromId, toId) {
  rekeyScheduleSessionTx(fromId, toId);
}

// --- Session assignment ---

function setSessionAssignment(sessionId, projectId, trackId) {
  stmts.assignmentSet.run(sessionId, projectId || null, trackId || null);
}

// A fork inherits its parent's project and track.
function copySessionAssignment(fromId, toId) {
  const row = stmts.get.get(fromId);
  if (!row || (!row.projectId && !row.trackId)) return false;
  stmts.assignmentSet.run(toId, row.projectId || null, row.trackId || null);
  return true;
}

/** The pin with its color. One the new id has already stays, with its own. */
function copyStar(fromId, toId) {
  const from = stmts.get.get(fromId);
  const to = stmts.get.get(toId);
  if (!from || !from.starred || (to && to.starred)) return false;
  stmts.upsertStar.run(toId);
  if (from.color || to?.color) stmts.upsertColor.run(toId, from.color);
  return true;
}

// A session that runs under a temporary id until its transcript appears: the
// assignment recorded at launch has to follow it to the real id, and the
// placeholder row must not keep claiming the project.
function moveSessionAssignment(fromId, toId) {
  const copied = copySessionAssignment(fromId, toId);
  if (copied) stmts.assignmentSet.run(fromId, null, null);
  return copied;
}

const { moveFolderData } = require('./folder-moved').folderMovedStore(db, { writing });
const settingsCarry = require('./settings-carry-db').settingsCarryStore(db, { writing });
const noteReads = require('./note-reads-db').noteReadsStore(db, { writing });

const writeCount = db.prepare('SELECT total_changes()').pluck();
/** Rows written through this connection so far: the same number means that nothing here was written since. */
function getWriteCount() {
  return writeCount.get();
}

function closeDb() {
  try { db.close(); } catch {}
}

const projectUndo = require('./project-undo-db').projectUndoStore(db, { writing, onDisk });

return {
  getMeta, getAllMeta, setName, toggleStar, setArchived, setLabels, copyLabels, setColor, setStartOptions, copyStartOptions,
  isCachePopulated, getAllCached, listCloudReports, getCachedByFolder, getCachedFolder, getCachedSession, getTextsAfter, getProjectPathsBySlug, upsertCachedSessions,
  deleteCachedSession, deleteCachedFolder,
  getFolderMeta, getAllFolderMeta, setFolderMeta,
  upsertSearchEntries, updateSearchTitle, deleteSearchSession, deleteSearchFolder, syncSearchType, keepSearchEntries,
  searchEntryIds, deleteSearchEntries,
  searchByType, getSearchTitles, getSearchTexts, isSearchIndexPopulated, searchFtsRecreated,
  getSetting, setSetting, mergeSetting, deleteSetting, getWriteCount,
  listProjects, getProject, getProjectBySlug, insertProject, updateProject, deleteProject,
  listProjectFolders, listAllProjectFolders, worktreeSourceOf, upsertProjectFolder, noteOwnTop, deleteProjectFolder,
  listTracks, listAllTracks, getTrack, insertTrack, updateTrack, deleteTrack,
  listSchedules, listSchedulesByProject, getSchedule, insertSchedule, updateSchedule, deleteSchedule,
  getImportedScheduleFiles, importLegacySchedule,
  recordScheduleRun, rekeyScheduleSession, ...scheduleRuns, ...bookmarks, ...keepTable, ...projectUndo,
  setSessionAssignment, copySessionAssignment, copyStar, moveSessionAssignment,
  insertPlanLink, listPlanLinks, rekeyPlanLinks,
  listSavedPrompts, putSavedPrompts, deleteSavedPrompt, moveFolderData,
  ...sessionLinks, ...settingsCarry, ...noteReads,
  closeDb,
};
}

/** A second instance of the app loads this file too, before it finds out and quits. */
function isFirstInstance() {
  const { app } = require('electron');
  return !app || app.requestSingleInstanceLock();
}

let opened;
try {
  opened = dbBackup.openWithRecovery({
    Database, dbPath: DB_PATH, dir: BACKUP_DIR, repairMark: REPAIR_MARK,
    open: openStore, connection: () => db, mayRecover: isFirstInstance,
  });
} catch (err) {
  if (err.syscall !== 'rename') {
    // main.js may load this file again (db-trouble.js). A damaged file is left as it is: closing writes to it.
    if (!dbBackup.isDamage(err)) { try { db?.close(); } catch {} }
    throw err;
  }
  // Moving the damaged file failed: something else has it open.
  fatalSchema(`The database at ${DB_PATH} is damaged and could not be moved aside (${err.code}). ` +
    'Close every other copy of Switchboard and start it again.');
}
const { store, recovery } = opened;

let damage = null;
let damageListener = null;
function noteDamage(err) {
  if (damage) return;
  damage = err;
  try { fs.writeFileSync(REPAIR_MARK, String(err.message)); } catch {}
  if (damageListener) damageListener(err);
}

// Most callers can do nothing about a full disk or a database in use, and some
// swallow the error. So a change that got lost is told in one place. The index
// is read out of the transcripts again, so nobody has to know about that.
const INDEX_CALLS = new Set(['isCachePopulated', 'getAllCached', 'getCachedByFolder', 'getCachedFolder', 'getCachedSession', 'getTextsAfter', 'getProjectPathsBySlug',
  'upsertCachedSessions', 'deleteCachedSession', 'deleteCachedFolder', 'getFolderMeta', 'getAllFolderMeta', 'setFolderMeta',
  'upsertSearchEntries', 'updateSearchTitle', 'deleteSearchSession', 'deleteSearchFolder', 'syncSearchType', 'keepSearchEntries',
  'searchByType', 'getSearchTitles', 'getSearchTexts', 'isSearchIndexPopulated', 'listNoteReads', 'putNoteRead', 'keepNoteReads']);
let faultListener = null;
const BUSY_AGAIN_WAIT_MS = 50;
/** While another program holds the database: the write count at the first refusal. Else null. */
let heldSince = null;

function noteFault(name, err) {
  if (dbBackup.isDamage(err)) { noteDamage(err); return; }
  const meaning = meaningOf(err);
  if (!meaning) return;
  if (meaning === 'busy' && heldSince === null) {
    // Every wait stops the whole app. One long wait is enough to know: until a
    // write goes through again, the next ones only ask.
    heldSince = store.getWriteCount();
    db.pragma(`busy_timeout = ${BUSY_AGAIN_WAIT_MS}`);
  }
  if (faultListener && !INDEX_CALLS.has(name)) faultListener(meaning, err);
}

function noteAnswer() {
  if (heldSince === null || !db.open || store.getWriteCount() === heldSince) return;
  heldSince = null;
  db.pragma(`busy_timeout = ${BUSY_WAIT_MS}`);
}

module.exports = {};
for (const [name, value] of Object.entries(store)) {
  module.exports[name] = typeof value !== 'function' ? value : (...args) => {
    let answer;
    try {
      answer = value(...args);
    } catch (err) {
      try { noteFault(name, err); } catch {}
      throw err;
    }
    noteAnswer();
    return answer;
  };
}
Object.assign(module.exports, {
  recovery,
  /** listener(meaning, err) hears of every call about the user's own data that failed: see meaningOf in db-trouble.js. */
  onFault(listener) { faultListener = listener; },
  /** The first time a query finds the file damaged, now or already. */
  onDamage(listener) {
    damageListener = listener;
    if (damage) listener(damage);
  },
  /** At the quit, when nothing writes any more: a promise of what was done, or null when nothing is due (db-pack.js). */
  packIfDue(nowMs = Date.now()) {
    if (!packIsDue(db, nowMs)) return null;
    db.pragma('busy_timeout = 200'); // the thread has the file: a late write must not hold up the quit
    return packInThread(DB_PATH, nowMs);
  },
  backupIfDue() {
    if (!db.open) return null;
    try {
      return dbBackup.backupIfDue(db, BACKUP_DIR);
    } catch (err) {
      if (dbBackup.isDamage(err)) noteDamage(err);
      throw err;
    }
  },
});
