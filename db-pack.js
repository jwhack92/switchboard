'use strict';
// db-pack.js: makes switchboard.db smaller, when the app quits and at most once a month.
//
// At the quit and not at a start: whoever writes this file waits while it is packed, and that is the
// thread every terminal goes through. When this runs the windows are closed and nothing writes any
// more. Ended in the middle it leaves the file as it was.
//
//   - The start of each session's text was in the trigram index too, which was more than half of the
//     file. It is in the session's row, and is looked for there (session-starts.js). The index is
//     made anew without it. Titles, plans, agent files and notes stay in it.
//   - VACUUM, when more than a quarter of the file comes back.
//
// db.js hands over the connection, so the tests can use files of their own.

const fs = require('fs');
const { pack, freeOnDisk } = require('./token-usage-tidy');

const EVERY_MS = 30 * 24 * 60 * 60 * 1000;
/** About a second of work. More than this is left as it is: a quit must not take long. */
const MOST_BYTES = 300e6;

const ROWS = 'FROM search_map JOIN search_fts_content ON search_fts_content.id = search_map.rowid'; // c0: title, c1: body
/** Whether the index has the text of a session: from before db-pack.js, or from an older version that ran since. */
const hasTexts = (db) => !!db.prepare(`SELECT 1 ${ROWS} WHERE type = 'session' AND c1 <> '' LIMIT 1`).get();
const charsThatStay = (db) => db.prepare(`SELECT COALESCE(SUM(LENGTH(c0) + CASE WHEN type = 'session' THEN 0 ELSE LENGTH(c1) END), 0) ${ROWS}`).pluck().get();

function indexWithoutTexts(db) {
  db.transaction(() => {
    db.exec("CREATE VIRTUAL TABLE search_fts_new USING fts5(title, body, tokenize='trigram case_sensitive 0')");
    db.exec(`INSERT INTO search_fts_new (rowid, title, body)
      SELECT search_map.rowid, search_fts.title, CASE WHEN search_map.type = 'session' THEN '' ELSE search_fts.body END
      FROM search_map JOIN search_fts ON search_fts.rowid = search_map.rowid`);
    db.exec('DROP TABLE search_fts');
    db.exec('ALTER TABLE search_fts_new RENAME TO search_fts');
  })();
}

/** Null: not due, or nothing to do. Else { before, after } in bytes. lastMs: when it ran last, or null. */
function packIfDue(db, { file, nowMs, lastMs, noteStart, freeBytes = freeOnDisk, mostBytes = MOST_BYTES }) {
  if (lastMs <= nowMs && nowMs - lastMs < EVERY_MS) return null;
  const sizeNow = () => { db.pragma('wal_checkpoint(TRUNCATE)'); return fs.statSync(file).size; };
  const texts = hasTexts(db);
  const share = db.pragma('freelist_count', { simple: true }) / db.pragma('page_count', { simple: true });
  if (!texts && !(share > 0.25)) return null;
  // The index of a text is about three times the text.
  if (texts && charsThatStay(db) * 4 > mostBytes) return null;
  noteStart(); // first: what fails, for want of space for example, is not tried at every quit
  const before = sizeNow();
  if (texts) indexWithoutTexts(db);
  const live = (db.pragma('page_count', { simple: true }) - db.pragma('freelist_count', { simple: true })) * db.pragma('page_size', { simple: true });
  if (live <= mostBytes) pack(db, file, freeBytes);
  return { before, after: sizeNow() };
}

module.exports = { packIfDue, EVERY_MS };
