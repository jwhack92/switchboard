'use strict';
// work-page-facts.js: the thread's half of "Work of this session" (work-page.js).
// It is a part of workers/session-files.js, which has the calls of the file tools.
//
// Paths in a transcript are text from anywhere. One on a network share is not
// looked up: that would sign in to whatever server the text names, and can hang.

const fs = require('fs');
const path = require('path');
const { filesOf } = require('./session-agents');
const { changedByOf } = require('./session-changed-by');
const { lastWords } = require('./session-away-read');
const { createWorkLines, joined } = require('./work-page-read');

const KEPT = 4;            // sessions whose place in their transcripts is kept: one for each window
const OUTSIDE_LISTED = 200;
const isShare = (name) => /^[\\/]{2}/.test(name);
const inside = (name, folder) => name.startsWith(folder) && /^[\\/]/.test(name.slice(folder.replace(/[\\/]+$/, '').length));

/** changedFiles(id, dir): [{ path, changedMs }] of what the session changed. */
function createWorkFacts({ changedFiles, exists = fs.existsSync, platform = process.platform }) {
  /** A transcript can hold C:\app and c:\app. */
  const spell = (dir) => (dir && platform === 'win32' ? dir.toLowerCase() : dir);
  const kept = new Map(); // dir -> Map(transcript -> reader), the one used last at the end

  function readersOf(dir) {
    const readers = kept.get(dir) || new Map();
    kept.delete(dir);
    kept.set(dir, readers);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value);
    return readers;
  }

  function readOne(readers, file) {
    if (!readers.has(file)) readers.set(file, createWorkLines(file));
    try { readers.get(file).read(); } catch (err) { if (err.code === 'ENOENT') readers.delete(file); } // or cut short just now: its next change tells
    return readers.get(file);
  }

  /** The top of the repository or worktree a file is in, or null. */
  function topOf(name, tops) {
    const passed = [];
    let top = null;
    for (let dir = name; ; dir = path.dirname(dir)) {
      if (tops.has(dir)) { top = tops.get(dir); break; }
      passed.push(dir);
      if (exists(path.join(dir, '.git'))) { top = dir; break; }
      if (path.dirname(dir) === dir) break;
    }
    for (const dir of passed) tops.set(dir, top);
    return top;
  }

  const changedSince = async (id, dir, ms) => (await changedFiles(id, dir)).filter((file) => file.changedMs > ms);

  /**
   * own: the folder of the session, or null; silent: one that does not answer, so nothing in it is looked up. Answers
   *   transcript  false: it is not there, and nothing below but ownRoot
   *   spans       [[from, to]], when the session or an agent of it worked
   *   ownRoot     the repository of its own folder; a share is not asked here, and is its own
   *   repos       [{ root, files }], those it changed files in, the last one first
   *   outside     files in no repository that are there, or whose folder is not: { count, paths }; shares: how many are on a share, or in the silent folder
   */
  async function work({ id, dir, own, silent = null }) {
    const tops = new Map();
    const ownRoot = own && (isShare(own) ? own : topOf(own, tops));
    if (!exists(`${dir}.jsonl`)) return { transcript: false, ownRoot };
    const readers = readersOf(dir);
    const main = readOne(readers, `${dir}.jsonl`);
    if (!main) return { transcript: false, ownRoot };
    const agents = (await filesOf(dir)).map(({ file }) => readOne(readers, file)).filter(Boolean);

    const repos = new Map();
    const outside = [];
    let shares = 0;
    for (const { path: name } of await changedSince(id, dir, main.copiedUntil)) {
      if (silent && inside(name, silent)) { shares++; continue; }
      const top = isShare(name) ? own && isShare(own) && inside(name, own) && own : topOf(path.dirname(name), tops);
      if (top) {
        const { root, files } = repos.get(spell(top)) || { root: top, files: 0 };
        repos.set(spell(top), { root, files: files + 1 });
      }
      else if (isShare(name)) shares++;
      else if (exists(name) || !exists(path.dirname(name))) outside.push(name); // else it was deleted
    }
    const spans = joined([main, ...agents].flatMap((reader) => reader.spans));
    return {
      transcript: true, spans, ownRoot,
      repos: [...repos.values()],
      outside: { count: outside.length, paths: outside.slice(0, OUTSIDE_LISTED) }, shares,
      commits: [...new Set([main, ...agents].flatMap((reader) => [...reader.commits]))],
      pulls: [...new Map([main, ...agents].flatMap((reader) => [...reader.pulls])).values()].reverse(),
      tasks: main.tasks(),
      agents: { total: Math.max(agents.length, main.agentCalls.size), failed: main.failed.size },
      copiedFrom: main.copiedFrom,
      said: await lastWords(`${dir}.jsonl`),
    };
  }

  /** The name of a file below root as git writes it, or null: it is gone, or in another repository. */
  function nameBelow(root, file, tops) {
    try {
      const name = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(file));
      return name && !/^\.\.([\\/]|$)/.test(name) && !path.isAbsolute(name) && spell(topOf(path.dirname(file), tops)) === spell(topOf(root, tops)) ? name.split(path.sep).join('/') : null;
    } catch { return null; }
  }

  /**
   * Which of the files git lists in one repository the session changed, and what else it changed there and
   * is still there: { by: [[path, ms]], rest: [path] }. files: [{ path, oldPath }].
   */
  async function workChanges({ id, dir, root, files }, keyOf) {
    const copiedUntil = kept.get(dir)?.get(`${dir}.jsonl`)?.copiedUntil || 0;
    const mine = (await changedSince(id, dir, copiedUntil)).filter((file) => !isShare(file.path) || isShare(root));
    const changes = new Map(mine
      .map((file) => [keyOf(file.path), new Map([[id, file.changedMs]])]));
    const by = changedByOf({ root, files, changes, keyOf }).map(([name, [{ ms }]]) => [name, ms]);
    const listed = new Set(files.map((file) => file.path));
    const tops = new Map();
    const top = keyOf(root);
    const rest = mine.filter((file) => inside(keyOf(file.path), top)).map((file) => nameBelow(root, file.path, tops)).filter((name) => name && !listed.has(name));
    return { by, rest };
  }

  return { work, workChanges };
}

module.exports = { createWorkFacts };
