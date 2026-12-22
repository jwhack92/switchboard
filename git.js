// git.js — the few git commands Switchboard runs itself, for project worktrees.
//
// Every call goes through execFile with an argv array and no shell, so a path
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
// execFile error:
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
//  1. TIMEOUTS. Every child carries `timeout` + `killSignal: 'SIGKILL'`:
//     DEFAULT_TIMEOUT_MS for the read-only commands, WORKTREE_TIMEOUT_MS for
//     `worktree add`/`worktree remove`, whose checkout of a large repo is
//     legitimately slow. A killed child rejects with "git <verb> timed out
//     after <n>ms" and `err.timedOut === true` instead of upstream's empty
//     fallback message, and a maxBuffer overflow says that instead. Nothing
//     here fetches, so a network repo only makes a local command slow — but a
//     credential helper or askpass that decides to ask would park a child
//     forever, which is what GIT_TERMINAL_PROMPT=0 and the timeout together
//     rule out.
//
//  2. STDIN CLOSED, NO CONSOLE WINDOW. execFile leaves the child an open stdin
//     pipe nobody ever writes to, so a git that reads stdin waits for input
//     that never comes — measured: `git hash-object --stdin` sat there until
//     the timeout killed it. execFile forwards no `stdio` option to spawn (it
//     hands spawn only cwd/env/uid/gid/shell/signal/windowsHide/…), so the
//     pipe is closed on the child object instead, and git gets EOF at once.
//     `windowsHide: true` — which execFile does forward — keeps a console
//     window from flashing on Windows on every status poll. Both match this
//     fork's other child processes (speech-ipc.js:163, claude-auth.js:33).
//     Which file is started for "git" is said in git-program.js.
//
//  3. LOOKING CHANGES NOTHING AND STARTS NOTHING. Every call that only looks
//     goes through read(): no program, hook or filter that a repository's
//     config names, no fetch, no signature check, and no lock, so a session's
//     own git never has to wait for one. Without its filter a file is compared
//     as it is on disk: a Git LFS file whose time is new counts as changed
//     until git itself has looked at it again. That can also be so right after
//     a checkout; worktreeAdd sees to it for its own. worktreeAdd and
//     worktreeRemove are the user's own order and go through run(), where all
//     of that is on.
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
// runBounded, read, currentBranch and addToGitignore are this fork's own.
// Nothing else is changed: same signatures, same return shapes.

const { execFile } = require('child_process');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { findGit } = require('./git-program');

const MAX_BUFFER = 4 * 1024 * 1024;
const MAX_DIFF_LENGTH = 256 * 1024;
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

/** The execFile options every git child shares. */
function childOptions(cwd, timeout, vars, { maxBuffer = MAX_BUFFER, env = {} } = {}) {
  return {
    cwd,
    maxBuffer,
    timeout,
    killSignal: 'SIGKILL',
    // Never hang on a credential prompt; a worktree add has no reason to ask.
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...vars, ...env },
    // No console window flashing on Windows for every status poll.
    windowsHide: true,
  };
}

// Looked for once (git-program.js says where), and again after a failed start:
// git may have moved.
let program = null;

/**
 * execFile, with the child's stdin closed. execFile passes no stdio option
 * through to spawn, so the child always gets a stdin pipe this side never
 * writes to; a git that reads stdin would wait on it until the timeout kills
 * it. Ending it hands git EOF instead. See FORK NOTE 2.
 */
function spawnGit(args, cwd, timeout, done, options) {
  program ||= findGit();
  if (!program) {
    process.nextTick(done, Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }), '', '');
    return;
  }
  const child = execFile(program.file, args, childOptions(cwd, timeout, program.vars, options), (err, ...output) => {
    if (err && err.code === 'ENOENT') program = null;
    done(err, ...output);
  });
  if (child.stdin) {
    child.stdin.on('error', () => {}); // a child that exits first is not an error here
    child.stdin.end();
  }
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

function run(args, cwd, { timeout = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    spawnGit(args, cwd, timeout, (err, stdout, stderr) => {
      if (err) {
        reject(childError(args, err, stdout, stderr, timeout));
        return;
      }
      resolve(String(stdout).trim());
    });
  });
}

/**
 * Run git and keep at most maxBytes of its output: { stdout, truncated }. Where
 * run() treats too much output as a failure, this stops git there and hands
 * over what came so far. For git-graph-service.js and read().
 */
function runBounded(args, cwd, { timeout = DEFAULT_TIMEOUT_MS, maxBytes = MAX_BUFFER, env, allowExitCodes = [] } = {}) {
  return new Promise((resolve, reject) => {
    spawnGit(args, cwd, timeout, (err, stdout, stderr) => {
      const truncated = !!err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      // A killed child is never an allowed exit code: its output is a fragment.
      const allowed = !!err && !err.killed && err.signal == null && allowExitCodes.includes(err.code);
      if (err && !truncated && !allowed) {
        reject(childError(args, err, stdout, stderr, timeout));
        return;
      }
      resolve({ stdout: String(stdout), truncated });
    }, { maxBuffer: maxBytes, env });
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

const insideWorkTree = async (dir) => (await ask(['rev-parse', '--is-inside-work-tree'], dir)) === 'true';

async function isGitRepo(dir) {
  try { return await insideWorkTree(dir); } catch { return false; }
}

/** Top-level directory of the checkout that contains dir. Rejects outside a repo. */
async function repoRoot(dir) {
  return ask(['rev-parse', '--show-toplevel'], dir);
}

async function branchExists(repo, name) {
  try {
    await ask(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], repo);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check the branch out at targetPath, creating the branch from HEAD if needed.
 * The user's own order, and so is worktreeRemove: hooks and filters run, and a
 * partial clone fetches the files it needs.
 */
async function worktreeAdd(repo, targetPath, branch) {
  // A first checkout of a large repo is slow on purpose: it gets the long budget.
  const slow = { timeout: WORKTREE_TIMEOUT_MS };
  if (await branchExists(repo, branch)) {
    await run(['worktree', 'add', targetPath, branch], repo, slow);
  } else {
    await run(['worktree', 'add', '-b', branch, targetPath], repo, slow);
  }
  // A file written in the same second as the index is compared by its text
  // from then on, and read() does that without the filter: a Git LFS file
  // would be listed as changed. A plain status in a later second settles it.
  await new Promise(resolve => setTimeout(resolve, 1020 - Date.now() % 1000));
  await run(['status', '--porcelain', '--untracked-files=no'], targetPath, slow).catch(() => {}); // the worktree is there either way
}

/** Remove a worktree. Refuses a dirty one unless force; the branch always stays. */
async function worktreeRemove(repo, targetPath, { force = false } = {}) {
  const args = ['worktree', 'remove'];
  if (force) args.push('--force');
  args.push(targetPath);
  await run(args, repo, { timeout: WORKTREE_TIMEOUT_MS });
  try { await run(['worktree', 'prune'], repo); } catch {}
}

/** True when git refused to remove a worktree because it has local changes. */
function isDirtyWorktreeError(err) {
  return /modified or untracked|use --force|uncommitted|contains modified/i.test(String(err?.message || ''));
}

/** The repository's shared .git directory, absolute, from any of its worktrees. */
async function gitCommonDir(dir) {
  const out = await ask(['rev-parse', '--git-common-dir'], dir);
  return path.resolve(dir, out);
}

/** The branch, 'HEAD' when detached. Reads neither the index nor the files. */
async function currentBranch(dir) {
  return ask(['rev-parse', '--abbrev-ref', 'HEAD'], dir);
}

/** Branch, whether anything is modified or untracked, and ahead/behind upstream. */
async function status(dir) {
  const branch = await currentBranch(dir);
  const porcelain = whole('status', await readStatus(dir, await checkoutArgs(await topOf(dir)), '--porcelain'));
  let ahead = null;
  let behind = null;
  try {
    const counts = await ask(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], dir);
    const [b, a] = counts.split(/\s+/).map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) { ahead = a; behind = b; }
  } catch {}
  return { branch, dirty: porcelain.trim().length > 0, ahead, behind };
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
 * Lines in the untracked files, which no `git diff` counts. Async and capped:
 * a repo with thousands of untracked files gives up a complete count rather
 * than the caller's thread. See FORK NOTE 4.
 */
async function countUntrackedInsertions(dir, changes) {
  let insertions = 0;
  let scanned = 0;
  const deadline = Date.now() + UNTRACKED_STAT_BUDGET_MS;
  for (const change of changes) {
    if (change.status !== 'untracked') continue;
    if (scanned >= MAX_UNTRACKED_STAT_FILES || Date.now() > deadline) break;
    scanned += 1;
    const absolute = path.resolve(dir, change.path);
    const relative = path.relative(dir, absolute);
    if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
    try {
      const stat = await fsp.stat(absolute);
      if (!stat.isFile() || stat.size > MAX_UNTRACKED_STAT_BYTES) continue;
      const content = await fsp.readFile(absolute);
      if (content.includes(0)) continue;
      if (content.length) insertions += content.toString('utf8').split('\n').length - (content.at(-1) === 10 ? 1 : 0);
    } catch {}
  }
  return insertions;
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
async function snapshot(dir, { commitLimit = 20 } = {}) {
  const inside = await insideWorkTree(dir).catch((err) => {
    if (err.code === 'ENOENT' || /not a git repository/i.test(err.message)) return false;
    throw err;
  });
  if (!inside) return { git: false };

  const checkout = await checkoutArgs(await topOf(dir));
  const [branchName, head, porcelain, counts, logOutput, statOutput, gitDirOutput] = await Promise.all([
    readOr(['rev-parse', '--abbrev-ref', 'HEAD'], dir),
    readOr(['rev-parse', '--short', 'HEAD'], dir),
    readStatus(dir, checkout, '--porcelain=v1', '-z', '--untracked-files=all').then(answer => whole('status', answer)),
    readOr(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], dir, ''),
    readOr(['log', `-${Math.max(1, Math.min(100, Number(commitLimit) || 20))}`, '--date=iso-strict', '--pretty=format:%H%x00%h%x00%an%x00%aI%x00%s%x1e'], dir, ''),
    readOr([...checkout.off, ...DIFF_ARGS, '--ignore-submodules=none', ...checkout.submodules, '--shortstat', 'HEAD', '--'], dir, null),
    readOr(['rev-parse', '--git-dir'], dir, ''),
  ]);

  const changes = parsePorcelain(porcelain);
  const [behindRaw, aheadRaw] = counts.trim().split(/\s+/);
  const ahead = counts ? Number(aheadRaw) : null;
  const behind = counts ? Number(behindRaw) : null;
  const stats = parseShortStat(statOutput);
  // Without a commit there is no HEAD to compare with, and that is no failure.
  if (statOutput === null && head) stats.uncounted = true;
  stats.insertions += await countUntrackedInsertions(dir, changes);
  const gitDir = gitDirOutput ? path.resolve(dir, gitDirOutput.trim()) : null;
  const detached = branchName.trim() === 'HEAD';

  return {
    git: true,
    branch: detached ? '' : branchName.trim(),
    detached,
    head: head.trim(),
    dirty: changes.length > 0,
    ahead: Number.isFinite(ahead) ? ahead : null,
    behind: Number.isFinite(behind) ? behind : null,
    operation: gitDir ? gitOperation(gitDir) : null,
    changes,
    stats,
    commits: parseCommits(logOutput),
  };
}

// --- How every call that only looks is made ---
// Shared with git-graph-service.js, whose header says why.

// Before the command: nothing in a repository's config may name a program to
// run or change the shape of what is parsed below.
const GLOBAL_ARGS = [
  '--no-pager', '--literal-pathspecs',
  '-c', 'core.fsmonitor=', '-c', 'diff.autoRefreshIndex=false', '-c', 'log.showSignature=false', '-c', 'core.quotepath=false', '-c', 'i18n.logOutputEncoding=UTF-8',
];
// 100 bytes a file: some 600,000 files.
const MAX_INDEX_BYTES = 64 * 1024 * 1024;
const SUBMODULES_AT_ONCE = 4;
// LC_ALL: git-graph-service.js and MISSING recognize messages by their text.
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', LC_ALL: 'C' };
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

/** The names of the filters a repository's config has. */
async function filterNames(read, root) {
  // Exit code 1: there is none.
  const { stdout, truncated } = await read(['config', '-z', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|process)$'], root,
    { timeout: 5_000, maxBytes: 8192, allowExitCodes: [1] });
  const names = new Set(stdout.split('\0').filter(Boolean).map(key => key.replace(/\.[^.]*$/, '')));
  // "-c" ends a name at the first "=".
  if (truncated || [...names].some(name => name.includes('='))) throw new Error('the filters of this repository cannot be switched off, so the files on disk are not read');
  return names;
}

const switchOff = (names) => [...names].flatMap(name => ['-c', `${name}.clean=`, '-c', `${name}.process=`, '-c', `${name}.required=false`]);

/**
 * What goes before a command that reads the files on disk: no filter runs.
 * git has no one switch for this, so each filter the config has is emptied.
 * That does not cover a submodule, which has a config of its own: use it with
 * --ignore-submodules=dirty, as DIFF_ARGS has it, or use checkoutArgs.
 */
async function noFilters(read, root) {
  return switchOff(await filterNames(read, root));
}

/** The folders of the submodules that are checked out. */
async function submodulesOf(root) {
  const { stdout, truncated } = await read(['ls-files', '--stage', '-z'], root, { maxBytes: MAX_INDEX_BYTES });
  if (truncated) throw new Error('Too many files to look for submodules');
  const links = stdout.split('\0').filter(entry => entry.startsWith('160000 '))
    .map(entry => path.join(root, entry.slice(entry.indexOf('\t') + 1)));
  const there = await Promise.all(links.map(folder => fsp.lstat(path.join(folder, '.git')).then(() => true, () => false)));
  return links.filter((_, i) => there[i]);
}

/**
 * For a command that also looks into submodules: `off` goes before it and
 * `submodules` after it. git hands `off` on to the git it starts in a
 * submodule, so it has to name the filters of all of them. When they cannot be
 * told, git does not look for open changes in submodules.
 */
async function checkoutArgs(root) {
  const own = filterNames(read, root);
  own.catch(() => {}); // it is awaited below
  const names = new Set();
  let submodules = [];
  try {
    const seen = new Set();
    let folders = await submodulesOf(root);
    while (folders.length) {
      const next = [];
      for (let i = 0; i < folders.length; i += SUBMODULES_AT_ONCE) {
        await Promise.all(folders.slice(i, i + SUBMODULES_AT_ONCE).map(async (folder) => {
          // A link can lead back to a folder above it.
          const real = await fsp.realpath(folder);
          if (seen.has(real)) return;
          seen.add(real);
          const [found, below] = await Promise.all([filterNames(read, folder), submodulesOf(folder)]);
          found.forEach(name => names.add(name));
          next.push(...below);
        }));
      }
      folders = next;
    }
  } catch {
    submodules = ['--ignore-submodules=dirty'];
  }
  for (const name of await own) names.add(name);
  return { off: switchOff(names), submodules };
}

/** One hardened command, bounded in time and output. */
function read(args, root, options) {
  return runBounded([...GLOBAL_ARGS, ...args], root, { env: GIT_ENV, ...options });
}

/**
 * `git status`. To see a rename it compares texts, and in a partial clone some
 * of them are missing: then once more without renames.
 */
async function readStatus(dir, { off, submodules }, ...options) {
  const status = (...more) => read([...off, 'status', ...more, ...submodules, ...options], dir);
  try {
    return await status();
  } catch (err) {
    if (err.code !== 128) throw err; // 128 is git's own "fatal"
    return status('--no-renames').catch(() => { throw err; });
  }
}

/** What git lists as changed, or only the entries under one path. */
async function listChanges(root, checkout, ...names) {
  const { stdout, truncated } = await readStatus(root, checkout, '--porcelain=v1', '-z', '--untracked-files=all', '--', ...names);
  // The last name can be cut short, and would then be another file's.
  if (truncated) throw new Error('Git lists too many changed files');
  return parsePorcelain(stdout);
}

/** The top of the repository: git names files from there, also when asked in a subfolder. */
async function topOf(dir) {
  const { stdout } = await read(['rev-parse', '--show-toplevel'], dir);
  return path.resolve(stdout.replace(/\r?\n$/, ''));
}

/** Return a read-only unified diff for one currently changed file. */
async function fileDiff(dir, filePath) {
  const root = await topOf(dir);
  const relative = safeRelative(root, filePath);
  const checkout = await checkoutArgs(root);
  const change = (await listChanges(root, checkout)).find(item => item.path === relative || item.path === filePath);
  if (!change) throw new Error('File is not currently changed');

  const bounded = { maxBytes: 1024 * 1024 };
  // A submodule with changes inside is in the list, so its diff says so.
  const args = [...checkout.off, ...DIFF_ARGS, '--ignore-submodules=none', ...checkout.submodules, '--unified=3'];
  let out;
  if (change.status === 'untracked') {
    const nullPath = process.platform === 'win32' ? 'NUL' : '/dev/null';
    out = await read([...args, '--no-index', '--', nullPath, path.join(root, relative)], root, { ...bounded, allowExitCodes: [1] });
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

/** The .gitignore line that matches this one path, from the top of the repository. */
function ignoreLine(name) {
  if (/[\r\n]/.test(name)) throw new Error('A file name with a line break cannot be written in .gitignore');
  // The first "/" ties it to the top, and keeps "#" and "!" from being the
  // first character. git drops blanks at the end unless each is escaped.
  return '/' + name.replace(/[\\*?[]/g, '\\$&').replace(/[ \t]+$/, blanks => blanks.replace(/./g, '\\$&'));
}

// One at a time: two clicks at once would both find the line missing.
let ignoring = Promise.resolve();

/** Append one untracked file to the .gitignore at the top of the repository. */
function addToGitignore(dir, filePath) {
  const result = ignoring.then(() => appendIgnoreLine(dir, filePath));
  ignoring = result.catch(() => {});
  return result;
}

async function appendIgnoreLine(dir, filePath) {
  const root = await topOf(dir);
  const name = safeRelative(root, filePath);
  const line = ignoreLine(name);
  const file = path.join(root, '.gitignore');
  const stat = await fsp.lstat(file).catch((err) => { if (err.code === 'ENOENT') return null; throw err; });
  // A link could lead out of the repository, and git does not read one here.
  if (stat && !stat.isFile()) throw new Error('.gitignore is not a regular file');
  // latin1 only to look: the file is appended to, so its own bytes stay.
  const text = stat ? await fsp.readFile(file, 'latin1') : '';
  const present = text.split(/\r?\n/).includes(Buffer.from(line).toString('latin1'));
  // The name as git lists it: a repository inside this one ends in "/".
  const listed = (await listChanges(root, await checkoutArgs(root), name))
    .some(change => change.status === 'untracked' && change.path === filePath);
  if (present && !listed) return { added: false };
  if (!listed) throw new Error('This is not an untracked file');
  if (present) throw new Error(`.gitignore already has the line ${line}, but another rule keeps the file in the list`);

  const eol = text[text.lastIndexOf('\n') - 1] === '\r' ? '\r\n' : '\n';
  const complete = !text || text.endsWith('\n');
  await fsp.appendFile(file, complete ? line + eol : eol + line);
  return { added: true };
}

module.exports = {
  run, runBounded, version, isGitRepo, repoRoot, branchExists,
  worktreeAdd, worktreeRemove, isDirtyWorktreeError, gitCommonDir, currentBranch, status,
  parsePorcelain, snapshot, fileDiff, addToGitignore,
  safeRelative, noFilters, GLOBAL_ARGS, GIT_ENV, DIFF_ARGS, MISSING,
};
