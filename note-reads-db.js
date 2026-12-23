'use strict';
// What was read out of each note of the knowledge folders and handoffs, so that the
// next start does not read them all again (knowledge-index.js). db.js opens the
// database and hands it over.
//
//   mtimeMs, ctimeMs, size   the file as it was read; when one of them is another, it is read again
//   parts           how many search rows its text has
//   keys            the links in it, a JSON list of their keys (public/note-markup.js)
//   readAs          by which version of the code: another one may find other links
//
// A table of its own: an older version of the app leaves it alone. Nothing here is the
// user's: it can all be read out of the files again, so it is not in the backups.

function noteReadsStore(db, { writing }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS note_reads (
      path TEXT NOT NULL,
      kind TEXT NOT NULL,
      mtimeMs REAL NOT NULL,
      size INTEGER NOT NULL,
      title TEXT NOT NULL,
      name TEXT NOT NULL,
      parts INTEGER NOT NULL,
      keys TEXT NOT NULL,
      readAs TEXT NOT NULL,
      ctimeMs REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (kind, path)
    )
  `);
  // A table of the first days has none. With 0 every note is read once more.
  if (!db.pragma('table_info(note_reads)').some(({ name }) => name === 'ctimeMs')) db.exec('ALTER TABLE note_reads ADD COLUMN ctimeMs REAL NOT NULL DEFAULT 0');
  const stmts = {
    all: db.prepare('SELECT path, kind, mtimeMs, ctimeMs, size, title, name, parts, keys FROM note_reads WHERE readAs = ?'),
    put: db.prepare('INSERT OR REPLACE INTO note_reads (path, kind, mtimeMs, ctimeMs, size, title, name, parts, keys, readAs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    names: db.prepare('SELECT kind, path FROM note_reads'),
    drop: db.prepare('DELETE FROM note_reads WHERE kind = ? AND path = ?'),
  };
  return {
    listNoteReads: (readAs) => stmts.all.all(readAs),
    putNoteRead: (r, readAs) => { stmts.put.run(r.path, r.kind, r.mtimeMs, r.ctimeMs, r.size, r.title, r.name, r.parts, r.keys, readAs); },
    /** Drops those that isKept(kind, path) does not want any more. */
    keepNoteReads: writing((isKept) => {
      for (const { kind, path } of stmts.names.all()) if (!isKept(kind, path)) stmts.drop.run(kind, path);
    }),
  };
}

module.exports = { noteReadsStore };
