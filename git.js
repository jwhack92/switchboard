// git.js — the few git commands Switchboard runs itself, for project worktrees.
//
// Every call goes through spawn with an argv array and no shell, so a path
// or branch name can never be read as shell syntax. Errors carry git's stderr
// as their message. Nothing here is used unless a project attaches a folder
// "on a branch".
//
// The one consumer is projects.js (`require('./git')`, projects.js:50):
// repoRoot / worktreeAdd / worktreeRemove / isDirtyWorktreeError at
// projects.js:893-944, and isGitRepo / status / snapshot / fileDiff at
// projects.js:1902-1938. run / version / branchExists / gitCommonDir /
// parsePorcelain have no caller in this tree; they are upstream's and are kept
// with upstream's signatures so upstream's test/git.test.js ports unchanged
// (it drives run, branchExists and gitCommonDir directly).
//
// WHEN THE PATH IS NOT A GIT REPOSITORY — and the same for a path that does
// not exist, or a machine with no git on PATH, since all three arrive as an
// error of the child:
//
//   isGitRepo    → false          (`rev-parse --is-inside-work-tree` throws)
//   branchExists → false
//   version      → null           (only git-not-installed gets that far)
//   snapshot     → { git: false }
//   repoRoot, status, gitCommonDir, worktreeAdd, worktreeRemove, fileDiff
//                → reject, message = git's own stderr, e.g. "fatal: not a git
//                  repository (or any of the parent directories): .git", or
//                  "spawn git ENOENT" when git itself is missing.
//
// Every one of those rejections already has a catcher in projects.js:
// attachWorktree catches repoRoot (projects.js:893) and worktreeAdd (:910),
// detachFolder catches worktreeRemove (:944), folderGitInfo catches status
// (:1904), projectGitInfo catches snapshot. projectGitDiff does not catch
// fileDiff: `guarded` in main.js does, and only an attached folder gets there.
// snapshot turns a non-repo into an ordinary `{ git: false }` result rather
// than a throw. A repository git refuses to open does throw there, with git's
// reason, while isGitRepo says false to it as to any failure.
//
// FORK NOTE — what differs from upstream d4a51aa:git.js.
//
// Upstream runs every git child unbounded and counts untracked lines with
// synchronous fs calls. In an Electron main process both are ways to hang the
// app on a huge repo or a repo on a network share, so four things changed:
//
//  1. TIMEOUTS. Every child has a time limit, which ends it together with
//     what it started (git-child.js, on a worker thread: git-off-main.js):
//     DEFAULT_TIMEOUT_MS for the read-only commands, WORKTREE_TIMEOUT_MS for `worktree add`/`worktree remove`, whose
//     checkout of a large repo is legitimately slow. A killed child rejects with "git <verb> timed out
//     after <n>ms" and `err.timedOut === true` instead of upstream's empty
//     fallback message, and a maxBuffer overflow says that instead. Nothing
//     here fetches, so a network repo only makes a local command slow — but a
//     credential helper or askpass that decides to ask would park a child
//     forever, which is what GIT_TERMINAL_PROMPT=0 and the timeout together
//     rule out.
//
//  2. STDIN CLOSED, NO CONSOLE WINDOW. A child has a stdin pipe nobody ever
//     writes to, so a git that reads stdin waits for input that never comes —
//     measured: `git hash-object --stdin` sat there until the timeout killed
//     it. The pipe is closed at once, after `input` where a call has one.
//     `windowsHide: true` keeps a console window from flashing on Windows on
//     every status poll. Both match this
//     fork's other child processes (speech-ipc.js:163, claude-auth.js:33).
//     Which file is started for "git" is said in git-program.js.
//
//  3. LOOKING CHANGES NOTHING AND STARTS NOTHING OF THE REPOSITORY'S. Every
//     call that only looks goes through read(): no program, hook or filter
//     that a repository's config names, no fetch, no signature check, and no
//     lock, so a session's own git never has to wait for one. A filter the
//     user has set up for all their repositories does run (git-filters.js),
//     and what Git LFS writes then goes elsewhere (GLOBAL_ARGS, git-lfs-store.js).
//     Where one is left off, a file is compared as it is on disk, and
//     `filtersOff` in snapshot says so. That can also be so right after a
//     checkout; worktreeAdd sees to it for its own. worktreeAdd and
//     worktreeRemove are the user's own order and go through run(), where
//     all of that is on.
//
//  4. BOUNDED UNTRACKED COUNTING. countUntrackedInsertions is the only part of
//     this file that touched the disk on the caller's thread: upstream stats
//     and reads *every* untracked file with fs.statSync/readFileSync, and
//     `--untracked-files=all` in a repo with an unignored node_modules is tens
//     of thousands of them. Measured here at ~4ms a file, upstream's loop is
//     nine seconds of frozen window for 2,000 of them. It is async now
//     (fs/promises, so the reads leave the main thread) and stops at
//     MAX_UNTRACKED_STAT_FILES or UNTRACKED_STAT_BUDGET_MS, so on a repo that
//     big `stats.insertions` — one number in the Git tab's +/- line —
//     under-counts instead. snapshot awaits it.
//
// runBounded, read, currentBranch, changedFiles and addToGitignore are this fork's own.
// Nothing else is changed: same signatures, same return shapes.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { isUtf8 } = require('buffer');
const { findGit } = require('./git-program');
const { runGit } = require('./git-off-main');
const { filtersNow, filtersBefore, planFilters, filtersOf } = require('./git-filters');
const { withOwnStore } = require('./git-lfs-store');
const { stampChanges, stampOf } = require('./git-stamps');
const { asOlder, branchOf } = require('./git-status');
const { picturesOf } = require('./git-pictures');
const { isOnlineOnly } = require('./cloud-file');
const places = require('./git-place');
const { headOf } = require('./git-refs');

const MAX_BUFFER = 4 * 1024 * 1024;
const MAX_DIFF_LENGTH = 1024 * 1024;
const MAX_UNTRACKED_STAT_BYTES = 2 * 1024 * 1024;
// Fork: caps on the untracked-file scan. Measured on this fork's Windows dev
// machine, stat + read of a one-line file costs ~4ms (100 files 537ms, 2000
// files 8.7s), so the budget is what bounds a big repo in practice and the
// file cap is the backstop on a fast disk. See FORK NOTE 4.
const MAX_UNTRACKED_STAT_FILES = 2_000;
const UNTRACKED_STAT_BUDGET_MS = 1_500;
// Fork: no git child runs unbounded. See FORK NOTE 1.
const DEFAULT_TIMEOUT_MS = 20_000;
const WORKTREE_TIMEOUT_MS = 10 * 60_000;

/** The options every git child shares. */
function childOptions(cwd, timeout, vars, { maxBuffer = MAX_BUFFER, env = {}, input, encoding, hooks, top } = {}) {
  return {
    cwd,
    encoding,
    maxBuffer,
    timeout,
    input,
    hooks,
    // Beside the environment of the app. Never hang on a credential prompt; a worktree add has no reason to ask.
    vars: { GIT_TERMINAL_PROMPT: '0', ...vars, ...env, ...(top ? notAbove(top) : {}) },
  };
}

/**
 * For each git that writes: it looks for its repository no further up than `top`, the folder its checkout begins at. When the
 * .git there goes in that moment it fails, and does not write into the checkout around it. Its hooks get it too: what they do
 * not find by it is only the repository around, from a plain folder that is right beside `top`.
 * Twice: git compares the first with the place that links lead to, and what is after an empty one as it is written.
 */
function notAbove(top, { GIT_CEILING_DIRECTORIES: before } = process.env) {
  const parent = path.dirname(top);
  return { GIT_CEILING_DIRECTORIES: [parent, ...(before ? [before] : []), '', parent].join(path.delimiter) };
}

// Without it git for Windows fails on a file or an object past 260 characters,
// also below a folder that is much shorter. Not for "worktree": it would make a
// checkout that the user's own git cannot read.
const LONG_PATHS = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];

// Looked for once (git-program.js says where), and again after a failed start:
// git may have moved.
let program = null;

/** Starts git, off the main thread. done(err, stdout, stderr), as git-child.js says. Answers what ends it early. */
function spawnGit(args, cwd, timeout, done, options) {
  program ||= findGit();
  if (!program) {
    process.nextTick(done, Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }), '', '');
    return () => {};
  }
  const argv = verbOf(args) === 'worktree' ? args : [...LONG_PATHS, ...args];
  return runGit(program.file, argv, childOptions(cwd, timeout, program.vars, options), (err, ...output) => {
    if (err && err.code === 'ENOENT') program = null;
    done(err, ...output);
  });
}

/** The command in a git argv, after the options that go before it. */
const verbOf = (args) => args.find((arg, i) => !arg.startsWith('-') && args[i - 1] !== '-c') || args[0];

/** One Error for a failed child: git's stderr where there is any, else why it died. */
function childError(args, err, stdout, stderr, timeout) {
  const overflowed = err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
  // A timeout kill can still leave progress lines on stderr, so say the child
  // was killed rather than quoting them as if git had reported a failure.
  const killed = !overflowed && (err.killed === true || err.signal != null);

  let message;
  if (overflowed) message = `git ${verbOf(args)} produced more than ${MAX_BUFFER} bytes of output`;
  else if (killed) message = `git ${verbOf(args)} timed out after ${timeout}ms`;
  // The same words whatever file git is, and also for a folder that is gone.
  else if (err.code === 'ENOENT') message = 'spawn git ENOENT';
  else message = String(stderr || err.message).trim() || `git ${verbOf(args)} failed`;

  const error = new Error(message);
  error.code = err.code;
  error.stderr = String(stderr || '');
  error.stdout = String(stdout || '');
  if (killed) error.timedOut = true;
  return error;
}

/** top: as in notAbove(), for one that writes. */
function run(args, cwd, { timeout = DEFAULT_TIMEOUT_MS, top } = {}) {
  return new Promise((resolve, reject) => {
    spawnGit(args, cwd, timeout, (err, stdout, stderr) => {
      if (err) {
        reject(childError(args, err, stdout, stderr, timeout));
        return;
      }
      resolve(String(stdout).trim());
    }, { top });
  });
}

/**
 * Run git and keep at most maxBytes of its output: { stdout, truncated }. Where
 * run() treats too much output as a failure, this stops git there and hands
 * over what came so far. For git-graph-service.js and read(). hooks: as in
 * git-child.js. onStart(stop) gets what ends it before its time. top: as in run().
 */
function runBounded(args, cwd, { timeout = DEFAULT_TIMEOUT_MS, maxBytes = MAX_BUFFER, env, input, encoding, hooks, onStart, allowExitCodes = [], top } = {}) {
  return new Promise((resolve, reject) => {
    const stop = spawnGit(args, cwd, timeout, (err, stdout, stderr) => {
      const truncated = !!err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      // A killed child is never an allowed exit code: its output is a fragment.
      const allowed = !!err && !err.killed && err.signal == null && allowExitCodes.includes(err.code);
      if (err && !truncated && !allowed) {
        reject(childError(args, err, stdout, stderr, timeout));
        return;
      }
      resolve({ stdout: String(stdout), truncated });
    }, { maxBuffer: maxBytes, env, input, encoding, hooks, top });
    onStart?.(stop);
  });
}

/** Everything read() gives. Output over the limit is an error here, as in run(). */
const readAll = async (args, cwd) => whole(verbOf(args), await read(args, cwd));

function whole(verb, { stdout, truncated }) {
  if (truncated) throw childError([verb], { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }, stdout);
  return stdout;
}

const ask = async (args, cwd) => (await readAll(args, cwd)).trim();

async function readOr(args, cwd, fallback = '') {
  try { return await readAll(args, cwd); } catch { return fallback; }
}

async function version() {
  try { return await ask(['--version']); } catch { return null; }
}

/** Rejects when git did not answer in time: that says nothing about the folder. */
async function isGitRepo(dir) {
  try { return (await placeOf(dir)).inside; } catch (err) {
    if (err.timedOut) throw err;
    return false;
  }
}

/** Top-level directory of the checkout that contains dir. Rejects outside a repo. */
async function repoRoot(dir) {
  return ask(['rev-parse', '--show-toplevel'], dir);
}

async function branchExists(repo, name) {
  try {
    await ask(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], repo);
    return true;
  } catch (err) {
    if (err.timedOut) throw err;
    return false;
  }
}

/**
 * Check the branch out at targetPath, creating the branch from HEAD if needed.
 * from: a full ref to begin a new branch at. It is then an error when the branch exists.
 * isThere: the branch was just made, so git is not asked whether there is one.
 * The user's own order, and so is worktreeRemove: hooks and filters run, and a
 * partial clone fetches the files it needs.
 * repo: the top of a checkout, or a bare repository.
 */
async function worktreeAdd(repo, targetPath, branch, { from, isThere = false } = {}) {
  // A first checkout of a large repo is slow on purpose: it gets the long budget.
  const slow = { timeout: WORKTREE_TIMEOUT_MS, top: repo };
  if (from) {
    // Not tracked: a push would otherwise go to the branch it begins at.
    await run(['worktree', 'add', '--no-track', '-b', branch, targetPath, from], repo, slow);
  } else if (isThere || await branchExists(repo, branch)) {
    await run(['worktree', 'add', targetPath, branch], repo, slow);
  } else {
    await run(['worktree', 'add', '-b', branch, targetPath], repo, slow);
  }
  // A file written in the same second as the index is compared by its text
  // from then on, and read() does that without a filter only this repository
  // has: its files would be listed as changed. A plain status in a later second
  // settles it.
  await new Promise(resolve => setTimeout(resolve, 1020 - Date.now() % 1000));
  await run(['status', '--porcelain', '--untracked-files=no'], targetPath, { ...slow, top: targetPath }).catch(() => {}); // the worktree is there either way
}

/** Remove a worktree. Refuses a dirty one unless force; the branch always stays. */
async function worktreeRemove(repo, targetPath, { force = false } = {}) {
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  args.push(targetPath);
  await run(args, repo, { timeout: WORKTREE_TIMEOUT_MS, top: repo });
  try { await run(['worktree', 'prune'], repo, { top: repo }); } catch {}
}

/** True when git refused to remove a worktree because it has local changes. */
function isDirtyWorktreeError(err) {
  return /modified or untracked|use --force|uncommitted|contains modified/i.test(String(err?.message || ''));
}

/** The repository's shared .git directory, absolute, from any of its worktrees. */
async function gitCommonDir(dir) {
  return (await placeOf(dir)).commonDir;
}

/** The branch, 'HEAD' when detached. Reads neither the index nor the files. */
async function currentBranch(dir) {
  return ask(['rev-parse', '--abbrev-ref', 'HEAD'], dir);
}

/**
 * { branch, detached, worktree } of a folder, or null when it is in no repository. Out of the files of a
 * repository that is known; else one git, which reads neither the index nor the files.
 * branch: '' when detached, and before the first commit. fresh: git is asked in any case, as before a push.
 */
async function folderBranch(dir, { fresh = false } = {}) {
  const place = await placeOf(dir).catch((err) => { if (err.code === 128) return null; throw err; });
  if (!place) return null;
  // The one of a worktree is <common>/worktrees/<name>.
  const worktree = place.gitDir !== place.commonDir && /[\\/]worktrees[\\/][^\\/]+$/.test(place.gitDir);
  const known = fresh ? null : await headOf(place);
  if (known) return { branch: known.branch, detached: !known.branch, worktree };
  // Without a commit it prints the word HEAD, and fails. Not --abbrev-ref: with a tag of the same name that says "heads/name".
  const { stdout } = await read(['rev-parse', '--symbolic-full-name', 'HEAD', '--git-dir'], dir, { allowExitCodes: [128] });
  const [head, gitDir] = stdout.split(/\r?\n/);
  if (!head) return null; // git says nothing at all when it cannot read the repository
  if (!gitDir) return { branch: '', detached: false, worktree: false };
  return { branch: head === 'HEAD' ? '' : head.replace(/^refs\/heads\//, ''), detached: head === 'HEAD', worktree };
}

/** Branch ('HEAD' when detached), whether anything is modified or untracked, and ahead/behind upstream. */
async function status(dir) {
  const { answer } = await withCheckout(dir, null, {}, ({ checkout }) => readStatus(dir, checkout, '--porcelain=v2', '--branch', '-z'));
  const porcelain = whole('status', answer);
  const { oid, branch, detached, ahead, behind } = branchOf(porcelain);
  if (!oid) throw new Error('This repository has no commit yet');
  return { branch: detached ? 'HEAD' : branch, dirty: porcelain.split('\0').some(record => record && !record.startsWith('# ')), ahead, behind };
}

const CONFLICT_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/** Parse `git status --porcelain=v1 -z` without losing unusual filenames. */
function parsePorcelain(output) {
  const records = String(output || '').split('\0');
  const changes = [];
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (!record || record.length < 3) continue;
    const code = record.slice(0, 2);
    const indexStatus = code[0];
    const worktreeStatus = code[1];
    const filePath = record.slice(3);
    let oldPath = null;
    // With -z, a rename/copy is the destination followed by a second,
    // NUL-terminated source pathname.
    if (/[RC]/.test(code) && i + 1 < records.length) oldPath = records[++i] || null;

    let statusName = 'modified';
    if (CONFLICT_CODES.has(code)) statusName = 'conflicted';
    else if (code === '??') statusName = 'untracked';
    else if (/[RC]/.test(code)) statusName = 'renamed';
    else if (code.includes('D')) statusName = 'deleted';
    else if (code.includes('A')) statusName = 'added';

    changes.push({
      path: filePath,
      oldPath,
      code,
      status: statusName,
      indexStatus,
      worktreeStatus,
      staged: indexStatus !== ' ' && indexStatus !== '?',
    });
  }
  return changes;
}

function parseShortStat(output) {
  const text = String(output || '');
  const insertions = Number(text.match(/(\d+) insertion/)?.[1] || 0);
  const deletions = Number(text.match(/(\d+) deletion/)?.[1] || 0);
  return { insertions, deletions };
}

/**
 * Lines in the untracked files, which no `git diff` counts: { insertions, partial }. Async and capped:
 * a repo with thousands of untracked files gives up a complete count rather
 * than the caller's thread, and `partial` says so. See FORK NOTE 4.
 */
async function countUntrackedInsertions(dir, changes) {
  let insertions = 0;
  let scanned = 0;
  let partial = false;
  const deadline = Date.now() + UNTRACKED_STAT_BUDGET_MS;
  for (const change of changes) {
    if (change.status !== 'untracked') continue;
    if (scanned >= MAX_UNTRACKED_STAT_FILES || Date.now() > deadline) { partial = true; break; }
    scanned += 1;
    const absolute = path.resolve(dir, change.path);
    const relative = path.relative(dir, absolute);
    if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
    try {
      const stat = await fsp.stat(absolute);
      if (!stat.isFile() || stat.size > MAX_UNTRACKED_STAT_BYTES || isOnlineOnly(stat)) continue;
      const content = await fsp.readFile(absolute);
      if (content.includes(0)) continue;
      if (content.length) insertions += content.toString('utf8').split('\n').length - (content.at(-1) === 10 ? 1 : 0);
    } catch {}
  }
  return { insertions, partial };
}

function parseCommits(output) {
  return String(output || '')
    .split('\x1e')
    .map(record => record.replace(/^\n+|\n+$/g, ''))
    .filter(Boolean)
    .map((record) => {
      const [hash, shortHash, author, date, subject] = record.split('\0');
      return { hash, shortHash, author, date, subject };
    });
}

function gitOperation(gitDir) {
  const exists = (name) => fs.existsSync(path.join(gitDir, name));
  if (exists('rebase-merge') || exists('rebase-apply')) return 'rebase';
  if (exists('MERGE_HEAD')) return 'merge';
  if (exists('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (exists('REVERT_HEAD')) return 'revert';
  if (exists('BISECT_LOG')) return 'bisect';
  return null;
}

/**
 * Read-only state used by the project Git tab. `{ git: false }` outside a repo.
 * A repository git refuses to open (a damaged config, another owner) is not
 * that: it rejects with git's reason.
 */
async function snapshot(dir, options) {
  try { return await snapshotNow(dir, options); } catch (err) {
    // What is kept of the folder said that there is one, and git finds none now.
    if (!NO_REPOSITORY.test(err.message) || !places.forget(dir)) throw err;
    return snapshotNow(dir, options);
  }
}
const NO_REPOSITORY = /not a git repository/i;

async function snapshotNow(dir, { commitLimit = 20 } = {}) {
  let place;
  if (!places.isKnown(dir)) askAhead(dir);
  try { place = await placeOf(dir); } catch (err) {
    // Of a program that is not there, and also of a folder that is gone.
    if (err.code === 'ENOENT') return { git: false, missing: fs.existsSync(dir) ? 'no-git' : 'no-folder' };
    if (NO_REPOSITORY.test(err.message)) return { git: false };
    throw err;
  }
  if (!place.inside) return { git: false };

  const log = readOr(['log', `-${Math.max(1, Math.min(100, Number(commitLimit) || 20))}`, '--date=iso-strict', '--pretty=format:%H%x00%h%x00%an%x00%aI%x00%s%x1e'], dir, null);
  const { root, checkout, answer: [listed, statOutput] } = await withCheckout(dir, place, {}, ({ place: own, checkout }) => Promise.all([
    look(dir, own, checkout),
    readOr([...checkout.off, ...DIFF_ARGS, '--ignore-submodules=none', ...checkout.submodules, '--shortstat', 'HEAD', '--'], dir, null),
  ]));
  const logOutput = await log;

  const { changes, head: { oid, branch, detached, ahead, behind } } = listed;
  const commits = parseCommits(logOutput);
  const stats = parseShortStat(statOutput);
  // Without a commit there is no HEAD to compare with, and that is no failure.
  if (statOutput === null && oid) stats.uncounted = true;
  const untracked = await countUntrackedInsertions(dir, changes);
  stats.insertions += untracked.insertions;
  if (untracked.partial) stats.partial = true;
  // Without an answer nothing is said: the list itself is there.
  const off = await filtersOff(root, checkout, changes).catch(() => []);

  return {
    git: true,
    root,
    branch: oid && !detached ? branch : '',
    detached,
    head: commits.find(commit => commit.hash === oid)?.shortHash || oid.slice(0, 7),
    oid,
    dirty: changes.length > 0,
    ahead,
    behind,
    operation: gitOperation(place.gitDir),
    changes,
    filtersOff: off,
    stats,
    commits,
    // Without an answer the page must not say that there is no commit.
    ...(logOutput === null && oid ? { commitsUnknown: true } : {}),
  };
}

// --- How every call that only looks is made ---
// Shared with git-graph-service.js, whose header says why.

// Before the command: nothing in a repository's config may name a program to
// run (its filters: git-filters.js) or change the shape of what is parsed below.
// The folder for hooks is one that cannot be made: whenever Git LFS compares a
// file it also puts its hooks there, and core.hooksPath can name a folder among
// the project's own files.
const NOWHERE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const GLOBAL_ARGS = [
  '--no-pager', '--literal-pathspecs', '-c', `core.hooksPath=${NOWHERE}`,
  '-c', 'core.fsmonitor=', '-c', 'diff.autoRefreshIndex=false', '-c', 'log.showSignature=false', '-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=UTF-8',
];
// 100 bytes a file: some 600,000 files.
const MAX_INDEX_BYTES = 64 * 1024 * 1024;
const SUBMODULES_AT_ONCE = 4;
// English messages: git-graph-service.js and MISSING recognize them by their
// text. Not LC_ALL, which a filter would get too: one that sorts would then
// sort in another way than for the user's own git.
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', LANGUAGE: 'en', LC_MESSAGES: 'C' };
// What git says when it needs a file's text that a partial clone left out.
const MISSING = /unable to read [0-9a-f]{40}|from promisor remote|lazy fetching disabled/i;
const DIFF_ARGS = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short', '-M'];

/** A path inside the repository, the way git writes it ("/" on every system). */
function safeRelative(root, filePath) {
  if (typeof filePath !== 'string' || !filePath || filePath.length > 4096 || filePath.includes('\0')) throw new Error('This is not a file path');
  const relative = path.relative(root, path.resolve(root, filePath));
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('The path is outside the repository');
  }
  return relative.split(path.sep).join('/');
}

const placeOf = (dir) => places.placeOf(read, dir);

// The index alone says what the submodules are, and in a large repository it takes a while to list.
const linksIn = new Map(); // top folder → { stamp, links }
const askingLinks = new Map(); // top folder and stamp → the same, on its way
const REPOSITORIES_KEPT = 200;
const LOOKS_KEPT = 20; // a list can be long
function keep(map, key, value, most = REPOSITORIES_KEPT) {
  map.delete(key);
  if (map.size >= most) map.delete(map.keys().next().value);
  map.set(key, value);
}

/** { stamp, links } of the index that is there now. Two who ask at the same time wait for the same git. */
async function linksOf(root, place) {
  const stamp = await places.indexStamp(place); // before git reads it
  const known = linksIn.get(root);
  if (stamp && known?.stamp === stamp) return known;
  const key = `${root}\n${stamp}`;
  if (!askingLinks.has(key)) {
    askingLinks.set(key, (async () => {
      const { stdout, truncated } = await read(['ls-files', '--stage', '-z'], root, { maxBytes: MAX_INDEX_BYTES });
      if (truncated) throw new Error('Too many files to look for submodules');
      const found = { stamp, links: stdout.split('\0').filter(entry => entry.startsWith('160000 '))
        .map(entry => path.join(root, entry.slice(entry.indexOf('\t') + 1))) };
      keep(linksIn, root, found);
      return found;
    })().finally(() => askingLinks.delete(key)));
  }
  return askingLinks.get(key);
}

/** The folders of the submodules that are checked out. */
async function submodulesOf(root, place) {
  const { links } = await linksOf(root, place);
  // Bytes that are not UTF-8 have become U+FFFD: the folder is there under another name.
  if (links.some(folder => path.relative(root, folder).includes('\ufffd'))) throw new Error('The name of a submodule cannot be read');
  const there = await Promise.all(links.map(folder => fsp.lstat(path.join(folder, '.git')).then(() => true, () => false)));
  return links.filter((_, i) => there[i]);
}

/**
 * For a command that also looks into submodules: `off` goes before it and
 * `submodules` after it. git hands `off` on to the git it starts in a
 * submodule, so it is made for the filters of all of them. When they cannot be
 * told, git does not look for open changes in submodules. `leftOff` has the
 * repositories with a filter that does not run, and the names.
 */
async function checkoutArgs(root, place, options) {
  const own = filtersNow(read, root, place, options);
  own.catch(() => {}); // it is awaited below
  const found = [];
  let submodules = [];
  try {
    const seen = new Set();
    let folders = await submodulesOf(root, place);
    while (folders.length) {
      const next = [];
      for (let i = 0; i < folders.length; i += SUBMODULES_AT_ONCE) {
        await Promise.all(folders.slice(i, i + SUBMODULES_AT_ONCE).map(async (folder) => {
          // A link can lead back to a folder above it.
          const real = await fsp.realpath(folder);
          if (seen.has(real)) return;
          seen.add(real);
          const inside = await placeOf(folder);
          const isTop = [folder, real].some(name => !path.relative(inside.root, name));
          const [filters, below, elsewhere] = await Promise.all([filtersNow(read, folder, inside, options), submodulesOf(folder, inside), isTop ? '' : ask(['rev-parse', '--show-cdup'], folder)]);
          if (elsewhere) throw new Error('The files of a submodule are not on this computer. “git submodule update --init” in a terminal gets them.'); // `below` is not all of them then
          planFilters([filters]); // throws when one cannot be switched off
          found.push({ folder, filters });
          next.push(...below);
        }));
      }
      folders = next;
    }
  } catch (err) {
    // Left out, a submodule with open changes would be missing from the list without a word.
    if (err.timedOut) { await own.catch(() => {}); throw err; }
    submodules = ['--ignore-submodules=dirty'];
  }
  const filters = await own;
  found.push({ folder: root, filters });
  const { args, off } = planFilters(found.map(repo => repo.filters));
  const leftOff = found.map(({ folder, filters }) => ({ folder, names: [...filters.keys()].filter(name => off.has(name)) }));
  return { off: args, submodules, leftOff: leftOff.filter(repo => repo.names.length), filters, steady: filters.steady && found.length === 1 && !submodules.length };
}

/**
 * The filters that do not run and that a changed file uses: it may be in the
 * list, or have lines in its diff, only for that.
 */
async function filtersOff(root, checkout, changes) {
  const used = await Promise.all(checkout.leftOff.map(async ({ folder, names }) => {
    let files = changes;
    const below = path.relative(root, folder);
    if (below) {
      const inside = below.split(path.sep).join('/') + '/';
      if (!changes.some(change => inside.startsWith(change.path + '/'))) return [];
      files = await listChanges(folder, checkout);
    }
    // The filter counts only for what is compared on disk.
    return filtersOf(read, folder, files.filter(change => /[^ D?]/.test(change.worktreeStatus)).map(change => change.path), names);
  }));
  return [...new Set(used.flat())];
}

// Each look asks what it can at the same time, and twelve folders can be looked at at once. More than this
// at a time are not over sooner: they share the processors, and the scanner that looks at each start.
const READS_AT_ONCE = 12;
let reading = 0;
const waiting = [];

/** One hardened command, bounded in time and output. Its time begins when it is started. */
async function read(args, root, options) {
  if (reading >= READS_AT_ONCE) await new Promise(resolve => waiting.push(resolve));
  else reading += 1;
  try {
    return await withOwnStore(args, all => runBounded([...GLOBAL_ARGS, ...all], root, { env: GIT_ENV, ...options }));
  } finally {
    const next = waiting.shift();
    if (next) next(); // it takes over this place
    else reading -= 1;
  }
}

/**
 * `git status`. To see a rename it compares texts, and in a partial clone some
 * of them are missing: then once more without renames.
 */
async function readStatus(dir, { off, submodules, maxBytes }, ...options) {
  // As a config and not as an option, which git before 2.17 does not know: with --branch the commits are counted.
  const status = (...more) => read(['-c', 'status.aheadBehind=true', ...off, 'status', ...more, ...submodules, ...options], dir, { maxBytes });
  try {
    return await status();
  } catch (err) {
    if (err.code !== 128) throw err; // 128 is git's own "fatal"
    return status('--no-renames').catch(() => { throw err; });
  }
}

/** The list of changes as text, with what the index has of each file (git-status.js). The limit is that of the text alone. */
async function readList(dir, checkout, ...names) {
  const answer = await readStatus(dir, { ...checkout, maxBytes: 4 * MAX_BUFFER }, '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--', ...names);
  const { text, inIndex } = asOlder(answer.stdout);
  return { stdout: text, inIndex, head: branchOf(answer.stdout), truncated: answer.truncated || text.length > MAX_BUFFER };
}

/** `inIndex` of a change is another text once something else is staged of it. */
const changesOf = ({ stdout, inIndex }) => parsePorcelain(stdout)
  .map(change => ({ ...change, inIndex: change.status === 'untracked' ? '' : inIndex.get(change.path) || '' }));

/** What git lists as changed, or only the entries under one path. */
async function listChanges(root, checkout, ...names) {
  const answer = await readList(root, checkout, ...names);
  // The last name can be cut short, and would then be another file's.
  if (answer.truncated) throw new Error('Too many files are changed to list them here. “git status” in a terminal lists them.');
  return changesOf(answer);
}

/** All changes with their stamps, and { oid, branch, … } of HEAD (git-status.js), in one look. */
async function look(dir, place, checkout) {
  const at = performance.now(); // not the clock, which can be set back
  const answer = await readList(dir, checkout);
  const changes = changesOf({ ...answer, stdout: whole('status', answer) });
  await stampChanges(place.root, changes);
  if (checkout.steady) keep(looks, dir, { at, root: place.root, place, checkout, changes }, LOOKS_KEPT); else looks.delete(dir);
  return { changes, head: answer.head };
}

/**
 * For git-stage.js, git-commit.js and git-discard.js: { root, place, head, changes, off, leftOff, named, ownFilters, mustNameNoOther }. changes: the list as snapshot() has it, with its
 * stamps. head: of the last commit, with oid '' before the first. named: every filter this repository's config names. off: what goes before a command that must not start a filter only this repository names.
 * leftOff: the names of all filters that do not run then, also those of submodules.
 * ownFilters(files): the names of those filters that these files need.
 * mustNameNoOther(): rejects when the config names other filters by now. For just before a command that would start one: `off` does not have it.
 * all: only for the page, after a change: { changes, state }, as stateAfter() has them.
 */
async function changedFiles(dir, { all = false } = {}) {
  if (all) {
    const state = await stateAfter(dir);
    return { changes: state.changes, state };
  }
  const { root, place, checkout, answer: { changes, head } } = await withCheckout(dir, null, { fresh: true }, (opened) => look(opened.root, opened.place, opened.checkout));
  return { root, place, head, changes, named: checkout.filters.named, ...withoutFilters(root, place, checkout) };
}

function withoutFilters(root, place, checkout) {
  const { filters } = checkout;
  const mustNameNoOther = async () => {
    if (filters.steady && await places.configStamp(place) === checkout.config) return;
    const now = await filtersNow(read, root, place, { fresh: true });
    const all = (some) => JSON.stringify([[...some.named].sort(), planFilters([some]).args]);
    if (all(now) !== all(filters)) throw new Error('The config of this repository names other filters than a moment ago. Look at the list again first');
  };
  const names = checkout.leftOff.find(repo => !path.relative(root, repo.folder))?.names || [];
  return { mustNameNoOther, off: checkout.off, leftOff: checkout.leftOff.flatMap(repo => repo.names), ownFilters: files => (names.length ? filtersOf(read, root, files, names) : Promise.resolve([])) };
}

/** What git lists as changed now, for a look after which nothing is written. */
const changesIn = async (dir) => (await withCheckout(dir, null, {}, ({ root, checkout }) => listChanges(root, checkout))).answer;

/** The same with { oid, branch, detached } of HEAD: { root, head, changes }. For a list of many folders (changed-folders.js): nothing of it is kept. */
async function folderChanges(dir) {
  const { root, answer } = await withCheckout(dir, null, {}, async (opened) => {
    const list = await readList(opened.root, opened.checkout);
    if (list.truncated) throw new Error('Too many files are changed to list them here. “git status” in a terminal lists them.');
    return { head: list.head, changes: changesOf(list) };
  });
  return { root, ...answer };
}

/** { off, leftOff, ownFilters, mustNameNoOther } of changedFiles(), for who does not need the list: that one reads all files. fresh: as for filtersNow. */
async function filtersLeftOff(dir, options) {
  const { root, place, checkout } = await openCheckout(dir, null, options);
  return withoutFilters(root, place, checkout);
}

/**
 * How it is after a change of our own, in one look that the page needs no second one after: snapshot().
 * For the same modules.
 */
async function stateAfter(dir) {
  const state = await snapshot(dir);
  if (!state.git) throw new Error('There is no repository in this folder any more');
  return state;
}

/** The top of the repository: git names files from there, also when asked in a subfolder. */
const topOf = async (dir) => topIn(await placeOf(dir));
function topIn({ inside, root }) {
  if (!inside) throw new Error('This folder holds no files of a Git repository');
  return root;
}

/**
 * Where the files of a folder's repository are, and checkoutArgs for it. own: what placeOf(dir) said, if somebody has it.
 *
 * A folder can also be a git folder itself, and name the folder above it as its
 * files. A command run there has another config than one run at the top, so what
 * is read for the top does not hold for it: such a folder is not looked at.
 */
async function openCheckout(dir, own = null, options) {
  const here = own || await placeOf(dir);
  const root = topIn(here);
  let place = here;
  if (path.relative(root, dir)) {
    place = await placeOf(root);
    const [own, top] = await Promise.all([here, place].map(({ gitDir }) => fsp.realpath(gitDir)));
    if (own !== top) throw new Error('This folder is the git folder of another repository than the one its files are in, so they are not read');
  }
  const [state, config] = await Promise.all([places.stateStamp(place), places.configStamp(place)]); // before anything is read
  return { root, place, checkout: { ...await checkoutArgs(root, place, options), state, config } };
}

/** For a folder that is asked about for the first time: what is needed next is asked while git says where its repository is. */
async function askAhead(dir) {
  const place = await places.worktreePlace(dir);
  if (!place) return; // a subfolder, or no repository
  // Whoever asks for them then finds them there, or on their way.
  for (const asked of [filtersNow(read, dir, place), linksOf(dir, { root: dir, ...place })]) asked.catch(() => {});
}

/**
 * openCheckout(), and act({ root, place, checkout }) with it: { …, answer }. What openCheckout() asks is nearly
 * always as it was the last time, and git takes its time for each question. So act() runs with that
 * meanwhile, and once more when it is something else now. It must do nothing but look.
 * That first look never goes into a submodule: one that is new has filters of its own config, which nobody has read yet.
 * Without submodules it is the same look.
 */
async function withCheckout(dir, own, options, act) {
  const here = own || await placeOf(dir);
  const opening = openCheckout(dir, here, options);
  opening.catch(() => {}); // it is awaited below
  const before = here.inside && !path.relative(here.root, dir) && !linksIn.get(here.root)?.links.length ? await checkoutBefore(here).catch(() => null) : null;
  if (!before) { const opened = await opening; return { ...opened, answer: await act(opened) }; }
  const early = act(before);
  early.catch(() => {});
  const opened = await opening;
  const isSame = opened.checkout.steady && opened.checkout.config === before.checkout.config && JSON.stringify(opened.checkout.off) === JSON.stringify(before.checkout.off);
  return { ...opened, answer: await (isSame ? early : act(opened)) };
}

/** What openCheckout() would say if nothing has changed since the filters were read, without a git. Or null. */
async function checkoutBefore(place) {
  const { root } = place;
  const filters = await filtersBefore(root, place);
  if (!filters) return null;
  const { args, off } = planFilters([filters]);
  const [state, config] = await Promise.all([places.stateStamp(place), places.configStamp(place)]);
  const names = [...filters.keys()].filter(name => off.has(name));
  return { root, place, checkout: { off: args, submodules: ['--ignore-submodules=dirty'], leftOff: names.length ? [{ folder: root, names }] : [], filters, steady: true, state, config } };
}

// Which files are changed is not asked again a moment later, for the diff of one of them.
// Only while the files it came from are as they were then, and not for long: the config of
// the system, and rules for files to ignore, are not among those. The same goes for the
// filters that are off (git-filters.js). Whoever writes something asks anew (changedFiles).
const SEEN_KEPT_MS = 10_000;
const looks = new Map(); // folder → { at, root, place, checkout, changes }

/**
 * { root, checkout, change, isOld } from the last list of this folder, or null when it may not be so any more.
 * isOld: nothing speaks against it, but it is no answer without a look beside it.
 */
async function seenBefore(dir, filePath) {
  const seen = looks.get(dir);
  if (!seen || (await placeOf(dir)).root !== seen.root) return null;
  const { root, place, checkout, changes } = seen;
  const relative = safeRelative(root, filePath);
  const change = changes.find(item => item.path === relative);
  if (!change?.stamp) return null; // a folder, or one of too many
  const [state, stamp] = await Promise.all([places.stateStamp(place), stampOf(path.join(root, relative))]);
  return state === checkout.state && stamp === change.stamp ? { root, checkout, change, isOld: performance.now() - seen.at >= SEEN_KEPT_MS } : null;
}

/** Return a read-only unified diff for one currently changed file. */
async function fileDiff(dir, filePath) {
  const seen = await seenBefore(dir, filePath);
  if (seen && !seen.isOld) return diffOf(seen);
  // Git takes its time for the list: the diff of what was in the last one is read meanwhile, and counts when it is still so.
  const early = seen && diffOf(seen);
  early?.catch(() => {});
  const { root, checkout, answer } = await withCheckout(dir, null, {}, (opened) => listChanges(opened.root, opened.checkout));
  const relative = safeRelative(root, filePath);
  const change = answer.find(item => item.path === relative || item.path === filePath);
  if (!change) throw new Error('This file has no changes any more. Read the changes again.');
  const isSame = seen && checkout.steady && checkout.config === seen.checkout.config && checkout.state === seen.checkout.state && JSON.stringify(checkout.off) === JSON.stringify(seen.checkout.off)
    && ['code', 'oldPath', 'inIndex'].every(key => change[key] === seen.change[key]);
  return isSame ? early : diffOf({ root, checkout, change });
}

async function diffOf({ root, checkout, change }) {
  const relative = safeRelative(root, change.path);
  const bounded = { maxBytes: 1024 * 1024 };
  // A submodule with changes inside is in the list, so its diff says so.
  const args = [...checkout.off, ...DIFF_ARGS, '--ignore-submodules=none', ...checkout.submodules, '--unified=3'];
  let out;
  if (change.status === 'untracked') {
    out = await read([...args, '--no-index', '--', NOWHERE, path.join(root, relative)], root, { ...bounded, allowExitCodes: [1] });
  } else {
    const names = [relative];
    // Without the old name git sees a new file. That the two belong together
    // is git's own word, for the index; later edits can leave them less alike
    // than the usual 50%. A copy's source is still there: it is not named.
    if (change.oldPath && change.code.includes('R')) {
      names.unshift(change.oldPath);
      args.push('-M1%');
    }
    try {
      out = await read([...args, 'HEAD', '--', ...names], root, bounded);
    } catch (err) {
      if (err.timedOut) throw err;
      if (MISSING.test(err.message)) throw new Error('The text of this file is not on this computer (a partial clone), and Switchboard does not fetch it. "git diff" in a terminal does.');
      // No commit yet, so no HEAD. When these fail too, it was something else.
      const [staged, unstaged] = await Promise.all([['--cached'], []].map(side => read([...args, ...side, '--', ...names], root, bounded))).catch(() => { throw err; });
      out = { stdout: [staged.stdout, unstaged.stdout].filter(Boolean).join('\n'), truncated: staged.truncated || unstaged.truncated };
    }
  }

  let diff = out.stdout;
  const truncated = out.truncated || diff.length > MAX_DIFF_LENGTH;
  if (truncated) diff = diff.slice(0, MAX_DIFF_LENGTH) + '\n\n… diff truncated by Switchboard …\n';
  return { path: relative, diff, truncated };
}

/** A changed picture in the last commit and on disk: git-pictures.js. oldPath: where a renamed one was. */
async function filePictures(dir, filePath, oldPath = null) {
  const root = await topOf(dir);
  const name = safeRelative(root, filePath);
  const head = await headCommit(root);
  return picturesOf(read, root, { from: head, to: null, name, oldName: oldPath ? safeRelative(root, oldPath) : name });
}

/** The hash of the last commit, or null before the first one. */
async function headCommit(root) {
  return (await readOr(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], root)).trim() || null;
}

/** The address of the remote "origin" as git would use it (url.insteadOf applies). It can hold a password. */
async function originUrl(dir) {
  return (await readOr(['remote', 'get-url', 'origin'], dir)).trim();
}

/** { root, roots }: the top of the checkout a folder is in, and those of every worktree of its repository. */
async function worktrees(dir) {
  const [root, { stdout }] = await Promise.all([topOf(dir), read(['worktree', 'list', '--porcelain'], dir)]);
  const roots = stdout.split(/\r?\n/).filter(line => line.startsWith('worktree ')).map(line => path.resolve(line.slice(9)));
  return { root, roots: [...new Set([root, ...roots])] };
}

const NAMED_MAX = 8000;       // characters of names on a command line: Windows allows 32,000 in all
const COMMITS_LOOKED_AT = 1000;

/**
 * path → when the last commit with it was written, in ms, for commits after sinceMs. The time it was
 * written first: an amended or rebased commit keeps it.
 */
async function lastCommits(root, names, sinceMs) {
  const named = names.reduce((sum, name) => sum + name.length + 1, 0) <= NAMED_MAX ? names : [];
  const { stdout } = await read(['log', '-z', '--name-only', '--no-renames', '--format=%x01%at%x02', `-${COMMITS_LOOKED_AT}`,
    `--since=${new Date(sinceMs).toISOString()}`, 'HEAD', '--', ...named], root);
  const wanted = new Set(names);
  const times = new Map();
  for (const commit of stdout.split('\x01').slice(1)) {
    const [at, files = ''] = commit.split('\x02');
    for (const file of files.split('\0').map(name => name.replace(/^\n/, ''))) {
      if (wanted.has(file)) times.set(file, Math.max(times.get(file) || 0, Number(at) * 1000));
    }
  }
  return times;
}

/** The .gitignore line that matches this one path, from the top of the repository. */
function ignoreLine(name) {
  if (/[\r\n]/.test(name)) throw new Error('A file name with a line break cannot be written in .gitignore');
  // The first "/" ties it to the top, and keeps "#" and "!" from being the
  // first character. git drops blanks at the end unless each is escaped.
  return '/' + name.replace(/[\\*?[]/g, '\\$&').replace(/[ \t]+$/, blanks => blanks.replace(/./g, '\\$&'));
}

// One at a time: two clicks at once would both find the line missing.
let ignoring = Promise.resolve();

/** Append one untracked file to the .gitignore at the top of the repository. own: as in git-stage.js. */
function addToGitignore(dir, filePath, { own = async () => {} } = {}) {
  const result = ignoring.then(() => appendIgnoreLine(dir, filePath, own));
  ignoring = result.catch(() => {});
  return result;
}

/**
 * Why git still lists a file that a line in .gitignore names: a rule after it,
 * or one in a .gitignore further down, takes that back. '' when git has no answer.
 */
async function rulingLine(root, name) {
  // Not through read(): this command does not take --literal-pathspecs. "./"
  // keeps a name that starts with ":" from being more than a name.
  const before = GLOBAL_ARGS.filter(arg => arg !== '--literal-pathspecs');
  const { stdout } = await runBounded([...before, 'check-ignore', '-v', '-z', '--stdin'], root, { env: GIT_ENV, input: `./${name}\0`, allowExitCodes: [1] });
  const [source, line, rule] = stdout.split('\0');
  return rule ? ` because of the rule "${rule}" in ${source}, line ${line}` : '';
}

async function appendIgnoreLine(dir, filePath, own) {
  const { root, checkout } = await openCheckout(dir);
  await own(root);
  const name = safeRelative(root, filePath);
  const line = ignoreLine(name);
  const file = path.join(root, '.gitignore');
  const stat = await fsp.lstat(file).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
  // A link could lead out of the repository, and git does not read one here.
  if (stat && !stat.isFile()) throw new Error('.gitignore is not a regular file');
  // Deleted, or left out by a sparse checkout: a new file with one line would
  // take the place of all its rules in the next commit.
  if (!stat && await readAll(['ls-files', '--', '.gitignore'], root)) throw new Error('.gitignore belongs to this repository but is not on disk. Bring it back first, then add the file.');
  const bytes = stat ? await fsp.readFile(file) : Buffer.alloc(0);
  // UTF-16 without its mark is valid UTF-8, with a zero in every other place.
  if (!isUtf8(bytes) || bytes.includes(0)) throw new Error('.gitignore is not UTF-8 text, so nothing was added to it');
  const text = bytes.toString('utf8').replace(/^\ufeff/, '');
  const present = text.split(/\r?\n/).includes(line);
  // The name as git lists it: a repository inside this one ends in "/".
  const isListed = async () => (await listChanges(root, checkout, name))
    .some(change => change.status === 'untracked' && change.path === filePath);
  const listed = await isListed();
  if (present && !listed) return { added: false };
  if (!listed) throw new Error('This is not an untracked file');
  const why = () => rulingLine(root, name).catch(() => '');
  if (present) throw new Error(`.gitignore already has the line ${line}, but the file is still listed${await why()}`);

  const eol = text[text.lastIndexOf('\n') - 1] === '\r' ? '\r\n' : '\n';
  const complete = !text || text.endsWith('\n');
  await own(root);
  await fsp.appendFile(file, complete ? line + eol : eol + line);
  // Where git cannot say it now, the line is still there.
  if (await isListed().catch(() => false)) throw new Error(`The line ${line} is in .gitignore now, but the file is still listed${await why()}`);
  return { added: true };
}

module.exports = {
  run, runBounded, notAbove, version, isGitRepo, repoRoot, branchExists,
  worktreeAdd, worktreeRemove, isDirtyWorktreeError, gitCommonDir, currentBranch, folderBranch, status,
  parsePorcelain, countUntrackedInsertions, gitOperation, snapshot, changedFiles, filtersLeftOff, NO_REPOSITORY, stateAfter, fileDiff, addToGitignore, worktrees, lastCommits, originUrl, filePictures,
  safeRelative, GLOBAL_ARGS, GIT_ENV, DIFF_ARGS, MISSING, openCheckout, changesIn, folderChanges, listChanges, read, placeOf,
};
