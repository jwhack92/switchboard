'use strict';
const fs = require('fs');
const path = require('path');
const { scanLines } = require('./jsonl-scan');
const { getHarness, DEFAULT_HARNESS } = require('./harnesses');
const { createDeflate, createInflate } = require('./small-zlib');
const { foldPlain: fold, isShort, quoted, bestMatch, inARow, numberedAt, snippetAt } = require('./search-text');
const { fits, textPoints, unmarked, WHOLE_TITLE, canBeWrong } = require('./public/search-rank');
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
 * A word of one or two characters is no trigram. The messages that hold it are those with a trigram
 * that begins with it. So that every character begins one, two spaces follow each text in the index.
 *
 * messages.id = files.id * PER_FILE + the message's number in its file. So the ids of a file follow
 * one another in the order of the conversation, and an id says which file it belongs to.
 */

const VERSION = 3;          // another number: the file is deleted and everything read again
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
    messages INTEGER NOT NULL,
    own BLOB NOT NULL              -- a bit for each message: the user wrote it
  );
  CREATE TABLE messages (id INTEGER PRIMARY KEY, uuid TEXT, text BLOB NOT NULL);
  CREATE VIRTUAL TABLE words USING fts5(text, tokenize='trigram', detail=none, content='', contentless_delete=1);
`;

/** The file cannot be trusted any more. A full disk is not that, nor is a wrong request, nor a file that a scanner holds. */
function isDamage(err) {
  return typeof err?.code === 'string' && /^(SQLITE_CORRUPT|SQLITE_NOTADB|SQLITE_IOERR_SHORT_READ|Z_)/.test(err.code);
}

const MOST_TRIGRAMS = 12;   // in one question: each more costs time and rules out little; the check in the text sees the rest

const MANY = 1e6;           // a short word with more places than this is in the newest messages of nearly every session
const LOOK_AT_NEWEST = 30;  // messages of a session, for such a word
const TEXT_COST = 100;      // to read one message costs about as much as this many places in the index
const FIRST_LOOK = 2;       // messages of a session that are read to find all words in one
const LONGER_LOOK = 10;     // the same, while at least every third message that is read has them all
const AT_ONCE = 25000;      // messages the first question about a word asks for, and hits a later one should give
const MOST_QUESTIONS = 25;  // about one word: in a very large index the questions are larger, not more

const NEAR_LOOKS = 12;      // words that are looked up in the texts for one with a typing error
const NEAR_TEXTS = 5;       // texts for each of them
const MOST_SOME = 8;        // words that are looked for one by one when no session has all

const hasBit = (bits, n) => ((bits[n >> 3] || 0) >> (n & 7)) & 1;

const trigrams = (word) => {
  const chars = [...word];
  return chars.slice(2).map((_, i) => chars.slice(i, i + 3).join(''));
};
/** The FTS5 query for messages that hold trigrams of these words, taken evenly from all of them. The words themselves may still be missing. */
function mayHold(words) {
  const all = [...new Set(words.flatMap(trigrams))];
  const some = Math.min(all.length, MOST_TRIGRAMS);
  return Array.from({ length: some }, (_, i) => quoted(all[Math.floor(i * all.length / some)])).join(' AND ');
}

/** Whether the user typed it, and not a program in the user's place: a command, a reminder, the summary of what was before. */
const isOwn = (entry, text) => (entry.type === 'user' || entry.role === 'user') && !entry.isMeta && !entry.isCompactSummary && !/^\s*<[a-z]/.test(text);

function createSearchIndex({ dbPath, projectsDir, Database = require('better-sqlite3'), now = Date.now, deflate = createDeflate(), inflate = createInflate(), many = MANY, textCost = TEXT_COST, atOnce = AT_ONCE }) {
  let db = null;
  let stmts = null;
  let isComplete = false;
  // files.id → its column `own`, once it was asked for: to read all of them takes as long as a small search.
  // This is the only one that writes the file, so what is written goes in here too.
  const ownBits = new Map();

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
      newFile: db.prepare('INSERT INTO files (path, size, mtimeMs, head, readTo, messages, own) VALUES (?, -1, 0, ?, 0, 0, zeroblob(0))'),
      saveFile: db.prepare('UPDATE files SET size = ?, mtimeMs = ?, readTo = ?, messages = ?, own = ? WHERE id = ?'),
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
    ownBits.clear();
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
      ownBits.delete(row.id);
    })();
  }

  /**
   * The transcripts of one folder that have to be read: [{ path, mtimeMs }]. ids: look only at
   * these. What is gone is dropped; a folder that cannot be read is not taken for an empty one, and
   * nothing is dropped while the whole projects folder is away (a drive that is not there).
   */
  function changedIn(folder, ids = null) {
    if (!fs.existsSync(projectsDir)) return [];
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
        if (text.trim()) found.push({ uuid: typeof entry.uuid === 'string' ? entry.uuid : null, text, own: isOwn(entry, text) });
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
    let written = null;
    db.transaction(() => {
      let id = row?.id, n = row?.messages, bits = row?.own;
      if (!part.goesOn) {
        drop(name);
        id = Number(stmts.newFile.run(name, part.head).lastInsertRowid);
        n = 0;
        bits = Buffer.alloc(0);
      }
      const own = Buffer.alloc((Math.min(PER_FILE, n + part.found.length) + 7) >> 3);
      bits.copy(own);
      for (const { uuid, text, own: isOwnText } of part.found) {
        if (n >= PER_FILE) break;
        if (isOwnText) own[n >> 3] |= 1 << (n & 7);
        const at = id * PER_FILE + n++;
        stmts.addMessage.run(at, uuid, deflate(text));
        stmts.addWords.run(at, fold(text) + '  ');
      }
      stmts.saveFile.run(part.atEnd ? part.size : -1, part.mtimeMs, part.readTo, n, own, id);
      written = [id, own];
    })();
    ownBits.set(...written);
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
      // Not the size of the file: the newest pages may still be in the journal beside it.
      bytes: db.pragma('page_count', { simple: true }) * db.pragma('page_size', { simple: true }),
    };
  }

  // --- Searching ---

  /**
   * A connection for one search. It sees the file as it was when the search began: what is read or
   * dropped while the search gives way changes nothing in it.
   */
  function openReader() {
    const own = new Database(dbPath, { readonly: true });
    try {
      // The trigrams, and how many messages hold each. In no file: a view of `words`.
      own.exec("CREATE VIRTUAL TABLE temp.trigrams USING fts5vocab('main', 'words', 'row'); BEGIN");
      return {
        files: own.prepare('SELECT id, path, messages FROM files ORDER BY id DESC'),
        own: () => own.prepare('SELECT own FROM files WHERE id = ?').pluck(),
        // For a word with a typing error alone: each takes as long to prepare as a small search does.
        some: () => own.prepare('SELECT rowid FROM words WHERE words MATCH ? LIMIT ?').pluck(),
        held: () => own.prepare('SELECT doc FROM trigrams WHERE term = ?').pluck(),
        message: own.prepare('SELECT uuid, text FROM messages WHERE id = ?'),
        // Upwards: FTS5 begins at the first bound then. Downwards it walks all that is above the last one.
        holding: own.prepare('SELECT rowid FROM words WHERE words MATCH ? AND rowid BETWEEN ? AND ? ORDER BY rowid').pluck(),
        // A short word is the beginning of a trigram; no character comes after U+10FFFF.
        beginning: own.prepare('SELECT term, doc FROM trigrams WHERE term >= ? AND term < ? || char(1114111)'),
        close: () => own.close(),
      };
    } catch (err) {
      own.close();
      throw err;
    }
  }

  /**
   *   words     from wordsOf(), one at the least
   *   paths     the sessions to look at, "folder/id"; a place is a position in this list
   *   inTitle   for each word the places whose title holds it. Two words that differ in their accents alone
   *             are one in the index, and each keeps its own places
   *   numbered  the word ends in a number, and only that whole number counts: numberedAt() in
   *             search-text.js. One word at a time.
   *   points    what the title and the like are worth, for each place (titlePoints() in public/search-rank.js).
   *             Then the places come in the order of their worth, with it as `points`, and a message of
   *             the user goes before a newer one of Claude. Without it: in the order of `paths`
   *   some      sessions with most of the words, for when none has all
   *   near      nothing but these words: { instead: [] } answers for each what it was meant to be:
   *             itself when it is in a text, null when nothing is near
   *   passages  for how many of the matches, from the front, to say where the match is
   * Returns { places, passages }. places: every session that holds all the words, each word in the
   * title or in any message, in the order of `paths`. passages: for the first of them { uuid, find,
   * snippet }: a message, what to look for in it, a line of it. Null when only the title matches.
   *
   * It yields when isOver() says that its turn is over. One question to SQLite cannot be
   * interrupted, so holding() asks in parts. Whoever stops asking calls return(), which closes its
   * connection.
   */
  function* search(request, isOver = () => false) {
    const reader = openReader();
    try {
      return yield* (request.near ? nearIn(reader, request.near, isOver) : searchIn(reader, request, isOver));
    } finally {
      reader.close();
    }
  }

  /** What words were meant to be that are in no message: one letter wrong, missing or too many, or two that changed places. */
  function* nearIn(reader, words, isOver) {
    const known = new Map();
    const some = reader.some(), held = reader.held();
    const docs = (trigram) => {
      if (!known.has(trigram)) known.set(trigram, held.get(trigram) || 0);
      return known.get(trigram);
    };
    const fewest = (word) => {
      let least = Infinity;
      for (const one of trigrams(word)) { least = Math.min(least, docs(one)); if (!least) break; }
      return least;
    };
    /** How often it stands in a few of the texts that may hold it, those with the whole word counted more. */
    function* standsIn(word) {
      let n = 0;
      for (const id of some.all(mayHold([word]), NEAR_TEXTS)) {
        if (isOver()) yield;
        n += fits(fold(inflate(reader.message.get(id).text)), word);
      }
      return n;
    }
    const instead = [];
    for (const word of words) {
      if (isShort(word) || (fewest(word) && (yield* standsIn(word)))) { instead.push(word); continue; }
      if (!canBeWrong(word)) { instead.push(null); continue; }
      const letters = new Set('abcdefghijklmnopqrstuvwxyz' + word);
      const tries = new Set();
      for (let i = 1; i <= word.length; i++) { // the first letter is hardly ever the wrong one
        const before = word.slice(0, i), after = word.slice(i);
        if (after.length > 1) tries.add(before + after[1] + after[0] + after.slice(2));
        if (after) tries.add(before + after.slice(1));
        for (const letter of letters) { tries.add(before + letter + after); if (after) tries.add(before + letter + after.slice(1)); }
      }
      if (isOver()) yield;
      const there = [];
      for (const one of tries) {
        const n = one === word || one.length < 4 ? 0 : fewest(one);
        if (n) there.push({ one, n });
        if (isOver()) yield;
      }
      let best = null;
      for (const { one, n } of there.sort((a, b) => b.n - a.n).slice(0, NEAR_LOOKS)) {
        const stands = yield* standsIn(one);
        // The whole words first, and of those the one in most messages.
        if (stands && (!best || stands > best.stands || (stands === best.stands && n > best.n))) best = { one, n, stands };
      }
      instead.push(best && best.one);
    }
    return { places: [], passages: [], instead };
  }

  function* searchIn(reader, { words: typed, paths, inTitle, passages = 0, numbered = false, points = null, some = false }, isOver) {
    const words = typed.map(unmarked);   // as the index has them
    const placeOf = new Map(paths.map((name, place) => [name, place]));
    const placeOfFile = new Map();   // files.id → place
    const fileAt = new Map();        // place → its row of files
    const files = reader.files.all();
    for (const file of files) {
      const place = placeOf.get(file.path);
      if (place === undefined) continue;
      placeOfFile.set(file.id, place);
      fileAt.set(place, file);
    }
    const placeAt = (id) => placeOfFile.get(Math.floor(id / PER_FILE));
    let ownStmt = null;
    function isOwn(id) {
      const file = Math.floor(id / PER_FILE);
      if (!ownBits.has(file)) ownBits.set(file, (ownStmt ||= reader.own()).get(file));
      return !!hasBit(ownBits.get(file), id % PER_FILE);
    }
    /** Which messages to go through one after the other: with an order by worth those of the user first. */
    const ROUNDS = points ? [isOwn, (id) => !isOwn(id)] : [() => true];

    function messageAt(id) {
      const row = reader.message.get(id);
      if (!row) throw Object.assign(new Error('the index names a message that is not there'), { code: 'SQLITE_CORRUPT' });
      return { uuid: row.uuid, text: inflate(row.text) };
    }
    const foldedAt = (id) => fold(messageAt(id).text);

    const part = Math.max(atOnce, files.reduce((sum, file) => sum + file.messages, 0) / MOST_QUESTIONS);
    /**
     * The ids for an FTS5 query in the files of these places, the highest first; some may be of files
     * between them. One question is about a part of the files, a larger part where hits are few.
     * rows: there are no more hits than this.
     */
    function* holding(query, places, rows = Infinity) {
      const found = [];
      let most = rows > part * 4 ? part : Infinity;   // few are read sooner in one go
      for (let next = 0; ;) {
        let from = null, to = 0, messages = 0, between = 0;
        for (; next < files.length; next++) {
          const { id, messages: n } = files[next];
          if (!places.has(placeOfFile.get(id))) { between += n; continue; }
          if (from === null) to = id * PER_FILE + PER_FILE - 1;
          else if (messages + between + n > most) break;
          else messages += between;
          from = id * PER_FILE;
          messages += n;
          between = 0;
        }
        if (from === null) return found;
        if (isOver()) yield;
        // As BigInt, see drop().
        const ids = reader.holding.all(query, BigInt(from), BigInt(to));
        most = Math.max(most, Math.min(most * 8, messages * atOnce / Math.max(1, ids.length)));
        for (let i = ids.length - 1; i >= 0; i--) found.push(ids[i]);
      }
    }

    /** The trigrams that begin with a short word, and in how many places those are. It stops counting after `most`. */
    function* beginning(word, most) {
      const terms = [];
      let inIndex = 0;
      for (const { term, doc } of reader.beginning.iterate(word, word)) {
        terms.push({ term, doc });
        inIndex += doc;
        if (inIndex > most) break;
        if (isOver()) yield;
      }
      return { terms, inIndex };
    }
    const shorts = new Map();
    for (const word of words) if (isShort(word)) shorts.set(word, yield* beginning(word, many));

    /** The newest message of each of these sessions that holds a word of one or two characters: place → id. */
    function* newestShort(word, places) {
      const newest = new Map();
      function* lookAt(place, from, to) {
        const { id } = fileAt.get(place);
        for (let n = from; n >= to; n--) {
          if (isOver()) yield;
          if (foldedAt(id * PER_FILE + n).includes(word)) { newest.set(place, id * PER_FILE + n); return; }
        }
      }
      let left = [...places].filter((place) => fileAt.has(place));
      let { terms, inIndex } = shorts.get(word);
      if (inIndex > many) {
        let more = 0;
        const deeper = [];
        for (const place of left) {
          const { messages } = fileAt.get(place);
          yield* lookAt(place, messages - 1, Math.max(0, messages - LOOK_AT_NEWEST));
          if (newest.has(place) || messages <= LOOK_AT_NEWEST) continue;
          more += messages - LOOK_AT_NEWEST;
          deeper.push(place);
        }
        if (!deeper.length) return newest;
        left = deeper;
        ({ terms, inIndex } = yield* beginning(word, Infinity));
        if (more * textCost < inIndex) {
          for (const place of left) yield* lookAt(place, fileAt.get(place).messages - LOOK_AT_NEWEST - 1, 0);
          return newest;
        }
      }
      const wanted = new Set(left);
      for (const { term, doc } of terms) {
        for (const id of yield* holding(quoted(term), wanted, doc)) {
          const place = placeAt(id);
          if (wanted.has(place) && !(newest.get(place) >= id)) newest.set(place, id);
        }
      }
      return newest;
    }

    /** The messages that may hold all of the words, a session's newest first: something to go through again and again. */
    function* candidates() {
      const long = words.filter((w) => !isShort(w));
      const ids = long.length ? yield* holding(mayHold(long), all) : null;
      const startOf = new Map();   // files.id → where its messages begin in `held`
      let messages = 0;
      for (const file of fileAt.values()) { startOf.set(file.id, messages); messages += file.messages; }
      const slot = (id) => startOf.get(Math.floor(id / PER_FILE)) + id % PER_FILE;
      const held = new Uint8Array(messages);   // how many of the short words asked for so far a message holds
      let asked = 0;
      for (const { terms, inIndex } of shorts.values()) {
        if (inIndex > many || (ids && ids.length * textCost < inIndex)) continue;   // the text says it
        for (const { term, doc } of terms) {
          for (const id of yield* holding(quoted(term), all, doc)) if (held[slot(id)] === asked) held[slot(id)]++;
        }
        asked++;
      }
      if (ids) return asked ? ids.filter((id) => held[slot(id)] === asked) : ids;
      return { *[Symbol.iterator]() {
        for (const { id, messages: n } of fileAt.values()) {
          for (let at = id * PER_FILE + n - 1; at >= id * PER_FILE; at--) if (held[slot(at)] === asked) yield at;
        }
      } };
    }

    const all = new Set(paths.keys());
    const together = new Map();  // place → the newest message that holds every word
    const mayBeTogether = words.length > 1 && !some ? yield* candidates() : [];
    const row = points && words.length > 1 ? inARow(words) : null;
    const rows = new Set();      // places whose message in `together` has the words one after the other
    /** Looks for `together` in these sessions, in at most so many messages of each; in up to `longer` while that finds them. */
    function* lookTogether(places, most, longer = most) {
      for (const goes of ROUNDS) yield* lookRound(goes, places, most, longer);
    }
    function* lookRound(goes, places, most, longer) {
      const looked = new Map();
      let read = 0;
      for (const id of mayBeTogether) {
        const place = placeAt(id);
        if (!places.has(place) || together.has(place) || !goes(id)) continue;
        const before = looked.get(place) || 0;
        if (before >= (together.size * 3 >= read ? longer : most)) continue;
        read++;
        looked.set(place, before + 1);
        if (isOver()) yield;
        const text = foldedAt(id);
        if (!words.every((w) => text.includes(w))) continue;
        together.set(place, id);
        if (row?.test(text)) rows.add(place);
      }
    }

    // Words that are nearly everywhere are often in one message: then one text says it for all of them.
    yield* lookTogether(all, FIRST_LOOK, LONGER_LOOK);
    let left = new Set([...all].filter((place) => !together.has(place)));
    const hit = new Map();       // place → the newest message with the longest word that is in the text
    /** A message with this word of each of these sessions: place → id. */
    function* textsWith(word, places) {
      if (isShort(word)) return yield* newestShort(word, places);
      const inText = new Map();
      const ids = yield* holding(mayHold([word]), places);
      for (const goes of ROUNDS) {
        for (const id of ids) {
          const place = placeAt(id);
          if (!places.has(place) || inText.has(place) || !goes(id)) continue;
          if (isOver()) yield;
          const text = foldedAt(id);
          if (numbered ? numberedAt(text, word) !== -1 : text.includes(word)) inText.set(place, id);
        }
      }
      return inText;
    }
    // Each with its own titles: "ae" and "aé" are the same word here, so a word does not say which one it was.
    const longestFirst = words.map((word, n) => ({ word, titled: new Set(inTitle[n]) })).sort((a, b) => b.word.length - a.word.length);
    const count = new Map();     // for `some`: place → how many of the words it has
    if (some) {
      left = new Set();
      for (const { word, titled } of longestFirst.slice(0, MOST_SOME)) {
        if (isOver()) yield;
        const inText = yield* textsWith(word, all);
        for (const [place, id] of inText) if (!hit.has(place)) hit.set(place, id);
        for (const place of new Set([...inText.keys(), ...titled])) count.set(place, (count.get(place) || 0) + 1);
      }
      const most = Math.max(...count.values(), 0);
      if (most * 2 >= Math.min(words.length, MOST_SOME)) left = new Set([...count].filter(([, n]) => n === most).map(([place]) => place));
    } else {
      for (const { word, titled } of longestFirst) {
        if (!left.size) break;
        if (isOver()) yield;
        const inText = yield* textsWith(word, left);
        for (const [place, id] of inText) if (!hit.has(place)) hit.set(place, id);
        left = new Set([...left].filter((place) => inText.has(place) || titled.has(place)));
      }
    }

    const worth = new Map();
    if (points) {
      for (const place of [...left, ...together.keys()]) {
        const id = together.get(place) ?? hit.get(place);
        // Where the title says it all, the text adds nothing: of two such sessions the newer one is first.
        const inText = points[place] >= WHOLE_TITLE || id === undefined ? 0
          : textPoints({ all: together.has(place) || words.length === 1, own: isOwn(id), inARow: rows.has(place) });
        worth.set(place, points[place] + inText);
      }
    }
    const places = [...left, ...together.keys()].sort((a, b) => (points ? worth.get(b) - worth.get(a) : 0) || a - b);
    const shown = places.slice(0, passages);
    const apart = new Set(shown.filter((place) => !together.has(place)));
    if (apart.size) yield* lookTogether(apart, Infinity);
    const said = [];
    for (const place of shown) {
      if (isOver()) yield;
      const id = together.get(place) ?? hit.get(place);
      if (id === undefined) { said.push(null); continue; }
      const { uuid, text } = messageAt(id);
      const { find, at } = numbered ? { find: words[0], at: numberedAt(fold(text), words[0]) } : bestMatch(text, words);
      said.push({ uuid, find, snippet: snippetAt(text, at) });
    }
    return { places, passages: said, ...(points && { points: places.map((place) => worth.get(place)) }) };
  }

  return { open, close, remove, changed, changedIn, readSome, finish, counts, search, complete: () => isComplete };
}

module.exports = { createSearchIndex, isDamage };
