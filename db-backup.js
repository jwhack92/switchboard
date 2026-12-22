'use strict';
// db-backup.js: small backups of what only switchboard.db holds, and what to do
// when that file is damaged.
//
// Most of switchboard.db is a cache of the transcripts and rebuilds itself. The
// tables below do not: names, stars, settings, projects and schedules exist
// nowhere else. They are small, so once a day they are written whole to one JSON
// file in <data folder>/backups.
//
// A damaged database is moved aside, never deleted and never written to again.
// A new one is made in its place and filled, table by table, from the damaged
// file where the table still reads clean, else from the newest backup.
//
// Nothing here needs Electron or loads better-sqlite3: db.js hands over the
// connection, so the tests can use files of their own.

const fs = require('fs');
const path = require('path');
const { meaningOf } = require('./db-trouble');
const { renameHeld } = require('./write-whole');

const TABLES = [
  'session_meta', 'settings', 'projects', 'project_folders', 'tracks', 'schedules', 'plan_links', 'legacy_schedule_imports',
  'saved_prompts', // made by a newer version; here only kept safe
  'session_links', // most can be found again, but not what the user or the app chose (session-links.js)
  'bookmarks', 'kept_sessions', // without its row nobody knows of a copy (session-keep.js)
];
const LABELS = {
  session_meta: 'session names and stars', settings: 'settings', projects: 'projects', project_folders: 'projects',
  tracks: 'projects', plan_links: 'projects', schedules: 'schedules', legacy_schedule_imports: 'schedules',
  saved_prompts: 'saved prompts', session_links: 'links between sessions', bookmarks: 'bookmarks', kept_sessions: 'list of kept copies',
};
const FORMAT = 1;
const KEEP_NEWEST = 7;
const KEEP_MONTHS = 3;             // and the last backup of this many earlier months
// First line of the repair mark while a new database is being filled; the second
// is where the damaged file went.
const FILLING = 'filling';
const NAME = /^switchboard-(\d{4}-\d{2})-\d{2}-\d{6}-[a-z-]+\.json$/;
const FIRST_CHECK_MS = 20000;      // after the windows and their sessions have started
const CHECK_EVERY_MS = 3600000;

/** True for SQLite's own word that the file is damaged, or is no database at all. A busy or full disk is neither. */
function isDamage(err) {
  return !!err && typeof err.code === 'string' && /^SQLITE_(CORRUPT|NOTADB)/.test(err.code);
}

function damageError(message) {
  return Object.assign(new Error(message), { code: 'SQLITE_CORRUPT' });
}

/** 2026-12-21-143005, in local time. */
function stamp(at) {
  const two = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
}

// --- Reading and writing the tables ---

/**
 * The backed-up tables of an open database: { tables: { name: rows }, failed: [name] }.
 * A table the database does not have is in neither. SQLite checks each table's own
 * pages first; the check covers these small tables only, not the whole file.
 */
function readTables(db) {
  const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  const tables = {};
  const failed = [];
  for (const name of TABLES) {
    if (!present.has(name)) continue;
    try {
      if (db.pragma(`quick_check(${name})`, { simple: true }) !== 'ok') throw damageError(name);
      tables[name] = db.prepare(`SELECT * FROM ${name}`).all();
    } catch (err) {
      if (!isDamage(err)) throw err;
      failed.push(name);
    }
  }
  return { tables, failed };
}

/** Written beside its final name and renamed, so a file with a backup's name is always whole. */
function writeBackupFile(dir, tables, reason, at) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `switchboard-${stamp(at)}-${reason}.json`);
  const part = file + '.part';
  try {
    const fd = fs.openSync(part, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify({ format: FORMAT, createdAt: at.toISOString(), reason, tables }));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    renameHeld(part, file); // a scanner looks at a new file at once
  } catch (err) {
    try { fs.unlinkSync(part); } catch {}
    throw err;
  }
  return file;
}

/**
 * The backups' file names, newest first. One from more than a day ahead was made
 * while the clock was wrong. It comes last, or it would pass for the newest one
 * until that day. Other files in the folder are not ours and are never touched.
 */
function listBackups(dir, at = new Date()) {
  const ahead = `switchboard-${stamp(new Date(at.getTime() + 86400000))}`;
  try {
    const names = fs.readdirSync(dir).filter((f) => NAME.test(f)).sort().reverse();
    return [...names.filter((name) => name < ahead), ...names.filter((name) => name >= ahead)];
  } catch {
    return [];
  }
}

/** The newest KEEP_NEWEST, and the last one of each of KEEP_MONTHS earlier months. */
function backupsToKeep(names) {
  const month = (name) => NAME.exec(name)[1];
  const keep = names.slice(0, KEEP_NEWEST);
  const months = new Set(keep.map(month));
  for (const name of names.slice(KEEP_NEWEST)) {
    if (keep.length === KEEP_NEWEST + KEEP_MONTHS) break;
    if (months.has(month(name))) continue;
    months.add(month(name));
    keep.push(name);
  }
  return keep;
}

function prune(dir, at) {
  const names = listBackups(dir, at);
  const keep = new Set(backupsToKeep(names));
  for (const name of names) {
    if (!keep.has(name)) { try { fs.unlinkSync(path.join(dir, name)); } catch {} }
  }
}

/**
 * Back the tables up. Returns the file, or null when there is nothing in them.
 * Throws when one is damaged: a backup without it would in time push out the
 * ones that still have it.
 */
function writeBackup(db, dir, reason, at = new Date()) {
  const { tables, failed } = readTables(db);
  if (failed.length) throw damageError('the database is damaged in ' + failed.join(', '));
  if (!Object.values(tables).some((rows) => rows.length)) return null;
  const file = writeBackupFile(dir, tables, reason, at);
  prune(dir, at);
  return file;
}

/** The day's backup when there is none yet, else null. */
function backupIfDue(db, dir, at = new Date()) {
  const today = `switchboard-${stamp(at).slice(0, 10)}-`;
  if (listBackups(dir).some((name) => name.startsWith(today) && name.endsWith('-daily.json'))) return null;
  return writeBackup(db, dir, 'daily', at);
}

/** Before a schema migration. A failure other than damage does not hold the start back. */
function backupBeforeMigration(db, dir) {
  try { writeBackup(db, dir, 'before-migration'); } catch (err) { if (isDamage(err)) throw err; }
}

/** The newest backup that reads: { name, createdAt, tables }, or null. */
function newestBackup(dir, at) {
  for (const name of listBackups(dir, at)) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (data.format === FORMAT && data.tables && typeof data.tables === 'object') return { name, createdAt: data.createdAt, tables: data.tables };
    } catch {}
  }
  return null;
}

/** Fill the tables of a new database. Returns the names of the tables that would not take their rows. */
function restoreTables(db, tables) {
  const failed = [];
  for (const name of TABLES) {
    let rows = tables[name];
    if (!Array.isArray(rows)) continue;
    // The new database's schema is the current one, whatever version the rows come from.
    if (name === 'settings') rows = rows.filter((row) => row.key !== 'db_version');
    const known = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
    try {
      db.transaction(() => {
        for (const row of rows) {
          const cols = known.filter((c) => row[c] !== undefined);
          db.prepare(`INSERT OR REPLACE INTO ${name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(cols.map((c) => row[c]));
        }
      })();
    } catch (err) {
      if (meaningOf(err)) throw err; // a full disk says nothing about the rows
      failed.push(name);
    }
  }
  return failed;
}

// --- Recovery ---

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return -1; } };

/** Move the database and its two companions to <name>.damaged-<stamp>. Returns the new path, or null when there was no file. */
function setAside(dbPath, at) {
  const files = ['', '-wal', '-shm'].filter((end) => sizeOf(dbPath + end) >= 0);
  if (!files.length) return null;
  const base = `${dbPath}.damaged-${stamp(at)}`;
  let target = base;
  for (let n = 2; ['', '-wal', '-shm'].some((end) => fs.existsSync(target + end)); n++) target = `${base}-${n}`;
  for (const end of files) fs.renameSync(dbPath + end, target + end);
  return target;
}

/** The new database could not be made, on a full disk for one: the damaged file goes back to its place, and the next start tries again. */
function putBack(dbPath, moved, repairMark, mark) {
  for (const end of ['', '-wal', '-shm']) {
    fs.rmSync(dbPath + end, { force: true });
    if (moved && sizeOf(moved + end) >= 0) fs.renameSync(moved + end, dbPath + end);
  }
  if (mark === null) fs.rmSync(repairMark, { force: true }); else fs.writeFileSync(repairMark, mark);
}

/**
 * Read what still reads from the damaged file, and close it.
 *
 * SQLite writes the -wal file into the database when the last connection closes.
 * A read-only connection never does that, so it is opened first and closed last:
 * the damaged file stays exactly as it was found.
 */
function readDamaged(Database, dbPath, closeOpen) {
  let reader = null;
  let busy = null;
  let found = { tables: {}, failed: TABLES.slice() };
  try {
    if (sizeOf(dbPath) > 0) {
      reader = new Database(dbPath, { readonly: true, fileMustExist: true });
      found = readTables(reader);
    }
  } catch (err) {
    // In use is not damaged: what cannot be read now is still there in a moment.
    if (meaningOf(err) === 'busy') busy = err;
  }
  closeOpen();
  try { if (reader) reader.close(); } catch {}
  if (busy) throw busy;
  return found;
}

/** { aside } when the mark was left by a recovery that did not get to its end, else null. */
function cutOffRecovery(repairMark) {
  try {
    const [first, aside] = fs.readFileSync(repairMark, 'utf8').split('\n');
    return first === FILLING ? { aside } : null;
  } catch {
    return null;
  }
}

/** Why the database should not simply be opened, or null. */
function troubleBeforeOpen(dbPath, dir, repairMark) {
  if (fs.existsSync(repairMark)) return 'damaged';
  if (sizeOf(dbPath) > 0) return null;
  // SQLite takes an empty file for a new database, and drops the -wal beside it.
  if (sizeOf(dbPath) === 0 && sizeOf(dbPath + '-wal') > 0) return 'missing';
  return listBackups(dir).length ? 'missing' : null;
}

/**
 * Open the database; when that shows damage, recover and open the new one.
 *
 *   open()        opens the file, makes the schema and prepares the statements
 *   connection()  the connection open() has made so far, if any
 *   mayRecover()  false in a second instance of the app, which is about to quit
 *                 and must not move the file away under the first one
 *
 * Returns { store, recovery }: what open() returned, and null or
 * { reason, aside, fromFile, fromBackup, backupAt, lost }, the last four about
 * the tables.
 */
function openWithRecovery({ Database, dbPath, dir, repairMark, open, connection, mayRecover = () => true, now = () => new Date() }) {
  const trouble = troubleBeforeOpen(dbPath, dir, repairMark);
  let reason = trouble;
  if (!trouble) {
    try {
      return { store: open(), recovery: null };
    } catch (err) {
      if (!isDamage(err) || !mayRecover()) throw err;
      reason = 'damaged';
    }
  } else if (!mayRecover()) {
    return { store: open(), recovery: null };
  }

  const at = now();
  const backup = newestBackup(dir, at);
  // The recovery before this one was cut off: what is here is its new database,
  // half filled, whose empty tables read clean. Everything it had to put in is
  // in the backup.
  const cutOff = backup ? cutOffRecovery(repairMark) : null;
  const found = cutOff ? { tables: {}, failed: TABLES.slice() }
    : readDamaged(Database, dbPath, () => { try { connection()?.close(); } catch {} });
  const tables = {};
  const fromFile = [];
  const fromBackup = [];
  let lost = [];
  for (const name of TABLES) {
    if (found.tables[name]) { tables[name] = found.tables[name]; fromFile.push(name); }
    else if (Array.isArray(backup?.tables[name])) { tables[name] = backup.tables[name]; fromBackup.push(name); }
    else if (found.failed.includes(name)) lost.push(name);
  }
  // On disk before anything moves: should the app die half way, the next start
  // finds no database, and this as the newest backup.
  if (fromFile.length) { try { writeBackupFile(dir, tables, 'recovered', at); } catch {} }

  // Runs since that backup are not in it. A schedule that catches up would do
  // one of them again, as a billed session.
  if (fromBackup.includes('schedules')) {
    tables.schedules = tables.schedules.map((row) => (row.catchUp ? { ...row, lastRunAt: at.toISOString() } : row));
  }

  // Which sessions were open at the time of that backup (session-restore.js).
  // Offered again, or with 'auto' started, they would be ones closed since.
  if (fromBackup.includes('settings')) tables.settings = tables.settings.filter((row) => row.key !== 'sessionRestore');

  let mark = null;
  try { mark = fs.readFileSync(repairMark, 'utf8'); } catch {}
  const moved = setAside(dbPath, at);
  const aside = cutOff?.aside || moved;
  try { fs.writeFileSync(repairMark, `${FILLING}\n${aside || ''}`); } catch { try { fs.unlinkSync(repairMark); } catch {} }
  let store;
  let refused;
  try {
    store = open();
    refused = restoreTables(connection(), tables);
  } catch (err) {
    try { connection()?.close(); } catch {}
    putBack(dbPath, moved, repairMark, mark);
    throw err;
  }
  try { fs.unlinkSync(repairMark); } catch {}
  // Not one this version has no table for, and of which nothing is known.
  lost = lost.filter((name) => connection().prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name)).concat(refused);
  const kept = (names) => names.filter((name) => !refused.includes(name));
  return {
    store,
    recovery: { reason, aside, fromFile: kept(fromFile), fromBackup: kept(fromBackup), backupAt: backup ? backup.createdAt : null, lost },
  };
}

const list = (names) => {
  const labels = [...new Set(names.map((name) => LABELS[name]))];
  return labels.length > 1 ? labels.slice(0, -1).join(', ') + ' and ' + labels[labels.length - 1] : labels[0];
};

/** What the user is told. The first line is the notice; the file's place is in its details. */
function recoveryText({ reason, aside, fromFile, fromBackup, backupAt, lost }) {
  const parts = [reason === 'missing' ? 'The database file was missing or empty, so a new one was made.' : 'The database file was damaged, so a new one was made.'];
  if (fromBackup.length) {
    parts.push(`Your ${list(fromBackup)} came back from the backup of ${new Date(backupAt).toLocaleString()}; later changes to them are missing.`);
  }
  if (lost.length) parts.push(`Your ${list(lost)} could not be brought back.`);
  if (!fromBackup.length && !lost.length) parts.push('Nothing of yours is missing.');
  parts.push('The session list and search fill up again by themselves.');
  return parts.join(' ') + (aside ? `\nThe old file is kept: ${aside}` : '');
}

// --- In the app ---

/**
 * The one hook in main.js: say what a recovery did, pass on damage found later,
 * and look every hour whether the day's backup is due.
 */
function startForApp({ db, log, report, setTimer = setTimeout, setRepeat = setInterval }) {
  if (db.recovery) {
    log.warn('[db-backup] recovered: ' + JSON.stringify(db.recovery));
    report('db-recovered', recoveryText(db.recovery));
  }
  db.onDamage((err) => report('db-damaged', err));
  let failing = false;
  const check = () => {
    try {
      const file = db.backupIfDue();
      if (file) log.info('[db-backup] wrote ' + file);
      failing = false;
    } catch (err) {
      log.error('[db-backup] failed', err);
      // Once per run of failures, and damage has its own notice.
      if (!failing && !isDamage(err)) report('backup-failed', err);
      failing = true;
    }
  };
  setTimer(check, FIRST_CHECK_MS).unref?.();
  setRepeat(check, CHECK_EVERY_MS).unref?.();
}

module.exports = {
  TABLES, isDamage, backupIfDue, backupBeforeMigration, backupsToKeep, newestBackup,
  openWithRecovery, recoveryText, startForApp,
};
