'use strict';
// git-stage.js: "Stage" and "Unstage" in the Git tab: what `git add` and `git
// reset` do to the index, for the files somebody has seen in the list. No file
// on disk is ever written. A commit is git-commit.js's.
//
//   setStaged(dir, files, on, { own }) → { changes, left, state }
//
// own(root): rejects when `root`, the top Git names, is not that of the folder on screen (own-checkout.js).
// Asked after the look and right before something is written, here and for a commit and a discard.
// files: { path, code, oldPath, stamp, listedAt }, as they were in the list
// somebody looked at; a path alone says nothing about that. changes: the list as
// it is afterwards, and state all that git.js snapshot() says then, unless nothing was
// done. left: [{ path, why }], what was asked for and not done. A
// file that is another one since then is among them: nobody has seen what would
// go in.
//
// A repository can come from somebody else, so what git.js says of looking holds
// here too: no program, hook or filter that only its config names is started, and
// nothing is fetched. The filters the user has set up (Git LFS) do run, and with
// their own store. A file that needs one of the repository's own is not staged:
// without the filter something else than the file would go in. A terminal does it.
//
// It is `git update-index` that does it. To add and reset a name is a pattern
// even when it is taken literally: a deleted file "a" is also all that lies in a
// folder "a" now, which nobody has asked for. They also compare each name with
// each file (20,000 files: nine seconds, here one). update-index takes a name
// for one file, and when it cannot do one of them it does none.
// One difference stays: a file outside of a sparse checkout, which is listed only
// when it is on disk, is staged as "git add --sparse" does.
//
// The index belongs to one git at a time, which says so with the file index.lock.
// While a session's git has it, this one waits a little and then says why it did
// nothing. The file is never taken away: only a person can tell whether the git
// it belongs to has ended.

const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { indexFile } = require('./git-place');
const { changedSince } = require('./git-stamps');

const LOCK_WAIT_MS = 2_000;
const LOCK_LOOK_MS = 100;
// A large file takes its time, and a git that is ended half way leaves its lock.
const STAGE_TIMEOUT_MS = 10 * 60_000;
const MAX_LIST_BYTES = 64 * 1024 * 1024; // some 300,000 files

const isConflict = (change) => change.status === 'conflicted';
/** Something of it is not staged yet. Not a conflict: to stage it says that it is solved. */
const canStage = (change) => !isConflict(change) && change.worktreeStatus !== ' '
  && !change.path.endsWith('/'); // a repository inside this one: only its commit would go in, without its files
const canUnstage = (change) => !isConflict(change) && change.staged;

async function lockFile(root) {
  return `${indexFile(await git.placeOf(root))}.lock`;
}

const NOTHING = 'nothing was staged or unstaged';
const lockedError = (file, what = NOTHING) => Object.assign(new Error(`Another Git command is changing this repository, so ${what}. Try again when it has finished. `
  + `If none is running, one was cut off and has left this file behind: ${file}`), { code: 'LOCKED' });

/** Resolves when no git has the index. Rejects when one still has it after the wait. */
async function indexFree(file, { waitMs = LOCK_WAIT_MS, lookMs = LOCK_LOOK_MS } = {}) {
  const until = Date.now() + waitMs;
  for (;;) {
    const isLast = Date.now() >= until; // before the look: on a busy computer its answer can be older than the wait
    if (!await fsp.lstat(file).then(() => true, () => false)) return;
    if (isLast) throw lockedError(file);
    await new Promise(resolve => setTimeout(resolve, lookMs));
  }
}

const list = (names) => names.map(name => name + '\0').join('');

/** Gives these names what the last commit has for them. hasCommit: there was one a moment ago. */
async function unstage(root, names, index, hasCommit) {
  const read = (args, more) => git.runBounded([...git.GLOBAL_ARGS, ...args], root, { env: git.GIT_ENV, timeout: STAGE_TIMEOUT_MS, top: root, ...more });
  // Somebody may have made the first one just now: without this look all its files would be staged as deleted.
  if (!hasCommit && !(await read(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowExitCodes: [1] })).stdout.trim()) { await index(['--force-remove', '-z', '--stdin'], list(names)); return; }
  const { stdout, truncated } = await read(['diff-index', '--cached', '--raw', '-z', '--no-renames', '--no-abbrev', '--ignore-submodules=none', 'HEAD', '--'], { maxBytes: MAX_LIST_BYTES });
  if (truncated) throw new Error('Too many files are staged to take them out here. “git reset” in a terminal does.');
  const wanted = new Set(names);
  const parts = stdout.split('\0'); // ":mode mode id id letter", name, and so on
  const lines = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [mode, , id] = parts[i].slice(1).split(' ');
    // Mode 0 takes a name out: the commit does not have it.
    if (wanted.has(parts[i + 1])) lines.push(`${Number(mode) ? mode : 0} ${id}\t${parts[i + 1]}\0`);
  }
  if (lines.length) await index(['-z', '--index-info'], lines.join(''));
}

/** A file that has become a repository: as with one that git lists as "path/", only its commit would go in. */
const isFolder = (root, name) => fsp.lstat(path.join(root, name)).then(stat => stat.isDirectory(), () => false);

const CHANGED = 'was changed after the list was read. The list is new now: look at it again first';
const REPOSITORY = 'is a repository of its own. Git would stage its commit and none of its files';
const INSIDE = 'still has changes that are not committed inside it. Git stages only the commits of a repository inside this one';
const NO_NAME = 'has a name that is not UTF-8 text, so Git cannot be told which file is meant. A terminal can';

/** Of the files asked for: { wanted, left }. What git does not list now is in neither: it was committed or undone. */
async function sortOut(root, changes, files, on) {
  const asked = new Map(files.map(file => (typeof file === 'string' ? [file, { path: file }] : [file.path, file])));
  const wanted = [];
  const left = [];
  const found = changes.filter(change => asked.has(change.path) && (on ? canStage(change) : canUnstage(change)));
  // To take a file out puts nothing in: what is on disk does not matter for that.
  const written = on ? await changedSince(root, found.map(change => asked.get(change.path))) : new Set();
  const side = on ? 1 : 0;
  for (const change of found) {
    const { code, oldPath } = asked.get(change.path);
    const other = code !== undefined && (code[side] !== change.code[side] || (oldPath || null) !== change.oldPath);
    let why = '';
    // Bytes that are not UTF-8 have become U+FFFD: a file of that very name is another one.
    if (/\ufffd/.test(change.path + (change.oldPath || ''))) why = NO_NAME;
    else if (other || written.has(change.path)) why = CHANGED;
    else if (on && change.worktreeStatus === 'T' && await isFolder(root, change.path)) why = REPOSITORY;
    if (why) left.push({ path: change.path, why }); else wanted.push(change);
  }
  return { wanted, left };
}

/** The submodules among them in which something is changed and not committed: staging does not reach that. */
async function stillOpen(root, wanted, changes) {
  const open = [];
  const now = new Map(changes.map(change => [change.path, change]));
  for (const { path: name, worktreeStatus } of wanted) {
    if (worktreeStatus === 'M' && now.get(name)?.worktreeStatus === 'M' && await isFolder(root, name)) open.push({ path: name, why: INSIDE });
  }
  return open;
}

/** The repositories (their top folders) in which a commit runs now: its hooks can take minutes, and what they find staged goes in. */
const committing = new Set();
function notWhileCommitting(root) {
  if (committing.has(root)) throw new Error('A commit is being made in this repository. Try again when it is done.');
}

const isFile = (one) => typeof one === 'string' || (!!one && typeof one.path === 'string');

async function apply(dir, files, on, options) {
  if (!Array.isArray(files) || !files.every(isFile)) throw new Error('This is not a list of files');
  const { root, head, changes, off, ownFilters, mustNameNoOther } = await git.changedFiles(dir);
  await options?.own?.(root);
  notWhileCommitting(root);
  const { wanted, left } = await sortOut(root, changes, files, on);
  if (!wanted.length) return { changes, left };
  // Both names of a file that is renamed on the side this is about, or half of it would stay.
  const names = wanted.flatMap(change => (change.oldPath && change.code[on ? 1 : 0] === 'R' ? [change.oldPath, change.path] : [change.path]));
  const missing = on ? await ownFilters(names) : [];
  if (missing.length) {
    throw new Error(`Nothing was staged: ${wanted.length === 1 ? 'the file needs' : 'some of the files need'} a filter that only this repository sets up `
      + `(${missing[0].slice(0, 40)}), and Switchboard does not run such a program. “git add” in a terminal does.`);
  }
  const lock = await lockFile(root);
  await indexFree(lock, options);
  await mustNameNoOther(); // the wait may have been long
  await options?.own?.(root);
  const index = (options, input) => git.runBounded([...git.GLOBAL_ARGS, ...off, 'update-index', '--replace', ...options], root,
    { env: git.GIT_ENV, timeout: STAGE_TIMEOUT_MS, input, top: root });
  let undone = NOTHING;
  const write = async () => {
    // By stdin: a command line has no room for thousands of names.
    // What is gone from the disk has a call of its own, after the rest: git looks for the others there, and finds
    // no file "a/b" when "a" is a link now.
    if (on) {
      const gone = new Set(wanted.flatMap(change => [change.worktreeStatus === 'D' && change.path, change.worktreeStatus === 'R' && change.oldPath]).filter(Boolean));
      const there = names.filter(name => !gone.has(name));
      if (there.length) await index(['--add', '--remove', '-z', '--stdin'], list(there));
      if (there.length && gone.size) {
        undone = 'the deleted files were not staged. The others were';
        await indexFree(lock, options).catch(() => { throw lockedError(lock, undone); });
      }
      if (gone.size) await index(['--force-remove', '-z', '--stdin'], list([...gone]));
    } else await unstage(root, names, index, !!head.oid);
  };
  try { await write(); } catch (err) {
    // One started between the look and this.
    if (/index\.lock.*File exists/.test(err.message)) throw lockedError(lock, undone);
    throw err;
  }
  const state = await git.stateAfter(dir);
  return { changes: state.changes, left: on ? [...left, ...await stillOpen(root, wanted, state.changes)] : left, state };
}

// One after the other: two clicks would lock each other out.
let last = Promise.resolve();
function inTurn(act) {
  const result = last.then(act);
  last = result.catch(() => {});
  return result;
}

/**
 * inTurn, but while a commit runs in this repository it is refused at once: not after what is before it in
 * the row, and not after a look at the files, for which git needs its time beside the hooks.
 */
async function unlessCommitting(dir, act) {
  const free = committing.size ? git.placeOf(dir).then(({ root }) => notWhileCommitting(root), () => {}) : Promise.resolve();
  const turn = inTurn(() => free.then(act)); // its place in the row is the one of the click
  turn.catch(() => {}); // it is awaited below
  await free;
  return turn;
}

const setStaged = (dir, files, on, options) => unlessCommitting(dir, () => apply(dir, files, on, options));

module.exports = { setStaged, inTurn, unlessCommitting, committing, notWhileCommitting, unstage, indexFree, lockFile, lockedError, CHANGED, REPOSITORY, NO_NAME };
