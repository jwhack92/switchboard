'use strict';
// git-stage.js: "Stage" and "Unstage" in the Git tab: git's own `add` and
// `reset`, for the files somebody has seen in the list. No commit, no push, and
// no file on disk is ever written.
//
//   setStaged(dir, paths, on) → { changes }   the list as it is afterwards
//
// A repository can come from somebody else, so what git.js says of looking holds
// here too: no program, hook or filter that only its config names is started, and
// nothing is fetched. The filters the user has set up (Git LFS) do run, and with
// their own store. A file that needs one of the repository's own is not staged:
// without the filter something else than the file would go in. A terminal does it.
//
// The index belongs to one git at a time, which says so with the file index.lock.
// While a session's git has it, this one waits a little and then says why it did
// nothing. The file is never taken away: only a person can tell whether the git
// it belongs to has ended.

const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');

const LOCK_WAIT_MS = 2_000;
const LOCK_LOOK_MS = 100;
// A large file takes its time, and a git that is ended half way leaves its lock.
const STAGE_TIMEOUT_MS = 10 * 60_000;

const isConflict = (change) => change.status === 'conflicted';
/** Something of it is not staged yet. Not a conflict: to stage it says that it is solved. */
const canStage = (change) => !isConflict(change) && change.worktreeStatus !== ' '
  && !change.path.endsWith('/'); // a repository inside this one: only its commit would go in, without its files
const canUnstage = (change) => !isConflict(change) && change.staged;

async function lockFile(root) {
  const { stdout } = await git.runBounded(['rev-parse', '--git-path', 'index.lock'], root, { env: git.GIT_ENV });
  return path.resolve(root, stdout.replace(/\r?\n$/, ''));
}

const lockedError = (file) => Object.assign(new Error('Another Git command is changing this repository, so nothing was staged or unstaged. Try again when it has finished. '
  + `If none is running, one was cut off and has left this file behind: ${file}`), { code: 'LOCKED' });

/** Resolves when no git has the index. Rejects when one still has it after the wait. */
async function indexFree(file, { waitMs = LOCK_WAIT_MS, lookMs = LOCK_LOOK_MS } = {}) {
  const until = Date.now() + waitMs;
  while (await fsp.lstat(file).then(() => true, () => false)) {
    if (Date.now() >= until) throw lockedError(file);
    await new Promise(resolve => setTimeout(resolve, lookMs));
  }
}

async function apply(dir, paths, on, options) {
  if (!Array.isArray(paths) || !paths.every(one => typeof one === 'string')) throw new Error('This is not a list of files');
  const { root, changes, off, ownFilters } = await git.changedFiles(dir);
  // What git lists now: a file that was committed or undone meanwhile is left out.
  const asked = new Set(paths);
  const wanted = changes.filter(change => asked.has(change.path) && (on ? canStage(change) : canUnstage(change)));
  if (!wanted.length) return { changes };
  // Both names of a file that is renamed on the side this is about, or half of it would stay.
  const names = wanted.flatMap(change => (change.oldPath && change.code[on ? 1 : 0] === 'R' ? [change.oldPath, change.path] : [change.path]));
  const missing = on ? await ownFilters(names) : [];
  if (missing.length) {
    throw new Error(`Nothing was staged: ${wanted.length === 1 ? 'the file needs' : 'some of the files need'} a filter that only this repository sets up `
      + `(${missing[0].slice(0, 40)}), and Switchboard does not run such a program. “git add” in a terminal does.`);
  }
  const lock = await lockFile(root);
  await indexFree(lock, options);
  // By stdin: a command line has no room for thousands of names. Literal: a name can look like a pattern.
  const verb = on ? ['add', '-A'] : ['reset', '-q'];
  try {
    await git.runBounded([...git.GLOBAL_ARGS, ...off, ...verb, '--pathspec-from-file=-', '--pathspec-file-nul'], root,
      { env: git.GIT_ENV, timeout: STAGE_TIMEOUT_MS, input: names.map(name => name + '\0').join('') });
  } catch (err) {
    // One started between the look and this.
    if (/index\.lock/.test(err.message)) throw lockedError(lock);
    throw err;
  }
  return { changes: (await git.changedFiles(dir)).changes };
}

// One after the other: two clicks would lock each other out.
let last = Promise.resolve();

function setStaged(dir, paths, on, options) {
  const result = last.then(() => apply(dir, paths, on, options));
  last = result.catch(() => {});
  return result;
}

module.exports = { setStaged, indexFree };
