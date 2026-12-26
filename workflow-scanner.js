'use strict';
// Counts each live Claude session's running workflows from the journals Claude
// Code writes under its project folder, on one timer for every window. A session
// without a running workflow is looked at when something was written there. With the
// counts goes what a card says of a workflow: since when it runs, and its tokens
// (workflow-tokens.js).

const path = require('path');

/** A journal unchanged this long is a workflow that died inside a live session. */
const BACKSTOP_MS = 2 * 60 * 60 * 1000;
const SCAN_EVERY_MS = 5000;
/** A quiet session is looked at this often all the same. */
const QUIET_SCAN_MS = 60000;

/** It is made into the name of a file. */
const AGENT_ID = /^[\w-]{1,100}$/;
/** What an agent answered can be long and is not needed: such a line is not parsed. */
const RESULT_LINE = /^\{"type":"result","key":"([^"\\]+)"/;

// agents: key -> the id of the one started last for it, or null; past: the ids of those before it
const emptyKeys = () => ({ started: new Set(), results: new Set(), failed: new Set(), agents: new Map(), past: [] });

/**
 * Adds the agent keys of each complete line to acc, and sets acc.rest to the
 * text after the last newline. A `failed` agent has ended, as one with a result
 * has, until a later `started` line for its key: a workflow taken up again can
 * do a step anew that had answered before.
 */
function countLines(text, acc = emptyKeys()) {
  const lines = text.split('\n');
  const rest = lines.pop();
  for (const line of lines) {
    const answered = RESULT_LINE.exec(line);
    if (answered && line.endsWith('}')) { acc.results.add(answered[1]); continue; }
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry.key !== 'string') continue;
    if (entry.type === 'started') {
      acc.started.add(entry.key);
      acc.failed.delete(entry.key);
      acc.results.delete(entry.key);
      const id = typeof entry.agentId === 'string' && AGENT_ID.test(entry.agentId) ? entry.agentId : null;
      const before = acc.agents.get(entry.key);
      if (before && before !== id) acc.past.push(before);
      acc.agents.set(entry.key, id);
    } else if (entry.type === 'result') acc.results.add(entry.key);
    else if (entry.type === 'failed') acc.failed.add(entry.key);
  }
  acc.rest = rest;
  return acc;
}

function createWorkflowScanner({
  projectsDir, activeSessions,
  fs = require('fs'),
  now = Date.now,
  onChange = () => {},
  onTick = () => {},
  // What the transcript of a session calls a workflow, '' while that is not known.
  nameOf = () => '',
  // How many agents its session said it will have, 0 while that is not known.
  plannedOf = () => 0,
  // Whether noteChanged() is told of every change. Until then each scan looks at every session.
  changesKnown = () => false,
  // workflow-tokens.js
  tokens = { look() {}, of: () => 0 },
  setTimer = setInterval,
  clearTimer = clearInterval,
}) {
  // journal path -> what has been read of it
  const journals = new Map();
  // "<project folder>/<session id>" -> that session's workflows, as last listed
  const folders = new Map();
  // record key -> the counts last reported, as JSON
  const reported = new Map();
  // folder keys, in lower case, that something was written in since they were listed
  const touched = new Set();
  const listedAt = new Map();
  // workflow id -> what its script is called, '' when there is none
  const names = new Map();
  let timer = null;

  const scanned = (session) => !session.exited && !session.isPlainTerminal && !!session.projectFolder;
  const idsOf = (key, session) => [...new Set([session.realSessionId || key, key, ...(session.priorIds || [])])];
  const folderKey = (session, id) => session.projectFolder + '/' + id;
  const fresh = (journal) => now() - journal.mtimeMs < BACKSTOP_MS;

  function readRange(file, from, to) {
    const buffer = Buffer.alloc(to - from);
    const fd = fs.openSync(file, 'r');
    try {
      let got = 0;
      while (got < buffer.length) {
        const n = fs.readSync(fd, buffer, got, buffer.length - got, from + got);
        if (!n) break;
        got += n;
      }
      return buffer.subarray(0, got);
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Brings one journal's entry up to date; any error leaves no entry. */
  function readJournal(file, openedAt) {
    try {
      const stat = fs.statSync(file);
      let journal = journals.get(file);
      if (!journal || stat.size < journal.size) {
        journal = { ...emptyKeys(), offset: 0, size: 0 };
        journals.set(file, journal);
        noteAgents(journal);
      }
      // 0 where the file system keeps no creation time.
      journal.birthtimeMs = stat.birthtimeMs || stat.mtimeMs;
      journal.mtimeMs = stat.mtimeMs;
      journal.startedMs ??= Math.round(journal.birthtimeMs);
      if (stat.size === journal.size || !(journal.birthtimeMs >= openedAt) || !fresh(journal)) return;
      const bytes = readRange(file, journal.offset, stat.size);
      // Only whole lines are taken, so a letter cut in half is read again whole.
      const end = bytes.lastIndexOf(10) + 1;
      countLines(bytes.toString('utf8', 0, end), journal);
      journal.size = journal.offset + bytes.length;
      journal.offset += end;
      if (end) noteAgents(journal);
    } catch {
      journals.delete(file);
    }
  }

  /** What is told of its agents, counted when something was read: it is asked for again and again. */
  function noteAgents(journal) {
    const hasEnded = (key) => journal.results.has(key) || journal.failed.has(key);
    journal.finished = [...journal.started].filter(hasEnded).length;
    journal.told = [
      ...journal.past.map((id) => ({ id, isEnded: true })),
      ...[...journal.agents].filter(([, id]) => id).map(([key, id]) => ({ id, isEnded: hasEnded(key) })),
    ];
  }

  /**
   * Claude Code writes a workflow's record when it completes, fails or is
   * stopped; the journal of a stopped one just breaks off. A resume writes to
   * the journal again, which makes that the newer of the two.
   */
  function noteEnd(file, record) {
    const journal = journals.get(file);
    if (!journal || !fresh(journal) || journal.finished >= journal.started.size) return;
    try { journal.ended = fs.statSync(record).mtimeMs >= journal.mtimeMs; } catch { journal.ended = false; }
  }

  function listWorkflows(session, id) {
    const base = path.join(projectsDir, session.projectFolder, id);
    const dir = path.join(base, 'subagents', 'workflows');
    let names;
    try { names = fs.readdirSync(dir); } catch { return []; }
    return names.filter((name) => name.startsWith('wf_')).sort()
      .map((name) => ({
        id: name, file: path.join(dir, name, 'journal.jsonl'), record: path.join(base, 'workflows', name + '.json'), scripts: path.join(base, 'workflows', 'scripts'),
      }));
  }

  /** What a workflow is called when its session does not say it: Claude Code keeps a script it was given as text as <name>-<workflow id>.js. Looked for once, when it is first seen at work. */
  function noteName({ id, scripts }) {
    if (names.has(id)) return;
    names.set(id, '');
    const end = `-${id}.js`;
    let found;
    try { found = fs.readdirSync(scripts).find((name) => name.endsWith(end)); } catch { return; }
    if (found) names.set(id, found.slice(0, -end.length));
  }

  /** The workflows of a record that run, as [{ workflow, journal }]. */
  function atWorkIn(key, session) {
    if (!scanned(session)) return [];
    return idsOf(key, session).flatMap((id) => folders.get(folderKey(session, id)) || [])
      .map((workflow) => ({ workflow, journal: journals.get(workflow.file) }))
      // A journal older than the terminal belongs to a process that has ended.
      .filter(({ workflow, journal }) => journal?.birthtimeMs >= session._openedAt && runs(workflow));
  }

  /**
   * What the last scan found for a record, or null when no workflow is running:
   * { count, started, finished, list: [{ id, name?, started, finished, planned?, startedMs, tokens? }] }
   * tokens: those of the last scan, so that a change is told once and with the counts.
   */
  function countsFor(key, session) {
    const list = atWorkIn(key, session).map(({ workflow, journal }) => {
      const name = nameOf(session, workflow.id) || names.get(workflow.id);
      const planned = plannedOf(session, workflow.id);
      return {
        id: workflow.id, ...(name && { name }), started: journal.started.size, finished: journal.finished,
        ...(planned >= journal.started.size && { planned }), // with more than that the word was wrong
        startedMs: journal.startedMs, ...(journal.tokens && { tokens: journal.tokens }),
      };
    });
    if (!list.length) return null;
    const sum = (name) => list.reduce((total, workflow) => total + workflow[name], 0);
    return { count: list.length, started: sum('started'), finished: sum('finished'), list };
  }

  /** `filename` is relative to the projects folder. Null: anything can have changed. */
  function noteChanged(filename) {
    if (!filename) { listedAt.clear(); return; }
    const [folder, id, inside, kind] = filename.split(path.sep);
    if (inside === 'subagents' && kind === 'workflows') touched.add(`${folder}/${id}`.toLowerCase());
  }

  const runs = ({ file }) => {
    const journal = journals.get(file);
    return !!journal && fresh(journal) && !journal.ended && journal.finished < journal.started.size;
  };

  function hasToList(at) {
    if (!changesKnown() || touched.has(at.toLowerCase())) return true;
    const since = now() - (listedAt.get(at) ?? -Infinity);
    return since < 0 || since >= QUIET_SCAN_MS || folders.get(at).some(runs);
  }

  function scanOnce() {
    const listed = new Set();
    const seen = new Set();
    for (const [key, session] of activeSessions) {
      if (!scanned(session)) continue;
      for (const id of idsOf(key, session)) {
        const at = folderKey(session, id);
        listed.add(at);
        if (!hasToList(at)) {
          for (const { file } of folders.get(at)) seen.add(file);
          continue;
        }
        const workflows = listWorkflows(session, id);
        folders.set(at, workflows);
        listedAt.set(at, now());
        for (const workflow of workflows) {
          const { file, record } = workflow;
          seen.add(file);
          readJournal(file, session._openedAt);
          noteEnd(file, record);
          if (runs(workflow) && journals.get(file).birthtimeMs >= session._openedAt) noteName(workflow);
        }
      }
    }
    touched.clear();
    for (const at of folders.keys()) if (!listed.has(at)) { folders.delete(at); listedAt.delete(at); }
    for (const file of journals.keys()) if (!seen.has(file)) journals.delete(file);

    const atWork = new Map(); // folder of a workflow -> what is told of it
    for (const [key, session] of activeSessions) {
      for (const { workflow, journal } of atWorkIn(key, session)) {
        const dir = path.dirname(workflow.file);
        journal.tokens = tokens.of(dir);
        atWork.set(dir, { dir, agents: journal.told });
      }
    }
    tokens.look([...atWork.values()]);

    for (const key of reported.keys()) if (!activeSessions.has(key)) reported.delete(key);
    for (const [key, session] of activeSessions) {
      const counts = JSON.stringify(countsFor(key, session));
      if (counts === (reported.get(key) || 'null')) continue;
      reported.set(key, counts);
      onChange(key);
    }
    onTick();
  }

  function start() {
    if (timer) return;
    timer = setTimer(scanOnce, SCAN_EVERY_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (!timer) return;
    clearTimer(timer);
    timer = null;
  }

  return { scanOnce, start, stop, countsFor, noteChanged };
}

module.exports = { createWorkflowScanner, countLines, BACKSTOP_MS, SCAN_EVERY_MS, QUIET_SCAN_MS };
