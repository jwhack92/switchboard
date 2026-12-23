'use strict';
// file-by-hand.js: what the user does with files and folders in the Files tab of
// a project: make, rename, move, copy in, put in the recycle bin.
//
// Nothing here ever replaces a file: a name that is taken is refused, with the
// code 'taken', and the page asks. Every path is resolved inside the project
// right before the step, in the same turn as the step: a session may write in
// the same folder at any moment, and a folder may have become a link that leads
// out of the project.
//
// What the user can do something about is a Refusal with a plain sentence and a
// code: 'taken', 'gone', 'name', 'changed'. No Electron: the caller gives `shell`.

const fs = require('fs');
const path = require('path');
const { resolveProjectEntry } = require('./project-files');
const { manageProjectEntry, resolveManagedEntry, isOtherSpelling } = require('./file-management');
const { whyNotBinned } = require('./not-binned');
const { tryWhileHeld, RETRY_AFTER_MS } = require('./write-whole');
const { kindOf } = require('./entry-kind');
const { nameProblem } = require('./public/file-names');

// A folder is counted for the question before it goes. A huge one is not counted
// to its end: "more than" says enough.
const COUNT_MAX = 10000;
const COUNT_MS = 1500;

class Refusal extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

const quoted = (name) => `“${name}”`;
const taken = (name) => new Refusal(`${quoted(name)} is already there.`, 'taken');
const gone = (name) => new Refusal(`${quoted(name)} is not there any more.`, 'gone');

/** An error of the system as a sentence about `name`. One that is not known stays as it is. */
function inWords(err, name) {
  if (err instanceof Refusal) return err;
  if (err.code === 'ENOENT') return gone(name);
  if (err.code === 'EEXIST' || err.code === 'ENOTEMPTY') return taken(name);
  const text = {
    EPERM: 'the system refused it. Another program may have it open',
    EACCES: 'the system refused it. Another program may have it open',
    EBUSY: 'another program has it open',
    ENOSPC: 'the disk is full',
    EROFS: 'the disk is read-only',
    EXDEV: 'it is on another disk',
    ENAMETOOLONG: 'its name or path is too long',
  }[err.code];
  return text ? new Refusal(`${quoted(name)}: ${text}.`, err.code) : err;
}

const nameOf = (relativePath) => path.basename(String(relativePath));

/** The item itself, a link too, or a Refusal when it is gone. */
function entryAt(projectPath, relativePath) {
  try { return resolveManagedEntry(projectPath, relativePath); } catch (err) { throw inWords(err, nameOf(relativePath)); }
}

/** A folder of the project, '' for the project's own: { root, dir }. A link counts by where it leads. */
function folderAt(projectPath, relativePath) {
  let found;
  try { found = resolveProjectEntry(projectPath, relativePath); } catch (err) { throw inWords(err, nameOf(relativePath || projectPath)); }
  if (!fs.statSync(found.resolved).isDirectory()) throw new Refusal(`${quoted(nameOf(relativePath))} is not a folder.`, 'gone');
  return { root: found.root, dir: found.resolved };
}

function checkName(name, platform) {
  const problem = nameProblem(name, platform);
  if (problem) throw new Refusal(problem.text, 'name');
}

/** Is something there? A link that leads nowhere is something. */
function isThere(filePath) {
  try { fs.lstatSync(filePath); return true; } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * Tells an item from another one that has its name now. The number alone does
 * not on Linux: ext4 gives it to the next file. NTFS counts how often a number
 * was used, in the number. The time is no part of it there: a file that gets the
 * name of one that went in the last 15 seconds gets its time too.
 */
function idOf(filePath) {
  const { dev, ino, birthtimeNs } = fs.lstatSync(filePath, { bigint: true });
  return process.platform === 'win32' ? `${dev}:${ino}` : `${dev}:${ino}:${birthtimeNs}`;
}

function checkSame(filePath, id) {
  if (idOf(filePath) !== id) throw new Refusal(`${quoted(path.basename(filePath))} is not the same item any more. Nothing was changed.`, 'changed');
}

/** "a.md", "a (2).md", "a (3).md"... */
function* namesLike(name, isFolder) {
  yield name;
  const ending = isFolder ? '' : path.extname(name);
  const stem = name.slice(0, name.length - ending.length);
  for (let n = 2; ; n++) yield `${stem} (${n})${ending}`;
}

const isFold = process.platform === 'win32' || process.platform === 'darwin';
const fold = (value) => (isFold ? value.toLowerCase() : value);
const isBelow = (filePath, folder) => fold(filePath).startsWith(fold(folder + path.sep));

/** Is `dir` the folder with this id, or below it? By the disk: one folder can have two paths (subst, short names). */
function isInside(dir, id) {
  const ways = [dir];
  // Above the letter of a subst or a mapped drive there is more, and only this says it. Some drives take no such question.
  try { ways.push(fs.realpathSync.native(dir)); } catch { /* the one way, then */ }
  return ways.some((way) => {
    for (let at = way; ; at = path.dirname(at)) {
      // A folder above that this user may not look at is not the one that is copied: that one was.
      try { if (idOf(at) === id) return true; } catch { /* the next one */ }
      if (path.dirname(at) === at) return false;
    }
  });
}

/** Rename and move: the item goes to `name` in the folder `folder`. */
async function relocate(projectPath, relativePath, { folder, name, id, keepBoth }, { withoutWatches }) {
  const { root, filePath, stat } = entryAt(projectPath, relativePath);
  if (id) checkSame(filePath, id);
  const { dir } = folderAt(projectPath, folder);
  const result = { projectPath, relativePath, filePath };
  if (path.join(dir, name) === filePath) return { ...result, cancelled: true };
  if (stat.isDirectory() && (dir === filePath || isBelow(dir, filePath))) {
    throw new Refusal('A folder cannot go into itself.', 'name');
  }
  let to;
  const was = id || idOf(filePath);
  // A scanner or a program that reads it can hold it for a moment on Windows. Each try looks at the paths anew.
  await withoutWatches(filePath, () => tryWhileHeld(() => {
    checkSame(filePath, was);
    if (entryAt(projectPath, relativePath).filePath !== filePath || folderAt(projectPath, folder).dir !== dir) {
      throw new Refusal('The folders were changed meanwhile. Nothing was changed here.', 'changed');
    }
    for (const free of namesLike(name, stat.isDirectory())) {
      to = path.join(dir, free);
      // Looked at in the same step as the rename, which would replace it.
      if (!isThere(to) || isOtherSpelling(filePath, to)) break;
      if (!keepBoth) throw taken(free);
    }
    fs.renameSync(filePath, to);
  }, RETRY_AFTER_MS)).catch((err) => { throw err instanceof Refusal ? err : inWords(err, nameOf(relativePath)); });
  return { ...result, newFilePath: to, newRelativePath: path.relative(root, to), id: idOf(to) };
}

function rename(projectPath, relativePath, name, deps) {
  checkName(name, deps.platform);
  return relocate(projectPath, relativePath, { folder: path.dirname(relativePath), name }, deps);
}

function move(projectPath, relativePath, { folder, keepBoth } = {}, deps) {
  return relocate(projectPath, relativePath, { folder, name: nameOf(relativePath), keepBoth: keepBoth === true }, deps);
}

/** Takes a rename or a move back: only the item that `id` says goes, and only to a free place. */
function putBack(projectPath, relativePath, { to, id } = {}, deps) {
  if (typeof to !== 'string' || typeof id !== 'string') throw new Error('Nothing to take back');
  return relocate(projectPath, relativePath, { folder: path.dirname(to), name: path.basename(to), id }, deps);
}

/** A new, empty file or folder in the folder `relativePath`. */
function create(isFolder) {
  return (projectPath, relativePath, name, { platform }) => {
    checkName(name, platform);
    const { root, dir } = folderAt(projectPath, relativePath);
    const filePath = path.join(dir, name);
    try {
      // Both fail when something is there, but Windows does not see a link that leads nowhere.
      if (isThere(filePath)) throw taken(name);
      if (isFolder) fs.mkdirSync(filePath);
      else fs.closeSync(fs.openSync(filePath, 'wx'));
    } catch (err) {
      throw err.code === 'ENOENT' ? gone(nameOf(relativePath || projectPath)) : inWords(err, name);
    }
    return { projectPath, relativePath: path.relative(root, filePath), filePath };
  };
}

/** For the question before it goes: { isFolder, files, folders, more, id }. What a link leads to is not counted. */
async function look(projectPath, relativePath) {
  const { filePath, stat } = entryAt(projectPath, relativePath);
  const found = { projectPath, relativePath, filePath, isFolder: stat.isDirectory(), files: 0, folders: 0, more: false, id: idOf(filePath) };
  const end = Date.now() + COUNT_MS;
  const open = found.isFolder ? [filePath] : [];
  while (open.length && !found.more) {
    const dir = open.pop();
    try {
      for await (const entry of await fs.promises.opendir(dir)) {
        if (kindOf(entry, path.join(dir, entry.name)) === 'folder') { found.folders++; open.push(path.join(dir, entry.name)); } else found.files++;
        if (found.files + found.folders >= COUNT_MAX || Date.now() > end) { found.more = true; break; }
      }
    } catch { /* gone meanwhile, or not to be read: it goes with its folder */ }
  }
  return found;
}

async function trash(projectPath, relativePath, id, { shell, platform, withoutWatches }) {
  const { filePath } = entryAt(projectPath, relativePath);
  if (typeof id !== 'string') throw new Error('Nobody was asked');
  checkSame(filePath, id);
  // Git and WSL can make such a name. The shell of Windows leaves the dot away, and would take "notes" for "notes.".
  if (platform === 'win32' && filePath.split(/[\\/]/).some((part) => /[. ]$/.test(part))) {
    throw new Refusal(`${quoted(path.basename(filePath))} cannot go to the Recycle Bin: a name in its path ends with a dot or a space. Rename that first.`, 'name');
  }
  try { await withoutWatches(filePath, () => shell.trashItem(filePath)); } catch (err) {
    // Electron deletes nothing for good here; it says why only in English of its own.
    if (!isThere(filePath)) throw gone(path.basename(filePath));
    throw new Refusal(`${quoted(path.basename(filePath))} could not be moved. It is still where it was. ${whyNotBinned(err)}`, 'failed');
  }
  let left = null;
  try { left = idOf(filePath); } catch { /* gone, as it should be */ }
  if (left === id) throw new Refusal(`${quoted(path.basename(filePath))} could not be moved: the system did not take it. It is still where it was.`, 'failed');
  return { projectPath, relativePath, filePath };
}

/** Copies the folder `from` to `to`, which this makes. Links are left out: they could lead anywhere. */
async function copyFolder(from, to, count) {
  await fs.promises.mkdir(to);
  for (const entry of await fs.promises.readdir(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    const kind = kindOf(entry, source);
    if (kind === 'folder') await copyFolder(source, target, count);
    else if (kind === 'file') await fs.promises.copyFile(source, target, fs.constants.COPYFILE_EXCL);
    else count.leftOut++;
  }
}

/**
 * Copies files and folders from anywhere into the folder `relativePath`:
 * { copied: [relative paths], taken: [sources whose name is taken], errors: [sentences], leftOut }.
 * keepBoth: a name that is taken gets a number instead.
 */
async function copyIn(projectPath, relativePath, { sources, keepBoth } = {}) {
  if (!Array.isArray(sources) || !sources.length) throw new Error('Nothing to copy');
  const answer = { projectPath, relativePath, copied: [], taken: [], errors: [], leftOut: 0 };
  for (const source of new Set(sources)) {
    if (typeof source !== 'string' || !path.isAbsolute(source)) continue;
    const name = path.basename(source);
    // Again for each: the one before may have taken a while.
    const { root, dir } = folderAt(projectPath, relativePath);
    let to = null;
    let failed = name;
    try {
      if (!name) throw new Refusal('A whole disk is not copied in. Choose the folders in it.', 'name');
      const from = await fs.promises.realpath(source);
      const stat = await fs.promises.stat(from);
      const isFolder = stat.isDirectory();
      if (!isFolder && !stat.isFile()) throw new Refusal(`${quoted(name)} is no file or folder.`, 'name');
      if (isFolder && isInside(dir, idOf(from))) throw new Refusal(`${quoted(name)}: a folder cannot go into itself.`, 'name');
      for (const free of namesLike(name, isFolder)) {
        to = path.join(dir, free);
        try {
          if (isThere(to)) throw Object.assign(new Error('taken'), { code: 'EEXIST', path: to }); // as in create()
          if (isFolder) await copyFolder(from, to, answer);
          else await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
          answer.copied.push(path.relative(root, to));
          break;
        } catch (err) {
          // Inside the folder that was just made nothing can be taken but by a session.
          if (err.code !== 'EEXIST' || (err.dest || err.path) !== to) {
            // The file in the folder that it broke off at. A folder that could not be made is named by where it goes.
            const base = [from, to].find((one) => isFolder && err.path && isBelow(err.path, one));
            if (base) failed = path.join(name, path.relative(base, err.path));
            throw Object.assign(err, { partly: isFolder && isThere(to) });
          }
          if (!keepBoth) { answer.taken.push(source); break; }
        }
      }
    } catch (err) {
      const { message } = inWords(err, failed);
      answer.errors.push(err.partly ? `${message} Only a part of the folder was copied.` : message);
    }
  }
  return answer;
}

const ACTIONS = {
  rename, move, look, trash, 'put-back': putBack, 'create-file': create(false), 'create-folder': create(true), 'copy-in': copyIn,
};

/** One action of the page. `deps`: { shell, platform, withoutWatches }, withoutWatches as in file-watch.js. */
async function doByHand(projectPath, relativePath, action, value, deps = {}) {
  const all = { platform: process.platform, withoutWatches: async (_filePath, act) => act(), ...deps };
  const act = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!act) return manageProjectEntry(projectPath, relativePath, action, all);
  return { action, ...await act(projectPath, relativePath, value, all) };
}

/**
 * The page's one call for it. `moved(from, to)`: main's own notes about files
 * follow; the other windows are told, and unsaved text goes with the file in
 * every window (public/file-renames.js). told(event, path): what else they show of the
 * folder is read again (folder-told.js).
 */
function registerFilesByHand({ ipcMain, shell, log, registry, withoutWatches, moved, mustAnswer = async () => {}, told = () => {} }) {
  ipcMain.handle('manage-project-entry', async (event, projectPath, relativePath, action, value) => {
    try {
      await mustAnswer(projectPath); // on a share that is silent the first look would stop the app
      const result = await doByHand(projectPath, relativePath, action, value, { shell, withoutWatches });
      if (result.newFilePath) {
        moved(result.filePath, result.newFilePath);
        for (const win of registry.allWindows()) if (win !== registry.windowOf(event)) registry.sendTo(win.id, 'project-entry-renamed', result);
      }
      if (action !== 'look' && !result.cancelled) told(event, result.newFilePath || result.filePath || projectPath);
      return { ok: true, ...result };
    } catch (err) {
      if (!(err instanceof Refusal)) log.error('[file-by-hand]', err);
      return { ok: false, error: err.message, code: err.code };
    }
  });
}

module.exports = { doByHand, registerFilesByHand };
