const fs = require('fs');
const path = require('path');
const { SLICE_MS } = require('./slices');
const { createFolderWatch } = require('./folder-watch');

/**
 * The watch on the projects folder: decides which change matters to what, collects bursts, and
 * starts the watch again when it fails. What a change leads to is passed in by main.js.
 * main.js loads this file after its reloader line: a change here needs an app restart.
 */

// [quiet, longest]: work runs once events have stopped for `quiet` ms, and at the latest `longest` ms
// after the first one, because several sessions writing at once leave no quiet moment.
const TRANSCRIPTS_MS = [500, 2000];
const MEMORY_MS = [2000, 15000];   // every rebuild reads all memory files
const RECOVER_MS = [1000, 10000];  // events without a name come in bursts
const RECOVER_APART_MS = 10000;    // and burst after burst while a workflow writes: each check looks at everything

const RETRY_FIRST_MS = 1000;
const RETRY_LONGEST_MS = 60000;
const STEADY_MS = 60000;           // a watch that ran this long was working: its failure starts a new count
const REPORT_AT_FAILURE = 3;       // one failed watch is replaced within a second, not worth a notice

/** When something last came or went in a folder, or null. */
function lastChange(dir) {
  try { return fs.statSync(dir).mtimeMs; } catch { return null; }
}

/**
 * hasProjectPath(folder)         whether the project of the folder is known
 * noteTranscript(filename)       any transcript changed, subagents' included
 * refresh(folder, sessionIds)    index the folder again; null ids: look at all of it. True: the list changed;
 *                                'activity': only when sessions were used, and notify is told that
 * recover()                      changes were missed: check everything. True: the list changed. It may go on
 *                                after that, and then tells the windows itself
 */
function watchProjects({
  dir, log, report, hasProjectPath, noteTranscript, refresh, notify, reindexMemory, recover,
  watch = fs.watch, exists = fs.existsSync, changedAt = lastChange, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  const watchFolder = createFolderWatch({ watch });
  let closed = false;
  let watcher = null;
  let startedAt = 0;
  let failures = 0;
  let reported = false;
  let retryTimer = null;
  const pending = new Map(); // folder → Set of session ids, or null for the whole folder
  const unknown = new Map(); // folder without a known project → its lastChange when it was queued

  function burst([quietMs, longestMs], run) {
    let quiet = null, longest = null;
    const cancel = () => {
      clearTimer(quiet);
      clearTimer(longest);
      quiet = longest = null;
    };
    const fire = () => { cancel(); run(); };
    return {
      cancel,
      poke() {
        clearTimer(quiet);
        quiet = setTimer(fire, quietMs);
        if (longest === null) longest = setTimer(fire, longestMs);
      },
    };
  }

  // One folder after another, with a break for everything else in between: twenty sessions at work
  // are a good part of a tenth of a second. What changes meanwhile waits for the next burst.
  let batch = [];
  let batchTimer = null;
  let changed = false;
  let active = false;
  const transcripts = burst(TRANSCRIPTS_MS, () => {
    batch.push(...pending);
    pending.clear();
    if (batchTimer === null) work();
  });

  function work() {
    batchTimer = null;
    const until = now() + SLICE_MS;
    while (batch.length) {
      const [folder, ids] = batch.shift();
      try {
        const how = refresh(folder, ids);
        if (how === 'activity') active = true;
        else if (how) changed = true;
      } catch (err) {
        // Looked at whole with the next change: how far it got is not known.
        pending.set(folder, null);
        changed = true;
        log.error(`[projects-watcher] refresh failed folder=${folder}`, err);
      }
      if (batch.length && now() >= until) {
        batchTimer = setTimer(work, 0);
        return;
      }
    }
    if (changed) notify('sessions');
    else if (active) notify('activity');
    changed = active = false;
  }

  const memory = burst(MEMORY_MS, () => {
    try { reindexMemory(); } catch (err) { log.error('[memory] reindex failed:', err.message); }
  });

  let recoveredAt = -Infinity;
  function recoverNow() {
    recoveredAt = now();
    memory.poke();
    try {
      if (recover()) notify('sessions');
    } catch (err) {
      log.error('[projects-watcher] recovery failed', err);
    }
  }
  const missed = burst(RECOVER_MS, () => {
    const passed = now() - recoveredAt;
    if (passed >= 0 && passed < RECOVER_APART_MS) { missed.poke(); return; } // less than 0: the clock was set back
    log.warn('[projects-watcher] changes arrived without a name, checking every folder');
    recoverNow();
  });

  function isKnown(folder) {
    try { return !!hasProjectPath(folder); } catch { return false; }
  }

  /**
   * Has something come or gone in a folder without a known project? Windows sends 'change' as
   * well when the time of the last access is written, at most once an hour: the hourly walk of
   * the token store lists every folder, and each was read again then.
   */
  function isNew(folder) {
    const time = changedAt(path.join(dir, folder));
    if (time !== null && unknown.get(folder) === time) return false;
    unknown.set(folder, time);
    return true;
  }

  function queue(folder, sessionId) {
    if (sessionId === null) pending.set(folder, null);
    else if (!pending.has(folder)) pending.set(folder, new Set([sessionId]));
    else pending.get(folder)?.add(sessionId);
    transcripts.poke();
  }

  /** filename is relative to dir: "folder/id.jsonl", "folder/id/subagents/agent-1.jsonl", "folder". */
  function onEvent(eventType, filename) {
    if (closed) return;
    if (!filename) { missed.poke(); return; }

    const parts = filename.split(path.sep);
    const folder = parts[0];
    const name = parts[parts.length - 1];
    if (!folder || folder === '.git') return;

    if (parts.length === 1) {
      // 'change' on a folder means something in it came or went, and that has an event of its own.
      if (eventType !== 'change' || (!isKnown(folder) && isNew(folder))) queue(folder, null);
    } else if (name.endsWith('.jsonl')) {
      try { noteTranscript(filename); } catch {}
      if (parts.length === 2) queue(folder, name.slice(0, -'.jsonl'.length));
      // A subagent's transcript changes nothing in the list, except that it can be the only file
      // that says which project the folder belongs to.
      else if (!isKnown(folder)) queue(folder, null);
    } else if (name.endsWith('.md')) {
      // The two places in this tree that the memory index reads.
      if (parts.length === 2 || (parts.length === 3 && parts[1] === 'memory')) memory.poke();
    }
  }

  function closeWatcher() {
    const old = watcher;
    watcher = null;
    try { old?.close(); } catch {}
  }

  function retry() {
    const delay = Math.min(RETRY_LONGEST_MS, RETRY_FIRST_MS * 2 ** (failures - 1));
    retryTimer = setTimer(() => { retryTimer = null; start(); }, delay);
  }

  function failed(err) {
    if (closed) return;
    if (watcher && now() - startedAt >= STEADY_MS) {
      failures = 0;
      reported = false;
    }
    closeWatcher();
    failures++;
    log.error(`[projects-watcher] failed (${failures} in a row), starting again`, err);
    if (failures >= REPORT_AT_FAILURE && !reported) {
      reported = true;
      report(err);
    }
    retry();
  }

  function start() {
    if (!exists(dir)) {
      // A first run: Claude Code has not made the folder yet.
      if (failures++ === 0) log.info('[projects-watcher] waiting for the projects folder');
      retry();
      return;
    }
    let started;
    try {
      started = watchFolder(dir, { recursive: true }, onEvent);
    } catch (err) {
      failed(err);
      return;
    }
    watcher = started;
    startedAt = now();
    started.on('error', (err) => { if (watcher === started) failed(err); });
    if (failures > 0) {
      log.info('[projects-watcher] running again');
      recoverNow();
    }
  }

  start();

  return {
    running: () => watcher !== null,
    /** A file has changed and the watch did not say so (slow-look.js). */
    missed: (filename) => onEvent('change', filename),
    /** Nothing runs after this: the database closes right behind it. */
    close() {
      closed = true;
      clearTimer(retryTimer);
      clearTimer(batchTimer);
      batch = [];
      for (const work of [transcripts, memory, missed]) work.cancel();
      pending.clear();
      closeWatcher();
    },
  };
}

module.exports = { watchProjects };
