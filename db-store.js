'use strict';
// db-store.js: the database file as a file. Whether it can be used, its copies,
// and how a damaged one is put together again. db.js is what works in it.
// main.js loads this file after its reloader line: a change here needs an app restart.

const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.SWITCHBOARD_DATA_DIR
  ? path.resolve(process.env.SWITCHBOARD_DATA_DIR)
  : path.join(os.homedir(), '.switchboard');

// Read out of the transcripts again when they are missing. Every other table is
// the user's: only this file knows what is in it. That goes for one of a newer
// version of the app too, so the user's tables are not named here.
const DERIVED_TABLES = ['search_fts', 'search_map', 'session_cache', 'cache_meta'];
const isUserTable = (name) => !/^(sqlite_|search_fts)/.test(name) && !DERIVED_TABLES.includes(name);

const COPIES_KEPT = 3;
const COPY_NAME = /^switchboard-(\d{6,})\.db$/;
const SUFFIXES = ['', '-wal', '-shm'];

const at = (dir) => {
  const file = path.join(dir, 'switchboard.db');
  // next: a finished new file that is not in its place yet. suspect: left by a run that met damage.
  return { file, next: file + '.next', suspect: file + '.suspect', copies: path.join(dir, 'backups') };
};
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch (err) { if (err.code === 'ENOENT') return 0; throw err; } };
const removeDb = (file) => { for (const s of SUFFIXES) fs.rmSync(file + s, { force: true }); };

/** What an error of SQLite or of the disk means here: 'busy', 'full', 'damaged', 'closed' (cannot be read or written), or null. */
function meaningOf(err) {
  const code = String((err && err.code) || '');
  if (/^SQLITE_(BUSY|LOCKED)/.test(code)) return 'busy';
  if (/^SQLITE_(CORRUPT|NOTADB)/.test(code)) return 'damaged';
  // SHMSIZE: the small file beside an open database could not get its size.
  if (/^(SQLITE_FULL|SQLITE_IOERR_SHMSIZE|ENOSPC|EDQUOT)/.test(code)) return 'full';
  if (/^(SQLITE_(READONLY|CANTOPEN|IOERR|PERM|AUTH)|EACCES|EPERM|EROFS|EIO|ENOTDIR|EEXIST|ENOENT)/.test(code)) return 'closed';
  return null;
}

const userTablesOf = (db) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all().filter(({ name }) => isUserTable(name));

/** Whether SQLite finds this table (or without one: the whole file) in order. A value its column does not allow is not damage. */
function isWhole(db, table) {
  const found = db.pragma(table ? `integrity_check("${table}")` : 'quick_check').map((row) => String(Object.values(row)[0]));
  return found.every((line) => line === 'ok' || / value in |^CHECK constraint/.test(line));
}

/** The copies, newest first. By their number: a clock can jump. */
function listCopies(dir = DATA_DIR) {
  let names = [];
  try { names = fs.readdirSync(at(dir).copies); } catch {}
  return names.map((name) => ({ name, number: Number(COPY_NAME.exec(name)?.[1]) }))
    .filter((copy) => copy.number > 0)
    .sort((a, b) => b.number - a.number)
    .map(({ name, number }) => {
      const file = path.join(at(dir).copies, name);
      let madeAt = 0;
      try { madeAt = fs.statSync(file).mtimeMs; } catch {}
      return { file, number, madeAt };
    });
}

/** The newest copy that can be read, or null. */
function newestGoodCopy(dir = DATA_DIR) {
  return listCopies(dir).find(({ file }) => {
    let db = null;
    try {
      db = new Database(file, { readonly: true, fileMustExist: true });
      return userTablesOf(db).length > 0 && isWhole(db);
    } catch { return false; } finally { db?.close(); }
  }) || null;
}

/**
 * Whether the app can work with its database: { state: 'ok' }, or what is wrong
 * (see meaningOf) and 'lost': the file is gone or empty although there are copies
 * of it. Changes nothing that could be needed. waitMs: for a database in use.
 */
function check(dir = DATA_DIR, { waitMs = 5000 } = {}) {
  const { file, next, suspect } = at(dir);
  let db = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    // The app ended between the two renames of rebuild.
    if (!fs.existsSync(file) && fs.existsSync(next)) fs.renameSync(next, file);
    if (!sizeOf(file)) return { state: newestGoodCopy(dir) ? 'lost' : 'ok' };
    // SQLite opens a file that is read-only without a word, for reading.
    fs.accessSync(file, fs.constants.W_OK);
    db = new Database(file, { timeout: waitMs });
    db.pragma('journal_mode = WAL');
    db.exec('BEGIN IMMEDIATE; ROLLBACK'); // takes the right to write, and writes nothing
    const whole = userTablesOf(db).every(({ name }) => isWhole(db, name))
      && (!fs.existsSync(suspect) || isWhole(db));
    if (!whole) return { state: 'damaged', code: 'integrity_check' };
    fs.rmSync(suspect, { force: true });
    return { state: 'ok' };
  } catch (err) {
    // An error that says nothing about the file is left to db.js, which meets it too.
    return { state: meaningOf(err) || 'ok', code: err.code || err.message };
  } finally {
    try { db?.close(); } catch {}
  }
}

/** A run that met damage says so for the next start, which then checks the whole file and not only the user's tables. */
function markSuspect(dir = DATA_DIR) {
  try { fs.writeFileSync(at(dir).suspect, ''); } catch {}
}

/** { sql, columns, rows, whole } of a table, as far as it can be read. */
function readTable(db, { name, sql }) {
  const read = { sql, columns: [], rows: [], whole: false };
  try {
    const all = db.prepare(`SELECT * FROM "${name}" NOT INDEXED`).raw();
    read.columns = all.columns().map((column) => column.name);
    for (const row of all.iterate()) read.rows.push(row);
    read.whole = isWhole(db, name);
  } catch {}
  return read;
}

/** The user's tables of a file, by name. Empty when it cannot be opened. */
function readTables(file) {
  const tables = new Map();
  if (!sizeOf(file)) return tables;
  let db = null;
  try {
    db = new Database(file, { readonly: true, timeout: 1000 });
    for (const table of userTablesOf(db)) tables.set(table.name, readTable(db, table));
  } catch {} finally { try { db?.close(); } catch {} }
  return tables;
}

/** Whether nothing of the user's is damaged: then the file can be made new without a loss. */
function userTablesWhole(dir = DATA_DIR) {
  const tables = readTables(at(dir).file);
  return tables.has('settings') && tables.has('session_meta') && [...tables.values()].every((read) => read.whole);
}

/** Moves the old file aside under a name of its own, never away, and answers that name. */
function setAside(dir) {
  const { file } = at(dir);
  const aside = `${file}.damaged-${Date.now()}`;
  for (const s of SUFFIXES) if (fs.existsSync(file + s)) fs.renameSync(file + s, aside + s);
  return aside;
}

/**
 * A new database out of what can still be read, the rest out of the newest good
 * copy. Without a copy, a table that is damaged keeps the rows that could be read.
 * The old file is only moved aside once the new one is complete.
 */
function rebuild(dir = DATA_DIR) {
  const { file, next, suspect } = at(dir);
  const now = readTables(file);
  const copy = newestGoodCopy(dir);
  const before = copy ? readTables(copy.file) : new Map();
  const part = file + '.part';
  removeDb(part);
  try {
    const db = new Database(part);
    try {
      db.transaction(() => {
        for (const table of new Set([...now.keys(), ...before.keys()])) {
          const from = now.get(table)?.whole ? now.get(table) : before.get(table) || now.get(table);
          db.exec(from.sql);
          if (!from.columns.length) continue;
          const insert = db.prepare(`INSERT OR IGNORE INTO "${table}" (${from.columns.map((c) => `"${c}"`).join(', ')}) VALUES (${from.columns.map(() => '?').join(', ')})`);
          for (const row of from.rows) insert.run(row);
        }
      })();
    } finally { db.close(); }
    fs.renameSync(part, next);
  } catch (err) {
    removeDb(part);
    throw err;
  }
  const aside = setAside(dir);
  fs.renameSync(next, file);
  fs.rmSync(suspect, { force: true });
  return aside;
}

/** The old file goes aside. The new one holds one empty table, or the next start would ask again about a file that is gone. */
function startEmpty(dir = DATA_DIR) {
  const aside = setAside(dir);
  const db = new Database(at(dir).file);
  try { db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)'); } finally { db.close(); }
  fs.rmSync(at(dir).suspect, { force: true });
  return aside;
}

/**
 * One more copy of the open database, made with SQLite's backup function: it
 * works in small steps, between which the app goes on. What can be read out of
 * the transcripts again is taken out of it. The oldest copies go only once the
 * new one is complete and in order.
 */
async function makeCopy(db, dir = DATA_DIR) {
  const { file, copies } = at(dir);
  fs.mkdirSync(copies, { recursive: true });
  const part = path.join(copies, 'part.db');
  removeDb(part);
  // The copy is the whole file first. It must not be what fills the disk.
  const disk = fs.statfsSync(copies);
  const needed = 2 * (sizeOf(file) + sizeOf(file + '-wal')) + 50 * 1024 * 1024;
  if (disk.bavail * disk.bsize < needed) throw Object.assign(new Error('not enough space on the disk for a copy'), { code: 'ENOSPC' });
  try {
    await db.backup(part);
    const copy = new Database(part);
    try {
      copy.pragma('journal_mode = DELETE');
      for (const table of DERIVED_TABLES) copy.exec(`DROP TABLE IF EXISTS ${table}`);
      copy.exec('VACUUM');
      if (!isWhole(copy)) throw new Error('the copy is damaged');
    } finally { copy.close(); }
    const number = (listCopies(dir)[0]?.number || 0) + 1;
    fs.renameSync(part, path.join(copies, `switchboard-${String(number).padStart(6, '0')}.db`));
  } catch (err) {
    try { removeDb(part); } catch {}
    throw err;
  }
  for (const old of listCopies(dir).slice(COPIES_KEPT)) fs.rmSync(old.file, { force: true });
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LOOK_EVERY_MS = 60 * 1000;
const QUIET_MS = 2000;

/**
 * One copy a day, while the app is quiet: nothing was written for two seconds
 * and busy() says no. Answers a function that stops it.
 */
function startCopies({ copy, writeCount, busy, log, dir = DATA_DIR, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let stopped = false;
  let told = '';
  const later = (ms, fn) => {
    if (stopped) return;
    timer = setTimer(fn, ms);
    timer?.unref?.();
  };
  const look = () => {
    const newest = listCopies(dir)[0];
    const age = newest ? now() - newest.madeAt : Infinity;
    // Below zero: the clock was wrong when it was made, or is now.
    if ((age >= 0 && age < DAY_MS) || busy()) return later(LOOK_EVERY_MS, look);
    let before;
    try { before = writeCount(); } catch { return later(LOOK_EVERY_MS, look); }
    later(QUIET_MS, async () => {
      try {
        if (writeCount() === before && !busy()) {
          await copy();
          log.info('[db] a copy of the database was made');
          told = '';
        }
      } catch (err) {
        if (!stopped && told !== err.message) log.warn('[db] no copy of the database could be made:', err.message);
        told = err.message;
      }
      later(LOOK_EVERY_MS, look);
    });
  };
  later(LOOK_EVERY_MS, look);
  return () => { stopped = true; clearTimer(timer); };
}

module.exports = {
  DATA_DIR, meaningOf, check, markSuspect, listCopies, newestGoodCopy, userTablesWhole, rebuild, startEmpty, makeCopy, startCopies,
};
