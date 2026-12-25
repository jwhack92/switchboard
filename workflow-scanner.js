'use strict';
// Counts each live Claude session's running workflows from the journals Claude
// Code writes under its project folder, on one timer for every window. A session
// without a running workflow is looked at when something was written there.

const path = require('path');

/** A journal unchanged this long is a workflow that died inside a live session. */
const BACKSTOP_MS = 2 * 60 * 60 * 1000;
const SCAN_EVERY_MS = 5000;
/** A quiet session is looked at this often all the same. */
const QUIET_SCAN_MS = 60000;

const emptyKeys = () => ({ started: new Set(), results: new Set(), failed: new Set() });

/**
 * Adds the agent keys of each complete line to acc, and sets acc.rest to the
 * text after the last newline. A `failed` agent has ended, as one with a result
 * has, until a later `started` line for its key.
 */
function countLines(text, acc = emptyKeys()) {
  const lines = text.split('\n');
  const rest = lines.pop();
  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry.key !== 'string') continue;
    if (entry.type === 'started') {
      acc.started.add(entry.key);
      acc.failed.delete(entry.key);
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
  // Whether noteChanged() is told of every change. Until then each scan looks at every session.
  changesKnown = () => false,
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
      }
      // 0 where the file system keeps no creation time.
      journal.birthtimeMs = stat.birthtimeMs || stat.mtimeMs;
      journal.mtimeMs = stat.mtimeMs;
      if (stat.size === journal.size || !(journal.birthtimeMs >= openedAt) || !fresh(journal)) return;
      const bytes = readRange(file, journal.offset, stat.size);
      // Only whole lines are taken, so a letter cut in half is read again whole.
      const end = bytes.lastIndexOf(10) + 1;
      countLines(bytes.toString('utf8', 0, end), journal);
      journal.size = journal.offset + bytes.length;
      journal.offset += end;
    } catch {
      journals.delete(file);
    }
  }

  function finishedIn(journal) {
    let finished = 0;
    for (const agent of journal.started) {
      if (journal.results.has(agent) || journal.failed.has(agent)) finished += 1;
    }
    return finished;
  }

  /**
   * Claude Code writes a workflow's record when it completes, fails or is
   * stopped; the journal of a stopped one just breaks off. A resume writes to
   * the journal again, which makes that the newer of the two.
   */
  function noteEnd(file, record) {
    const journal = journals.get(file);
    if (!journal || !fresh(journal) || finishedIn(journal) >= journal.started.size) return;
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

  /** What the last scan found for a record, or null when no workflow is running. */
  function countsFor(key, session) {
    if (!scanned(session)) return null;
    const list = [];
    for (const id of idsOf(key, session)) {
      for (const workflow of folders.get(folderKey(session, id)) || []) {
        const journal = journals.get(workflow.file);
        // A journal older than the terminal belongs to a process that has ended.
        if (!journal || !(journal.birthtimeMs >= session._openedAt) || !fresh(journal) || journal.ended) continue;
        const finished = finishedIn(journal);
        if (finished >= journal.started.size) continue;
        const name = nameOf(session, workflow.id) || names.get(workflow.id);
        list.push({ id: workflow.id, ...(name && { name }), started: journal.started.size, finished });
      }
    }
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
    return !!journal && fresh(journal) && !journal.ended && finishedIn(journal) < journal.started.size;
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
