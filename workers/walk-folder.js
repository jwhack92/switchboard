'use strict';
// Looks through a whole folder for git-worktrees.js: how large it is, or what in
// it speaks against deleting it. On a thread: a node_modules is some hundred
// thousand files. It ends with its answer, and whoever does not want that any
// more ends the thread.
//
// No link is ever followed. On Windows a junction is reported as a link too.

const fs = require('fs');
const path = require('path');
const { parentPort, workerData } = require('worker_threads');

const NAMED = 3; // of each kind; one is enough to say no

/** Where a link leads in the end, also when nothing is there. Null when that cannot be told. */
function targetOf(link) {
  try { return fs.realpathSync.native(link); } catch (err) {
    if (err.code !== 'ENOENT') return null;
  }
  try { return path.resolve(fs.realpathSync.native(path.dirname(link)), fs.readlinkSync(link)); } catch { return null; }
}

function leadsToFile(link) {
  try { return fs.statSync(link).isFile(); } catch { return false; }
}

function isInside(folder, file) {
  const rest = path.relative(folder, file);
  return rest !== '..' && !rest.startsWith('..' + path.sep) && !path.isAbsolute(rest);
}

/** The lower half: on Windows the number of one and the same disk comes with 64 bits or with 32, as the file was asked for. */
const diskOf = (file) => BigInt.asUintN(32, fs.lstatSync(file, { bigint: true }).dev);

/** What is mounted below a folder, from Linux's own table. One from the same disk shows nowhere else. */
function mountsIn(top, table) {
  const places = table.split('\n').map((line) => (line.split(' ')[4] || '').replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8))));
  // The table is in bytes, a name in it can be UTF-8.
  return places.map((place) => Buffer.from(place, 'latin1').toString()).filter((place) => place.startsWith(top + '/')).map((place) => place.slice(top.length + 1));
}

/**
 * sizes: true   { bytes, unread }: what the files take up, one with several names once
 * otherwise     { links, mounts, repositories, unread, inner }: links that lead out
 *               of the folder, folders where another disk or folder is mounted,
 *               folders with a repository of their own, and folders that cannot
 *               be read. By their names from `folder`. inner: every link to a
 *               folder in it.
 */
function walk(folder, { sizes = false } = {}) {
  const found = { bytes: 0, links: [], mounts: [], repositories: [], unread: [], inner: [] };
  const top = fs.realpathSync.native(folder);
  const seen = new Set();
  const note = (list, name) => { if (list.length < NAMED) list.push(name || '.'); };
  const left = [''];
  const disk = sizes ? null : diskOf(top);
  if (!sizes && process.platform === 'linux') for (const name of mountsIn(top, fs.readFileSync('/proc/self/mountinfo', 'latin1'))) note(found.mounts, name);
  while (left.length) {
    const inside = left.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(top, inside), { withFileTypes: true }); } catch { note(found.unread, inside); continue; }
    // One without a folder of files has no .git in it.
    if (!sizes && inside && ['HEAD', 'objects', 'refs'].every((name) => entries.some((entry) => entry.name === name))
      && path.basename(inside) !== '.git') note(found.repositories, inside);
    for (const entry of entries) {
      const name = path.join(inside, entry.name);
      const full = path.join(top, name);
      let isFolder = entry.isDirectory();
      if (!sizes) {
        let isLink = entry.isSymbolicLink();
        // Some file systems do not say what an entry is.
        if (!isLink && !isFolder && !entry.isFile()) {
          try { const stat = fs.lstatSync(full); isLink = stat.isSymbolicLink(); isFolder = stat.isDirectory(); } catch { note(found.unread, name); }
        }
        if (isLink) {
          const target = targetOf(full);
          const out = target === null || !isInside(top, target);
          if (out) note(found.links, name);
          else if (!leadsToFile(full)) found.inner.push(name);
          // Windows lists more as a link than is one: a file that is still in the cloud.
          try { isFolder = !out && fs.lstatSync(full).isDirectory(); } catch { note(found.unread, name); }
        }
        if (entry.name === '.git' && inside) note(found.repositories, inside);
      } else if (!isFolder) {
        try {
          const stat = fs.lstatSync(full, { bigint: true });
          isFolder = stat.isDirectory();
          const id = `${stat.dev}:${stat.ino}`;
          if (!isFolder && !(stat.nlink > 1n && seen.has(id))) {
            if (stat.nlink > 1n) seen.add(id);
            found.bytes += Number(stat.blocks === undefined ? stat.size : stat.blocks * 512n);
          }
        } catch { note(found.unread, name); }
      }
      if (isFolder && !sizes) {
        try { if (diskOf(full) !== disk && !found.mounts.includes(name)) note(found.mounts, name); } catch { note(found.unread, name); }
      }
      if (isFolder) left.push(name);
    }
  }
  return found;
}

if (parentPort) {
  try { parentPort.postMessage({ found: walk(workerData.folder, workerData) }); } catch (err) { parentPort.postMessage({ error: err.message }); }
}

module.exports = { walk, mountsIn };
