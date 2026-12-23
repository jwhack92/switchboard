'use strict';
// How much the sessions take on the disk, which other sessions their histories name,
// and which of their folders are gone. A thread of its own, for the page "Tidy up
// sessions" (tidy-sessions.js in the root).
//
//   main -> worker  { type: 'measure', ask, ids }         worker -> main  { ask, sizes }
//                   { type: 'folders', ask, folders }                    { ask, gone }
//
// The files are read synchronously: that costs only this thread, while the other
// kind would take turns with main's own reads.

const fs = require('fs');
const path = require('path');
const { ID, BESIDE } = require('../session-delete');

// Where a history names another session: a fork says it in its first records, and one
// that goes on with another in its first message. Whole histories are gigabytes.
const HEAD_BYTES = 128 * 1024;
const ANY_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

// Another computer can take half a minute to say no, and then it is only switched off.
const isShare = (folder) => /^[\\/]{2}/.test(folder);

const list = (folder) => { try { return fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; } };

/** The names in the projects folder that hold transcripts. A link and the folder it leads to count once, by the folder's own name. */
function projectFolders(projectsDir) {
  const links = [];
  const names = [];
  for (const entry of list(projectsDir)) {
    if (entry.isSymbolicLink()) links.push(entry.name); else if (entry.isDirectory()) names.push(entry.name);
  }
  if (!links.length) return names;
  const realOf = (name) => { const at = path.join(projectsDir, name); try { return fs.realpathSync.native(at); } catch { return at; } };
  return [...new Map([...names, ...links].reverse().map((name) => [realOf(name), name])).values()];
}

/**
 * What session-delete.js would move for each session, from one look at the folders and
 * not one for each session: id -> { transcripts, rest }.
 */
function indexPaths({ claudeDir, projectsDir, ids }) {
  const found = new Map(ids.map((id) => [id, { transcripts: [], rest: [] }]));
  for (const folder of projectFolders(projectsDir)) {
    for (const { name } of list(path.join(projectsDir, folder))) {
      const file = path.join(projectsDir, folder, name);
      if (found.has(name)) found.get(name).rest.push(file);
      else if (name.endsWith('.jsonl')) found.get(name.slice(0, -'.jsonl'.length))?.transcripts.push(file);
    }
  }
  for (const [folder, end = ''] of BESIDE) {
    for (const { name } of list(path.join(claudeDir, folder))) {
      if (name.endsWith(end)) found.get(name.slice(0, name.length - end.length))?.rest.push(path.join(claudeDir, folder, name));
    }
  }
  for (const { name } of list(path.join(claudeDir, 'todos'))) {
    const id = name.slice(0, 36);
    if (name.endsWith('.json') && (name === `${id}.json` || name.startsWith(`${id}-agent-`))) found.get(id)?.rest.push(path.join(claudeDir, 'todos', name));
  }
  return found;
}

/** { bytes, mtimeMs } as measure() of session-delete.js: a link counts as itself. */
function measureNow(file) {
  let bytes = 0;
  let mtimeMs = 0;
  const waiting = [file];
  while (waiting.length) {
    const one = waiting.pop();
    let stat;
    try { stat = fs.lstatSync(one); } catch { continue; }
    if (stat.isDirectory()) waiting.push(...list(one).map(({ name }) => path.join(one, name)));
    else { bytes += stat.size; mtimeMs = Math.max(mtimeMs, stat.mtimeMs); }
  }
  return { bytes, mtimeMs };
}

const head = Buffer.allocUnsafe(HEAD_BYTES);

/** The other known sessions the beginning of a transcript names. */
function namedIn(file, own, known) {
  const named = new Set();
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const text = head.latin1Slice(0, fs.readSync(fd, head, 0, HEAD_BYTES, 0));
    for (const [id] of text.matchAll(ANY_ID)) if (id !== own && known.has(id)) named.add(id);
  } catch { /* gone, or locked by another program: then nobody can tell */ } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  return named;
}

/** usedMs is what session-delete.js compares before it deletes; null: there is no transcript. */
function measureSession(id, index) {
  const { transcripts, rest } = index.get(id);
  const sizes = transcripts.map(measureNow);
  return {
    id,
    bytes: [...sizes, ...rest.map(measureNow)].reduce((sum, one) => sum + one.bytes, 0),
    usedMs: sizes.length ? Math.max(...sizes.map((one) => one.mtimeMs)) : null,
    points: [...new Set(transcripts.flatMap((file) => [...namedIn(file, id, index)]))],
  };
}

/** One after the other: a drive that does not answer holds one read, and no more. */
async function goneOf(folders) {
  const gone = [];
  for (const folder of folders) {
    if (!path.isAbsolute(folder) || isShare(folder)) continue;
    await fs.promises.stat(folder).catch((err) => { if (['ENOENT', 'ENOTDIR'].includes(err.code)) gone.push(folder); });
  }
  return gone;
}

const { parentPort, workerData, isMainThread } = require('worker_threads');
if (!isMainThread && parentPort) {
  let index = null;
  parentPort.on('message', async ({ type, ask, ids, folders }) => {
    if (type === 'folders') { parentPort.postMessage({ ask, gone: await goneOf(folders) }); return; }
    index ||= indexPaths(workerData);
    parentPort.postMessage({ ask, sizes: ids.filter((id) => ID.test(id) && index.has(id)).map((id) => measureSession(id, index)) });
  });
}

module.exports = { indexPaths, measureSession, goneOf, HEAD_BYTES };
