'use strict';
// git-discard.js: "Discard changes…" in the Git tab.
//
//   discard(dir, files, { trash }) → { changes, left, bin, state }
//
// files: { path, code, oldPath, inIndex, stamp, listedAt }, as they were in the list.
// state: as in git-stage.js. left: [{ path, why }], what was not done. bin: the name of what is in the recycle
// bin now with the text the files had, or ''. trash(path) puts something into the
// recycle bin and rejects when it cannot.
//
// What becomes of a file is gitDiscardKind in public/git-discard.js, by which the
// page has asked before: back to what is staged, back to the last commit, or, for a
// new file, into the recycle bin.
//
// There is always a way back. What tracked files hold goes into the bin first, as a
// copy, and only when the bin has it anything else is touched. One file goes in by
// its name, several in one folder. The copies are made in the git folder: it is on
// the same disk, no git lists them, and no program that watches the project sees them.
//
// Files are written by `git checkout-index`, one name for one file. It would also
// start a filter's "smudge" program and make room for a file by deleting a folder:
// a file that needs a filter only the repository names is left alone, and so is one
// that has something else in its place or on the way there.

const fsp = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const git = require('./git');
const { begin } = require('./unfinished');
const { changedSince } = require('./git-stamps');
const { unlessCommitting, notWhileCommitting, unstage, indexFree, lockFile, lockedError, CHANGED, REPOSITORY, NO_NAME } = require('./git-stage');
const { gitDiscardKind } = require('./public/git-discard');
const { two } = require('./values');

const TIMEOUT_MS = 10 * 60_000;
const NOT_DONE = 'nothing was discarded';
const CONFLICT = 'has a conflict, which a terminal or a session has to solve';
const TWICE = 'is staged as deleted and is there again as a new file. Unstage it first';
const IN_THE_WAY = 'has something else in its place on disk, which would be lost';
const FILTER = 'needs a filter that only this repository sets up, and Switchboard does not run such a program. “git restore” in a terminal does';
const BIN = 'was not discarded, because the recycle bin did not take ';

const statOf = (file) => fsp.lstat(file).catch((err) => { if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null; throw err; });
const look = async (root, args, more) => (await git.runBounded([...git.GLOBAL_ARGS, ...args], root, { env: git.GIT_ENV, ...more })).stdout;
const list = (names) => names.map(name => name + '\0').join('');

/** Whether all folders on the way to a file are folders, or not there. */
async function wayIsClear(root, name) {
  const parts = name.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const stat = await statOf(path.join(root, ...parts.slice(0, i)));
    if (!stat) return true;
    if (!stat.isDirectory()) return false;
  }
  return true;
}

/** Why this one cannot be discarded, or ''. */
async function reasonAgainst(root, change, kind) {
  if (/\ufffd/.test(change.path + (change.oldPath || ''))) return NO_NAME;
  if (kind === 'conflict') return CONFLICT;
  const stat = await statOf(path.join(root, change.path));
  if (change.path.endsWith('/') || stat?.isDirectory()) return kind === 'new' || /^160000|^\d+ 160000/.test(change.inIndex) ? REPOSITORY.split('.')[0] : IN_THE_WAY;
  if (kind === 'announced') return 'is only announced to Git (“git add -N”). Stage or unstage it first';
  if (!await wayIsClear(root, change.path)) return IN_THE_WAY;
  // Git says it is deleted: then a file here is one that it ignores.
  if (stat && (kind === 'committed' ? change.code[0] : change.code[1]) === 'D') return IN_THE_WAY;
  if (kind === 'renamed' && (!await wayIsClear(root, change.oldPath) || await statOf(path.join(root, change.oldPath)))) return `${IN_THE_WAY}: ${change.oldPath}`;
  return '';
}

/**
 * own: the filters that the config of the repository names. Which of these files need one: { args, blocked }.
 * args switch those off, whatever is asked for; blocked are the files that would need one.
 */
async function repositoryFilters(root, own, names) {
  if (!own.size || !names.length) return { args: [], blocked: new Set() };
  if ([...own].some(name => /[=\ufffd]/.test(name))) throw new Error(`A filter of this repository cannot be switched off, so ${NOT_DONE}`);
  const parts = (await look(root, ['check-attr', '-z', '--stdin', 'filter'], { input: list(names) })).split('\0'); // path, "filter", value
  const blocked = new Set();
  for (let i = 0; i + 2 < parts.length; i += 3) if (own.has(parts[i + 2])) blocked.add(parts[i]);
  const args = [...own].flatMap(name => ['smudge', 'process', 'required'].flatMap(option => ['-c', `filter.${name}.${option}=${option === 'required' ? 'false' : ''}`]));
  return { args, blocked };
}

/** Of the files asked for: { wanted: [{ change, kind }], left }. What git does not list now is in neither. */
async function sortOut(root, changes, files) {
  const wanted = [];
  const left = [];
  const written = await changedSince(root, files);
  for (const file of files) {
    const found = changes.filter(change => change.path === file.path);
    if (!found.length) continue;
    const [change] = found;
    const kind = gitDiscardKind(change);
    const other = change.code !== file.code || (file.oldPath || null) !== change.oldPath || (file.inIndex || '') !== change.inIndex;
    const why = found.length > 1 ? TWICE : other || written.has(file.path) ? CHANGED : await reasonAgainst(root, change, kind);
    if (why) left.push({ path: file.path, why }); else wanted.push({ change, kind, file });
  }
  return { wanted, left };
}

/** 2026-12-22 15.04.05, as a file name on every system. */
function timeText(now) {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}`;
}

async function copyOf(from, to) {
  await fsp.mkdir(path.dirname(to), { recursive: true });
  if (!(await fsp.lstat(from)).isSymbolicLink()) { await fsp.copyFile(from, to); return; }
  const target = await fsp.readlink(from);
  // Windows lets not everybody make a link: then a text that says where it led.
  await fsp.symlink(target, to).catch(() => fsp.writeFile(to, target));
}

/** Puts a copy of these files into the bin, all or none, and answers its name there. */
async function copyToBin(root, names, { trash, now }) {
  const there = [];
  for (const name of names) if (await statOf(path.join(root, name))) there.push(name);
  if (!there.length) return '';
  const base = path.join((await git.placeOf(root)).gitDir, 'switchboard-discarded');
  const own = path.join(base, `copy-${randomUUID()}`);
  const end = begin([own]);
  const { name, ext } = path.parse(there[0]);
  const label = there.length === 1 ? `${name} (discarded ${timeText(now)})${ext}` : `${path.basename(root)} (discarded ${timeText(now)})`;
  try {
    await fsp.mkdir(own, { recursive: true });
    const item = path.join(own, label);
    for (const file of there) await copyOf(path.join(root, file), there.length === 1 ? item : path.join(item, file));
    await trash(item);
    return label;
  } catch (err) {
    throw new Error(`The recycle bin did not take a copy of what the files hold, so ${NOT_DONE}. ${err.message}`);
  } finally {
    await fsp.rm(own, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    await fsp.rmdir(base).catch(() => {}); // another one may be at work in it
    end();
  }
}

const GETS_WRITTEN = { staged: change => change.path, committed: change => change.path, renamed: change => change.oldPath };

async function apply(dir, files, { trash, own = async () => {}, now = new Date(), ...options }) {
  if (!Array.isArray(files) || !files.every(file => !!file && typeof file.path === 'string' && typeof file.code === 'string')) throw new Error('This is not a list of files');
  const { root, head, changes, named, off, mustNameNoOther } = await git.changedFiles(dir);
  await own(root);
  notWhileCommitting(root);
  let { wanted, left } = await sortOut(root, changes, files);
  const leave = (which, why) => {
    left.push(...wanted.filter(which).map(({ change }) => ({ path: change.path, why })));
    wanted = wanted.filter(one => !which(one));
  };
  const target = ({ change, kind }) => GETS_WRITTEN[kind]?.(change);
  const filters = await repositoryFilters(root, named, wanted.map(target).filter(Boolean));
  leave(one => filters.blocked.has(target(one)), FILTER);
  if (!wanted.length) return { changes, left, bin: '' };
  const needsIndex = ({ kind }) => ['added', 'renamed', 'committed'].includes(kind);
  const lock = await lockFile(root);
  if (wanted.some(needsIndex)) await indexFree(lock, options).catch((err) => { throw err.code === 'LOCKED' ? lockedError(lock, NOT_DONE) : err; });

  const bin = await copyToBin(root, wanted.filter(({ kind }) => kind === 'staged' || kind === 'committed').map(({ change }) => change.path), { trash, now });
  await own(root);
  // A session may have written one of them while the others were copied: its new text is in no bin.
  const late = await changedSince(root, wanted.map(({ file }) => file));
  leave(({ change }) => late.has(change.path), CHANGED);
  for (const one of wanted.filter(({ kind }) => ['new', 'added', 'renamed'].includes(kind))) {
    try { await trash(path.join(root, one.change.path)); one.binned = true; } catch (err) {
      // Then it takes the next one hardly either, and nothing more is touched.
      leave(({ change, binned }) => !binned && change !== one.change, `${BIN}another file`);
      leave(({ change }) => change === one.change, `${BIN}it: ${err.message}`);
      break;
    }
  }
  // Once more: the bin takes its time for many new files, and what is written from here on is written over.
  const later = await changedSince(root, wanted.filter(({ binned }) => !binned).map(({ file }) => file));
  leave(({ change, binned }) => !binned && later.has(change.path), CHANGED);
  for (const { change } of wanted.filter(({ kind }) => kind === 'renamed')) {
    if (await wayIsClear(root, change.oldPath) && !await statOf(path.join(root, change.oldPath))) continue;
    leave(one => one.change === change, `${IN_THE_WAY}: ${change.oldPath}. What it held is in the recycle bin`);
  }

  let error = null;
  try {
    await own(root); // the bin takes its time
    const names = wanted.filter(needsIndex).flatMap(({ change, kind }) => (kind === 'renamed' ? [change.oldPath, change.path] : [change.path]));
    if (names.length) {
      await unstage(root, names, (more, input) => look(root, [...off, 'update-index', '--replace', ...more], { timeout: TIMEOUT_MS, input, top: root }), !!head.oid);
    }
    const back = wanted.map(target).filter(Boolean);
    if (back.length) await mustNameNoOther(); // the bin takes its time
    // -u: git notes the new size too. A file that comes back with other line ends would be listed as changed for good.
    const put = (...more) => look(root, [...off, ...filters.args, 'checkout-index', ...more, '-f', '-z', '--stdin'], { timeout: TIMEOUT_MS, input: list(back), top: root });
    // Another git has the index: this one has written nothing yet, and can do without the note.
    if (back.length) await put('-u').catch((err) => { if (/index\.lock/.test(err.message)) return put(); throw err; });
  } catch (err) {
    if (err.code === 'NOT_OWN') throw Object.assign(new Error(`${err.message}${bin || wanted.some(({ binned }) => binned) ? ' The recycle bin has what the files held.' : ''}`), { code: err.code });
    error = err;
  }
  const state = await git.stateAfter(dir);
  const after = state.changes;
  // By what is there now: a file that another program holds open cannot be written on Windows, and the others are.
  const still = new Set(after.map(change => change.path));
  const undone = (one) => {
    if (one.kind !== 'staged') return still.has(target(one) || one.change.path);
    return after.some(change => change.path === one.change.path && change.worktreeStatus !== ' ');
  };
  if (error) leave(undone, `could not be brought back${bin ? '. What it held is in the recycle bin' : ''}: ${error.message.split('\n')[0]}`);
  return { changes: after, left, bin, state };
}

const discard = (dir, files, options) => unlessCommitting(dir, () => apply(dir, files, options));

module.exports = { discard };
