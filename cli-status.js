'use strict';
// What each running Claude Code says about itself: busy, waiting or idle.
//
// The CLI keeps a small file for every process, ~/.claude/sessions/<pid>.json,
// and rewrites it the moment its state changes. It is the first source. The
// second is what the CLI writes to its terminal (OSC 0 titles and OSC 9 texts,
// main.js), and that is the only one while there is no file, no status in it, or
// a status this app does not know. The terminal is the weaker source for a
// question: the CLI announces it seconds late, and the console of Windows 10 can
// keep the text back until the next output, which may be the answer.
//
// Files stay behind when a process is killed, and the same session can run
// outside the app. So a file belongs to a terminal only if its process was
// started after the terminal was. Once it does, it is followed by its process
// id: /clear and a fork change the session id in it.
//
// One watcher for the folder, no timer per session, and nothing here blocks.

const path = require('path');

const FILE = /^(\d+)\.json$/;
const KNOWN = new Set(['busy', 'waiting', 'idle']);
const START_SLACK_MS = 2000; // the two times of one launch are read by two programs
const HALF_WRITTEN_MS = 100;

/**
 * sessions   the live list: Map of session id -> record (pty, exited, isPlainTerminal, realSessionId, _openedAt)
 * idOf(record)   the id the record has now, or null
 * onStatus(id, record, status, waitingFor)   the status changed. Called with 'busy', 'waiting' or 'idle'.
 */
function createCliStatus({ dir, sessions, idOf, onStatus, log, fs = require('fs'), setTimeout: later = setTimeout }) {
  let watcher = null;
  const files = new Map();   // pid -> what its file said last
  const owners = new Map();  // pid -> the record of its terminal
  const reading = new Map(); // pid -> whether to read once more after this

  const isLive = (record) => !!record && !record.exited && !record.isPlainTerminal;

  function stop() {
    if (watcher) watcher.close();
    watcher = null;
  }

  /** Starts to watch, if the folder is there and nobody does yet. Safe to call often. */
  function watch() {
    if (watcher) return;
    try {
      watcher = fs.watch(dir, (_event, name) => {
        const pid = name && FILE.exec(name)?.[1];
        if (pid) read(Number(pid));
      });
    } catch { return; } // no folder before the first Claude has run
    watcher.on('error', stop);
    fs.promises.readdir(dir).then((names) => {
      for (const name of names) if (FILE.test(name)) read(Number(FILE.exec(name)[1]));
    }, () => {});
  }

  async function read(pid, isRetry = false) {
    if (reading.has(pid)) { reading.set(pid, true); return; }
    do {
      reading.set(pid, false);
      let text = null;
      try { text = await fs.promises.readFile(path.join(dir, pid + '.json'), 'utf8'); } catch (err) {
        if (err.code === 'ENOENT') { files.delete(pid); release(pid); }
      }
      if (text === null) continue;
      try { accept(pid, JSON.parse(text)); } catch {
        // Half written. The write that completes it is an event as well, mostly.
        if (!isRetry) later(() => read(pid, true), HALF_WRITTEN_MS);
        isRetry = true;
      }
    } while (reading.get(pid));
    reading.delete(pid);
  }

  function release(pid) {
    const record = owners.get(pid);
    if (record && record._cli?.pid === pid) record._cli = null;
    owners.delete(pid);
  }

  function accept(pid, data) {
    if (!data || typeof data !== 'object') return;
    files.set(pid, data);
    const record = owners.get(pid);
    if (record && !isLive(record)) release(pid);
    if (!owners.has(pid)) {
      const mine = recordOf(pid, data);
      if (!mine) return;
      owners.set(pid, mine);
      mine._cli = { pid, status: null, at: null };
    }
    tell(owners.get(pid), data);
  }

  function recordOf(pid, { sessionId, startedAt }) {
    const fits = (record) => isLive(record) && !record._cli && startedAt >= record._openedAt - START_SLACK_MS;
    if (fits(sessions.get(sessionId))) return sessions.get(sessionId);
    // A terminal that has moved to a new id is listed under it. One that is
    // waiting for its fork is not: only the process says whose file this is.
    for (const record of sessions.values()) {
      if ((record.realSessionId === sessionId || record.pty?.pid === pid) && fits(record)) return record;
    }
    return null;
  }

  function tell(record, { status, statusUpdatedAt, waitingFor }) {
    const known = KNOWN.has(status) ? status : null;
    const { status: before, at } = record._cli;
    if (known === before && statusUpdatedAt === at) return;
    record._cli.status = known;
    record._cli.at = statusUpdatedAt;
    const id = known && idOf(record);
    if (!id) return;
    log.debug(`[cli-status] session=${id} pid=${record._cli.pid} ${before || 'none'} → ${known}${waitingFor ? ` (${waitingFor})` : ''}`);
    try { onStatus(id, record, known, waitingFor); } catch (err) { log.error('[cli-status]', err); }
  }

  /** Whether the file decides for this terminal, and not its output. */
  const knows = (record) => !!record._cli?.status;

  return {
    watch, stop, knows,
    /**
     * The title of a terminal said 'busy' or 'idle'. The file decides, but a title
     * that says something else is a reason to look: an event of the watcher may
     * have been missed, or the terminal has got its new id only now.
     */
    titleSaid(record, state) {
      if (!isLive(record)) return;
      watch();
      if (!record._cli) {
        for (const [pid, data] of files) if (!owners.has(pid) && recordOf(pid, data) === record) { read(pid); return; }
      } else if ((record._cli.status === 'busy') !== (state === 'busy')) read(record._cli.pid);
    },
    /** A notification of the terminal is no question while the file decides: it has said so itself, earlier. */
    weigh: (record, notice) => (knows(record) && notice.kind === 'attention' ? { ...notice, kind: null } : notice),
  };
}

const QUESTION = { 'permission prompt': 'Claude needs your permission', 'input needed': 'Claude has a question for you' };
const ANY_QUESTION = 'Claude Code needs your attention';

/**
 * What a status does to the app: the onStatus of createCliStatus.
 *   waiting   session-waiting.js
 *   send(id, channel, ...args)   to the window that shows the session
 *   flash(id)                    that window's taskbar button
 */
function createStatusEffects({ waiting, send, flash }) {
  function setBusy(id, record, busy) {
    if (!!record._cliBusy === busy) return;
    record._cliBusy = busy;
    record._oscIdle = !busy;
    send(id, 'cli-busy-state', id, busy);
  }
  return function statusChanged(id, record, status, waitingFor) {
    if (status !== 'waiting') {
      // Idle right after a question: it was dismissed.
      waiting.working(record);
      setBusy(id, record, status === 'busy');
      return;
    }
    const notice = { kind: 'attention', text: QUESTION[waitingFor] || ANY_QUESTION };
    // The question first. The page takes the end of work for a finished turn otherwise.
    send(id, 'terminal-notification', id, notice.text, notice);
    waiting.noticed(record, notice);
    setBusy(id, record, false);
    flash(id);
  };
}

module.exports = { createCliStatus, createStatusEffects };
