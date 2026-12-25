// driver-custody.js — own every process we start, so a stop is a real stop.
//
// Today this repo has no process custody at all. The scheduler's child is held
// in a local const (main.js:1797) and registered nowhere; `before-quit`
// (main.js:1841-1862) kills PTYs only; there is no taskkill, no `detached`, and
// no tree-kill anywhere outside node_modules. And the app can exit without any
// hook running: electron-reloader (only when hot reload is on,
// SWITCHBOARD_HOT_RELOAD=1) calls `app.relaunch(); app.exit(0)`, and
// `app.exit()` emits neither before-quit nor will-quit.
//
// The consequence is that a hung or runaway scheduled run cannot be stopped at
// all, and any "halt" the app reports is cosmetic — it stops the timer, not the
// process that is doing the work.
//
// Two rules make this safe rather than dangerous:
//
//   Verify before killing.  Pids are reused. A record whose pid now belongs to
//   some unrelated process must be dropped, never killed. Identity = the
//   recorded start time matching the live process's creation time, plus a
//   fingerprint of the command line.
//
//   Verify after killing.   We do not report "stopped" until the process is
//   confirmed gone. If it will not die, that is reported loudly with the
//   surviving pid, not swallowed.

const { execFileSync } = require('child_process');
const store = require('./driver-store');
const { pauseThread } = require('./write-whole');

// How far apart the recorded spawn time and the OS's reported creation time may
// be before we refuse to believe it is the same process. Generous, because the
// record is written before spawn returns.
const CREATION_TOLERANCE_MS = 10_000;

let _now = () => Date.now();
let _platform = process.platform;
let _exec = execFileSync;
let _log = console;
let _store = store;

function init(ctx = {}) {
  _now = ctx.now || (() => Date.now());
  _platform = ctx.platform || process.platform;
  _exec = ctx.execFileSync || execFileSync;
  _log = ctx.log || console;
  _store = ctx.store || store;
}

// ------------------------------------------------------------------ registry

function list() {
  const recs = _store.readJson(_store.paths().children, []);
  return Array.isArray(recs) ? recs : [];
}

// Helpers of the app, and nobody's work: one words the spoken summaries (speech-ipc.js), one answers from the notes (ask-notes-answer.js), and one writes where a session stands (card-texts.js).
const HELPERS = ['speech-summary-warm', 'ask-notes-warm', 'card-texts'];

/** The scheduled runs that go on without a terminal ("run now"): [{ label, projectPath }], as the tasks tell theirs. mine: not those of another Switchboard. */
function running({ mine = false } = {}) {
  return list().filter((run) => (!mine || run.app === process.pid) && !HELPERS.includes(run.tag) && isPidAlive(run.pid)).map(({ tag, cwd }) => ({ label: tag || 'A scheduled run', projectPath: cwd }));
}

/**
 * Record a child BEFORE it is spawned.
 *
 * Throws if the registry cannot be written. That is deliberate and callers must
 * honour it: if we cannot record the child, we cannot promise to stop it, so it
 * must not be started. "Log and continue" here is how orphans are made.
 */
function register(rec) {
  if (!rec || typeof rec.pid !== 'number') throw new Error('register requires a numeric pid');
  const entry = {
    pid: rec.pid,
    startedAtMs: typeof rec.startedAtMs === 'number' ? rec.startedAtMs : _now(),
    cwd: rec.cwd || null,
    tag: rec.tag || null,          // e.g. the schedule name or session id
    cmdlineNeedle: rec.cmdlineNeedle || null,
    armId: rec.armId || null,
    app: process.pid,              // the Switchboard that started it
  };
  _store.changeList(_store.paths().children, (all) => [...all.filter(r => r.pid !== entry.pid), entry]); // throws on failure
  _store.appendEvent('CHILD_REGISTERED', entry);
  return entry;
}

function unregister(pid) {
  try {
    _store.changeList(_store.paths().children, (all) => all.filter(r => r.pid !== pid));
  } catch (err) {
    // Failing to forget a dead child is not dangerous — the identity check will
    // drop it on the next reap. Failing to *record* one is; that still throws.
    _log.error?.('[custody] could not unregister', pid, err.message);
    return false;
  }
  _store.appendEvent('CHILD_UNREGISTERED', { pid });
  return true;
}

// ------------------------------------------------------------------ identity

/** Cross-platform liveness probe. Signal 0 tests existence without signalling. */
function isPidAlive(pid) {
  if (typeof pid !== 'number' || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means it exists but belongs to someone else — still alive.
    return err && err.code === 'EPERM';
  }
}

/**
 * Ask the OS what this pid actually is.
 * @returns {{pid:number, creationMs:number|null, commandLine:string|null}|null}
 */
function inspect(pid) {
  if (!isPidAlive(pid)) return null;
  try {
    if (_platform === 'win32') {
      const out = _exec('powershell', [
        '-NoProfile', '-NonInteractive', '-Command',
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; ` +
        'if ($null -eq $p) { "" } else { ' +
        '@{ c = [Math]::Floor(([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()); ' +
        'l = $p.CommandLine } | ConvertTo-Json -Compress }',
      ], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (!out) return null;
      const parsed = JSON.parse(out);
      return { pid, creationMs: Number(parsed.c) || null, commandLine: parsed.l || null };
    }
    const out = _exec('ps', ['-p', String(pid), '-o', 'lstart=,args='], {
      env: { ...process.env, LC_ALL: 'C' }, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!out) return null;
    // "Wed Dec 23 12:31:00 2026 claude -p ...". Without its time a number given again to the Claude of somebody else would pass for ours.
    const [, began, commandLine] = /^(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/s.exec(out) || [null, '', out];
    return { pid, creationMs: Date.parse(began) || null, commandLine };
  } catch {
    return null;
  }
}

/**
 * Is the live process at this pid the one we recorded?
 *
 * Answers `ok:false` for a pid that is dead (nothing to do) and for a pid that
 * has been reused (must NOT be killed). Only a positive identity match permits
 * a kill.
 */
function verify(record) {
  if (!record || typeof record.pid !== 'number') return { ok: false, reason: 'bad_record' };
  if (!isPidAlive(record.pid)) return { ok: false, reason: 'not_running' };

  const live = inspect(record.pid);
  if (!live) return { ok: false, reason: 'not_inspectable' };

  if (typeof live.creationMs === 'number' && typeof record.startedAtMs === 'number') {
    const drift = Math.abs(live.creationMs - record.startedAtMs);
    if (drift > CREATION_TOLERANCE_MS) {
      return { ok: false, reason: 'pid_reused', driftMs: drift, live };
    }
  }

  if (record.cmdlineNeedle && live.commandLine
      && !live.commandLine.includes(record.cmdlineNeedle)) {
    return { ok: false, reason: 'cmdline_mismatch', live };
  }

  return { ok: true, live };
}

/**
 * Does another Switchboard that still runs own this child? The registry is one for
 * the computer, and a second copy with its own data folder starts and quits beside
 * the first. Records of older versions do not name their app: the one with the lock.
 * An app is older than what it started, so a younger process only has its number.
 */
function isOfAnotherApp(record) {
  const app = record?.app ?? _store.readJson(_store.paths().lock, null)?.pid;
  if (typeof app !== 'number' || app === process.pid || !isPidAlive(app)) return false;
  const live = inspect(app);
  return !live || typeof live.creationMs !== 'number' || typeof record.startedAtMs !== 'number'
    || live.creationMs <= record.startedAtMs + CREATION_TOLERANCE_MS;
}

// -------------------------------------------------------------------- kill

/** Kill a process and its descendants. Returns whether death was confirmed. */
function killTree(pid) {
  try {
    if (_platform === 'win32') {
      _exec('taskkill', ['/PID', String(pid), '/T', '/F'], {
        encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'],
      });
      // Windows ends a process a moment after it says so.
      for (let i = 0; i < 30 && isPidAlive(pid); i++) pauseThread(100);
    } else {
      // Negative pid targets the process group, which is why children are
      // spawned detached. Fall back to the bare pid if there is no group.
      try { process.kill(-pid, 'SIGTERM'); } catch { process.kill(pid, 'SIGTERM'); }
      // Give it a moment to exit cleanly before escalating.
      for (let i = 0; i < 30 && isPidAlive(pid); i++) pauseThread(100);
      if (isPidAlive(pid)) {
        try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); }
      }
    }
  } catch (err) {
    // taskkill exits non-zero when the process is already gone; that is success.
    if (!isPidAlive(pid)) return { killed: true, alreadyGone: true };
    return { killed: false, error: err.message };
  }
  return { killed: !isPidAlive(pid) };
}

/**
 * Ends a child of this app that is held as an object, while the windows go on: killTree stands
 * still until it is gone. It stays in the registry until then, so a quit or a halt ends it as well.
 */
function endChild(child) {
  const { pid } = child;
  let harder = null;
  child.once('exit', () => { clearTimeout(harder); unregister(pid); });
  if (_platform === 'win32') {
    require('./end-tree').endTree(pid, (error) => { if (error && isPidAlive(pid)) _log.warn?.(`[custody] pid ${pid} did not end:`, error.message); });
    return;
  }
  child.kill('SIGTERM');
  harder = setTimeout(() => child.kill('SIGKILL'), 3000);
  harder.unref();
}

/**
 * Stop one recorded child, safely.
 * A pid that has been reused is dropped from the registry, never killed.
 */
function stop(record) {
  const v = verify(record);
  // It runs, and nobody could say what it is: PowerShell can take more than its
  // time on a busy computer. Forgotten it would go on where no later stop finds it.
  if (v.reason === 'not_inspectable' && isPidAlive(record.pid)) {
    _store.appendEvent('CHILD_KEPT', { pid: record.pid, reason: v.reason });
    return { pid: record.pid, verified: false, reason: v.reason, killed: false, kept: true };
  }
  if (!v.ok) {
    unregister(record.pid);
    _store.appendEvent('CHILD_DROPPED', { pid: record.pid, reason: v.reason, driftMs: v.driftMs });
    return { pid: record.pid, verified: false, reason: v.reason, killed: false };
  }
  const k = killTree(record.pid);
  _store.appendEvent(k.killed ? 'CHILD_KILLED' : 'CHILD_KILL_FAILED', {
    pid: record.pid, tag: record.tag, ...k,
  });
  if (k.killed) unregister(record.pid);
  return { pid: record.pid, verified: true, killed: k.killed, error: k.error,
           commandLine: v.live && v.live.commandLine };
}

/**
 * Reap every recorded child. Call at startup BEFORE anything else runs, and on
 * halt. Returns a report; survivors are the loud case, and error when the registry could not be read.
 * all: also those of another Switchboard that runs, which only the global stop may end.
 */
function reap({ all = false } = {}) {
  let found;
  // Held by a scanner for a moment it is not empty: nothing would be ended, and nobody told.
  try { found = _store.readList(_store.paths().children); } catch (err) {
    _log.error?.('[custody] the registry could not be read, so nothing was ended:', err.message);
    return { results: [], survivors: [], kept: [], degraded: false, error: err.message };
  }
  const records = (Array.isArray(found) ? found : []).filter((record) => all || !isOfAnotherApp(record));
  const results = records.map(stop);
  const survivors = results.filter(r => r.verified && !r.killed);
  const kept = results.filter(r => r.kept); // nobody could say in time what it is
  if (records.length) {
    _store.appendEvent('REAPED', {
      considered: records.length,
      killed: results.filter(r => r.killed).length,
      dropped: results.filter(r => !r.verified && !r.kept).length,
      kept: results.filter(r => r.kept).length,
      survivors: survivors.map(s => ({ pid: s.pid, commandLine: s.commandLine })),
    });
  }
  return { results, survivors, kept, degraded: survivors.length > 0 };
}

let _stops = 0;
/** How often the global stop was pressed here. A program that was being started meanwhile was not found by it, also when the stop is lifted by now. */
const stops = () => _stops;

/** Kill everything and write the global stop, in that order. */
function haltAndReap(reason) {
  _stops += 1;
  _store.halt(reason);
  return reap({ all: true });
}

module.exports = {
  init,
  list,
  running,
  register,
  unregister,
  isPidAlive,
  inspect,
  verify,
  killTree,
  endChild,
  stop,
  reap,
  haltAndReap,
  stops,
  CREATION_TOLERANCE_MS,
};
