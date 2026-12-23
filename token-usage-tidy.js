'use strict';
// token-usage-tidy.js: makes token-usage.db smaller, at a start and at most once a month.
//
// What goes, and why nothing that a page shows goes with it:
//   - sightings that only say "the owner of this answer has it". The answer's own row says that.
//     Only the others are read (cascade() in token-usage.js).
//   - two indexes: no query asks by model, and a range of days is found by the time.
//   - the answers of an agent whose transcript has been gone for a month, one row each. They become
//     one row for each file, day and model, with the same sums; `n` says how many answers it holds and
//     first_ts when the first was. Pages show an agent only as such sums. The answers of a session's
//     own thread all stay: the curve of its context is drawn from them.
//     What another file has too stays as well: read again there, it would count twice.
// Then VACUUM, when more than a quarter of the file would come back.
//
// All of it runs in a process of its own: a VACUUM cannot be interrupted, and so neither a quit nor
// Rebuild has to wait for one. Ended at any moment it leaves a whole file. token-usage.js starts it
// and writes nothing meanwhile. This file is both sides.

const { fork } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 30 * DAY_MS;
const GONE_MS = 30 * DAY_MS;
const FREE_SHARE = 0.25;
const LIMIT_MS = 10 * 60 * 1000;   // no end by then: it is ended, and the next start tries again
const FILES_AT_ONCE = 100;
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

/** Returns how many rows became fewer. */
function sumGoneAgents(db, nowMs) {
  const files = db.prepare("SELECT id FROM files WHERE kind <> 'main' AND missing_since <= ?").pluck().all(nowMs - GONE_MS);
  const SAME = ['session_id', 'kind', 'slug', 'wf_id', 'agent_id', 'owner_birth_ms', 'model', 'local_day'];
  // An answer without its end is counted by itself on the page.
  const ofFile = `file_id = @file AND finalized = 1
    AND NOT EXISTS (SELECT 1 FROM sightings s WHERE s.message_id = responses.message_id AND s.file_id <> responses.file_id)`;
  const groups = db.prepare(`SELECT ${SAME.join(', ')}, MAX(rowid) AS top FROM responses WHERE ${ofFile} GROUP BY ${SAME.join(', ')} HAVING COUNT(*) > 1`);
  const inGroup = `${ofFile} AND rowid <= @top AND ${SAME.map((c) => `${c} IS @${c}`).join(' AND ')}`;
  const SUMMED = ['input', 'output', 'cache_write', 'cache_write_5m', 'cache_write_1h', 'cache_read', 'thinking', 'n'];
  const read = db.prepare(`SELECT 'sum:' || MIN(message_id) AS message_id, MAX(ts_ms) AS ts_ms, MIN(COALESCE(first_ts, ts_ms)) AS first_ts,
    ${SUMMED.map((c) => `SUM(${c}) AS ${c}`).join(', ')} FROM responses WHERE ${inGroup}`);
  const drop = db.prepare(`DELETE FROM responses WHERE ${inGroup}`);
  const columns = ['message_id', 'file_id', ...SAME, 'ts_ms', 'first_ts', ...SUMMED];
  const write = db.prepare(`INSERT INTO responses (${columns.join(', ')}, finalized) VALUES (${columns.map((c) => '@' + c).join(', ')}, 1)`);
  let fewer = 0;
  const some = db.transaction((ids) => {
    for (const file of ids) {
      for (const group of groups.all({ file })) {
        const which = { file, ...group };
        const sum = read.get(which);
        fewer += drop.run(which).changes - 1;
        write.run({ ...group, ...sum, file_id: file });
      }
    }
  });
  for (let i = 0; i < files.length; i += FILES_AT_ONCE) some(files.slice(i, i + FILES_AT_ONCE));
  return fewer;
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
  if (freeBytes(file) < 2 * (pages - free) * db.pragma('page_size', { simple: true })) return false;
  db.exec('VACUUM');
  return true;
}

/** Everything, on a connection that may write. { fewer, before, after }: rows that became one with others, and the bytes of the file. */
function tidy(db, file, nowMs) {
  const before = sizeOf(file);
  dropOwnSightings(db);
  for (const name of UNUSED_INDEXES) db.exec(`DROP INDEX IF EXISTS ${name}`);
  const fewer = sumGoneAgents(db, nowMs);
  // Before the longest part: when that fails, for want of space for example, it is not tried at every start.
  db.prepare("INSERT INTO meta (key, value) VALUES ('last_tidy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(new Date(nowMs).toISOString());
  pack(db, file);
  db.pragma('wal_checkpoint(TRUNCATE)');
  return { fewer, before, after: sizeOf(file) };
}

/**
 * Runs it in a process of its own. ended(error, result) is called once, but not after stop().
 * Returns { stop }.
 */
function startTidy({ file, nowMs, ended, start = (args) => fork(__filename, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) }) {
  const child = start([file, String(nowMs)]);
  let over = false;
  const limit = setTimeout(() => { end(new Error('no end after 10 minutes')); child.kill(); }, LIMIT_MS);
  limit.unref?.();
  function end(error, result) {
    if (over) return;
    over = true;
    clearTimeout(limit);
    ended(error, result);
  }
  let said = null;
  child.on('message', (message) => { said = message; });
  child.on('error', end);
  // Not before it is gone: until then it can hold the file.
  child.on('exit', (code) => {
    if (said?.result) end(null, said.result);
    else end(new Error(said?.error || `it ended with ${code}`));
  });
  child.unref?.();
  child.channel?.unref?.();
  return { stop() { over = true; clearTimeout(limit); child.kill(); } };
}

if (require.main === module && process.send) {
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* then as fast as the rest */ }
  const [file, nowMs] = process.argv.slice(2);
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
}

module.exports = { isDue, tidy, pack, freeOnDisk, startTidy, EVERY_MS, GONE_MS };
