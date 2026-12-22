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
 * On other systems and for a local drive all of this says yes at once.
 */

const MAX_CWD = 258;
// Windows drops these when it starts a program: in "work." it would run in "work" beside it.
const DROPPED_END = /[^.\\]\.\\|[^\\][. ]$/;
const DEVICE_NAME = /\\(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^\\]*)?$/i;

const WAIT_MS = 4000;      // for something the user asked for
const TRUST_MS = 20000;    // a share that answered may be looked at directly for this long
const RETRY_MS = 30000;    // one that did not is asked again after this

// The server is not there, or the way to it: Node has no name of its own for most of these.
const NO_ANSWER = new Set(['UNKNOWN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ECONNREFUSED', 'ECONNRESET', 'EIO']);

class NotReachable extends Error {
  constructor(message) { super(message); this.code = 'NOT_REACHABLE'; }
}

function createFolderAccess({
  platform = process.platform, home = os.homedir(), now = () => performance.now(),
  realpathSync = fs.realpathSync, statSync = fs.statSync,
  driveLook = createDriveLook(), behind = driveLook.behind,
} = {}) {
  const roots = new Map();   // root -> { state, at, looking }
  const reals = new Map();   // folder on a share -> its real path, as last seen
  const listeners = new Set();
  const isShare = (p) => /^[\\/]{2}/.test(p);
  const rootOf = (p) => path.win32.parse(path.win32.resolve(p)).root.toLowerCase();
  const homeRoot = platform === 'win32' ? rootOf(home) : null;

  /** The record of the drive or share this is on, or null when it is never asked. */
  function entryOf(p) {
    if (platform !== 'win32' || typeof p !== 'string' || !p) return null;
    const root = rootOf(p);
    if (!root || (root === homeRoot && !isShare(root))) return null;
    if (!roots.has(root)) roots.set(root, { root, state: 'new', at: -Infinity, looking: null });
    return roots.get(root);
  }

  function look(entry) {
    entry.looking ||= behind(entry.root).then(
      (real) => (isShare(real) ? 'answers' : 'local'),
      // A drive that is not plugged in, a share without the right to it: that is a quick answer each time.
      (err) => (NO_ANSWER.has(err.code) ? 'silent' : 'away'),
    ).then((state) => {
      const before = entry.state;
      Object.assign(entry, { state, at: now(), looking: null });
      if (before !== state && (state === 'answers' || state === 'local')) for (const fn of listeners) fn(entry.root);
      return state;
    });
    return entry.looking;
  }

  const age = (entry) => now() - entry.at;
  const isGood = (entry) => entry.state === 'local' || (entry.state === 'answers' && age(entry) < TRUST_MS);

  /** Whether main may look at this path right now without a long wait. If not, it is asked in the background. */
  function mayLook(p) {
    const entry = entryOf(p);
    if (!entry || isGood(entry)) return true;
    if (entry.state === 'answers' || age(entry) >= RETRY_MS) look(entry);
    return entry.state === 'away';
  }

  /** The same for something the user asked for: waits a little. */
  async function answers(p, waitMs = WAIT_MS) {
    const entry = entryOf(p);
    if (!entry || isGood(entry)) return true;
    // It was silent a moment ago: not the same wait again for every click.
    if (entry.state === 'silent' && age(entry) < RETRY_MS) return false;
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, waitMs, 'silent'); });
    const state = await Promise.race([look(entry), late]);
    clearTimeout(timer);
    return state !== 'silent';
  }

  const nameOf = (p) => (isShare(p) ? path.win32.parse(path.win32.resolve(p)).root.replace(/\\$/, '') : `Drive ${path.win32.parse(p).root.slice(0, 2)}`);

  const whyNot = (p) => `${nameOf(p)} cannot be reached. Check the network and try again.`;

  /** Throws a message for the user when the drive or share of this path does not answer. Before any direct look at a path the page names. */
  async function mustAnswer(p) {
    if (!await answers(p)) throw new NotReachable(whyNot(p));
  }

  /** Those of the paths that main may look at, after a short wait for the others. */
  async function reachable(paths, waitMs) {
    const good = await Promise.all(paths.map((p) => answers(p, waitMs)));
    return paths.filter((_p, i) => good[i]);
  }

  /**
   * What is wrong with a folder that a program is to start in, or null. For a share only after answers().
   * failed: it was tried and did not work.
   */
  function whatIsWrong(folder, { failed = false } = {}) {
    folder = String(folder ?? '');
    let stat = null;
    try { stat = statSync(folder); } catch {}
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
    if (platform === 'win32') {
      const { root } = path.win32.parse(folder);
      try { statSync(root); } catch { return `${nameOf(folder)} is not there. Connect it and try again: ${folder}`; }
    }
    return `This folder does not exist any more: ${folder}`;
  }

  /** The words for an error with something in this folder: "ENOENT" says little when the whole folder is gone. */
  const explain = (err, folder) => (err.code === 'ENOENT' && whatIsWrong(folder)) || err.message;

  /** fs.realpathSync, and for a share that cannot be asked now what it said last. Throws like it. */
  function realPath(p) {
    const entry = entryOf(p);
    if (!entry || entry.state === 'local') return realpathSync(p);
    if (mayLook(p)) {
      const real = realpathSync(p);
      reals.set(p, real);
      return real;
    }
    return reals.get(p) || p;
  }

  return {
    mayLook, answers, whyNot, mustAnswer, reachable, whatIsWrong, explain, realPath,
    /** For the end of the app. */
    end: driveLook.end,
    /** fn(root) when a drive or share answers that did not before. */
    onAnswer(fn) { listeners.add(fn); },
  };
}

module.exports = { ...createFolderAccess(), createFolderAccess, MAX_CWD, WAIT_MS, TRUST_MS, RETRY_MS };
