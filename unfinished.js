'use strict';
// unfinished.js: what must not stay when the app is ended in the middle of it, by a
// crash or a power cut. A note goes into the app's data folder first and away
// afterwards; the next start does what the notes that are left say.
//
//   begin(paths)            files and folders that are there only while something is
//                           done, beside a file of the user: they are taken away
//   beginSave(file, old, next)   a file that is written in place (text-file.js says why it
//                           is): when it holds a mix of both texts, it gets the new one.
//                           old: null for a new file, which then is not left empty either
//
//   beginWorktree(made)     a worktree that Git is making (git-worktrees.js finishAdd)
//
// Each answers end(), to be called when it is over, whatever came of it. A note that
// cannot be written holds nothing up: the disk of the app can be full, and that of the
// file not. Without useFolder() (the tests, a worker) there are no notes.

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');

const KEPT_MS = 30 * 24 * 60 * 60 * 1000; // a drive that has not come back in that time
const SAVE_MS = 60 * 1000;                // a file that was written later than that after its note was written by somebody else
const NAMES = /^\..+\.(?:tmp|part)$|\.\d+\.tmp$|^copy-[\w-]+$/; // a note takes nothing else away, whatever it says
const NOTHING = () => {};

let folder = null;
const useFolder = (dir) => { folder = dir; };

function write(kind, parts, flush) {
  if (!folder) return NOTHING;
  const note = path.join(folder, `${randomUUID()}.${kind}`);
  try {
    fs.mkdirSync(folder, { recursive: true });
    const fd = fs.openSync(`${note}.part`, 'wx', 0o600); // the text of a file can be private
    try {
      for (const part of parts) fs.writeFileSync(fd, part);
      if (flush) fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(`${note}.part`, note);
  } catch {
    try { fs.unlinkSync(`${note}.part`); } catch {}
    return NOTHING;
  }
  return () => { try { fs.unlinkSync(note); } catch {} }; // left, it says nothing that is not so
}

const begin = (paths) => write('remove', [JSON.stringify(paths)]);

const beginWorktree = (made) => write('worktree', [JSON.stringify(made)]);

function beginSave(file, old, next) {
  return write('save', [`${JSON.stringify({ file, old: old ? old.length : 0, next: next.length, ...(!old && { isNew: true }) })}\n`, old || '', next], true);
}

/** Whether `now` is what writeTextInPlace leaves when it is cut off: each byte is that of the old or of the new text at its place. */
function isMix(now, old, next) {
  if (now.equals(old) || now.equals(next)) return false;
  if (now.length < old.length || now.length > Math.max(old.length, next.length)) return false;
  for (let i = 0; i < now.length; i++) if (now[i] !== next[i] && now[i] !== old[i]) return false;
  return true;
}

async function takeAway(note) {
  for (const one of JSON.parse(await fs.promises.readFile(note, 'utf8'))) {
    if (typeof one !== 'string' || !path.isAbsolute(one) || !NAMES.test(path.basename(one))) continue;
    await fs.promises.rm(one, { recursive: true, force: true, maxRetries: 3 });
    if (path.basename(path.dirname(one)) === 'switchboard-discarded') await fs.promises.rmdir(path.dirname(one)).catch(NOTHING);
  }
}

/** Answers whether the file got its new text. */
async function finishSave(note) {
  const bytes = await fs.promises.readFile(note);
  const start = bytes.indexOf(10) + 1;
  const { file, old, next, isNew } = JSON.parse(bytes.toString('utf8', 0, start));
  const [was, wanted] = [bytes.subarray(start, start + old), bytes.subarray(start + old, start + old + next)];
  let handle;
  try { handle = await fs.promises.open(file, 'r+'); } catch (err) {
    if (err.code === 'ENOENT') return false; // deleted since
    throw err;
  }
  try {
    const { size, mtimeMs } = await handle.stat();
    if (size > Math.max(old, next) || mtimeMs - (await fs.promises.stat(note)).mtimeMs > SAVE_MS) return false;
    if (!(isNew && size === 0) && !isMix(await handle.readFile(), was, wanted)) return false;
    // In the same order as before: cut off once more it is still a mix of the two.
    for (let at = 0; at < next;) at += (await handle.write(wanted, at, next - at, at)).bytesWritten;
    await handle.truncate(next);
    await handle.sync();
    return true;
  } finally { await handle.close(); }
}

/** worktree(made): what becomes of one that Git was making.
 * For the start of the app, before anything is begun. What cannot be reached now is tried again at the next start. */
async function tidy({ log, worktree = async () => {} }) {
  if (!folder) return;
  let names = [];
  try { names = fs.readdirSync(folder); } catch { return; } // at once: what is begun after this is not among them
  // The texts of the user first: Git can take a while.
  const turn = (name) => ['.save', '.remove', '.worktree'].indexOf(path.extname(name));
  for (const name of names.sort((a, b) => turn(a) - turn(b))) {
    const note = path.join(folder, name);
    try {
      if (name.endsWith('.remove')) await takeAway(note);
      else if (name.endsWith('.worktree')) await worktree(JSON.parse(await fs.promises.readFile(note, 'utf8')));
      else if (name.endsWith('.save') && await finishSave(note)) log.info('[unfinished] a file that was being saved when the app ended got the rest of its new text');
    } catch (err) {
      const stat = await fs.promises.stat(note).catch(() => null);
      if (!(err instanceof SyntaxError) && stat && Date.now() - stat.mtimeMs < KEPT_MS) {
        log.warn(`[unfinished] not cleared up yet: ${err.code || err.message}`);
        continue;
      }
    }
    await fs.promises.unlink(note).catch(NOTHING);
  }
}

module.exports = { useFolder, begin, beginSave, beginWorktree, tidy, isMix };
