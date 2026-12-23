'use strict';
// db-trouble.js: a database that is in use, on a full disk or not writable. The
// file itself is good, so nothing is repaired: the start waits until it is over,
// and while the app runs a change that got lost is said. A damaged or missing
// file is the business of db-backup.js.
//
// Nothing here needs Electron or loads better-sqlite3 before it is used: db.js
// loads this file, in the tests too.
// main.js loads this file after its reloader line: a change here needs an app restart.

const fs = require('fs');
const path = require('path');

const LOOK_EVERY_MS = 2000;
/** A box goes at once. A start that waits must end also when it never says that it has gone. */
const BOX_GONE_MS = 3000;
const ROOM_BYTES = 1024 * 1024; // what must fit on the disk before a start is tried again

/** What an error of SQLite or of the disk means here: 'busy', 'full', 'closed' (cannot be read or written), or null. */
function meaningOf(err) {
  const code = String((err && err.code) || '');
  if (/^SQLITE_(BUSY|LOCKED)/.test(code)) return 'busy';
  // SHMSIZE: the small file beside an open database could not get its size.
  if (/^(SQLITE_FULL|SQLITE_IOERR_SHMSIZE|ENOSPC|EDQUOT)/.test(code)) return 'full';
  if (/^(SQLITE_(READONLY|CANTOPEN|IOERR|PERM|AUTH)|EACCES|EPERM|EROFS|EIO|ENOTDIR|EEXIST|ENOENT)/.test(code)) return 'closed';
  return null;
}

const WAITS = {
  busy: ['Another program is using Switchboard\'s database.', 'It may be a backup, a virus scanner or a sync program. Switchboard starts by itself as soon as the database is free. Nothing is lost.'],
  full: ['The disk is full, so Switchboard cannot open its database.', 'Free some space. Switchboard starts by itself then. Nothing is lost.'],
  closed: ['Switchboard cannot read and write its database.', 'Check that its folder is there and not read-only, and that your account may write to it. Switchboard starts by itself then.'],
};

const FAULTS = {
  busy: 'Another program is using the database. Make the change again in a moment.',
  full: 'The disk is full. Free some space and make the change again.',
  closed: 'The database could not be read or written. Check that its folder is there and not read-only.',
};

/** The sentence for a change that failed while the app runs. */
function faultText(meaning, err, dir) {
  return `${FAULTS[meaning]} (${err.code}, ${dir})`;
}

/** Throws what is still wrong. Quick: it never waits for the other program. */
function probe(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  // SQLite says that it could open the file on a disk that has no room for the next write.
  const room = path.join(dir, 'room-check.tmp');
  try { fs.writeFileSync(room, Buffer.alloc(ROOM_BYTES)); } finally { fs.rmSync(room, { force: true }); }
  if (!fs.existsSync(dbPath)) return;
  // SQLite opens a read-only file without a word, for reading.
  fs.accessSync(dbPath, fs.constants.W_OK);
  const db = new (require('better-sqlite3'))(dbPath, { timeout: 0, fileMustExist: true });
  try { db.exec('BEGIN IMMEDIATE; ROLLBACK'); } finally { db.close(); }
}

/**
 * Takes over a start on which db.js could not be loaded: says what is wrong,
 * waits until it is over, and starts the app again.
 *
 *   err      what loading db.js threw
 *   dbPath   the file it is about
 *   load()   loads db.js once more
 *
 * False when the error is of another kind: then it is the caller's. After true
 * main.js must not go on.
 */
function waitForDatabase(err, { app, dialog, log, mainFaults, dbPath, load, lookEveryMs = LOOK_EVERY_MS, boxGoneMs = BOX_GONE_MS }) {
  let state = meaningOf(err);
  if (!state) return false;
  let { code } = err;

  // From here on a fault is no longer one of loading main.js.
  mainFaults.noteMainLoaded();
  // The app that runs already has the database, and comes to the front.
  if (!app.requestSingleInstanceLock()) {
    mainFaults.noteExitPath('second-instance');
    app.exit(0);
    return true;
  }

  /** The loaded db.js, or null while it is not over. */
  function attempt() {
    try {
      probe(dbPath);
      return load();
    } catch (again) {
      const meaning = meaningOf(again);
      if (!meaning) throw again;
      state = meaning;
      code = again.code;
      return null;
    }
  }

  /** Shows what is wrong until it is over or something else is wrong: { db }, which is null then. Null when the user quits. */
  function showUntilOver() {
    const shown = state;
    const [message, what] = WAITS[shown];
    const box = new AbortController();
    return new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        let db;
        try { db = attempt(); } catch (failed) { end(() => reject(failed)); return; }
        if (db || state !== shown) end(() => resolve({ db }));
      }, lookEveryMs);
      // On Windows a thread of its own shows the box, and is still at it when abort() returns: a process
      // that ends under it can crash. So the app goes on once the box is gone. Without a window or
      // another timer that answer can stay away for good, hence the ticks, and the limit.
      let isOver = false;
      let gone;
      const end = (settle) => {
        clearInterval(timer);
        isOver = true;
        const until = Date.now() + boxGoneMs;
        const ticks = setInterval(() => { if (Date.now() >= until) gone(); }, 50);
        gone = () => { clearInterval(ticks); settle(); };
        box.abort();
      };
      const boxClosed = (settle) => { if (isOver) { gone(); return; } clearInterval(timer); settle(); };
      dialog.showMessageBox({
        type: 'warning', title: 'Switchboard', message, detail: `${what}\n\n${path.dirname(dbPath)} (${code})`, buttons: ['Quit'], noLink: true, signal: box.signal,
      }).then(() => boxClosed(() => resolve(null)), (failed) => boxClosed(() => reject(failed)));
    });
  }

  async function run() {
    for (;;) {
      log.warn(`[db] waiting for the database: ${state} (${code}) in ${path.dirname(dbPath)}`);
      const seen = await showUntilOver();
      if (!seen) { app.exit(0); return; }
      if (!seen.db) continue;
      log.info('[db] the database can be used again, starting anew');
      const { recovery } = seen.db;
      seen.db.closeDb();
      // The next start finds a good file and has nothing to tell.
      if (recovery) await dialog.showMessageBox({ type: 'warning', title: 'Switchboard', message: require('./db-backup').recoveryText(recovery), buttons: ['OK'], noLink: true });
      // An AppImage runs from a folder that goes with this process.
      app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : undefined);
      app.exit(0);
      return;
    }
  }

  app.whenReady().then(run).catch((failed) => {
    log.error('[db] the database could not be opened', failed);
    dialog.showErrorBox('Switchboard cannot open its database', `${failed.message}\n\nNothing was deleted. The files are in ${path.dirname(dbPath)}`);
    app.exit(1);
  });
  return true;
}

module.exports = { meaningOf, faultText, waitForDatabase };
