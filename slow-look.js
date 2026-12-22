'use strict';
// The slow look for what no event tells.
//
// A watch on a folder can be silent: on a network drive, after the computer slept, when too
// much changed at once. Nobody says so then, and a question, a title or the tasks of a session
// would stay old on the screen for good. So while sessions run, the files Claude Code writes
// for them are looked at a little oftener than once a minute, whether a window is seen or not:
// a question calls the user out of a hidden window too. What is new goes the way the watch
// would have sent it. The files of the context hook have a look of their own
// (session-signals.js MARKER_RECHECK_MS, public/ctx-handoff.js POLL_EVERY_TICKS).

const path = require('path');

const LOOK_EVERY_MS = 45000;

/**
 * activeSessions   main's: id -> record (projectFolder, exited, isPlainTerminal, realSessionId)
 * readStatuses()   reads the status files again (cli-status.js)
 * tell(relative)   "folder/id.jsonl" has changed (projects-watcher.js)
 */
function createSlowLook({
  projectsDir, activeSessions, readStatuses, tell, log,
  fs = require('fs'), setTimer = setInterval, clearTimer = clearInterval,
}) {
  let timer = null;
  let asking = false; // a drive that does not answer holds a thread for each question
  let known = new Map(); // relative -> its size and time at the last look

  function transcripts() {
    const names = [];
    for (const [key, session] of activeSessions) {
      if (session.exited || session.isPlainTerminal) continue;
      names.push(session.projectFolder ? path.join(session.projectFolder, `${session.realSessionId || key}.jsonl`) : null);
    }
    return names;
  }

  const attempt = (what) => { try { what(); return true; } catch (err) { log.error('[slow-look]', err); return false; } };

  async function now() {
    const names = transcripts();
    if (!names.length) return;
    attempt(readStatuses);
    if (asking) return;
    asking = true;
    try {
      const next = new Map();
      for (const name of new Set(names)) {
        if (!name) continue;
        let stamp;
        try { const { size, mtimeMs } = await fs.promises.stat(path.join(projectsDir, name)); stamp = `${size} ${mtimeMs}`; } catch { continue; } // not written yet, or not to be had now
        if (known.get(name) === stamp || attempt(() => tell(name))) next.set(name, stamp);
      }
      known = next;
    } finally { asking = false; }
  }

  return {
    now,
    start() {
      if (timer) return;
      timer = setTimer(now, LOOK_EVERY_MS);
      timer?.unref?.();
    },
    stop() { if (timer) clearTimer(timer); timer = null; },
  };
}

module.exports = { createSlowLook, LOOK_EVERY_MS };
