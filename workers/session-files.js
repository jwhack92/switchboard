'use strict';
// The files that sessions touched, read out of their transcripts, and which of
// them two running sessions changed. A thread of its own, started and ended by
// session-files.js in the root.
//
//   main -> worker  { type: 'running', sessions: [{ id, dir }], again }   all of them, at every change;
//                                                       again: changes were missed
//                   { type: 'changed', transcripts: [{ id, dir, file, relative }] }
//                   { type: 'list', ask, id, dir }
//   worker -> main  { type: 'list', ask, list | error }
//                   { type: 'touched', ids }       sessions with more calls than before
//                   { type: 'overlaps', overlaps } see overlapsNow(); only when it is another answer
//
// dir is the transcript's path without .jsonl: the folder of the session's agents.
// Requiring this file outside a worker does nothing but give createFilesOfSessions.

const fs = require('fs');
const { parentPort, isMainThread } = require('worker_threads');
const { createFileCalls } = require('../session-files-read');
const { fileKey } = require('../file-identity');
const { filesOf } = require('../session-agents');
const { classifyPath } = require('../token-usage-parse');

/** Another session's change counts for this long. */
const RECENT_MS = 60 * 60 * 1000;
/** And this far back a running session's own changes are looked for at its start. */
const OWN_MS = 24 * 60 * 60 * 1000;
const EVENTS_PER_FILE = 50;

function createFilesOfSessions({ post, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const sessions = new Map(); // id -> { id, dir, readers: Map(transcript -> reader) }
  let running = new Set();
  let sent = '{}';
  let timer = null;

  // Asking the disk where a path leads is kept for one message: a link can be changed.
  let keys = new Map();
  const keyOf = (path) => {
    if (!keys.has(path)) keys.set(path, fileKey(path));
    return keys.get(path);
  };

  function sessionOf(id, dir) {
    let session = sessions.get(id);
    if (!session || session.dir !== dir) sessions.set(id, session = { id, dir, readers: new Map() });
    return session;
  }

  /** Reads what is new in one transcript. whole: from its beginning. */
  function readOne(session, file, agentKey, whole) {
    let reader = session.readers.get(file);
    if (!reader || (whole && !reader.whole)) session.readers.set(file, reader = createFileCalls(file, { agentKey, keyOf }));
    try {
      return reader.read(whole ? {} : { since: now() - OWN_MS });
    } catch (err) {
      if (err.code === 'ENOENT') session.readers.delete(file);
      return false; // cut short while it was read: its next change tells
    }
  }

  async function readAll(session, whole) {
    const agents = await filesOf(session.dir);
    let more = readOne(session, session.dir + '.jsonl', null, whole);
    for (const { file, key } of agents) more = readOne(session, file, key, whole) || more;
    return more;
  }

  const callsOf = (session) => [...session.readers.values()].flatMap((reader) => reader.calls);
  const birthOf = (session) => session.readers.get(session.dir + '.jsonl')?.birthMs ?? Infinity;

  /**
   * key -> Map(session id -> time of its last change), of the running sessions and `more`.
   * A fork begins with a copy of the conversation it comes from, calls and all: a call belongs to
   * the session that is older.
   */
  function changesByFile(more) {
    const all = [...sessions.values()].filter((s) => running.has(s.id) || s === more).sort((a, b) => birthOf(a) - birthOf(b));
    const taken = new Set();
    const files = new Map();
    for (const session of all) {
      const mine = [];
      for (const call of callsOf(session)) {
        if (call.kind === 'read' || taken.has(call.id)) continue;
        mine.push(call.id);
        if (!files.has(call.key)) files.set(call.key, new Map());
        const last = files.get(call.key);
        last.set(session.id, Math.max(last.get(session.id) || 0, call.ms));
      }
      for (const id of mine) taken.add(id);
    }
    return files;
  }

  /** The other running sessions that changed the file in the last hour, the latest first. */
  const othersAt = (last, id) => [...last || []]
    .filter(([other, ms]) => other !== id && running.has(other) && ms > now() - RECENT_MS)
    .map(([sessionId, ms]) => ({ sessionId, ms })).sort((a, b) => b.ms - a.ms);

  /** { session id: [{ path, others }] }, of the files a running session changed too. */
  function overlapsNow() {
    const overlaps = {};
    let next = Infinity; // the time of the change that stops counting first
    const files = changesByFile();
    const shared = new Set();
    for (const [key, last] of files) if (last.size > 1) shared.add(key);
    if (shared.size) {
      for (const id of running) {
        const session = sessions.get(id);
        const paths = new Map();
        for (const call of session ? callsOf(session) : []) if (call.kind !== 'read' && shared.has(call.key)) paths.set(call.key, call.path);
        for (const [key, path] of paths) {
          const others = files.get(key).has(id) ? othersAt(files.get(key), id) : [];
          if (!others.length) continue;
          (overlaps[id] ||= []).push({ path, others });
          next = Math.min(next, ...others.map((other) => other.ms));
        }
      }
    }
    return { overlaps, next };
  }

  function tellOverlaps() {
    clearTimer(timer);
    timer = null;
    const { overlaps, next } = overlapsNow();
    if (next < Infinity) timer = setTimer(tellOverlaps, Math.max(1000, next + RECENT_MS - now()));
    const text = JSON.stringify(overlaps);
    if (text === sent) return;
    sent = text;
    post({ type: 'overlaps', overlaps });
  }

  async function setRunning(list, again) {
    const ids = new Set(list.map((s) => s.id));
    for (const { id, dir } of list) {
      if (!again && running.has(id) && sessions.get(id)?.dir === dir) continue;
      await readAll(sessionOf(id, dir), false);
    }
    // One that has ended keeps nothing here. Its panel, if one is open, reads it again.
    for (const id of running) if (!ids.has(id)) sessions.delete(id);
    running = ids;
    tellOverlaps();
  }

  function changed(transcripts) {
    const touched = new Set();
    for (const { id, dir, file, relative } of transcripts) {
      const is = classifyPath(relative);
      if (!is) continue;
      const agentKey = is.agentId && (is.wfId ? `${is.wfId}/${is.agentId}` : is.agentId);
      const session = sessionOf(id, dir);
      const main = session.readers.get(dir + '.jsonl');
      if (readOne(session, file, agentKey, !!main?.whole)) touched.add(id);
    }
    if (!touched.size) return;
    post({ type: 'touched', ids: [...touched] });
    tellOverlaps();
  }

  async function listOf(id, dir) {
    if (!fs.existsSync(dir + '.jsonl')) return { files: [] };
    const session = sessionOf(id, dir);
    await readAll(session, true);
    const others = changesByFile(session);
    const files = new Map();
    for (const call of callsOf(session)) {
      let file = files.get(call.key);
      if (!file) files.set(call.key, file = { path: call.path, ms: 0, counts: {}, agent: false, changed: false, events: [], others: othersAt(others.get(call.key), id) });
      file.counts[call.kind] = (file.counts[call.kind] || 0) + 1;
      if (call.ms >= file.ms) { file.ms = call.ms; file.path = call.path; }
      if (call.kind !== 'read') file.changed = true;
      if (call.agent) file.agent = true;
      file.events.push({ id: call.id, kind: call.kind, ms: call.ms, agent: call.agent, agentKey: call.agentKey });
    }
    const list = [...files.values()].sort((a, b) => b.ms - a.ms);
    for (const file of list) {
      const changes = file.events.filter((e) => e.kind !== 'read');
      file.changedMs = Math.max(0, ...changes.map((e) => e.ms));
      file.changedByAgent = changes.some((e) => e.agent);
      file.events = file.events.sort((a, b) => b.ms - a.ms).slice(0, EVENTS_PER_FILE);
    }
    return { files: list };
  }

  async function run(msg) {
    keys = new Map();
    if (msg.type === 'running') await setRunning(msg.sessions, msg.again);
    else if (msg.type === 'changed') changed(msg.transcripts);
    else if (msg.type === 'list') {
      try { post({ type: 'list', ask: msg.ask, list: await listOf(msg.id, msg.dir) }); }
      catch (err) { post({ type: 'list', ask: msg.ask, error: err.message }); }
    }
  }

  // One after the other: a message must not meet a session that is half read.
  let last = Promise.resolve();
  return { handle: (msg) => (last = last.then(() => run(msg))) };
}

module.exports = { createFilesOfSessions, RECENT_MS, OWN_MS };

if (!isMainThread && parentPort) {
  const { handle } = createFilesOfSessions({ post: (msg) => parentPort.postMessage(msg) });
  parentPort.on('message', handle);
}
