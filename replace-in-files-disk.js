'use strict';
// replace-in-files-disk.js: a file of a folder as a replace reads it, and the step
// that writes it. Used by the threads workers/find-in-files.js and
// workers/replace-in-files.js; everything here is synchronous.
//
// A session may write the same file at any moment. So the file is looked at once more
// right before the new one takes its name, and the new one is there in one step:
// nobody reads half of it. It is a new file, so where the old one had a second name
// (a hard link) that one keeps the old text: it may be outside of the folder.

const fs = require('fs');
const path = require('path');
const { threadId } = require('worker_threads');
const { resolveProjectEntry } = require('./project-files');
const { pauseThread } = require('./write-whole');
const { sumOf, textIn } = require('./replace-in-files-match');

// A scanner or a reader can have the old file open for a moment (Windows).
const RETRY_AFTER_MS = [10, 25, 60, 150];
const HELD = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** What stands in the way of one file. `code` is for the page, which has the words for it. */
class Problem extends Error {
  constructor(code, detail) {
    super(detail || code);
    this.code = code;
  }
}

const foldsCase = process.platform === 'win32' || process.platform === 'darwin';
const keyOf = (file) => (foldsCase ? file.toLowerCase() : file);

/**
 * The texts that are typed and not saved, by the path below the root: [{ filePath, text }] →
 * a function (file) => { text }, { several: true } when two editors hold different
 * texts of it, or undefined.
 */
function unsavedBelow(root, texts = []) {
  const found = new Map();
  for (const { filePath, text } of texts) {
    let real;
    try { real = fs.realpathSync(filePath); } catch { continue; } // it is not on the disk any more
    const below = path.relative(root, real);
    if (!below || below.startsWith('..') || path.isAbsolute(below)) continue;
    const key = keyOf(below.split(path.sep).join('/'));
    found.set(key, found.has(key) ? { several: true } : { text });
  }
  if (!found.size) return () => undefined;
  // A folder that git knows can have become a link to another one in here.
  const folders = new Map();
  return (file) => {
    const folder = path.posix.dirname(file);
    if (!folders.has(folder)) {
      let real = folder;
      try { real = path.relative(root, fs.realpathSync(path.join(root, folder))).split(path.sep).join('/'); } catch {} // gone
      folders.set(folder, real);
    }
    return found.get(keyOf(path.posix.join(folders.get(folder), path.posix.basename(file))));
  };
}

const statOf = (full) => fs.lstatSync(full, { bigint: true });

/** { full, stat, bytes, text } of the file `file` below the folder `root`. Throws a Problem. */
function readForReplace(root, file, maxBytes) {
  let full;
  try {
    if (typeof file !== 'string' || !file || file.includes('\0') || file.split('/').some((part) => part.toLowerCase() === '.git')) throw new Error('not a file of the folder');
    const { root: realRoot, resolved } = resolveProjectEntry(root, file);
    // The file itself is no link. The folders above it may be: resolved is where they lead, inside the root.
    if (fs.lstatSync(path.join(realRoot, file)).isSymbolicLink()) throw new Error('a link');
    full = resolved;
  } catch (err) { throw new Problem(err.code === 'ENOENT' ? 'gone' : 'outside'); }
  try {
    const stat = statOf(full);
    if (!stat.isFile()) throw new Problem('outside');
    if (stat.size > maxBytes) throw new Problem('large');
    const bytes = fs.readFileSync(full);
    const { text, problem } = textIn(bytes);
    if (problem) throw new Problem(problem);
    return { full, stat, bytes, text };
  } catch (err) {
    if (err instanceof Problem) throw err;
    throw new Problem(err.code === 'ENOENT' ? 'gone' : 'failed', err.code);
  }
}

function isSame(full, { ino, size, mtimeNs }) {
  try {
    const now = statOf(full);
    return now.ino === ino && now.size === size && now.mtimeNs === mtimeNs;
  } catch { return false; }
}

/** Where the new text of a file stands until it takes the name. mark: another one for each job. */
const madeFor = (full, mark) => path.join(path.dirname(full), `.${path.basename(full).slice(0, 60)}.${mark}.tmp`);

/** `text` in place of the file that was read as `was`, with its rights and its owner. Throws a Problem; the file is then as it was. */
function writeOver({ full, stat }, text, mark = `${process.pid}-${threadId}`) {
  const made = madeFor(full, mark);
  const mode = Number(stat.mode) & 0o7777;
  let there = false;
  try {
    // A rename would also replace a file that is protected.
    try { fs.accessSync(full, fs.constants.W_OK); } catch { throw new Problem('protected'); }
    const fd = fs.openSync(made, 'wx', mode);
    there = true;
    try {
      fs.writeFileSync(fd, text);
      if (process.platform !== 'win32') {
        const mine = fs.fstatSync(fd);
        if (BigInt(mine.uid) !== stat.uid || BigInt(mine.gid) !== stat.gid) {
          try { fs.fchownSync(fd, Number(stat.uid), Number(stat.gid)); } catch { throw new Problem('owner'); }
        }
        fs.fchmodSync(fd, mode);
      }
    } finally { fs.closeSync(fd); }
    for (let tries = 0; ; tries += 1) {
      if (!isSame(full, stat)) throw new Problem('changed');
      try { fs.renameSync(made, full); return; } catch (err) {
        if (!HELD.has(err.code) || tries === RETRY_AFTER_MS.length) throw err;
        pauseThread(RETRY_AFTER_MS[tries]);
      }
    }
  } catch (err) {
    if (there) try { fs.unlinkSync(made); } catch {}
    throw err instanceof Problem ? err : new Problem('failed', err.code || err.message);
  }
}

const sumOfText = (text) => `editor:${sumOf(text)}`;

module.exports = { Problem, unsavedBelow, readForReplace, writeOver, madeFor, sumOf, sumOfText };
