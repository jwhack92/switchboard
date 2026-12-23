'use strict';
// older-main.js: a line in the log when a main process of an earlier run is
// still there. After some quits the process stayed although the app was closed.
//
// Each run writes its process id into main-runs.json in the app's own profile
// folder (the folder the single-instance lock is tied to). The next run looks at
// the ids it finds, after a wait that gives a normal quit time to finish. It
// only reports: nothing here ends a process.

const nodeFs = require('fs');
const path = require('path');
const { execFile: execOffMain } = require('./spawn-off-main');

const FILE = 'main-runs.json';
const LOOK_AFTER_MS = 20000;
const KEEP = 10;
// Windows gives a process id to another process later on. The one that wrote the
// record started before it did, by no more than this.
const START_SLACK_MS = 120000;

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

const isRun = (r) => !!r && Number.isInteger(r.pid) && r.pid > 0 && Number.isFinite(r.at);

/** When the process with this id started, in ms, or null when that is not known. */
function startedAt(pid, execFile) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    const command = `([DateTimeOffset](Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`;
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { timeout: 20000, windowsHide: true }, (err, stdout) => {
      const ms = err ? NaN : Number(String(stdout).trim() || NaN);
      resolve(Number.isFinite(ms) ? ms : null);
    });
  });
}

/**
 * Records this run and, LOOK_AFTER_MS later, logs each earlier one whose process
 * is still there. Never throws.
 */
function watchForOlderMain({ dir, log, pid = process.pid, now = Date.now, alive = isAlive, fs = nodeFs, execFile = execOffMain, setTimer = setTimeout } = {}) {
  try {
    const file = path.join(dir, FILE);
    let runs = [];
    try { runs = JSON.parse(fs.readFileSync(file, 'utf8')).filter(isRun); } catch {}
    const older = runs.filter((r) => r.pid !== pid && alive(r.pid));
    fs.writeFileSync(file, JSON.stringify([...older, { pid, at: now() }].slice(-KEEP)));
    if (!older.length) return;
    const timer = setTimer(async () => {
      for (const run of older) {
        try {
          if (!alive(run.pid)) continue;
          const started = await startedAt(run.pid, execFile);
          if (started !== null && (started > run.at || run.at - started > START_SLACK_MS)) continue;
          log.warn(`[startup] an older main process is still running: pid=${run.pid}, started ${new Date(started ?? run.at).toISOString()}`
            + `${started === null ? ' (its start time could not be read, so it may be another program with the same id)' : ''}`);
        } catch {}
      }
    }, LOOK_AFTER_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
  } catch (err) {
    try { log.warn('[startup] the check for an older main process did not run:', err.message); } catch {}
  }
}

module.exports = { watchForOlderMain, LOOK_AFTER_MS };
