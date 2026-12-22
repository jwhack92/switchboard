'use strict';
// terminal-holder-place.js: where the process that keeps the terminals runs from.
//
// On Windows a running program locks its files, so a holder that ran from the
// installation would block every update, and the installer ends each process
// whose program lies in the installation or has the app's name. So it gets a copy
// of its own, <userData>/terminals/<version>/, under a name of its own: Electron
// without what only windows need (some 230 MB), node-pty, and the few files of the
// holder. A copy and not hard links: an installer that writes a file in place
// would write through those.
//
// An AppImage is the same case: its files are gone when the app has ended.
// Elsewhere a program that runs can be replaced, and the holder has read all it
// needs when it starts.
//
// <version> is made from what is in the folder, so a new Switchboard with the same
// holder and Electron makes no new copy.

const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { isAlive, makeFolder, readState } = require('./terminal-holder-talk');

/** The holder's files. test/terminal-holder-place.test.js checks that they are all. */
const OWN_FILES = [
  'terminal-holder.js', 'terminal-holder-ring.js', 'terminal-holder-talk.js', 'write-whole.js', 'unfinished.js',
  'pty-spawn.js', 'pty-quit.js', 'pty-close.js', 'pty-natives.js', 'native-lock.js',
  'workers/pty-connect.js', 'workers/pty-close.js',
];
const SNAPSHOT = ['icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin'];
const RUNTIME = { win32: ['ffmpeg.dll', ...SNAPSHOT], linux: ['libffmpeg.so', ...SNAPSHOT] };
/** Written last, with the size of every file: a folder without it, or with a file missing, is no copy. */
const LIST = 'files.json';
/** A scanner can hold new files open for seconds, and their folder cannot be renamed then. */
const RENAME_AFTER_MS = [50, 100, 250, 500, 1000, 2000, 4000];

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const remove = (folder) => fsp.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

/**
 * createHolderPlace({ dir, log }) with dir = <userData>/terminals returns
 *   prepare()  a promise of { file, script, version }: what to start. Makes the copy
 *              when it is not there, without holding up the thread. Throws when it cannot
 *   clean({ all })  removes the copies of other versions that no holder runs from, and
 *              what a copy that was broken off has left; with all: true this version's
 *              too, for when the setting is off. A promise of the names
 * The others are for the tests.
 */
function createHolderPlace({
  dir, log, appDir = __dirname, execPath = process.execPath, electron = process.versions.electron,
  platform = process.platform, arch = process.arch, appImage = process.env.APPIMAGE,
}) {
  const copies = platform === 'win32' || (platform === 'linux' && !!appImage);
  const program = platform === 'win32' ? 'switchboard-terminals.exe' : 'switchboard-terminals';
  const pty = path.join(appDir, 'node_modules', 'node-pty');
  let making = null;

  async function versionOf() {
    const hash = crypto.createHash('sha256');
    const { version } = JSON.parse(await fsp.readFile(path.join(pty, 'package.json'), 'utf8'));
    hash.update(`${electron} ${platform} ${arch} ${version}`);
    for (const name of OWN_FILES) hash.update(name).update(await fsp.readFile(path.join(appDir, name)));
    return hash.digest('hex').slice(0, 12);
  }

  async function filesBelow(folder, wanted) {
    const found = [];
    let entries = [];
    try { entries = await fsp.readdir(path.join(pty, folder), { withFileTypes: true }); } catch { /* node-pty has one of two folders */ }
    for (const entry of entries) {
      const name = `${folder}/${entry.name}`;
      if (entry.isDirectory()) found.push(...await filesBelow(name, wanted));
      else if (wanted.test(name) && !name.endsWith('.test.js')) found.push(name);
    }
    return found;
  }

  /** [from, to]: to is below the new folder. */
  async function filesToCopy() {
    const native = /(\.(node|dll|exe)|\/spawn-helper)$/;
    const ofPty = [
      'package.json', ...await filesBelow('lib', /\.js$/), ...await filesBelow('build/Release', native),
      ...await filesBelow(`prebuilds/${platform}-${arch}`, native),
    ];
    return [
      [execPath, program],
      ...RUNTIME[platform].map((name) => [path.join(path.dirname(execPath), name), name]),
      ...OWN_FILES.map((name) => [path.join(appDir, name), `app/${name}`]),
      ...ofPty.map((name) => [path.join(pty, name), `app/node_modules/node-pty/${name}`]),
    ];
  }

  async function copyFile(from, to) {
    await fsp.mkdir(path.dirname(to), { recursive: true });
    // Electron reads files inside app.asar, but it copies only whole files of the disk.
    if (from.startsWith(appDir)) await fsp.writeFile(to, await fsp.readFile(from));
    else await fsp.copyFile(from, to);
    // On the disk before the folder gets its name: after a power cut its files would have the right size and nothing in them.
    const file = await fsp.open(to, 'r+');
    try {
      await file.sync();
      return (await file.stat()).size;
    } finally {
      await file.close();
    }
  }

  async function isWhole(folder) {
    try {
      const sizes = Object.entries(JSON.parse(await fsp.readFile(path.join(folder, LIST), 'utf8')));
      const same = await Promise.all(sizes.map(async ([name, size]) => (await fsp.stat(path.join(folder, name))).size === size));
      return sizes.length > 0 && same.every(Boolean);
    } catch {
      return false;
    }
  }

  async function rename(from, to) {
    for (let tries = 0; ; tries++) {
      try { return await fsp.rename(from, to); } catch (error) {
        if (tries === RENAME_AFTER_MS.length) throw error;
      }
      await wait(RENAME_AFTER_MS[tries]);
    }
  }

  async function make(folder) {
    const began = Date.now();
    const temporary = `${folder}.${process.pid}.tmp`;
    try {
      await remove(temporary);
      const sizes = {};
      for (const [from, to] of await filesToCopy()) sizes[to] = await copyFile(from, path.join(temporary, to));
      await fsp.writeFile(path.join(temporary, LIST), JSON.stringify(sizes));
      await remove(folder); // one with a file missing
      await rename(temporary, folder);
    } catch (error) {
      await remove(temporary).catch(() => {});
      throw error;
    }
    log.info(`[terminals] copied to ${folder} in ${Date.now() - began} ms`);
  }

  /**
   * Whether a holder runs from this folder, or may. It loads some of its files only
   * when it needs them, and Windows locks no more than the program: the rest could go.
   */
  async function isInUse(folder) {
    let state;
    try { state = readState(dir); } catch { return true; }
    if (state?.version === path.basename(folder) && isAlive(state.pid)) return true;
    // One that the state file does not name. No system opens a program that runs for writing.
    try { await (await fsp.open(path.join(folder, program), 'r+')).close(); } catch (error) { return error.code !== 'ENOENT'; }
    return false;
  }

  /** Puts back what is missing or cut in a folder that is in use. */
  async function mend(folder) {
    for (const [from, to] of await filesToCopy()) {
      const place = path.join(folder, to);
      const [right, there] = await Promise.all([from, place].map((file) => fsp.stat(file).then(({ size }) => size, () => null)));
      if (right === there) continue;
      log.warn(`[terminals] put back: ${to}`);
      try { await copyFile(from, place); } catch (error) { log.warn(`[terminals] ${to} is missing: ${error.message}`); }
    }
  }

  async function prepareNow() {
    const version = await versionOf();
    if (!copies) return { file: execPath, script: path.join(appDir, 'terminal-holder.js'), version };
    makeFolder(dir);
    const folder = path.join(dir, version);
    if (!await isWhole(folder)) await (await isInUse(folder) ? mend : make)(folder);
    return { file: path.join(folder, program), script: path.join(folder, 'app', 'terminal-holder.js'), version };
  }

  function prepare() {
    if (!making) making = prepareNow().finally(() => { making = null; });
    return making;
  }

  /** Windows refuses to delete a program that runs. It is tried first, so a folder in use stays whole. */
  async function removeUnused(folder) {
    try { await fsp.unlink(path.join(folder, program)); } catch (error) {
      if (error.code !== 'ENOENT') return false;
    }
    await remove(folder);
    return true;
  }

  async function clean({ all = false } = {}) {
    if (making) await making.catch(() => {});
    const current = all ? null : await versionOf();
    const state = readState(dir);
    const running = state && isAlive(state.pid) ? state.version : null;
    const removed = [];
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      const [, version, pid] = /^([0-9a-f]{12})(?:\.(\d+)\.tmp)?$/.exec(name) || [];
      if (!version || (pid ? Number(pid) !== process.pid && isAlive(Number(pid)) : version === current || version === running)) continue;
      try { if (await removeUnused(path.join(dir, name))) removed.push(name); } catch (error) { log.warn(`[terminals] ${name} was not removed: ${error.message}`); }
    }
    return removed;
  }

  return { prepare, clean };
}

module.exports = { createHolderPlace, OWN_FILES };
