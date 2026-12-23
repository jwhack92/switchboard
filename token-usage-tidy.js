'use strict';
// token-usage-tidy.js: makes token-usage.db smaller, at a start and at most once a month.
//
// What goes, and why nothing that a page shows goes with it:
//   - sightings that only say "the owner of this answer has it". The answer's own row says that.
//     Only the others are read (cascade() in token-usage.js).
//   - two indexes: no query asks by model, and a range of days is found by the time.
// Then VACUUM, when more than a quarter of the file would come back.
// No row of `responses` is removed, and no number in it changed: for transcripts that are gone they are the only record.
//
// All of it runs in a process of its own: a VACUUM cannot be interrupted, but the process can be ended,
// and at any moment that leaves a whole file. Until the process is gone it can hold the file, so
// whoever wants to move or close it waits for the promise of stop(). token-usage.js starts it and
// writes nothing meanwhile. This file is both sides.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('./spawn-off-main');

const DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 30 * DAY_MS;
const FREE_SHARE = 0.25;
// No end by then: it is ended. A million answers take 3 s on a fast computer. What was done by then stays done.
const LIMIT_MS = 10 * 60 * 1000;
// An app that is closed or killed meanwhile ends it too, and then the file would stay large for a month. So the
// next start tries it again, but only this often: a slow computer must not do it at every start.
const MOST_TRIES = 3;
const BEGIN = 'begin';
const UNUSED_INDEXES = ['idx_resp_model', 'idx_resp_day_slug'];

/** lastTidy: what meta says, a time in ISO form or nothing. One from the future was written by a wrong clock. */
function isDue(lastTidy, nowMs) {
  const at = Date.parse(lastTidy || '');
  return !(at <= nowMs && nowMs - at < EVERY_MS);
}

function dropOwnSightings(db) {
  const own = 'EXISTS (SELECT 1 FROM responses r WHERE r.message_id = s.message_id AND r.file_id = s.file_id)';
  if (!db.prepare(`SELECT 1 FROM sightings s WHERE ${own} LIMIT 1`).get()) return;
  // Written anew and not deleted from: of a million rows some thousand stay.
  db.transaction(() => {
    db.exec(`
      CREATE TABLE sightings_left (message_id TEXT NOT NULL, file_id INTEGER NOT NULL, PRIMARY KEY (message_id, file_id)) WITHOUT ROWID;
      INSERT INTO sightings_left SELECT s.message_id, s.file_id FROM sightings s WHERE NOT ${own};
      DROP TABLE sightings;
      ALTER TABLE sightings_left RENAME TO sightings;
      CREATE INDEX idx_sight_file ON sightings (file_id);`);
  })();
}

/**
 * A version before this one, used again for a while, moves the answers of a renamed folder by the sightings
 * of their owner. Those are gone here, so it leaves the answers with a file that it takes away. They
 * go to the one that has them too. Without one they stay as they are: they still count.
 */
function giveBackLeftBehind(db) {
  const left = db.prepare('SELECT DISTINCT file_id FROM responses WHERE file_id NOT IN (SELECT id FROM files)').pluck().all();
  const heir = '(SELECT f.id, f.slug FROM sightings s JOIN files f ON f.id = s.file_id WHERE s.message_id = responses.message_id ORDER BY f.id LIMIT 1)';
  const give = db.prepare(`UPDATE responses SET (file_id, slug) = ${heir} WHERE file_id = ? AND EXISTS ${heir}`);
  db.transaction(() => { for (const id of left) give.run(id); })();
}

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
function freeOnDisk(file) {
  try { const { bavail, bsize } = fs.statfsSync(path.dirname(file)); return bavail * bsize; } catch { return 0; }
}

/**
 * Gives the free pages back to the disk when that is worth it: more than a quarter of the file, and
 * there is room for the new file beside the old one and for the journal it goes through. True: done.
 */
function pack(db, file, freeBytes = freeOnDisk) {
  const pages = db.pragma('page_count', { simple: true });
  const free = db.pragma('freelist_count', { simple: true });
  if (!pages || free / pages <= FREE_SHARE) return false;
  const needed = (pages - free) * db.pragma('page_size', { simple: true });
  // SQLite writes the new file into the folder for temporary files first, which can be on another disk.
  if (freeBytes(file) < 2 * needed || freeBytes(path.join(os.tmpdir(), 'new')) < needed) return false;
  db.exec('VACUUM');
  return true;
}

/** Everything, on a connection that may write. { before, after }: the bytes of the file. */
function tidy(db, file, nowMs) {
  const before = sizeOf(file);
  const put = (key, value) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  const over = () => db.transaction(() => {
    put('last_tidy', new Date(nowMs).toISOString());
    db.prepare("DELETE FROM meta WHERE key = 'tidy_tries'").run();
  })();
  // Noted before the work: ended in the middle, or failed for want of space, it says no more.
  const tries = (Number(db.prepare("SELECT value FROM meta WHERE key = 'tidy_tries'").pluck().get()) || 0) + 1;
  if (tries >= MOST_TRIES) over(); else put('tidy_tries', tries);
  giveBackLeftBehind(db);
  dropOwnSightings(db);
  for (const name of UNUSED_INDEXES) db.exec(`DROP INDEX IF EXISTS ${name}`);
  pack(db, file);
  over();
  db.pragma('wal_checkpoint(TRUNCATE)');
  return { before, after: sizeOf(file) };
}

/**
 * Runs it in a process of its own. ended(error, result) is called once, when the process is gone, but not after stop().
 * Returns { stop }: ends the process, and gives a promise that resolves when it is gone.
 */
function startTidy({ file, nowMs, ended, start = (args) => fork(__filename, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) }) {
  const child = start([file, String(nowMs)]);
  let said = null;
  let failed = null;
  let stopped = false;
  let gone;
  const exit = new Promise((resolve) => { gone = resolve; });
  const limit = setTimeout(() => { failed = new Error('no end after 10 minutes'); child.kill(); }, LIMIT_MS);
  limit.unref?.();
  let over = false;
  function end(why) {
    if (over) return;
    over = true;
    clearTimeout(limit);
    gone();
    if (stopped) return;
    if (said?.result) ended(null, said.result);
    else ended(failed || new Error(said?.error || why));
  }
  // It begins at this word: an app that is gone before it knows the process could not end it any more.
  child.on('spawn', () => { if (!stopped) child.send(BEGIN); });
  child.on('message', (message) => { said = message; });
  // Without a pid it never began. Any other error (a kill that was refused) says nothing about its end.
  child.on('error', (err) => { failed = failed || err; if (child.pid === undefined) end(err.message); });
  child.on('exit', (code) => end(`it ended with ${code}`));
  child.unref?.();
  child.channel?.unref?.();
  return {
    stop() {
      stopped = true;
      if (!over) child.kill();
      return exit;
    },
  };
}

if (require.main === module && process.send) {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then as fast as the rest */ }
  const [file, nowMs] = process.argv.slice(2);
  process.on('disconnect', () => process.exit(0));
  process.once('message', () => {
    let answer;
    try {
      const db = new (require('better-sqlite3'))(file, { fileMustExist: true });
      db.pragma('synchronous = NORMAL');
      db.pragma('busy_timeout = 1000');
      answer = { result: tidy(db, file, Number(nowMs)) };
      db.close();
    } catch (err) {
      answer = { error: err.message };
    }
    process.send(answer, () => process.exit(0));
  });
}

module.exports = { isDue, tidy, pack, freeOnDisk, startTidy, EVERY_MS };
