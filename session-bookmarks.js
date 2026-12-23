'use strict';
// session-bookmarks.js: the bookmarks in message histories (public/history-marks.js),
// their table and what the page can ask.
//
// One belongs to a message, by the id Claude Code gave it, and not to a place in
// a file: the id is the same after a reload and in a fork, which has the messages
// before it with their ids. sessionId is where it was made: its list is known
// before the message has been read. text and at are for that list too.

const NOTE_MOST = 300;
const TEXT_MOST = 200;
const ID_MOST = 100;

/** The table, in the database of db.js. */
function createBookmarksTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bookmarks (
      messageId TEXT PRIMARY KEY,
      sessionId TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      at TEXT,
      created TEXT NOT NULL
    )
  `);
  const list = db.prepare('SELECT messageId, sessionId, note, text, at FROM bookmarks');
  const put = db.prepare(`
    INSERT INTO bookmarks (messageId, sessionId, note, text, at, created) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(messageId) DO UPDATE SET note = excluded.note
  `);
  const remove = db.prepare('DELETE FROM bookmarks WHERE messageId = ?');
  return {
    listBookmarks: () => list.all(),
    putBookmark: ({ messageId, sessionId, note, text, at }) => { put.run(messageId, sessionId, note, text, at, new Date().toISOString()); },
    deleteBookmark: (messageId) => { remove.run(messageId); },
  };
}

const oneLine = (value, most) => Array.from(String(value ?? '').slice(0, most * 4).replace(/[\p{Cc}\s]+/gu, ' ').trim()).slice(0, most).join('');
const isId = (value) => typeof value === 'string' && value !== '' && value.length <= ID_MOST;

/** changed(): another window can show the same messages. */
function registerBookmarks({ ipcMain, db, log, changed = () => {} }) {
  const safely = (fn) => (_event, ...args) => {
    try { return { ok: true, ...fn(...args) }; } catch (err) {
      log.error('[bookmarks]', err);
      return { ok: false, error: err.message };
    }
  };
  ipcMain.handle('get-bookmarks', safely(() => ({ marks: db.listBookmarks() })));
  ipcMain.handle('put-bookmark', safely((mark, { onlyNew = false } = {}) => {
    if (!isId(mark?.messageId) || !isId(mark.sessionId)) throw new Error('This message has no id.');
    // Undo: another window can have set it again, with another note.
    if (onlyNew && db.listBookmarks().some(({ messageId }) => messageId === mark.messageId)) throw new Error('The message has a bookmark again. It stays as it is.');
    db.putBookmark({
      messageId: mark.messageId, sessionId: mark.sessionId, note: oneLine(mark.note, NOTE_MOST), text: oneLine(mark.text, TEXT_MOST),
      at: Number.isFinite(Date.parse(mark.at)) ? mark.at : null,
    });
    changed();
  }));
  ipcMain.handle('delete-bookmark', safely((messageId) => { if (isId(messageId)) { db.deleteBookmark(messageId); changed(); } }));
}

module.exports = { createBookmarksTable, registerBookmarks, NOTE_MOST };
