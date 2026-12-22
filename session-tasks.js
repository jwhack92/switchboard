'use strict';
// session-tasks.js: how far each running session is with its own list of tasks
// (session-tasks-read.js), for the signals that every window gets.
//
// The first reading is one from the end of the transcript, no further back than it
// has to be, so the list is there again after a restart of the app, a resume and a
// fork, which begins with a copy. /clear begins another transcript, without a list.
// From then on only what is new is read, when the watch on the projects folder
// tells of it. Nothing here has a timer, and nothing blocks: pieces, one at a time.
// While every window is minimized or hidden nothing is read: that waits for seen().

const fsp = require('fs/promises');
const path = require('path');
const { createTaskLines } = require('./session-tasks-read');

const CHUNK_BYTES = 256 * 1024;
const FIRST_STEP = 2 * 1024 * 1024;
const NO_LIST_BYTES = 32 * 1024 * 1024; // without one word of a list in so much, there is none that matters

/**
 * activeSessions   main's: id -> record (projectFolder, exited, isPlainTerminal, realSessionId)
 * isSeen()         whether a window of the app is on the screen
 * onChange(key)    tasksOf() of this session gives another answer
 */
function createSessionTasks({ projectsDir, activeSessions, log, isSeen = () => true, onChange = () => {} }) {
  const known = new WeakMap(); // record -> { id, file, offset, lines, reading, again, mustTell }
  const reported = new WeakMap(); // record -> the answer the windows have, as text
  const readings = new Set();
  let firstReadings = Promise.resolve(); // one after the other: at a start there are many
  const missed = new Set(); // transcripts that changed while no window was seen
  let isMissed = false;     // then something was asked for that is not read
  let bytes = 0;

  const isRead = (session) => !session.exited && !session.isPlainTerminal;

  /** The place of the transcript the session writes now, made anew when that is another one. */
  function placeOf(key, session, file) {
    const id = session.realSessionId || key;
    let place = known.get(session);
    if (place?.id === id && (!file || place.file === file)) return place;
    if (!file && !session.projectFolder) return null;
    // mustTell: until a new place is read there is no list, and the windows may have been told so.
    place = { mustTell: !!place, id, file: file || path.join(projectsDir, session.projectFolder, `${id}.jsonl`), offset: null, lines: createTaskLines(), reading: false, again: false };
    known.set(session, place);
    return place;
  }

  /** What the lines say, or null. The first question of a session is what has its transcript read. */
  function tasksOf(key, session) {
    if (!isRead(session)) return null;
    const had = known.get(session);
    if (!isSeen()) {
      if (had?.id === (session.realSessionId || key)) return had.lines.current();
      isMissed = true;
      return null;
    }
    const place = placeOf(key, session);
    if (place && place !== had) look(session, place);
    return place ? place.lines.current() : null;
  }

  async function readPiece(file, at, length) {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(buffer, 0, length, at);
    bytes += bytesRead;
    return buffer.subarray(0, bytesRead);
  }

  /** Gives the lines from `from` on that are whole. Returns where the next one begins. */
  async function readLines(file, from, size, onLine) {
    let next = from;
    let pieces = [];
    for (let at = from; at < size;) {
      const chunk = await readPiece(file, at, Math.min(CHUNK_BYTES, size - at));
      if (!chunk.length) break; // it became shorter meanwhile
      let start = 0;
      for (let end = chunk.indexOf(0x0A); end !== -1; end = chunk.indexOf(0x0A, start)) {
        const last = chunk.subarray(start, end);
        onLine(pieces.length ? Buffer.concat([...pieces, last]) : last);
        pieces = [];
        start = end + 1;
        next = at + start;
      }
      if (start < chunk.length) pieces.push(chunk.subarray(start));
      at += chunk.length;
    }
    return next;
  }

  async function readFirst(file, size, place) {
    for (let step = FIRST_STEP; ; step *= 4) {
      const from = Math.max(0, size - step);
      const lines = createTaskLines();
      const offset = await readLines(file, from, size, lines.onLine);
      if (from && !lines.isWhole && (lines.hasCalls || step < NO_LIST_BYTES)) continue;
      place.lines = lines;
      place.offset = offset;
      return;
    }
  }

  async function readNew(place) {
    const file = await fsp.open(place.file, 'r');
    try {
      const { size } = await file.stat();
      if (place.offset === null || size < place.offset) await readFirst(file, size, place);
      else if (size > place.offset) place.offset = await readLines(file, place.offset, size, place.lines.onLine);
    } finally {
      await file.close();
    }
  }

  /** Never rejects: the next first reading waits for this one. */
  async function read(session, place) {
    const isCurrent = () => known.get(session) === place && isRead(session);
    do {
      place.again = false;
      if (!isCurrent()) break;
      try { await readNew(place); } catch (err) {
        if (err.code === 'ENOENT') { place.offset = null; place.lines = createTaskLines(); }
        else log.warn(`[session-tasks] ${path.basename(place.file)} could not be read: ${err.message}`); // its next change tells
      }
    } while (place.again);
    place.reading = false;
    try { if (isCurrent()) report(session, place); } catch (err) { log.warn(`[session-tasks] not told: ${err.message}`); }
  }

  function look(session, place) {
    if (place.reading) { place.again = true; return; }
    place.reading = true;
    let reading;
    if (place.offset === null) reading = firstReadings = firstReadings.then(() => read(session, place));
    else reading = read(session, place);
    readings.add(reading);
    reading.finally(() => readings.delete(reading));
  }

  function report(session, place) {
    const text = JSON.stringify(place.lines.current());
    if (!place.mustTell && text === (reported.get(session) ?? 'null')) return;
    place.mustTell = false;
    reported.set(session, text);
    // It can have got another key while it was read.
    for (const [key, held] of activeSessions) if (held === session) { onChange(key); return; }
  }

  /** relative: "folder/id.jsonl", as the watch on the projects folder reports it. That of an agent is no news. */
  function noteTranscript(relative) {
    const [folder, name = '', ...below] = relative.split(/[\\/]/);
    if (!folder || below.length || !name.endsWith('.jsonl')) return;
    const id = path.basename(name, '.jsonl');
    for (const [key, session] of activeSessions) {
      if (!isRead(session) || (session.realSessionId || key) !== id) continue;
      if (!isSeen()) { missed.add(relative); return; }
      look(session, placeOf(key, session, path.join(projectsDir, folder, name)));
      return;
    }
  }

  /** The watch missed something: what is new is read everywhere. */
  function recheck() {
    if (!isSeen()) { isMissed = true; return; }
    for (const [key, session] of activeSessions) {
      const place = isRead(session) && placeOf(key, session);
      if (place) look(session, place);
    }
  }

  /** A window came on the screen. */
  function seen() {
    if (!isSeen()) return;
    const names = [...missed];
    missed.clear();
    for (const relative of names) noteTranscript(relative);
    if (isMissed) { isMissed = false; recheck(); }
  }

  return {
    tasksOf, noteTranscript, recheck, seen, bytesRead: () => bytes,
    settled: async () => { while (readings.size) await Promise.all(readings); },
  };
}

module.exports = { createSessionTasks, FIRST_STEP, NO_LIST_BYTES };
