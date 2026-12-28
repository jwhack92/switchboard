'use strict';
// db-pack.js: makes switchboard.db smaller, when the app quits and at most once a month; and the rows of
// the search index that belong to sessions.
//
// At the quit and not at a start: whoever writes this file waits while it is packed, and that is the
// thread every terminal goes through. When this runs the windows are closed and nothing writes any
// more. It runs in a thread of its own (workers/pack-lists.js), and the quit waits for it
// (quit-wait.js): main goes on answering, a second launch for example. Ended in the middle it leaves
// the file as it was.
//
// Two steps, one at a quit, so that none of them takes long:
//   1. The start of each session's text was in the trigram index too, which was more than half of the
//      file. It is in the session's row, and is looked for there (session-starts.js). The index is
//      made anew without it. Titles, plans, memory files and notes stay in it.
//   2. VACUUM, when more than a quarter of the file comes back: at the quit after the first step.
// With 6,000 sessions (273 MB, then 54 MB) on a fast disk: 0.4 s and 0.2 s, and 1.9 s and 0.6 s when
// nothing of the file is in memory. Most of the first is reading the old index, to give it back. Both
// take several times as long on a slow disk. `synchronous` stays as it is: these are the only copies of
// names and settings, and OFF could lose them in a power cut.
//
// The connection is handed over, so the tests can use files of their own.

const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { pack, freeOnDisk } = require('./token-usage-tidy');

const EVERY_MS = 30 * 24 * 60 * 60 * 1000;
/** So often a step is begun that is ended in the middle, by a shutdown for example, or fails; then it waits a month. */
const MOST_TRIES = 3;
/** What may be written in one quit, and how large the file may be that is read. More is left as it is: a quit must not take long. */
const MOST_BYTES = 150e6;
const MOST_FILE_BYTES = 1e9;
/** So much of the file has to be free. */
const FREE_SHARE = 0.25;

/**
 * The type of a session's row in search_map. It was 'session' while the row had the text. Under another
 * name an older version finds no session there (its isSearchIndexPopulated), and so fills its index again
 * by itself. With the old name it would search titles only, and never know.
 */
const SESSION_ROWS = 'session-title';
const rowType = (type) => (type === 'session' ? SESSION_ROWS : type);

const olderRow = "FROM search_map WHERE type = 'session'";
/** At the start: what an older version wrote is ours. Of a session in both the older version's is newer; one it deleted has only our row. */
function takeOverSessionRows(db) {
  if (!db.prepare(`SELECT 1 ${olderRow} LIMIT 1`).get()) return;
  db.transaction(() => {
    // The text of such a row stays in the index, where nothing finds it, until the index is made anew:
    // to take texts out one by one takes minutes.
    db.exec(`DELETE FROM search_map WHERE type = '${SESSION_ROWS}'
      AND (id IN (SELECT id ${olderRow}) OR id NOT IN (SELECT sessionId FROM session_cache))`);
    db.exec(`UPDATE search_map SET type = '${SESSION_ROWS}' WHERE type = 'session'`);
  }).immediate();
}

const ROWS = 'FROM search_map JOIN search_fts_content ON search_fts_content.id = search_map.rowid'; // c0: title, c1: body
/** Whether the index has what it needs not have: the text of a session, or an entry that belongs to no row. */
const hasTexts = (db) => !!db.prepare(`SELECT 1 ${ROWS} WHERE type = '${SESSION_ROWS}' AND c1 <> '' LIMIT 1`).get()
  || db.prepare('SELECT (SELECT COUNT(*) FROM search_fts_docsize) > (SELECT COUNT(*) FROM search_map)').pluck().get() === 1;
const charsThatStay = (db) => db.prepare(`SELECT COALESCE(SUM(LENGTH(c0) + CASE WHEN type = '${SESSION_ROWS}' THEN 0 ELSE LENGTH(c1) END), 0) ${ROWS}`).pluck().get();

/** done() writes the note, with the index or not at all. */
function indexWithoutTexts(db, done) {
  db.transaction(() => {
    db.exec("CREATE VIRTUAL TABLE search_fts_new USING fts5(title, body, tokenize='trigram case_sensitive 0')");
    db.exec(`INSERT INTO search_fts_new (rowid, title, body)
      SELECT search_map.rowid, search_fts.title, CASE WHEN search_map.type = '${SESSION_ROWS}' THEN '' ELSE search_fts.body END
      FROM search_map JOIN search_fts ON search_fts.rowid = search_map.rowid`);
    db.exec('DROP TABLE search_fts');
    db.exec('ALTER TABLE search_fts_new RENAME TO search_fts');
    done();
  })();
}

const TIDIED = 'dataTidied';
/** What was noted last, and how to note more, in the setting with what was done to the two databases: { lists, tokens } (data-folder.js). */
function noteOf(db) {
  const all = () => { try { return JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(TIDIED)) || {}; } catch { return {}; } };
  const write = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  return { last: all().lists, note: (lists) => write.run(TIDIED, JSON.stringify({ ...all(), lists })) };
}

/** What `last` says at this time: tries is how often a step was begun that did not end, over that nothing is done before a month has passed. */
function stateOf(last, nowMs) {
  const recent = last?.at <= nowMs && nowMs - last.at < EVERY_MS;
  const owed = last?.owed === true;
  const tries = (recent && last.tries) || 0;
  return { owed, tries, over: recent && (tries >= MOST_TRIES || !(owed || tries)) };
}
const freeShare = (db) => db.pragma('freelist_count', { simple: true }) / db.pragma('page_count', { simple: true });

/** Whether a quit has to wait for a step. Only reads, and little. The thread looks for itself again. */
function isDue(db, nowMs) {
  const { owed, tries, over } = stateOf(noteOf(db).last, nowMs);
  return !over && (owed || tries > 0 || hasTexts(db) || freeShare(db) > FREE_SHARE);
}

/** packIfDue() in a thread. Resolves when the thread is gone, and has the file no more. */
function packInThread(file, nowMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'workers', 'pack-lists.js'), { workerData: { file, nowMs } });
    let said = null;
    worker.on('message', (answer) => { said = answer; });
    worker.on('error', reject);
    worker.on('exit', (code) => (said && !said.error ? resolve(said.done) : reject(new Error(said?.error || `it ended with ${code}`))));
  });
}

/**
 * One step, or null when there is none to do: { step: 'index' | 'file', before, after } in bytes.
 * last: what was noted last, or nothing. note(what) keeps it, in the same database: { at, before, after }, and
 * { at, before, owed: true } between the two steps. With `tries` while a step runs: found at a quit, it did not end.
 */
function packIfDue(db, { file, nowMs, last, note, freeBytes = freeOnDisk, mostBytes = MOST_BYTES }) {
  const { owed, tries, over } = stateOf(last, nowMs);
  if (over) return null;
  const begin = () => note({ at: nowMs, ...(owed && { before: last.before, owed }), tries: tries + 1 });
  const sizeNow = () => { db.pragma('wal_checkpoint(TRUNCATE)'); return fs.statSync(file).size; };
  const pragma = (name) => db.pragma(name, { simple: true });

  if (!owed && hasTexts(db)) {
    // The index of a text is about three times the text.
    if (fs.statSync(file).size > MOST_FILE_BYTES || charsThatStay(db) * 4 > mostBytes) return null;
    begin();
    const before = sizeNow();
    indexWithoutTexts(db, () => note({ at: nowMs, before, owed: true }));
    return { step: 'index', before, after: sizeNow() };
  }

  const pages = pragma('page_count');
  const free = pragma('freelist_count');
  const later = () => { note({ at: nowMs }); return null; };
  if (!owed && !(freeShare(db) > FREE_SHARE)) return tries ? later() : null;
  if ((pages - free) * pragma('page_size') > mostBytes) return later();
  begin();
  const now = sizeNow();
  if (!pack(db, file, freeBytes)) return later();
  const sizes = { before: owed ? last.before : now, after: sizeNow() };
  note({ at: nowMs, ...sizes });
  return { step: 'file', ...sizes };
}

module.exports = { packIfDue, packInThread, isDue, noteOf, takeOverSessionRows, rowType, SESSION_ROWS, EVERY_MS };
