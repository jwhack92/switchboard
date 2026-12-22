'use strict';
// session-delete.js: "Delete for good…" of an archived session. Its transcript and
// what else Claude Code keeps under its id go to the recycle bin, never past it.
//
// The page names a session and nothing else. What is taken is worked out here, twice:
// for the question, and again after it, because the session can have been started,
// here or in another program, or written on while the question was open.
//
// The transcript goes first. When the bin does not take it, nothing is gone.
//
// Its name and its place in a project stay in the database: put back from the bin, it is
// in the archive again as it was.

const fsp = require('fs/promises');
const path = require('path');
const { withoutFolders } = require('./log-detail');
const { whyNotBinned } = require('./not-binned');

// It becomes part of a path.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Folders and files Claude Code names after a session, beside its projects folder. */
const BESIDE = [['file-history'], ['tasks'], ['session-env'], ['debug', '.txt']];
const AT_ONCE = 32;

/** { bytes, mtimeMs } of a file or of all in a folder; a link counts as itself. */
async function measure(file) {
  let bytes = 0;
  let mtimeMs = 0;
  const waiting = [file];
  while (waiting.length) {
    await Promise.all(waiting.splice(-AT_ONCE).map(async (one) => {
      const stat = await fsp.lstat(one).catch(() => null);
      if (!stat) return;
      if (stat.isDirectory()) waiting.push(...(await fsp.readdir(one).catch(() => [])).map((name) => path.join(one, name)));
      else { bytes += stat.size; mtimeMs = Math.max(mtimeMs, stat.mtimeMs); }
    }));
  }
  return { bytes, mtimeMs };
}

const exists = (file) => fsp.lstat(file).then(() => true, () => false);
/** For sure: a file that another program holds can refuse the question. */
const isGone = (file) => fsp.lstat(file).then(() => false, (err) => err.code === 'ENOENT');

/** The transcripts of a session first, then the rest. One that worked in a worktree can have files in two project folders. */
async function pathsOf(id, { claudeDir, projectsDir }) {
  const entries = (await fsp.readdir(projectsDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .sort((a, b) => (a.name < b.name ? -1 : 1)); // the same order each time: what goes first decides what is said when the bin is full
  // A link and the folder it leads to hold the same files: taken once, by the folder's own name.
  const namesOf = new Map(); // real path -> its names here
  const reals = await Promise.all(entries.map(({ name }) => fsp.realpath(path.join(projectsDir, name)).catch(() => path.join(projectsDir, name))));
  // After all have answered: the order is that of the folders, not of the answers.
  entries.forEach((entry, i) => namesOf.set(reals[i], [...(namesOf.get(reals[i]) || []), entry].sort((a, b) => a.isSymbolicLink() - b.isSymbolicLink())));
  const folders = [...namesOf.values()].map(([first]) => first);
  const transcripts = folders.map(({ name }) => path.join(projectsDir, name, `${id}.jsonl`));
  const todos = (await fsp.readdir(path.join(claudeDir, 'todos')).catch(() => []))
    .filter((name) => name.endsWith('.json') && (name === `${id}.json` || name.startsWith(`${id}-agent-`)));
  const rest = [
    ...folders.map(({ name }) => path.join(projectsDir, name, id)), // its agents, and long answers of tools
    ...BESIDE.map(([folder, end = '']) => path.join(claudeDir, folder, id + end)),
    ...todos.map((name) => path.join(claudeDir, 'todos', name)),
  ];
  const there = async (list) => {
    const found = await Promise.all(list.map(exists));
    return list.filter((_file, i) => found[i]);
  };
  const allNames = new Map([...namesOf.values()].map((same) => [same[0].name, same.map(({ name }) => name)]));
  return { transcripts: await there(transcripts), rest: await there(rest), foldersOf: (file) => allNames.get(path.basename(path.dirname(file))) };
}

/**
 * trash(path)       shell.trashItem: rejects when the bin does not take it
 * isArchived(id)    runsHere(id): a terminal of this app runs it
 * elsewhere(id)     a promise of whether another program runs it (session-elsewhere.js check)
 * oneAtATime(id, fn)  the gate of open-terminal: no start in the middle
 * deleted(id, folders)  its transcript is gone from these project folders
 */
function createSessionDelete({ claudeDir, projectsDir, trash, isArchived, runsHere, elsewhere, oneAtATime, deleted, log }) {
  async function refusal(id) {
    if (typeof id !== 'string' || !ID.test(id)) return 'This session cannot be deleted.';
    const now = () => (runsHere(id) ? 'It is running. Stop it first.' : isArchived(id) ? null : 'Only an archived session can be deleted. Archive it first.');
    return now() || (await elsewhere(id) ? 'It is open in another program. Close it there first.' : now()); // that took a while
  }

  /** For the question: { bytes, usedMs }, or { error }. */
  async function look(id) {
    const error = await refusal(id);
    if (error) return { error };
    const { transcripts, rest } = await pathsOf(id, { claudeDir, projectsDir });
    if (!transcripts.length) return { error: 'Its transcript is not there any more.' };
    const sizes = await Promise.all([...transcripts, ...rest].map(measure));
    return { bytes: sizes.reduce((sum, one) => sum + one.bytes, 0), usedMs: Math.max(...sizes.slice(0, transcripts.length).map((one) => one.mtimeMs)) };
  }

  /** After the question. usedMs: what look() said. { ok, left }: left are paths that stayed; or { error }. */
  const remove = (id, usedMs) => oneAtATime(id, async () => {
    const error = await refusal(id);
    if (error) return { error };
    const { transcripts, rest, foldersOf } = await pathsOf(id, { claudeDir, projectsDir });
    if (!transcripts.length) return { error: 'Its transcript is not there any more.' };
    const times = await Promise.all(transcripts.map(measure));
    if (Math.max(...times.map((one) => one.mtimeMs)) !== usedMs) return { error: 'It was used in the meantime, so nothing was deleted.' };
    const left = [];
    const gone = [];
    for (const file of [...transcripts, ...rest]) {
      // While a transcript stays, so does what belongs to it.
      if (runsHere(id) || (!transcripts.includes(file) && transcripts.includes(left[0]))) { left.push(file); continue; }
      try {
        await trash(file);
        if (transcripts.includes(file)) gone.push(...foldersOf(file));
      } catch (err) {
        // It went all the same: with one before it, or the bin said so too late.
        if (gone.length && await isGone(file)) {
          if (transcripts.includes(file)) gone.push(...foldersOf(file));
          continue;
        }
        log.warn(`[session-delete] ${id}: the recycle bin did not take ${path.basename(path.dirname(file))}/${path.basename(file)}: ${withoutFolders(err.message)}`);
        if (transcripts.includes(file) && !gone.length) return { error: `It could not be put in the recycle bin, so nothing was deleted. ${whyNotBinned(err)}` };
        left.push(file);
      }
    }
    log.info(`[session-delete] ${id}: in the recycle bin${left.length ? `, but for ${left.length}` : ''}`);
    // It is in the bin. The lists find that out at their next look, if not now.
    try { deleted(id, gone); } catch (err) { log.error(`[session-delete] ${id}: the lists still have it`, err); }
    return { ok: true, left };
  });

  return { look, remove };
}

function registerSessionDelete({ ipcMain, ...options }) {
  const sessionDelete = createSessionDelete(options);
  const handle = (channel, run) => ipcMain.handle(channel, (_event, ...args) => run(...args).catch((err) => {
    options.log.error(`[session-delete] ${channel}`, err);
    return { error: err.message };
  }));
  handle('session-delete-look', (id) => sessionDelete.look(id));
  handle('session-delete', (id, usedMs) => sessionDelete.remove(id, usedMs));
}

module.exports = { createSessionDelete, registerSessionDelete, measure, pathsOf, ID, BESIDE };
