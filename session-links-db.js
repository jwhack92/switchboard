'use strict';
// Which session goes on from which: one row for each session that does, written
// by session-links.js. db.js opens the database and hands it over.
//
//   continues   the session it goes on from. Null: it was looked at, and it goes on
//               from none that is known for sure
//   kind        'clear', 'handoff' or 'plan'; 'fork' or 'none' without one
//
// A table of its own: an older version of the app leaves it alone. A row stays when
// a transcript is gone, for the parts on both sides of it still belong together.

function sessionLinksStore(db, { ensureColumns, requireShape }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_links (
      sessionId TEXT PRIMARY KEY,
      continues TEXT,
      kind TEXT
    )
  `);
  ensureColumns('session_links', ['continues TEXT', 'kind TEXT']);
  requireShape('session_links', { columns: ['sessionId'], primaryKey: ['sessionId'] });
  const stmts = {
    all: db.prepare('SELECT sessionId, continues, kind FROM session_links'),
    put: db.prepare(`
      INSERT INTO session_links (sessionId, continues, kind) VALUES (?, ?, ?)
      ON CONFLICT(sessionId) DO UPDATE SET continues = excluded.continues, kind = excluded.kind
    `),
  };
  return {
    listSessionLinks: () => stmts.all.all(),
    putSessionLink: (sessionId, continues, kind) => { stmts.put.run(sessionId, continues, kind); },
  };
}

module.exports = { sessionLinksStore };
