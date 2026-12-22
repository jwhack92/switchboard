'use strict';
// session-links.js: which session goes on from which, so that work that went on in a
// new session is one thing in the list (public/session-chains.js).
//
// Only what is sure counts, never a name or a time:
//   /clear     the terminal moved on to the new id (session-transitions.js), or the
//              note of the hook, <id>.origin.json, says which session was cleared
//   handoff    "Continue in new session" says it at the start. For older ones: the first
//              message names a handoff file, and one session wrote it last before that
//   plan       a plan accepted with a new context, seen as it happens
// A fork is a branch and goes on from nothing here. So is a copy that does not say it is
// one: it has the first message of another session, sent at the same moment. A compaction
// keeps its id.
//
// What is found is kept in the database (session-links-db.js). The past is looked
// through once for each start of the app, piece by piece, and only at sessions whose
// first message can be such a request.
//
// main.js loads this file after its reloader line: a change here needs an app restart.

const fsp = require('fs/promises');
const path = require('path');
const { headLines } = require('./session-head');
const { linesFromEnd } = require('./transcript-tail');
const { chainsOf } = require('./public/session-chains');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (id) => typeof id === 'string' && ID.test(id);

// continuePrompt() in public/ctx-handoff.js, now and as it once was.
const REQUEST = /^(?:Main session only;[^:\n]*: )?read ([^\n]+) in full before doing anything else, then continue$/i;
const MAY_BE_REQUEST = /^(?:Main session only; |read \S)/i;

const HEAD_BLOCK = 64 * 1024;
const HEAD_MOST = 4 * 1024 * 1024;
const SMALL_FILE = 1024 * 1024;
const WRITERS_READ = 30; // transcripts read for one handoff file that no note names

/** written_at of a note, seconds as the hook writes them, in milliseconds. 0: it does not say. */
const noteTime = (value) => (Number.isFinite(value) && value > 0 ? (value < 1e12 ? value * 1000 : value) : 0);

/** The handoff file a first message asks to be read, or null. */
const requestedFile = (text) => REQUEST.exec(String(text || '').trim())?.[1] || null;

const typedText = (entry) => {
  const content = entry?.message?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '';
};

/** The handoff file the first message of a transcript asks for. Null: none, or it is the message of the session it was forked from. */
function handoffFileOf(transcript) {
  for (const line of headLines(transcript, () => true, { block: HEAD_BLOCK, most: HEAD_MOST })) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.forkedFrom) return null;
    if (entry?.type !== 'user' || entry.isMeta) continue;
    return requestedFile(typedText(entry));
  }
  return null;
}

/**
 * Of each session the nearest earlier part that is still there: id -> { id, kind, gap }.
 * gap: parts in between are gone. links: rows of the database. isThere(id): the session is in the list.
 */
function nearestParts(links, isThere) {
  const byId = new Map(links.filter((link) => link.continues).map((link) => [link.sessionId, link]));
  const found = new Map();
  for (const { sessionId, kind } of byId.values()) {
    if (!isThere(sessionId)) continue;
    const passed = new Set([sessionId]);
    let from = byId.get(sessionId).continues;
    while (from && !isThere(from) && !passed.has(from)) {
      passed.add(from);
      from = byId.get(from)?.continues;
    }
    if (from && !passed.has(from)) found.set(sessionId, { id: from, kind, gap: passed.size > 1 });
  }
  return found;
}

/**
 * db             { listSessionLinks, putSessionLink, copyStar, copyLabels, copyKeepCopy, getAllMeta }
 * sessions()     the indexed sessions (getAllCached of db.js)
 * gone()         those of which only the copy is left (session-keep.js): they are in the list too
 * notesDir()     the folder of the ctx-handoff hook
 * handoffsDir    where the hook lists the last handoffs of each project
 * readNote(id)   the note of a session /clear began, or null
 * isRunning(id)
 * found()        links were added: the lists look different now
 * pinned(id)     this part has a pin, or "Keep a copy", that the user did not click
 */
function createSessionLinks({ projectsDir, notesDir, handoffsDir, db, sessions, gone = () => [], readNote, isRunning, log, found, pinned = () => {}, platform = process.platform, pause = () => new Promise(setImmediate) }) {
  const seen = new Set(); // sessions whose first message was looked at in this run
  let looking = null, again = false, closed = false, lookedAt = null;

  const sameFile = (file) => { const name = file.replace(/\\/g, '/'); return platform === 'win32' ? name.toLowerCase() : name; };

  /** The new part takes the pin over, as after a /clear. */
  function record(sessionId, from, kind) {
    if (!isId(sessionId) || !isId(from) || sessionId === from) return false;
    db.putSessionLink(sessionId, from, kind);
    if (db.copyStar(from, sessionId)) pinned(sessionId);
    log.info(`[links] ${sessionId} goes on from ${from} (${kind})`);
    return true;
  }

  const clearedBy = (note, id) => (note && typeof note === 'object' && note.source === 'clear' && note.session_id === id
    && isId(note.cleared_from) && note.cleared_from !== id ? note.cleared_from : null);

  /** A terminal moved on to another id (rekey in session-transitions.js). */
  function moved(oldId, newId, kind) {
    if (kind === 'fork') { db.putSessionLink(newId, null, 'fork'); return; }
    if (kind !== 'clear') { record(newId, oldId, 'plan'); return; }
    const linked = new Set(db.listSessionLinks().map((link) => link.sessionId));
    // Two /clear right after each other: the terminal went on from the last one, which the list may never have shown.
    let from = clearedBy(readNote(newId), newId) || oldId;
    for (let id = newId; from; ) {
      record(id, from, 'clear');
      linked.add(id);
      id = from;
      from = linked.has(id) ? null : clearedBy(readNote(id), id);
    }
  }

  /** A new session was started by the app, with these options. */
  function started(sessionId, options) {
    if (options?.forkFrom) db.putSessionLink(sessionId, null, 'fork');
    else if (options?.goesOnFrom && record(sessionId, options.goesOnFrom, 'handoff')) {
      // What the user gave the work besides its pin, as after a /clear (session-transitions.js).
      db.copyLabels(options.goesOnFrom, sessionId);
      if (db.copyKeepCopy(options.goesOnFrom, sessionId)) pinned(sessionId);
    }
  }

  // --- The past ---

  async function readSmall(file) {
    try {
      if ((await fsp.stat(file)).size > SMALL_FILE) return null;
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch { return null; }
  }
  const namesIn = (dir) => fsp.readdir(dir).catch(() => []);

  /** Links by the notes of /clear, of sessions that have none yet. */
  async function byNotes(names, linked) {
    const links = [];
    for (const name of names) {
      const id = name.endsWith('.origin.json') ? name.slice(0, -'.origin.json'.length) : '';
      if (!isId(id) || linked.has(id)) continue;
      const from = clearedBy(await readSmall(path.join(notesDir(), name)), id);
      if (from) links.push({ id, from, kind: 'clear' });
      if (closed) break;
    }
    return links;
  }

  /** What the hook has written down: handoff file -> the sessions that wrote it. */
  async function writersByNotes(names) {
    const writers = new Map(); // file -> Map of session id -> when it wrote it, the first time noted; 0: not said
    const add = (file, id, writtenAt) => {
      if (typeof file !== 'string' || !file || !isId(id)) return;
      const key = sameFile(file);
      if (!writers.has(key)) writers.set(key, new Map());
      const at = noteTime(writtenAt), before = writers.get(key).get(id);
      writers.get(key).set(id, before === undefined ? at : Math.min(before, at));
    };
    for (const name of names) {
      if (closed) return writers;
      if (name.endsWith('.state.json')) {
        const state = await readSmall(path.join(notesDir(), name));
        add(state?.handoff_path, name.slice(0, -'.state.json'.length), state?.written_at);
      }
    }
    const latest = path.join(handoffsDir, 'latest');
    for (const name of await namesIn(latest)) {
      if (closed || !name.endsWith('.json')) continue;
      const list = await readSmall(path.join(latest, name));
      for (const one of [list?.entries, list].find(Array.isArray) || []) add(one?.path, one?.session_id, one?.written_at);
    }
    return writers;
  }

  /**
   * The session whose transcript has the last call that wrote this file before `row` began: a name
   * like HANDOFF.md is written again by one session after the other. Null too when too many could have.
   */
  async function writerByTranscripts(file, row, rows) {
    const wanted = sameFile(file), name = JSON.stringify(path.posix.basename(file.replace(/\\/g, '/'))).slice(1, -1);
    const candidates = rows
      .filter((one) => one.projectPath === row.projectPath && one.sessionId !== row.sessionId && one.created < row.created)
      .sort((a, b) => (a.modified < b.modified ? 1 : -1));
    let last = null; // { id, at }
    for (const [i, one] of candidates.entries()) {
      if (last && one.modified <= last.at) break; // it ended before that, and so did all that follow
      if (i === WRITERS_READ) return null;
      try {
        for await (const { line } of linesFromEnd(path.join(projectsDir, one.folder, `${one.sessionId}.jsonl`))) {
          if (closed) return null;
          if (!line.includes(name) || !line.includes('"Write"')) continue;
          let entry;
          try { entry = JSON.parse(line); } catch { continue; }
          const content = entry?.type === 'assistant' && entry.timestamp <= row.created ? entry.message?.content : null;
          if (Array.isArray(content) && content.some((b) => b?.type === 'tool_use' && b.name === 'Write'
            && typeof b.input?.file_path === 'string' && sameFile(b.input.file_path) === wanted)) {
            if (!last || entry.timestamp > last.at) last = { id: one.sessionId, at: entry.timestamp };
            break;
          }
        }
      } catch {} // gone meanwhile, or not to be read: it is no witness
    }
    return last && last.id;
  }

  async function byHandoffs(names, linked) {
    const rows = sessions();
    const byId = new Map(rows.map((row) => [row.sessionId, row]));
    const beginning = (row) => `${row.created}\n${row.firstPrompt}`;
    const beginnings = new Map();
    const wanted = [];
    for (const row of rows) {
      seen.add(row.sessionId);
      if (!MAY_BE_REQUEST.test(row.firstPrompt || '')) continue;
      beginnings.set(beginning(row), (beginnings.get(beginning(row)) || 0) + 1);
      if (!linked.has(row.sessionId)) wanted.push(row);
    }
    const links = [];
    let writers = null;
    for (const row of wanted) {
      await pause();
      if (closed) return [];
      const { sessionId: id } = row;
      const none = () => { links.push({ id, from: null, kind: 'none' }); };
      let file;
      try { file = handoffFileOf(path.join(projectsDir, row.folder, `${id}.jsonl`)); } catch { continue; } // looked at again with the next start
      if (!file || beginnings.get(beginning(row)) > 1) { none(); continue; }
      writers ||= await writersByNotes(names);
      const known = [...writers.get(sameFile(file)) || []].filter(([one]) => one !== id && !(byId.get(one)?.created > row.created));
      // Written after this one began, it is not what this one has read: the note is of a later handoff in the same file.
      const isLater = known.length === 1 && known[0][1] > Date.parse(row.created);
      const from = known.length > 1 ? null : known.length && !isLater ? known[0][0] : await writerByTranscripts(file, row, rows);
      if (closed) return [];
      if (from) links.push({ id, from, kind: 'handoff' }); else none();
    }
    return links;
  }

  async function lookNow() {
    const linked = new Set(db.listSessionLinks().map((link) => link.sessionId));
    const names = await namesIn(notesDir());
    const links = await byNotes(names, linked);
    for (const { id } of links) linked.add(id);
    links.push(...await byHandoffs(names, linked));
    if (closed || !links.length) return;
    // The oldest first: a pin goes along from part to part.
    const created = new Map(sessions().map((row) => [row.sessionId, row.created || '']));
    const at = ({ id }) => created.get(id) || '';
    links.sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
    // The app may have said more about one of them meanwhile.
    const now = new Set(db.listSessionLinks().map((link) => link.sessionId));
    let added = 0;
    for (const { id, from, kind } of links) {
      if (now.has(id)) continue;
      if (!from) db.putSessionLink(id, null, kind);
      else if (record(id, from, kind)) added++;
      await pause();
      if (closed) return;
    }
    if (added) found();
  }

  /** Looks for links that are not known yet. One look at a time; a wish that comes meanwhile is one more. */
  function look() {
    if (closed) return Promise.resolve();
    if (looking) { again = true; return looking; }
    looking = (async () => {
      do {
        again = false;
        try { await lookNow(); } catch (err) { if (!closed) log.warn(`[links] the look for earlier parts failed: ${err.message}`); }
      } while (again && !closed);
      looking = null;
    })();
    return looking;
  }

  // --- What the app asks ---

  /** The parts of a piece of work before this session, when this one is the newest that is not archived. */
  function partsBehind(id) {
    const links = db.listSessionLinks();
    // Asked for each of hundreds that are archived together, and most are all of their work.
    if (!links.some((link) => link.sessionId === id && link.continues)) return [];
    const rows = [...sessions(), ...gone()];
    const ids = new Set(rows.map((row) => row.sessionId));
    const goesOn = nearestParts(links, (one) => ids.has(one));
    if (!goesOn.size) return [];
    const parts = chainsOf(rows.map(({ sessionId, created }) => ({ sessionId, created, goesOn: goesOn.get(sessionId) }))).get(id);
    if (!parts) return [];
    const meta = db.getAllMeta();
    const at = parts.findIndex((part) => part.sessionId === id);
    if (parts.slice(at + 1).some((part) => !meta.get(part.sessionId)?.archived)) return [];
    return parts.slice(0, at).map((part) => part.sessionId);
  }

  const archivedWith = new Map(); // session id -> the earlier parts that were archived with it
  return {
    moved, started, look, partsBehind,
    /** The lists are there. state: another one means that more sessions may be indexed than at the last look. */
    listsRead(state) {
      if (state === lookedAt || !sessions().length) return;
      lookedAt = state;
      look();
    },
    /** Transcripts that changed: a new one can begin with a handoff somebody pasted. ids null: any. */
    changed(ids, rowOf) {
      if (!ids) { if (lookedAt !== null) look(); return; }
      for (const id of ids) {
        const row = rowOf(id);
        if (!row) { seen.delete(id); archivedWith.delete(id); continue; } // no conversation in it yet, or deleted
        if (seen.has(id)) continue;
        seen.add(id);
        if (MAY_BE_REQUEST.test(row.firstPrompt || '')) look();
      }
    },
    /** What has to be archived, or taken out of the archive, with a session: ids. A part that runs stays, and one of ownRows. */
    archiveWith(id, archived, ownRows) {
      const stays = new Set(Array.isArray(ownRows) ? ownRows : []);
      const meta = db.getAllMeta();
      const isArchived = (part) => !!meta.get(part)?.archived;
      if (archived) {
        const parts = partsBehind(id).filter((part) => !isArchived(part) && !isRunning(part) && !stays.has(part));
        archivedWith.set(id, parts);
        return parts;
      }
      const parts = archivedWith.get(id) || partsBehind(id);
      archivedWith.delete(id);
      return parts.filter(isArchived);
    },
    /** The earlier parts that are still pinned when the work is unpinned. */
    pinnedBehind(id) {
      const meta = db.getAllMeta();
      return partsBehind(id).filter((part) => meta.get(part)?.starred);
    },
    /** Nothing is written after this: the database closes. */
    close() { closed = true; },
  };
}

const ASKED_AT_ONCE = 100; // the text of a question to the token worker has a limit

/** { id: weighted tokens } of all these sessions, or null. ask: ofSessions of token-usage.js. */
async function tokensOfParts(ids, ask) {
  if (!Array.isArray(ids)) return null;
  const all = {};
  for (let i = 0; i < ids.length; i += ASKED_AT_ONCE) {
    const answer = await ask({ sessionIds: ids.slice(i, i + ASKED_AT_ONCE).join() });
    if (!answer?.weighted) return null;
    Object.assign(all, answer.weighted);
  }
  return all;
}

module.exports = { createSessionLinks, nearestParts, requestedFile, handoffFileOf, tokensOfParts };
