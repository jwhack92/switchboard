'use strict';
// knowledge-scan.js: which files the Notes page takes from the knowledge folders and the handoffs.
//
// It lists and looks at files, it does not read notes; knowledge-index.js does. What is on disk can be
// missing, damaged or half written at any time: that is part of the answer, never an exception.

const fs = require('fs');
const path = require('path');

const MAX_FILES = 5000;
const MAX_FOLDERS = 20000;            // somebody may choose a whole drive
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL = 100 * 1024 * 1024; // of one folder: the search index takes three to four times as much
const MOST_HANDOFFS = 2000;

/** Folders that hold no notes of the user: hidden ones, drafts, and installed packages with a README each. */
const isPassedOver = (name) => /^[._]/.test(name) || name.toLowerCase() === 'node_modules';
const isNote = (name) => /\.md$/i.test(name);
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const problem = (err) => (err.code === 'ENOENT' ? { state: 'missing', error: '' } : { state: 'failed', error: err.code || err.message });

/**
 * The notes in a folder, those near its top first:
 *   state     'ok', 'missing' or 'failed' with an `error`
 *   real      where the folder is once every link in its own path is followed
 *   files     { path, rel (with "/"), mtimeMs, ctimeMs, size }; ctimeMs: when the disk last saw a change, which no program can set back
 *   folders   every folder that was looked into, for the watch
 *   leftOut   more: over a limit, of files or of bytes; large, links, unread: how many
 * without(dir): a folder that is one of the knowledge folders itself.
 */
async function walkFolder(root, { maxFiles = MAX_FILES, maxBytes = MAX_BYTES, maxTotal = MAX_TOTAL, without = () => false } = {}) {
  const found = { state: 'ok', error: '', real: root, files: [], folders: [], leftOut: { more: false, large: 0, links: 0, unread: 0 } };
  const { files, folders, leftOut } = found;
  const waiting = [''];
  let total = 0;
  for (let i = 0; i < waiting.length && !leftOut.more; i++) {
    const rel = waiting[i];
    const dir = path.join(root, rel);
    let entries;
    try {
      if (!rel) found.real = await fs.promises.realpath(root);
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (!rel) return { ...found, ...problem(err) };
      leftOut.unread++;
      continue;
    }
    waiting[i] = undefined;
    folders.push(dir);
    for (const entry of entries.sort(byName)) {
      const { name } = entry;
      const at = rel ? `${rel}/${name}` : name;
      if (entry.isDirectory()) {
        if (isPassedOver(name) || without(path.join(root, at))) continue;
        if (waiting.length >= MAX_FOLDERS) { leftOut.more = true; break; }
        waiting.push(at);
      } else if (entry.isSymbolicLink()) {
        if (name[0] !== '.') leftOut.links++;
      } else if (entry.isFile() && isNote(name)) {
        if (files.length >= maxFiles) { leftOut.more = true; break; }
        const file = path.join(root, at);
        try {
          const { mtimeMs, ctimeMs, size } = await fs.promises.stat(file);
          if (size > maxBytes) { leftOut.large++; continue; }
          if (total + size > maxTotal) { leftOut.more = true; break; }
          total += size;
          files.push({ path: file, rel: at, mtimeMs, ctimeMs, size });
        } catch { leftOut.unread++; }
      }
    }
  }
  return found;
}

/** When an entry says it was written, in ms, or null. */
function writtenAt(value) {
  const at = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(typeof value === 'string' ? value : '');
  return Number.isFinite(at) && at > 0 && at < 8.64e15 ? at : null;
}

/**
 * All handoffs, newest first: the given `files`, each with `when`, the `slug` of its project ('' when
 * no entry names it), and `followed`: a session took it over and wrote one itself, which says more by now.
 *
 * latest: [{ slug, entries }] as the handoff hook writes them. An entry is the end of a chain when
 * nobody took it over, or a session did that wrote no handoff itself. A session that is named as the
 * one that took its own is still the same piece of work, so that is an end too.
 */
function inChains({ dir, files, latest, platform = process.platform }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const idOf = (file) => {
    if (platform !== 'win32') return paths.resolve(dir, file);
    // Git Bash writes C:\ as /c/.
    return paths.resolve(dir, file.replace(/^\/([a-z])(?=\/)/i, '$1:')).toLowerCase();
  };
  const writers = new Set();
  const byFile = new Map();
  for (const { slug, entries } of latest) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || typeof entry.path !== 'string') continue;
      if (typeof entry.session_id === 'string') writers.add(entry.session_id);
      const id = idOf(entry.path);
      if (!byFile.has(id)) byFile.set(id, []);
      byFile.get(id).push({ entry, slug });
    }
  }
  const isEnd = ({ entry: { consumed_by: by, session_id: own } }) => !by || by === own || !writers.has(by);
  const found = [];
  for (const file of files) {
    const named = byFile.get(idOf(file.path));
    if (!named) { found.push({ ...file, when: file.mtimeMs, slug: '', followed: false }); continue; }
    // One session writes its handoffs of a day to one file, so a file can have several entries.
    const ends = named.filter(isEnd);
    const last = (ends.length ? ends : named).map(({ entry, slug }) => ({ when: writtenAt(entry.written_at), slug }))
      .sort((a, b) => (b.when || 0) - (a.when || 0))[0];
    found.push({ ...file, when: last.when ?? file.mtimeMs, slug: last.slug, followed: !ends.length });
  }
  return found.sort((a, b) => b.when - a.when);
}

/** The last handoff of each chain. */
const chainEnds = (given) => inChains(given).filter((file) => !file.followed);

/** () → { state, error, real, files, older, large }: the newest handoffs, how many more there are, and how many files are too large. */
function createHandoffScan({ dir, most = MOST_HANDOFFS }) {
  // name of a list → { mtimeMs, size, entries } as last read, so that one that is being written
  // does not make old handoffs come back for a moment.
  const lists = new Map();

  async function readLists() {
    const folder = path.join(dir, 'latest');
    let names = [];
    try { names = (await fs.promises.readdir(folder)).filter((name) => name.endsWith('.json')); } catch {}
    for (const name of lists.keys()) if (!names.includes(name)) lists.delete(name);
    for (const name of names) {
      const file = path.join(folder, name);
      try {
        const { mtimeMs, size } = await fs.promises.stat(file);
        const known = lists.get(name);
        if ((known && known.mtimeMs === mtimeMs && known.size === size) || size > MAX_BYTES) continue;
        const { entries } = JSON.parse(await fs.promises.readFile(file, 'utf8')) || {};
        lists.set(name, { mtimeMs, size, entries });
      } catch {}
    }
    return [...lists].map(([name, { entries }]) => ({ slug: name.slice(0, -'.json'.length), entries }));
  }

  return async function scan() {
    const files = [];
    let large = 0;
    let real = dir;
    try {
      real = await fs.promises.realpath(dir);
      for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !isNote(entry.name)) continue;
        const file = path.join(dir, entry.name);
        try {
          const { mtimeMs, ctimeMs, size } = await fs.promises.stat(file);
          if (size > MAX_BYTES) large++;
          else files.push({ path: file, rel: entry.name, mtimeMs, ctimeMs, size });
        } catch {}
      }
    } catch (err) {
      // Without the handoff hook there is no such folder: nothing is wrong then.
      const { state, error } = problem(err);
      return { state: state === 'missing' ? 'ok' : state, error, real, files: [], older: 0, large: 0 };
    }
    const all = inChains({ dir, files, latest: await readLists() });
    return { state: 'ok', error: '', real, files: all.slice(0, most), older: Math.max(0, all.length - most), large };
  };
}

module.exports = { walkFolder, inChains, chainEnds, createHandoffScan, isNote, isPassedOver, MAX_FILES, MAX_BYTES };
