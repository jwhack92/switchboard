'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDriveLook } = require('./drive-look');

/**
 * Which folders the main thread may look at.
 *
 * A look at a share whose server does not answer takes Windows about 27 s, and again after half a
 * minute. fs.existsSync, or starting a program there, stops every window and terminal for that long.
 * So a share, and a drive that may stand for one, is asked in the background first, one look at a
 * time per drive or share (drive-look.js).
 *
 * What this cannot prevent: a share that goes away while it is in use. For TRUST_MS after its last
 * answer the lists still look at it directly, and for FRESH_MS so does what the user asks for. But
 * not once a new question to it has been out for FRESH_MS.
 *
 * On other systems and for a local drive all of this says yes at once.
 */

const MAX_CWD = 258;
// Windows drops these when it starts a program: in "work." it would run in "work" beside it.
const DROPPED_END = /[^.\\]\.\\|[^\\][. ]$/;
const DEVICE_NAME = /\\(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^\\]*)?$/i;

const WAIT_MS = 4000;      // for something the user asked for
const BEGIN_MS = 20000;    // for the process that looks (drive-look.js) to begin: what it takes says nothing about the drive
const TRUST_MS = 20000;    // a share that answered may be looked at directly for this long, by the lists
const FRESH_MS = 2000;     // and by something the user asked for
const RETRY_MS = 30000;    // one that did not is asked again after this, each time after twice as long
const RETRY_MAX_MS = 5 * 60 * 1000;
// Every asynchronous look of the app takes one of 4 threads (libuv), and one that hangs keeps it.
// With all 4 on a dead share no file of any other folder is read.
const AT_ONCE = 2;

// The server is not there, or the way to it: Node has no name of its own for most of these.
const NO_ANSWER = new Set(['UNKNOWN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EHOSTDOWN', 'ECONNREFUSED', 'ECONNRESET', 'ENOTCONN', 'ESTALE', 'EIO']);

class NotReachable extends Error {
  constructor(message) { super(message); this.code = 'NOT_REACHABLE'; }
}

function startTimer(fn, ms) {
  const timer = setTimeout(fn, ms);
  timer.unref();
  return () => clearTimeout(timer);
}

function createFolderAccess({
  platform = process.platform, home = os.homedir(), now = () => performance.now(), later = startTimer,
  realpathSync = fs.realpathSync, statSync = fs.statSync,
  driveLook = createDriveLook(), behind = driveLook.behind, promises = fs.promises,
} = {}) {
  const roots = new Map();   // root -> { state, at, looking, since, turnedAway, refused, retryMs, cancel }
  const reals = new Map();   // folder on a share -> its real path, as last seen
  const listeners = new Set();
  let ended = false;
  const isShare = (p) => /^[\\/]{2}/.test(p);
  const rootOf = (p) => path.win32.parse(path.win32.resolve(p)).root.toLowerCase();
  const homeRoot = platform === 'win32' ? rootOf(home) : null;

  /** The record of the drive or share this is on, or null when it is never asked. */
  function entryOf(p) {
    if (platform !== 'win32' || typeof p !== 'string' || !p) return null;
    const root = rootOf(p);
    if (!root || (root === homeRoot && !isShare(root))) return null;
    if (!roots.has(root)) roots.set(root, { root, state: 'new', at: -Infinity, looking: null, since: 0, turnedAway: false, refused: false, retryMs: RETRY_MS, cancel: null });
    return roots.get(root);
  }

  function look(entry) {
    if (entry.looking) return entry.looking;
    entry.cancel?.();
    entry.cancel = null;
    entry.since = now();
    entry.looking = behind(entry.root).then(
      (real) => (isShare(real) ? 'answers' : 'local'),
      // A drive that is not plugged in, a share without the right to it: that is a quick answer each time.
      (err) => (NO_ANSWER.has(err.code) ? 'silent' : 'away'),
    ).then((state) => {
      const before = entry.state;
      Object.assign(entry, { state, at: now(), looking: null });
      if (state === 'silent') lookLater(entry);
      else entry.retryMs = RETRY_MS;
      if (state !== 'answers' && state !== 'local') return state;
      const known = before === state && !entry.refused;
      const news = !known || entry.turnedAway;
      entry.turnedAway = entry.refused = false;
      if (news) for (const fn of listeners) fn(entry.root, { known });
      return state;
    });
    return entry.looking;
  }

  /** So that it is found again when nobody asks for it. */
  function lookLater(entry) {
    if (ended) return;
    entry.cancel = later(() => look(entry), entry.retryMs);
    entry.retryMs = Math.min(entry.retryMs * 2, RETRY_MAX_MS);
  }

  const age = (entry) => now() - entry.at;
  // It is being asked again and takes long: what it said before is no longer good.
  const isLate = (entry) => !!entry.looking && now() - entry.since >= FRESH_MS;
  const isGood = (entry, trustMs = TRUST_MS) => entry.state === 'local' || (entry.state === 'answers' && age(entry) < trustMs && !isLate(entry));

  /**
   * Whether main may look at this path right now without a long wait. If not, it is asked in the
   * background, and onAnswer follows. tell false: not for this caller, it has what it needs.
   */
  function mayLook(p, { tell = true } = {}) {
    const entry = entryOf(p);
    if (!entry || isGood(entry)) return true;
    if (entry.state === 'answers' || age(entry) >= RETRY_MS) look(entry);
    if (entry.state === 'away' && !isLate(entry)) return true;
    if (tell) entry.turnedAway = true;
    return false;
  }

  /** Whether it answers within waitMs, counted from the start of the look: a look that is out is waited for once. */
  async function inTime(entry, waitMs) {
    const looking = look(entry);
    let timer;
    const lateAt = (at) => new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, at - now()), 'silent'); });
    let from = entry.since;
    if (driveLook.begunAt && behind === driveLook.behind && driveLook.begunAt() === null) {
      await Promise.race([looking, driveLook.whenBegun(), lateAt(entry.since + BEGIN_MS)]);
      clearTimeout(timer);
    }
    if (driveLook.begunAt && behind === driveLook.behind) from = Math.max(from, driveLook.begunAt() ?? -Infinity);
    const state = await Promise.race([looking, lateAt(from + waitMs)]);
    clearTimeout(timer);
    if (state === 'silent') entry.turnedAway = true;
    return state !== 'silent';
  }

  /** The same for something the user asked for: waits a little, and tries again what was silent. */
  async function answers(p, waitMs = WAIT_MS) {
    const entry = entryOf(p);
    if (!entry || isGood(entry, FRESH_MS) || await inTime(entry, waitMs)) return true;
    entry.refused = true;
    return false;
  }

  const nameOf = (p) => (platform !== 'win32' ? p : isShare(p) ? path.win32.parse(path.win32.resolve(p)).root.replace(/\\$/, '') : `Drive ${path.win32.parse(p).root.slice(0, 2)}`);

  /** One that has not answered yet is not one that is gone. */
  const isStillAsked = (p) => { const entry = entryOf(p); return !!entry?.looking && !isShare(p) && entry.state !== 'silent' && entry.state !== 'away'; };
  const whyNot = (p) => (isStillAsked(p) ? `${nameOf(p)} has not answered yet. The computer may be busy, or it is a network drive that is not connected. Try again in a moment.`
    : `${nameOf(p)} cannot be reached. Check the network and try again.`);

  /** Throws a message for the user when the drive or share of one of these paths does not answer. Before any direct look at a path the page names. */
  async function mustAnswer(...paths) {
    const good = await Promise.all(paths.map((p) => answers(p)));
    const silent = good.indexOf(false);
    if (silent >= 0) throw new NotReachable(whyNot(paths[silent]));
  }

  let busy = 0;
  const queue = [];

  /** One call of fs.promises. For a share it asks first, throws like mustAnswer(), and takes AT_ONCE threads at most. */
  async function carefully(name, p, ...rest) {
    const entry = entryOf(p);
    if (!entry || entry.state === 'local') return promises[name](p, ...rest);
    await mustAnswer(p);
    const waits = busy >= AT_ONCE;
    if (waits) await new Promise((resolve) => queue.push(resolve));
    else busy++;
    try {
      // The one before may have been a look that hung.
      if (waits) await mustAnswer(p);
      return await promises[name](p, ...rest);
    } finally {
      const next = queue.shift();
      if (next) next();
      else busy--;
    }
  }
  const fsp = Object.fromEntries(['stat', 'lstat', 'realpath', 'readdir', 'readFile', 'open'].map((name) => [name, (...args) => carefully(name, ...args)]));

  /** For a list: those of the paths that main may look at, after a short wait for the others. One that was silent a moment ago is not asked again. */
  async function reachable(paths, waitMs = WAIT_MS) {
    const good = await Promise.all(paths.map((p) => {
      const entry = entryOf(p);
      if (!entry || isGood(entry)) return true;
      return (entry.state !== 'silent' || age(entry) >= RETRY_MS) && inTime(entry, waitMs);
    }));
    return paths.filter((_p, i) => good[i]);
  }

  /**
   * What is wrong with a folder that a program is to start in, or null. For a share only after answers().
   * failed: it was tried and did not work. typed: the user has just written the path, so it was not there before either.
   */
  function whatIsWrong(folder, { failed = false, typed = false } = {}) {
    folder = String(folder ?? '');
    let stat = null;
    let code;
    try { stat = statSync(folder); } catch (err) { code = err.code; }
    if (stat && !stat.isDirectory()) return `This is not a folder: ${folder}`;
    if (stat) {
      if (platform !== 'win32') return null;
      const name = folder.replace(/\//g, '\\');
      const cannot = 'Windows cannot start a program in this folder, because';
      if (DROPPED_END.test(name)) return `${cannot} a name in its path ends with a dot or a space: ${folder}`;
      if (failed && DEVICE_NAME.test(name)) return `${cannot} it keeps its name for a device: ${folder}`;
      // Windows starts no program in a longer one, whatever its long path setting is.
      if (folder.length > MAX_CWD) return `The path of this folder has ${folder.length} characters. Windows can start a program only in one of at most ${MAX_CWD}: ${folder}`;
      return null;
    }
    // Only these two say that it is not there.
    if (NO_ANSWER.has(code)) return whyNot(folder);
    if (code && code !== 'ENOENT' && code !== 'ENOTDIR') return `This folder cannot be opened (${code}): ${folder}`;
    if (platform === 'win32') {
      const { root } = path.win32.parse(folder);
      try { statSync(root); } catch { return `${nameOf(folder)} is not there. Connect it and try again: ${folder}`; }
    }
    return typed ? 'There is no folder at this path.' : `This folder no longer exists: ${folder}`;
  }

  /** After a look at it that failed: whyNot() when it only did not answer, null when it is really not there. */
  function noAnswer(p) {
    try { statSync(p); } catch (err) { if (NO_ANSWER.has(err.code)) return whyNot(p); }
    return null;
  }

  /** The words for an error with something in this folder: "ENOENT" says little when the whole folder is gone. */
  const explain = (err, folder) => (err.code === 'ENOENT' && whatIsWrong(folder)) || err.message;

  /** fs.realpathSync, and for a share that cannot be asked now what it said last. Throws like it. */
  function realPath(p) {
    const entry = entryOf(p);
    if (!entry || entry.state === 'local') return realpathSync(p);
    const seen = reals.get(p);
    if (!mayLook(p, { tell: !seen })) return seen || p;
    const real = realpathSync(p);
    reals.set(p, real);
    return real;
  }

  return {
    mayLook, answers, whyNot, mustAnswer, reachable, whatIsWrong, noAnswer, explain, realPath, fsp,
    /** Whether this is on a share, or on a drive that may stand for one: only those are ever asked. */
    isAsked: (p) => !!entryOf(p) && entryOf(p).state !== 'local',
    /** For the end of the app. */
    end() {
      ended = true;
      for (const entry of roots.values()) entry.cancel?.();
      driveLook.end();
    },
    /**
     * fn(root, { known }) when a drive or share answers that did not before, or that someone was not let look at meanwhile.
     * known: it had answered before and no user was told that it does not. Only the lists missed something.
     */
    onAnswer(fn) { listeners.add(fn); },
  };
}

module.exports = { ...createFolderAccess(), createFolderAccess, MAX_CWD, WAIT_MS, TRUST_MS, FRESH_MS, RETRY_MS, RETRY_MAX_MS };
