'use strict';
// The files that sessions touched, read out of their transcripts, and which of
// them two running sessions changed. A thread of its own, started and ended by
// session-files.js in the root.
//
//   main -> worker  { type: 'running', sessions: [{ id, dir }], again }   all of them, at every change;
//                                                       again: changes were missed
//                   { type: 'changed', transcripts: [{ id, dir, file, relative }] }
//                   { type: 'list', ask, id, dir }
//                   { type: 'changed-by', ask, root, roots, files, paths, sessions, again }  see changedBy()
//                   { type: 'turn', ask, id, dir }  see turnOf()
//                   { type: 'away', ask, id, dir, since }  see awayOf()
//                   { type: 'away-answer', ask, id, dir, since }  see awayAnswerOf()
//                   { type: 'limit', ask, id, dir }   whether it stopped at a limit of the plan (session-limit.js)
//                   { type: 'attempt', ask, id, dir }   what it said last and how long it worked (session-attempt-read.js)
//                   { type: 'last-done', ask, id, dir }   what it was at before that (session-limit.js)
//                   { type: 'pushed', ask, id, dir, since }   whether it pushed since then (session-pushed-read.js)
//                   { type: 'context-end', ask, id, dir }   how full its context was at the end (session-context-end.js)
//                   { type: 'compacted-end', ask, dir }   when it was compacted, if that came after its last answer (the same file)
//                   { type: 'asked', ask, id, dir }   what the user asked last, and what it does now (session-asked-read.js), and its last tests
//                   { type: 'now', ask, dir }   Claude's last words, and what it does now (session-now-read.js)
//                   { type: 'standing', ask, dir }   what was said last, for the text on its card (session-standing-read.js)
//                   { type: 'compact-facts', ask, dir, known }   where it compacts (session-compact-read.js)
//                   { type: 'first-asked', ask, dir }   the message it began with (session-first-read.js)
//                   { type: 'last-typed', ask, dir }   the message the user sent last (session-last-read.js)
//                   { type: 'last-answer', ask, dir }   its last answer, to take it to another session (session-last-answer.js)
//                   { type: 'committed-by', ask, commits, roots, sessions }  see session-commits-read.js
//                   { type: 'file-changes', ask, page, file, roots, sessions }  see session-file-changes.js; the next one of a page ends it
//                   { type: 'work', ask, id, dir, own }, { type: 'work-changes', ask, id, dir, root, files }  see work-page-facts.js
//                   { type: 'keep', ids }           of the sessions read for 'changed-by', those still wanted
//   worker -> main  { type: 'list', ask, list | error }  the answer to whatever has an ask
//                   { type: 'touched', ids }       sessions with more calls than before
//                   { type: 'changed', ids }       those of them that changed a file, and new ones that did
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
const { sessionsNear, changedByOf, listedOf } = require('../session-changed-by');
const { lastTurn } = require('../session-turn-read');
const { lastSaid, lastAnswer, hasMore } = require('../session-away-read');
const { readAttempt } = require('../session-attempt-read');
const { limitAtEnd, lastDone } = require('../session-limit');
const { pushedSince } = require('../session-pushed-read');
const { contextAtEnd, compactedAtEnd } = require('../session-context-end');
const { lastAsked } = require('../session-asked-read');
const { lastNow } = require('../session-now-read');
const { standingOf } = require('../session-standing-read');
const { compactFacts } = require('../session-compact-read');
const { firstAsked } = require('../session-first-read');
const { lastTyped } = require('../session-last-read');
const { lastAnswerOf } = require('../session-last-answer');
const { changesOfFile } = require('../session-file-changes');
const { lastTests } = require('../session-tests-read');
const { committedBy } = require('../session-commits-read');
const { createWorkFacts } = require('../work-page-facts');

/** Another session's change counts for this long. */
const RECENT_MS = 60 * 60 * 1000;
/** And this far back a running session's own changes are looked for at its start. */
const OWN_MS = 24 * 60 * 60 * 1000;
const EVENTS_PER_FILE = 50;
/** Sessions that do not run and that a page asked for: the ones asked for last, for the pages that are still open. */
const ASKED_KEPT = 4;

function createFilesOfSessions({ post, keyFor = fileKey, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const sessions = new Map(); // id -> { id, dir, readers: Map(transcript -> reader), looked: read whole for changedBy() }
  let running = new Set();
  let sent = '{}';
  let timer = null;

  // Asking the disk where a path leads is kept for one message: a link can be changed.
  let keys = new Map();
  const keyOf = (path) => {
    if (!keys.has(path)) keys.set(path, keyFor(path));
    return keys.get(path);
  };

  function sessionOf(id, dir) {
    let session = sessions.get(id);
    if (!session || session.dir !== dir) session = { id, dir, readers: new Map() };
    sessions.delete(id);
    sessions.set(id, session); // the one used last at the end
    return session;
  }

  /** This thread runs for days, and each session it knows is kept with every call it made. */
  function letGo() {
    const others = [...sessions.values()].filter((session) => !running.has(session.id) && !session.looked);
    for (const { id } of others.slice(0, -ASKED_KEPT)) sessions.delete(id);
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
   * key -> Map(session id -> time of its last change), of the sessions in `list`.
   * A fork begins with a copy of the conversation it comes from, calls and all: a call belongs to
   * the session that is older.
   */
  function changesByFile(list) {
    const all = [...list].sort((a, b) => birthOf(a) - birthOf(b));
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

  const runningOnes = (more) => [...sessions.values()].filter((s) => running.has(s.id) || s === more);

  /** The other running sessions that changed the file in the last hour, the latest first. */
  const othersAt = (last, id) => [...last || []]
    .filter(([other, ms]) => other !== id && running.has(other) && ms > now() - RECENT_MS)
    .map(([sessionId, ms]) => ({ sessionId, ms })).sort((a, b) => b.ms - a.ms);

  /** { session id: [{ path, others }] }, of the files a running session changed too. */
  function overlapsNow() {
    const overlaps = {};
    let next = Infinity; // the time of the change that stops counting first
    const files = changesByFile(runningOnes());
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
    const more = [];
    for (const { id, dir } of list) {
      if (!again && running.has(id) && sessions.get(id)?.dir === dir) continue;
      const session = sessionOf(id, dir);
      const had = callsOf(session).length;
      await readAll(session, false);
      // What a new session did first is read here, and not told of by 'changed'.
      if (callsOf(session).slice(had).some((call) => call.kind !== 'read')) more.push(id);
    }
    // One that has ended keeps nothing here. Its panel, if one is open, reads it again.
    for (const id of running) if (!ids.has(id) && !sessions.get(id)?.looked) sessions.delete(id);
    running = ids;
    if (more.length) post({ type: 'changed', ids: more });
    tellOverlaps();
  }

  function changed(transcripts) {
    const touched = new Set();
    const more = new Set();
    for (const { id, dir, file, relative } of transcripts) {
      const is = classifyPath(relative);
      if (!is) continue;
      const agentKey = is.agentId && (is.wfId ? `${is.wfId}/${is.agentId}` : is.agentId);
      const session = sessionOf(id, dir);
      const main = session.readers.get(dir + '.jsonl');
      const had = session.readers.get(file)?.calls.length || 0;
      if (!readOne(session, file, agentKey, !!main?.whole)) continue;
      touched.add(id);
      const { calls } = session.readers.get(file);
      if (calls.length < had || calls.slice(had).some((call) => call.kind !== 'read')) more.add(id);
    }
    if (!touched.size) return;
    post({ type: 'touched', ids: [...touched] });
    if (more.size) post({ type: 'changed', ids: [...more] });
    tellOverlaps();
  }

  async function listOf(id, dir) {
    if (!fs.existsSync(dir + '.jsonl')) return { files: [] };
    const session = sessionOf(id, dir);
    await readAll(session, true);
    const others = changesByFile(runningOnes(session));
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

  /**
   * Which sessions changed the files git lists (session-changed-by.js): { by, listed, left, ids }.
   *   listed  which of the files are among `paths`
   *   ids     the sessions that were looked at; left: how many were not
   * A session is read whole once, and from then on what 'changed' tells of; with `again` whatever is new.
   */
  async function changedBy({ root, roots, files, paths, sessions: known, again }) {
    const { used, left } = sessionsNear(known, roots, keyOf);
    const looked = [];
    for (const { id, dir } of used) {
      const session = sessionOf(id, dir);
      looked.push(session);
      if (session.looked && !again) continue;
      await readAll(session, true);
      session.looked = true;
    }
    return {
      by: changedByOf({ root, files, changes: changesByFile(looked), keyOf }),
      listed: listedOf({ root, files, paths, keyOf }), left, ids: used.map(({ id }) => id),
    };
  }

  /** The files the last turn of a session changed: { state, startMs, endMs, files }, or null without a turn. */
  async function turnOf(id, dir) {
    const file = dir + '.jsonl';
    if (!fs.existsSync(file)) return null;
    const turn = lastTurn(file);
    if (!turn) return null;
    const own = createFileCalls(file, { keyOf });
    own.read({ at: turn.at });
    return { state: turn.state, startMs: turn.startMs, endMs: turn.endMs, files: await filesSince(dir, own.calls, turn.startMs) };
  }

  /** The files changed by these calls of a session and by those of its agents from then on, the last one first. */
  async function filesSince(dir, own, sinceMs) {
    const calls = [...own];
    for (const { file: agentFile, key } of await filesOf(dir)) {
      try {
        if (fs.statSync(agentFile).mtimeMs < sinceMs) continue;
        const reader = createFileCalls(agentFile, { agentKey: key, keyOf });
        reader.read({ since: sinceMs });
        calls.push(...reader.calls.filter((call) => call.ms >= sinceMs));
      } catch {} // it was taken away just now
    }
    const files = new Map();
    for (const call of calls) {
      if (call.kind === 'read') continue;
      if (!files.has(call.key)) files.set(call.key, { path: call.path, ms: 0, counts: {}, agent: false });
      const one = files.get(call.key);
      one.counts[call.kind] = (one.counts[call.kind] || 0) + 1;
      one.ms = Math.max(one.ms, call.ms);
      if (call.agent) one.agent = true;
    }
    return [...files.values()].sort((a, b) => b.ms - a.ms);
  }

  /** From when on a session is looked at. A turn that began before counts whole. */
  function awayFrom(file, since) {
    const turn = lastTurn(file);
    return Math.min(since, turn ? turn.startMs || since : since);
  }

  /**
   * What a session did while the user was away: { text, more, files }, or null without a transcript. Its last
   * words, whether it said more than these, and the files changed since then.
   */
  async function awayOf(id, dir, since) {
    const file = dir + '.jsonl';
    if (!fs.existsSync(file)) return null;
    const from = awayFrom(file, since);
    const own = createFileCalls(file, { keyOf });
    own.read({ since: from });
    const said = await lastSaid(file, from);
    return { text: said.plain, more: hasMore(said), files: await filesSince(dir, own.calls.filter((call) => call.ms >= from), from) };
  }

  /** The answer those last words are from, whole: { text, isCut }, or null. */
  async function awayAnswerOf(dir, since) {
    const file = dir + '.jsonl';
    return fs.existsSync(file) ? lastAnswer(file, awayFrom(file, since)) : null;
  }

  /** The last tests a session ran, with how many files it or its agents changed after them, or null. */
  async function testsOf(file, dir) {
    const tests = await lastTests(file);
    if (!tests?.ms) return tests;
    const own = createFileCalls(file, { keyOf });
    own.read({ since: tests.ms });
    return { ...tests, changed: (await filesSince(dir, own.calls.filter((call) => call.ms > tests.ms), tests.ms + 1)).length };
  }

  /** What a session is about just now. What cannot be told of its tests does not keep the rest away. */
  async function askedOf(dir) {
    const file = dir + '.jsonl';
    if (!fs.existsSync(file)) return null;
    return { ...await lastAsked(file), tests: await testsOf(file, dir).catch(() => null) };
  }

  function keep(ids) {
    for (const [id, session] of sessions) {
      if (!session.looked || ids.includes(id)) continue;
      session.looked = false;
      if (!running.has(id)) sessions.delete(id);
    }
  }

  const facts = createWorkFacts({ changedFiles: async (id, dir) => (await listOf(id, dir)).files.filter((file) => file.changed) });

  const answers = { work: facts.work, 'work-changes': (msg) => facts.workChanges(msg, keyOf), list: (msg) => listOf(msg.id, msg.dir), 'changed-by': changedBy, turn: (msg) => turnOf(msg.id, msg.dir),
    away: (msg) => awayOf(msg.id, msg.dir, msg.since),
    'away-answer': (msg) => awayAnswerOf(msg.dir, msg.since),
    limit: (msg) => (fs.existsSync(msg.dir + '.jsonl') ? limitAtEnd(msg.dir + '.jsonl') : null),
    attempt: (msg) => (fs.existsSync(msg.dir + '.jsonl') ? readAttempt(msg.dir + '.jsonl') : null),
    'last-done': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? lastDone(msg.dir + '.jsonl') : null),
    pushed: (msg) => fs.existsSync(msg.dir + '.jsonl') && pushedSince(msg.dir + '.jsonl', msg.since),
    'context-end': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? contextAtEnd(msg.dir + '.jsonl') : null),
    'compacted-end': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? compactedAtEnd(msg.dir + '.jsonl') : null),
    asked: (msg) => askedOf(msg.dir),
    now: (msg) => (fs.existsSync(msg.dir + '.jsonl') ? lastNow(msg.dir + '.jsonl') : null),
    standing: (msg) => (fs.existsSync(msg.dir + '.jsonl') ? standingOf(msg.dir + '.jsonl') : null),
    'compact-facts': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? compactFacts(msg.dir + '.jsonl', msg.known) : null),
    'first-asked': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? firstAsked(msg.dir + '.jsonl') : null),
    'last-typed': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? lastTyped(msg.dir + '.jsonl') : null),
    'last-answer': (msg) => (fs.existsSync(msg.dir + '.jsonl') ? lastAnswerOf(msg.dir + '.jsonl') : null),
    'file-changes': (msg) => changesOfFile({ ...msg, keyOf, isWanted: () => newestOf.get(msg.page) === msg.ask }),
    'committed-by': (msg) => committedBy(msg.commits, sessionsNear(msg.sessions, msg.roots, keyOf).used) };

  async function run(msg) {
    keys = new Map();
    if (msg.type === 'running') await setRunning(msg.sessions, msg.again);
    else if (msg.type === 'changed') changed(msg.transcripts);
    else if (msg.type === 'keep') keep(msg.ids);
    else if (Object.hasOwn(answers, msg.type)) {
      try { post({ type: 'list', ask: msg.ask, list: await answers[msg.type](msg) }); }
      catch (err) { post({ type: 'list', ask: msg.ask, error: err.message }); }
    }
    letGo();
  }

  const newestOf = new Map(); // page -> its last question about a file: nobody waits for the one before
  // One after the other: a message must not meet a session that is half read.
  let last = Promise.resolve();
  function handle(msg) {
    if (msg.type === 'file-changes') newestOf.set(msg.page, msg.ask);
    return (last = last.then(() => run(msg)));
  }
  return { handle, known: () => [...sessions.keys()] };
}

module.exports = { createFilesOfSessions, RECENT_MS, ASKED_KEPT };

if (!isMainThread && parentPort) {
  const { handle } = createFilesOfSessions({ post: (msg) => parentPort.postMessage(msg) });
  parentPort.on('message', handle);
}
