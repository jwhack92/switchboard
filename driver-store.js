// driver-store.js — durable, machine-wide state for the scheduler and driver.
//
// Three jobs, all of which the app needs today, before any driver exists:
//
//   HALT       A global stop. There is currently no way to stop all scheduled
//              runs at once; `stopScheduler()` only stops the timer, and cannot
//              be reached at all if the app is wedged. A file on disk can be
//              written by anything — a script, a phone syncing a folder, a
//              scheduled task — and is checked synchronously before every spawn.
//
//   Atomic     tmp + rename writes with bounded retries. On Windows, renameSync
//   writes     over an existing destination throws EPERM/EBUSY routinely
//              (Defender, OneDrive, backup agents). The conventional
//              `try {...} catch (e) { log.warn(e) }` shape silently freezes
//              whatever the file was tracking, so write failure is raised, not
//              logged, and callers are expected to treat it as halt-class.
//
//   Events     Append-only JSONL, so a wedged process still leaves a record.
//
// The directory is deliberately MACHINE-WIDE, not under SWITCHBOARD_DATA_DIR.
// A dev instance (`npm run electron-dev`) and the installed app must share one
// HALT file and one lock — otherwise the kill switch reaches only one of them.

const fsDefault = require('fs');
const path = require('path');
const os = require('os');
const { REASON: PASSING_REASON } = require('./halt-lift');
const { writeWhole, pauseThread, HELD, RETRY_AFTER_MS } = require('./write-whole');

const UNREADABLE_LOCK_MS = 60 * 1000;
// The lock of a list is held for some milliseconds.
const LIST_LOCK_WAIT_MS = 10;
const LIST_LOCK_TRIES = 500;
const LIST_LOCK_LEFT_MS = 10 * 1000;

let _fs = fsDefault;
let _now = () => Date.now();
let _log = console;
let _dir = null;

function defaultDir() {
  // LOCALAPPDATA on Windows; a dotdir elsewhere. Never under the Electron
  // userData dir and never under SWITCHBOARD_DATA_DIR — see the note above.
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : os.homedir();
  return process.platform === 'win32'
    ? path.join(base, 'switchboard-driver')
    : path.join(base, '.switchboard-driver');
}

function init(ctx = {}) {
  _fs = ctx.fs || fsDefault;
  _now = ctx.now || (() => Date.now());
  _log = ctx.log || console;
  _dir = ctx.dir || defaultDir();
  try {
    if (!_fs.existsSync(_dir)) _fs.mkdirSync(_dir, { recursive: true });
  } catch (err) {
    // Not fatal here: isHalted() fails closed, so an unusable directory stops
    // spawning rather than silently allowing it.
    _log.error?.('[driver-store] cannot create', _dir, err.message);
  }
  return _dir;
}

function dir() {
  if (!_dir) init();
  return _dir;
}

const paths = () => ({
  dir: dir(),
  halt: path.join(dir(), 'HALT'),
  lock: path.join(dir(), 'LOCK'),
  children: path.join(dir(), 'children.json'),
  usageWait: path.join(dir(), 'usage-wait.json'),
  events: path.join(dir(), 'events.jsonl'),
  arm: path.join(dir(), 'arm.json'),
});

// ------------------------------------------------------------------ HALT

/**
 * Is a global stop in force? Synchronous by design — it is checked immediately
 * before every spawn, and an async check there would be a TOCTOU window.
 *
 * Fails CLOSED: a file that exists but cannot be read counts as halted. The
 * only state that permits spawning is a file that is definitively absent.
 *
 * @returns {{halted: boolean, reason: string|null, since: number|null}}
 */
function isHalted() {
  const p = paths().halt;
  let raw;
  try {
    raw = _fs.readFileSync(p, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { halted: false, reason: null, since: null };
    // Permissions, a locked file, a corrupt directory — anything else means we
    // cannot prove the halt is absent, so we act as if it is present.
    return { halted: true, reason: `unreadable: ${err.message}`, since: null };
  }
  const firstLine = String(raw).split('\n')[0].trim();
  let since = null;
  try { since = _fs.statSync(p).mtimeMs; } catch {}
  return { halted: true, reason: firstLine || 'halted', since };
}

/** Write the global stop. Idempotent; an existing HALT keeps its original reason. */
function halt(reason, { overwrite = false } = {}) {
  const p = paths().halt;
  const existing = isHalted();
  // One that is lifted by itself (halt-lift.js) gives way: the stop of the user would be lifted with it.
  if (existing.halted && !overwrite && existing.reason !== PASSING_REASON) return existing;
  const body = `${String(reason || 'halted').split('\n')[0]}\n${new Date(_now()).toISOString()}\n`;
  _fs.writeFileSync(p, body, 'utf8');
  appendEvent('HALT', { reason });
  return isHalted();
}

/** Clear the global stop. Callers should require an explicit confirmation. */
function clearHalt() {
  const p = paths().halt;
  try {
    _fs.unlinkSync(p);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  appendEvent('HALT_CLEARED', {});
  return isHalted();
}

// ------------------------------------------------------------ atomic write

/**
 * Write JSON atomically. Throws if it cannot — deliberately.
 *
 * A caller tracking anything that bounds cost must treat a throw here as
 * halt-class: if the counter cannot be persisted, the bound is not real.
 */
function writeJsonAtomic(file, obj) {
  try {
    writeWhole(file, JSON.stringify(obj, null, 2), _fs);
    return true;
  } catch (err) {
    const e = new Error(`atomic write failed for ${file}: ${err.message}`);
    e.code = 'ATOMIC_WRITE_FAILED';
    e.cause = err;
    throw e;
  }
}

/**
 * Reads a list, changes it and writes it, with every other Switchboard kept out
 * meanwhile: two that read the same list would each write it without what the
 * other one added. Throws as writeJsonAtomic does. A lock that stays was left by
 * an app that ended in the middle, or cannot be made: then it goes on without.
 */
function changeList(file, change) {
  const lock = `${file}.lock`;
  let held = false;
  for (let tries = 0; !held && tries < LIST_LOCK_TRIES; tries++) {
    try {
      _fs.closeSync(_fs.openSync(lock, 'wx'));
      held = true;
    } catch (err) {
      // Windows says EPERM or EACCES while the last one is being deleted.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(err?.code)) break;
      try { if (Math.abs(Date.now() - _fs.statSync(lock).mtimeMs) > LIST_LOCK_LEFT_MS) _fs.unlinkSync(lock); } catch {}
      pauseThread(LIST_LOCK_WAIT_MS);
    }
  }
  try {
    const list = readList(file);
    writeJsonAtomic(file, change(Array.isArray(list) ? list : []));
  } finally {
    if (held) try { _fs.unlinkSync(lock); } catch {}
  }
}

/** A list that is held for a moment is not an empty one: written back as that, the programs in it could never be stopped. Throws then. */
function readList(file) {
  for (let tries = 0; ; tries++) {
    let text;
    try { text = _fs.readFileSync(file, 'utf8'); } catch (err) {
      if (!HELD.has(err?.code)) return [];
      if (tries === RETRY_AFTER_MS.length) throw err;
      pauseThread(RETRY_AFTER_MS[tries]);
      continue;
    }
    try { return JSON.parse(text); } catch { return []; }
  }
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(_fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// ------------------------------------------------------------------ events

/** Append one event. Never throws — losing a log line must not stop a halt. */
function appendEvent(type, data = {}) {
  try {
    const line = JSON.stringify({ t: new Date(_now()).toISOString(), type, ...data });
    _fs.appendFileSync(paths().events, line + '\n', 'utf8');
  } catch (err) {
    _log.error?.('[driver-store] event log write failed:', err.message);
  }
}

function readEvents({ limit = 500 } = {}) {
  let raw;
  try { raw = _fs.readFileSync(paths().events, 'utf8'); } catch { return []; }
  const lines = raw.split('\n').filter(Boolean);
  const tail = lines.slice(-limit);
  const out = [];
  for (const l of tail) {
    try { out.push(JSON.parse(l)); } catch { /* skip a torn line */ }
  }
  return out;
}

// ------------------------------------------------------------------- lock

/**
 * Acquire the machine-wide single-instance lock.
 *
 * `wx` is the point: the OS decides the winner, so two processes racing cannot
 * both win. A stale lock is breakable only after its recorded pid is confirmed
 * dead — never on a timeout heuristic, which two simultaneously-starting
 * processes both pass.
 *
 * `stale` in a refusal: nobody has the lock, but its file could not be deleted
 * just now. A virus scanner that looks at it lets go within a moment.
 *
 * @param {(pid:number)=>boolean} isPidAlive
 */
function acquireLock(isPidAlive) {
  const p = paths().lock;
  const payload = JSON.stringify({ pid: process.pid, startedAtMs: _now() });
  try {
    const fd = _fs.openSync(p, 'wx');
    try {
      _fs.writeFileSync(fd, payload, 'utf8');
    } catch (err) {
      // The disk is full: a lock without a holder must not stay behind.
      try { _fs.unlinkSync(p); } catch {}
      throw err;
    } finally { _fs.closeSync(fd); }
    return { ok: true, held: true };
  } catch (err) {
    // stale: it says nothing about who has it, so it is tried again before anybody is told.
    if (!err || err.code !== 'EEXIST') return { ok: false, reason: err && err.message, ...(HELD.has(err?.code) ? { stale: true } : {}) };
  }
  let raw = '';
  try { raw = _fs.readFileSync(p, 'utf8'); } catch (err) {
    // A scanner holds it for a moment: that says nothing about whose it is.
    if (err.code !== 'ENOENT') return { ok: false, reason: err.message, ...(HELD.has(err.code) ? { stale: true } : {}) };
  }
  let existing = null;
  try { existing = JSON.parse(raw); } catch { /* cut short, or being written */ }
  if (!existing || typeof existing.pid !== 'number') {
    // Written in one go right after it is made, so one that is still without a
    // pid later was cut short (a power cut) and nobody will ever release it.
    let age = 0;
    // Without a sign: the clock may have been ahead when it was made.
    try { age = Math.abs(_now() - _fs.statSync(p).mtimeMs); } catch {}
    if (age < UNREADABLE_LOCK_MS) return { ok: false, reason: 'lock held by an unreadable record' };
    try { _fs.unlinkSync(p); } catch (err) { return { ok: false, reason: err.message }; }
    appendEvent('LOCK_BROKEN', { unreadable: true });
    return acquireLock(isPidAlive);
  }
  if (existing.pid === process.pid) return { ok: true, held: true, reentrant: true };
  if (isPidAlive && isPidAlive(existing.pid)) {
    return { ok: false, reason: `lock held by live pid ${existing.pid}`, pid: existing.pid, startedAtMs: existing.startedAtMs };
  }
  // Recorded holder is gone: break and retake.
  try { _fs.unlinkSync(p); } catch (err) {
    // Tried again at once, it would call itself until the stack is full.
    if (err.code !== 'ENOENT') return { ok: false, stale: true, reason: err.message };
  }
  appendEvent('LOCK_BROKEN', { deadPid: existing.pid });
  return acquireLock(isPidAlive);
}

/**
 * Is the lock still ours? Two starts at the same moment, over the lock of a dead
 * one, can each delete it and make their own: the last one written counts. A lock
 * that somebody deleted is made again. Only another's name in it is a no.
 */
function holdsLock(isPidAlive) {
  const lock = acquireLock(isPidAlive);
  return lock.ok || typeof lock.pid !== 'number';
}

function releaseLock() {
  const p = paths().lock;
  const existing = readJson(p, null);
  // Without a name in it another app is writing it just now, or it was cut short (acquireLock).
  if (existing?.pid !== process.pid) return false;
  try { _fs.unlinkSync(p); } catch {}
  return true;
}

module.exports = {
  init,
  paths,
  defaultDir,
  isHalted,
  halt,
  clearHalt,
  writeJsonAtomic,
  readJson,
  changeList,
  readList,
  appendEvent,
  readEvents,
  acquireLock,
  holdsLock,
  releaseLock,
};
