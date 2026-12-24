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
// id: /clear and a fork change the session id in it. That change is told as well
// (onMoved), for the app has to follow it: session-transitions.js.
//
// One watcher for the folder, no timer per session, and nothing here blocks.

const path = require('path');
const { createFolderWatch } = require('./folder-watch');

const FILE = /^(\d+)\.json$/;
// 'shell': the turn is over, a command it started in the background still runs.
const KNOWN = new Map([['busy', 'busy'], ['waiting', 'waiting'], ['idle', 'idle'], ['shell', 'idle']]);
// A menu the user has opened, /model for one, while no turn runs. That is no question.
const OWN_MENU = 'dialog open';
const START_SLACK_MS = 100; // the two times of one launch are read by two programs
const HALF_WRITTEN_MS = 100;
const TREE_TRIES = 3; // the list of processes cannot be read on some computers, and the question costs
const TREE_AGAIN_MS = 1000;
const LOCKED_TRIES = 10; // a virus scanner lets go of a file within some hundred ms

/** Busy, waiting, idle, or null when the file does not say so in a word this app knows. */
const statusOf = ({ status, waitingFor }) => (status === 'waiting' && waitingFor === OWN_MENU ? 'idle' : KNOWN.get(status) || null);

/** Whether the process belongs to the background service. Every kind but the one in a terminal of its own is asked about at `claude agents`. */
const inBackground = ({ kind }) => typeof kind === 'string' && kind !== 'interactive';

/**
 * sessions   the live list: Map of session id -> record (pty, exited, isPlainTerminal, realSessionId, _openedAt).
 *            cliPid: the process an earlier run of the app knew it by (kept-return.js)
 * idOf(record)   the id the record has now, or null
 * onStatus(id, record, status, waitingFor)   the status changed. Called with 'busy', 'waiting' or 'idle'.
 * onMoved(record, id, sinceMs)   the program in this terminal went on to another session. sinceMs: when, or undefined
 * onRemote(id, record, remote)   the id of its Remote Control session, or null when it is not connected (any more)
 * onId(id, record, sessionId)   the session id its program says it has
 * pidsInTerminal(pid)   a promise of the Set of processes in the terminal that began with this one. Only takenOver() asks.
 * onProgram(pid)   this process is the Claude Code of a terminal here
 * onOutsiders()   what outsiders() answers may have changed (session-elsewhere.js)
 */
function createCliStatus({ dir, sessions, idOf, onStatus, onMoved = () => {}, onRemote = () => {}, onId = () => {}, onProgram = () => {}, onOutsiders = () => {}, pidsInTerminal = null, log, fs = require('fs'), setTimeout: later = setTimeout }) {
  const watchFolder = createFolderWatch({ watch: (...args) => fs.watch(...args) });
  let watcher = null;
  let isListing = false;
  const files = new Map();   // pid -> what its file said last
  const owners = new Map();  // pid -> the record of its terminal
  const reading = new Map(); // pid -> whether to read once more after this
  let firstRead = Promise.resolve(); // the files that were there when the watch began
  const asked = new Map();   // pid -> { startedAt, tries, done } of a process takenOver() looks for
  const wereOurs = new Map(); // pid -> startedAt of a process that had a terminal here. Its file can outlive it.

  const isLive = (record) => !!record && !record.exited && !record.isPlainTerminal;

  /** The file no longer decides: what the title said last holds, for it was not acted on. */
  function handOver(record) {
    const id = isLive(record) && idOf(record);
    if (id) apply(id, record, record._titleBusy ? 'busy' : 'idle');
  }

  function apply(id, record, status, waitingFor) {
    try { onStatus(id, record, status, waitingFor); } catch (err) { log.error('[cli-status]', err); }
  }

  function stop() {
    if (watcher) watcher.close();
    watcher = null;
  }

  /** Starts to watch, if the folder is there and nobody does yet. Safe to call often. */
  function watch() {
    if (watcher) return;
    try {
      watcher = watchFolder(dir, (_event, name) => {
        const pid = name && FILE.exec(name)?.[1];
        if (pid) read(Number(pid));
      });
    } catch { return; } // no folder before the first Claude has run
    // Also when the folder is gone. Nobody watches the one that is made in its place: the next title does.
    watcher.on('error', stop);
    firstRead = readAll().then(() => {});
  }

  function readAll() {
    return fs.promises.readdir(dir).then((names) => (
      Promise.all(names.filter((name) => FILE.test(name)).map((name) => read(Number(FILE.exec(name)[1])))).then(() => names)
    ), () => []);
  }

  /** For what no event told of (slow-look.js). An outsider that was killed leaves its file as it is, so that is asked about too. */
  function readAgain() {
    if (!watcher) { watch(); return; } // reads them all, when the folder is there
    onOutsiders();
    if (isListing) return; // a drive that does not answer holds a thread for each question
    isListing = true;
    readAll().then((names) => {
      isListing = false;
      for (const pid of files.keys()) if (!names.includes(`${pid}.json`)) read(pid);
    });
  }

  async function read(pid, { isRetry = false, locked = 0 } = {}) {
    if (reading.has(pid)) { reading.set(pid, true); return; }
    do {
      reading.set(pid, false);
      let text = null;
      try { text = await fs.promises.readFile(path.join(dir, pid + '.json'), 'utf8'); } catch (err) {
        if (err.code === 'ENOENT') { files.delete(pid); wereOurs.delete(pid); asked.delete(pid); release(pid); onOutsiders(); }
        // Another program holds it. The write is over, so no event says that it is free.
        else if (!reading.get(pid) && locked < LOCKED_TRIES) later(() => read(pid, { isRetry, locked: locked + 1 }), HALF_WRITTEN_MS);
      }
      if (text === null) continue;
      try { accept(pid, JSON.parse(text)); } catch {
        // Half written. The write that completes it is an event as well, mostly.
        if (!isRetry) later(() => read(pid, { isRetry: true }), HALF_WRITTEN_MS);
        isRetry = true;
      }
    } while (reading.get(pid));
    reading.delete(pid);
  }

  function release(pid) {
    const record = owners.get(pid);
    owners.delete(pid);
    if (record?._cli?.pid !== pid) return;
    const decided = record._cli.status;
    record._cli = null;
    if (decided) handOver(record);
  }

  function accept(pid, data) {
    if (!data || typeof data !== 'object') return;
    const before = files.get(pid);
    files.set(pid, data);
    // The status of one in a terminal changes all the time, and says nothing about where it runs. One in the background shows it in its row.
    if (before?.sessionId !== data.sessionId || before.startedAt !== data.startedAt
      || (inBackground(data) && statusOf(before) !== statusOf(data))) onOutsiders();
    // A second program on the session of a terminal. If neither is the one the terminal started
    // itself, but a child of its shell, nobody can say which of the two is in it.
    const other = sessions.get(data.sessionId);
    if (other?._cli && other._cli.pid !== pid && !owners.has(pid) && !inBackground(data) && data.startedAt >= other._openedAt - START_SLACK_MS) other._cli.shared = true;
    const record = owners.get(pid);
    if (record && !isLive(record)) release(pid);
    if (!owners.has(pid)) {
      const mine = recordOf(pid, data);
      if (!mine) { takenOver(pid, data); return; }
      own(pid, mine, data);
    }
    follow(pid, data);
  }

  function own(pid, record, data) {
    owners.set(pid, record);
    wereOurs.set(pid, data.startedAt);
    onOutsiders();
    record._cli = { pid, status: null, at: null, on: record.cliPid === pid ? record.cliOn ?? null : null, shared: false };
    if (!inBackground(data)) onProgram(pid);
  }

  function follow(pid, data) {
    tellId(owners.get(pid), data.sessionId);
    noteSession(owners.get(pid), data);
    tellRemote(owners.get(pid), data.bridgeSessionId);
    tell(owners.get(pid), data);
  }

  const canBeIn = (record, { startedAt }) => isLive(record) && !record._cli && startedAt >= record._openedAt - START_SLACK_MS;

  /**
   * A session taken over from the cloud gets an id nobody here knows, and with a shell
   * between the terminal and claude (claude.cmd in Git Bash) the process is another one
   * too. Then only the processes in the terminal say whose file this is.
   */
  async function takenOver(pid, data) {
    const last = asked.get(pid)?.startedAt === data.startedAt ? asked.get(pid) : null;
    if (!pidsInTerminal || inBackground(data) || last?.done) return;
    const waiting = [...sessions.values()].filter((record) => record.takesOver && record.pty?.pid && canBeIn(record, data));
    if (!waiting.length) return;
    const look = { startedAt: data.startedAt, tries: (last?.tries || 0) + 1, done: true };
    asked.set(pid, look);
    let unread = false;
    for (const record of waiting) {
      let inside;
      try { inside = await pidsInTerminal(record.pty.pid); } catch (err) {
        log.warn(`[cli-status] pid=${pid} the processes of a terminal could not be read: ${err.message}`);
        unread = true;
        continue;
      }
      if (files.get(pid)?.startedAt !== data.startedAt || owners.has(pid)) return; // it ended meanwhile, or was found
      if (!inside.has(pid)) continue;
      // Claude can start another one in its terminal: the first of them is the one that was taken over.
      const [first] = [...files].filter(([one, file]) => inside.has(one) && !owners.has(one) && !inBackground(file) && canBeIn(record, file))
        .sort((a, b) => a[1].startedAt - b[1].startedAt);
      if (!first) continue;
      own(first[0], record, first[1]);
      follow(...first);
      return;
    }
    if (!unread || look.tries >= TREE_TRIES) return;
    later(() => {
      if (asked.get(pid) !== look) return;
      look.done = false;
      const now = files.get(pid);
      if (now && !owners.has(pid)) takenOver(pid, now);
    }, TREE_AGAIN_MS);
  }

  function recordOf(pid, { sessionId, startedAt }) {
    const fits = (record) => canBeIn(record, { startedAt });
    if (fits(sessions.get(sessionId))) return sessions.get(sessionId);
    // A terminal that has moved to a new id is listed under it. One that is
    // waiting for its fork is not: only the process says whose file this is.
    for (const record of sessions.values()) {
      if ((record.realSessionId === sessionId || record.pty?.pid === pid || record.cliPid === pid) && fits(record)) return record;
    }
    return null;
  }

  /**
   * Which session the program is on. It counts from the moment the file has named
   * the terminal's own: while a session is resumed the file may name another one.
   */
  function noteSession(record, data) {
    const cli = record._cli;
    if (typeof data.sessionId !== 'string' || data.sessionId === cli.on) return;
    if (inBackground(data) || record.attachedTo || wereOurs.get(cli.pid) !== data.startedAt) return; // not the program that was started here
    if (cli.on === null) {
      if (data.sessionId === idOf(record)) cli.on = data.sessionId;
      return;
    }
    cli.on = data.sessionId;
    if (cli.shared && record.pty?.pid !== cli.pid) {
      log.info(`[cli-status] session=${idOf(record)} not followed to ${data.sessionId}: two programs were on it`);
      return;
    }
    try { onMoved(record, data.sessionId, data.sessionSince); } catch (err) { log.error('[cli-status]', err); }
  }

  function tellId(record, sessionId) {
    const id = idOf(record);
    if (!id) return;
    try { onId(id, record, sessionId); } catch (err) { log.error('[cli-status]', err); }
  }

  /** An older Claude Code does not say it: then the screen does (public/remote-link.js). */
  function tellRemote(record, bridge) {
    const remote = typeof bridge === 'string' && bridge ? bridge : null;
    const before = record._cli.remote;
    if (before === remote || (before === undefined && bridge === undefined)) return;
    const id = idOf(record);
    if (!id) return;
    record._cli.remote = remote;
    try { onRemote(id, record, remote); } catch (err) { log.error('[cli-status]', err); }
  }

  function tell(record, data) {
    const { statusUpdatedAt, waitingFor } = data;
    const known = statusOf(data);
    const { status: before, at } = record._cli;
    if (known === before && statusUpdatedAt === at) return;
    record._cli.status = known;
    record._cli.at = statusUpdatedAt;
    if (!known) { if (before) handOver(record); return; }
    const id = idOf(record);
    if (!id) return;
    log.debug(`[cli-status] session=${id} pid=${record._cli.pid} ${before || 'none'} → ${known}${waitingFor ? ` (${waitingFor})` : ''}`);
    apply(id, record, known, waitingFor);
  }

  /** Whether the file decides for this terminal, and not its output. */
  const knows = (record) => !!record._cli?.status;

  return {
    watch, stop, knows, readAgain,
    /** Watches, and resolves when every file that is there has been read. */
    whenRead() { watch(); return firstRead; },
    /** The session id its program says it has now, or null. A /clear is seen here first. */
    idInProgram: (record) => files.get(record._cli?.pid)?.sessionId ?? null,
    /** Whether the file says if this terminal is connected to Remote Control. */
    knowsRemote: (record) => record._cli?.remote !== undefined,
    /** The version of Claude Code in this terminal, as its file says, or null. */
    versionOf(record) {
      const version = files.get(record._cli?.pid)?.version;
      return typeof version === 'string' && /^\d+\.\d+\.\d+[\w.-]{0,30}$/.test(version) ? version : null;
    },
    /** Whether this process had a terminal here. */
    wasOurs: (pid, startedAt) => wereOurs.get(pid) === startedAt,
    /**
     * [[pid, what its file says]] of every file that belongs to no terminal here.
     * One in the background never does: a terminal can show it, and it goes on without.
     */
    outsiders: () => [...files].filter(([pid, data]) => inBackground(data) || (!owners.has(pid) && wereOurs.get(pid) !== data.startedAt)),
    /** What the file says at this moment, or null. The event about its last change can still be on its way, and is seen to as well. */
    async statusNow(record) {
      const pid = record._cli?.pid;
      if (!knows(record)) return null;
      let data = null;
      try { data = JSON.parse(await fs.promises.readFile(path.join(dir, pid + '.json'), 'utf8')); } catch { /* half written, or held by another program */ }
      if (record._cli?.pid !== pid || data?.startedAt !== files.get(pid)?.startedAt) return null;
      const status = statusOf(data);
      if (status !== record._cli.status) read(pid);
      return status;
    },
    /** The word itself that the file says now, 'shell' too. Null for a terminal without a file, '' when it cannot be read. */
    async wordNow(record) {
      const pid = record._cli?.pid;
      if (pid === undefined) return null;
      try {
        const data = JSON.parse(await fs.promises.readFile(path.join(dir, pid + '.json'), 'utf8'));
        return data.startedAt === files.get(pid)?.startedAt ? data.status ?? null : '';
      } catch { return ''; }
    },
    /** The screen says something else than the file: an event of the watcher may have been missed. */
    look(record) { if (record._cli) read(record._cli.pid); },
    /** The terminal has ended. Its file can stay behind, its record should not. */
    ended(record) { if (record._cli) release(record._cli.pid); },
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
    /**
     * A notification of the terminal is no question while the file decides: it has
     * said so itself, earlier. Nor does a late reminder end the work of a new turn.
     * One that the file knows nothing of is a reason to look, as a title is.
     */
    weigh(record, notice) {
      if (!knows(record) || (notice.kind !== 'attention' && record._cli.status === 'idle')) return notice;
      if (notice.kind === 'attention' && record._cli.status !== 'waiting' && record._cli.pid) read(record._cli.pid);
      return { ...notice, kind: null };
    },
  };
}

const QUESTION = { 'permission prompt': 'Claude needs your permission', 'input needed': 'Claude has a question for you' };
const ANY_QUESTION = 'Claude Code needs your attention';

/**
 * What a status does to the app: the onStatus of createCliStatus.
 *   signals   session-signals.js: who waits for an answer, and everything a window draws
 *   send(id, channel, ...args)   to the window that shows the session
 */
function createStatusEffects({ signals, send }) {
  function setBusy(id, record, busy) {
    if (!!record._cliBusy === busy) return;
    record._cliBusy = busy;
    record._oscIdle = !busy;
    if (busy) record._busySince = Date.now(); // for a window that gets the session later
    send(id, 'cli-busy-state', id, busy);
    signals.noteBusy(record, id, busy);
  }
  return function statusChanged(id, record, status, waitingFor) {
    if (status !== 'waiting') {
      // Idle right after a question: it was dismissed.
      setBusy(id, record, status === 'busy');
      signals.noteAnswered(record, id); // no new turn says so when it was dismissed
      return;
    }
    const notice = { kind: 'attention', text: QUESTION[waitingFor] || ANY_QUESTION };
    // The question before the end of work, which the page takes for a finished turn otherwise. Its
    // signals first: a new question brings a session that is set aside back, and the page asks that.
    signals.noteNeedsYou(record, id, notice.text);
    send(id, 'terminal-notification', id, notice.text, notice);
    setBusy(id, record, false);
  };
}

module.exports = { createCliStatus, createStatusEffects, statusOf, inBackground };
