'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { scanLines } = require('./jsonl-scan');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { fold } = require('./search-text');
const { messageText, hashHead } = getHarness(DEFAULT_HARNESS);

/**
 * search.db: the text of every conversation, one row per message. Only the search worker
 * (workers/search.js) opens it. All of it can be read again from the transcripts, so a file that is
 * damaged or of another version is deleted and made anew.
 *
 * The index is a trigram index that only knows which three characters are in a message, not where
 * (detail=none): a quarter of the size of the usual kind. A hit is therefore checked in the text,
 * which is kept compressed beside it.
 *
 * messages.id = files.id * PER_FILE + the message's number in its file. So the ids of a file follow
 * one another in the order of the conversation, and an id says which file it belongs to.
 */

const VERSION = 1;          // another number: the file is deleted and everything read again
const PER_FILE = 2 ** 20;

const SCHEMA = `
  CREATE TABLE info (version INTEGER NOT NULL, complete INTEGER NOT NULL);
  INSERT INTO info VALUES (${VERSION}, 0);
  CREATE TABLE files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,     -- <folder>/<session id>
    size INTEGER NOT NULL,         -- of the file when it was read to its end; -1: it was not yet
    mtimeMs REAL NOT NULL,
    head TEXT NOT NULL,            -- hashHead: another value, another file
    readTo INTEGER NOT NULL,       -- the byte after the last whole line that is in the index
    messages INTEGER NOT NULL
  );
  CREATE TABLE messages (id INTEGER PRIMARY KEY, uuid TEXT, text BLOB NOT NULL);
  CREATE VIRTUAL TABLE words USING fts5(text, tokenize='trigram', detail=none, content='', contentless_delete=1);
`;

/** The file cannot be trusted any more. A full disk is not that, nor is a wrong request. */
function isDamage(err) {
  return typeof err?.code === 'string' && /^(SQLITE_CORRUPT|SQLITE_NOTADB|SQLITE_IOERR|Z_)/.test(err.code);
}

function createSearchIndex({ dbPath, projectsDir, Database = require('better-sqlite3'), now = Date.now }) {
  let db = null;
  let stmts = null;
  let isComplete = false;

  // --- The file ---

  function open() {
    db = new Database(dbPath);
    // Counts only before the first table is made: the room of a dropped session can then be given back.
    db.pragma('auto_vacuum = INCREMENTAL');
    db.pragma('journal_mode = WAL');
    db.pragma('journal_size_limit = 16777216');
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    if (tables.length && (!tables.includes('info') || db.prepare('SELECT version FROM info').pluck().get() !== VERSION)) {
      remove();
      open();
      return;
    }
    if (!tables.length) db.transaction(() => db.exec(SCHEMA))();
    stmts = {
      files: db.prepare('SELECT id, path, size, mtimeMs, messages FROM files'),
      // '0' is the character after '/': every path that starts with "folder/".
      filesOf: db.prepare("SELECT path, size, mtimeMs FROM files WHERE path >= ? || '/' AND path < ? || '0'"),
      file: db.prepare('SELECT * FROM files WHERE path = ?'),
      newFile: db.prepare('INSERT INTO files (path, size, mtimeMs, head, readTo, messages) VALUES (?, -1, 0, ?, 0, 0)'),
      saveFile: db.prepare('UPDATE files SET size = ?, mtimeMs = ?, readTo = ?, messages = ? WHERE id = ?'),
      dropFile: db.prepare('DELETE FROM files WHERE id = ?'),
      addMessage: db.prepare('INSERT INTO messages (id, uuid, text) VALUES (?, ?, ?)'),
      addWords: db.prepare('INSERT INTO words (rowid, text) VALUES (?, ?)'),
      dropMessages: db.prepare('DELETE FROM messages WHERE id BETWEEN ? AND ?'),
      dropWords: db.prepare('DELETE FROM words WHERE rowid BETWEEN ? AND ?'),
      setComplete: db.prepare('UPDATE info SET complete = 1'),
    };
    isComplete = db.prepare('SELECT complete FROM info').pluck().get() === 1;
  }

  function close() {
    const old = db;
    db = stmts = null;
    if (old) old.close();
  }

  function remove() {
    try { close(); } catch {}
    for (const end of ['', '-wal', '-shm']) fs.rmSync(dbPath + end, { force: true, maxRetries: 5, retryDelay: 100 });
    isComplete = false;
  }

  // --- What changed ---

  /** Takes a session out. */
  function drop(name) {
    db.transaction(() => {
      const row = stmts.file.get(name);
      if (!row) return;
      const from = row.id * PER_FILE, to = from + PER_FILE - 1;
      // As BigInt: better-sqlite3 binds a number as REAL, and FTS5 then ignores both bounds and
      // walks the whole table for every session that is dropped.
      stmts.dropWords.run(BigInt(from), BigInt(to));
      stmts.dropMessages.run(from, to);
      stmts.dropFile.run(row.id);
    })();
  }

  /**
   * The transcripts of one folder that have to be read: [{ path, mtimeMs }]. ids: look only at
   * these. What is gone is dropped; a folder that cannot be read is not taken for an empty one.
   */
  function changedIn(folder, ids = null) {
    const known = new Map(stmts.filesOf.all(folder, folder).map((f) => [f.path, f]));
    let names = ids;
    if (!names) {
      try {
        names = fs.readdirSync(path.join(projectsDir, folder)).filter((f) => f.endsWith('.jsonl')).map((f) => f.slice(0, -'.jsonl'.length));
      } catch (err) {
        if (err.code !== 'ENOENT') return [];
        names = [];
      }
      const here = new Set(names);
      for (const name of known.keys()) if (!here.has(name.slice(folder.length + 1))) drop(name);
    }
    const changed = [];
    for (const id of names) {
      const name = folder + '/' + id;
      try {
        const st = fs.statSync(path.join(projectsDir, name + '.jsonl'));
        const was = known.get(name);
        if (st.isFile() && (!was || was.size !== st.size || was.mtimeMs !== st.mtimeMs)) changed.push({ path: name, mtimeMs: st.mtimeMs });
      } catch (err) {
        if (err.code === 'ENOENT') drop(name);
      }
    }
    return changed;
  }

  /** Looks at every folder: { files, changed }, the newest first. No projects folder: nothing is known, nothing is dropped. */
  function changed() {
    let folders;
    try {
      folders = fs.readdirSync(projectsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== '.git').map((d) => d.name);
    } catch {
      return { files: 0, changed: [] };
    }
    const here = new Set(folders);
    for (const { path: name } of stmts.files.all()) if (!here.has(name.slice(0, name.indexOf('/')))) drop(name);
    const all = folders.flatMap((folder) => changedIn(folder));
    const known = new Set(stmts.files.all().map((f) => f.path));
    return { files: known.size + all.filter((f) => !known.has(f.path)).length, changed: all.sort((a, b) => b.mtimeMs - a.mtimeMs) };
  }

  // --- Reading ---

  /** The next part of a transcript. Writes nothing. */
  function readFrom(file, row, until) {
    const fd = fs.openSync(file, 'r');
    try {
      const st = fs.fstatSync(fd);
      const head = hashHead(fd, st);
      // The rule of readSessionFile (harnesses/claude.js): the same beginning, and it only grew.
      const goesOn = !!row && row.head === head && row.readTo <= st.size && (row.size !== st.size || row.mtimeMs === st.mtimeMs);
      const found = [];
      const { consumed, stopped } = scanLines(fd, goesOn ? row.readTo : 0, (line) => {
        let entry = null;
        try { entry = JSON.parse(line); } catch {}
        const text = messageText(entry).normalize('NFC');
        if (text.trim()) found.push({ uuid: typeof entry.uuid === 'string' ? entry.uuid : null, text });
        return now() < until;
      }, st.size);
      return { goesOn, head, found, readTo: consumed, atEnd: !stopped, size: st.size, mtimeMs: st.mtimeMs };
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * Reads on in one transcript until its end or until the clock says `until`, one line at the least.
   * True: it is at its end. The rows and the place where they end are written together, so whatever
   * interrupts this, the next call goes on where the index ends.
   */
  function readSome(name, until) {
    const row = stmts.file.get(name);
    let part;
    try {
      part = readFrom(path.join(projectsDir, name + '.jsonl'), row, until);
    } catch (err) {
      if (err.code === 'ENOENT') drop(name);
      return true;   // cannot be read now: its next change, or the next look at every folder, comes back to it
    }
    db.transaction(() => {
      let id = row?.id, n = row?.messages;
      if (!part.goesOn) {
        drop(name);
        id = Number(stmts.newFile.run(name, part.head).lastInsertRowid);
        n = 0;
      }
      for (const { uuid, text } of part.found) {
        if (n >= PER_FILE) break;
        const at = id * PER_FILE + n++;
        stmts.addMessage.run(at, uuid, zlib.deflateRawSync(text));
        stmts.addWords.run(at, fold(text));
      }
      stmts.saveFile.run(part.atEnd ? part.size : -1, part.mtimeMs, part.readTo, n, id);
    })();
    return part.atEnd;
  }

  /** Every transcript there is was read to its end. */
  function finish() {
    if (!isComplete) { stmts.setComplete.run(); isComplete = true; }
    db.pragma('incremental_vacuum(2000)');
  }

  function counts() {
    return {
      files: db.prepare('SELECT count(*) FROM files').pluck().get(),
      messages: db.prepare('SELECT count(*) FROM messages').pluck().get(),
      bytes: fs.statSync(dbPath).size,
    };
  }

  return { open, close, remove, changed, changedIn, readSome, finish, counts, complete: () => isComplete };
}

module.exports = { createSearchIndex, isDamage };
