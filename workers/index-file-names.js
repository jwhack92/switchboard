'use strict';
// File names under a session's trees, so a bare `main.js` can be found. The
// walk runs here, off the main thread: tens of thousands of files take about
// half a second on a warm disk and much longer on a cold one. All state lives
// in this thread.
//
//   main -> worker  { id, type: 'lookup', roots, name, suffix, limit }
//   worker -> main  { id, matches: [{ root, relative }], total, partial }
//
// `relative` uses `/`. `partial` means a walk hit a limit, so there may be
// more. Requiring this file outside a worker only gets the pure parts.

const fs = require('node:fs');
const path = require('node:path');
const { parentPort, isMainThread } = require('node:worker_threads');

const LIMITS = { files: 100000, ms: 4000, depth: 32, roots: 6, hitAge: 30000, missAge: 10000 };
const FOLDERS_AT_A_TIME = 32;
// Of the 4 threads that every file operation of the app shares, this thread's too. One on a dead share is held.
const READS_AT_ONCE = 3;
const DEFAULT_MATCHES = 40;
const SKIPPED = new Set(['.git', 'node_modules', 'vendor', '.venv', 'venv', '__pycache__']);
const WORKTREES = new Set(['.worktrees', '.claude-worktrees']);
const TIMED_OUT = Symbol('timed out');

const folder = platform => (platform === 'win32' ? name => name.toLowerCase() : name => name);

/** Whether a walk stays out of the folder `name` inside the folder `parentName`. */
function skipsFolder(parentName, name, platform = process.platform) {
  const fold = folder(platform);
  const own = fold(name);
  return SKIPPED.has(own) || WORKTREES.has(own) || (own === 'worktrees' && fold(parentName) === '.claude');
}

/** Whether a walk from `outer` never gets to `inner`, a folder below it. */
function walkSkips(outer, inner, platform = process.platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const names = paths.relative(outer, inner).split(paths.sep);
  return names.length > LIMITS.depth
    || names.some((name, i) => skipsFolder(i ? names[i - 1] : paths.basename(outer), name, platform));
}

async function before(work, ms) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

function createNameIndex({ fsp = fs.promises, now = Date.now, platform = process.platform, limits = {} } = {}) {
  const max = { ...LIMITS, ...limits };
  const fold = folder(platform);
  const kept = new Map(); // root -> { root, built, building }, the least used first

  let reading = 0;
  const queue = [];
  async function list(dir, walked) {
    if (reading < READS_AT_ONCE) reading++;
    else await new Promise(resolve => queue.push(resolve));
    try {
      return walked.over ? [] : await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return [];
    } finally {
      const next = queue.shift();
      if (next) next(); else reading--;
    }
  }

  // Breadth first, so what a limit cuts off is the deepest.
  async function walk(root) {
    const walked = { over: false };
    try { return await walkUntil(root, walked); } finally { walked.over = true; }
  }

  async function walkUntil(root, walked) {
    const names = new Map();
    const started = now();
    const queue = [{ dir: root, name: path.basename(root), relative: '', depth: 0 }];
    let files = 0;
    let partial = false;
    for (let at = 0; at < queue.length;) {
      const left = max.ms - (now() - started);
      if (left <= 0) return { names, partial: true };
      const batch = queue.slice(at, at + FOLDERS_AT_A_TIME);
      at += batch.length;
      const listed = await before(Promise.all(batch.map(item => list(item.dir, walked))), left);
      if (listed === TIMED_OUT) return { names, partial: true };
      for (let i = 0; i < batch.length; i++) {
        const parent = batch[i];
        for (const entry of listed[i]) {
          // A link may lead anywhere, a network share included.
          if (entry.isSymbolicLink()) continue;
          const relative = parent.relative ? `${parent.relative}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            if (skipsFolder(parent.name, entry.name, platform)) continue;
            if (parent.depth >= max.depth) partial = true;
            else queue.push({ dir: path.join(parent.dir, entry.name), name: entry.name, relative, depth: parent.depth + 1 });
          } else if (entry.isFile()) {
            if (files >= max.files) return { names, partial: true };
            files++;
            const key = fold(entry.name);
            const same = names.get(key);
            if (same) same.push(relative); else names.set(key, [relative]);
          }
        }
      }
    }
    return { names, partial };
  }

  function rootEntry(root) {
    const key = fold(root);
    const entry = kept.get(key) || { root, built: null, building: null };
    kept.delete(key);
    kept.set(key, entry);
    while (kept.size > max.roots) kept.delete(kept.keys().next().value);
    return entry;
  }

  // One walk per root at a time; whoever asks meanwhile gets that one.
  function build(entry) {
    if (!entry.building) {
      const at = now();
      entry.building = walk(entry.root)
        .then(result => (entry.built = { ...result, at }))
        .finally(() => { entry.building = null; });
    }
    return entry.building;
  }

  async function search(root, match) {
    const entry = rootEntry(root);
    let built = entry.built && now() - entry.built.at < max.hitAge ? entry.built : await build(entry);
    let found = match(built.names);
    // The file may have been created since.
    if (!found.length && now() - built.at > max.missAge) {
      built = await build(entry);
      found = match(built.names);
    }
    return { found, partial: built.partial };
  }

  async function lookup({ roots, name, suffix, limit = DEFAULT_MATCHES }) {
    const wanted = fold(String(name));
    const tail = suffix ? `/${fold(String(suffix))}` : null;
    const depth = relative => relative.split('/').length;
    const match = names => (names.get(wanted) || [])
      .filter(relative => !tail || fold(relative).endsWith(tail))
      .sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
    const unique = [...new Map((Array.isArray(roots) ? roots : []).map(root => [fold(root), root])).values()];
    const results = await Promise.all(unique.map(root => search(root, match)));
    const matches = results.flatMap((result, i) => result.found.map(relative => ({ root: unique[i], relative })));
    return { matches: matches.slice(0, limit), total: matches.length, partial: results.some(result => result.partial) };
  }

  return { lookup };
}

if (!isMainThread && parentPort) {
  const index = createNameIndex();
  parentPort.on('message', async message => {
    if (message?.type !== 'lookup') return;
    let answer;
    try { answer = await index.lookup(message); } catch { answer = { matches: [], total: 0, partial: true }; }
    parentPort.postMessage({ id: message.id, ...answer });
  });
}

module.exports = { createNameIndex, skipsFolder, walkSkips, LIMITS };
