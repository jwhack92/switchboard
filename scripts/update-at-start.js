'use strict';
// update-at-start.js: "npm start" in a source folder looks for a released version first and installs it.
//
// It runs before Electron, with Node alone, and the app starts after it whatever comes of it: it always
// ends with 0. What is in the way of an update leaves everything as it is.
//
//   main                follows origin/main
//   any other branch    follows origin/integ/features
//   no branch at all    stays where it is: that is how one keeps an older version
//
// Only a step forward is made (git merge --ff-only), to exactly the commit that was looked at. No file that
// somebody changed is touched, none that Git ignores or does not know, and nothing while the app runs from here.
//
// npm has read package.json before this runs: after an update the rest of the OLD "start" line goes on, with
// the new files. So that line has to keep working with every later version, and the new one with this script.
//
// What it says in the app is a note in the data folder, which app-build.js reads: update-note.json,
//   { kind, from, to, detail, atMs }
//   updated    detail: ''
//   packages   the version needs other packages. detail: what to merge, "origin/..."
//   changed    detail: what is in the way here, as the end of a sentence
//   failed     detail: Git's own words. All files are as they were
//   half       the same, but they could not be put back
// The setting is update-at-start.json there, { "on": false }, written by the app.

// Before anything is loaded: a file of this version that cannot be read must not keep the app from starting.
if (require.main === module) for (const kind of ['uncaughtException', 'unhandledRejection']) process.on(kind, () => process.exit(0));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { isDeepStrictEqual } = require('util');
// All of it now: after the merge the files on disk are those of another version.
const { findGit } = require('../git-program');
const { runGit } = require('../git-child');
const { writeWhole } = require('../write-whole');

const FETCH_MS = 8_000;         // all that a start waits for the network, with the end of a git that hangs
const LOCAL_MS = 25_000;        // and for all the looks at the folder together
const MERGE_MS = 120_000;       // that one is not cut short for being slow
const OTHER_START_MS = 20_000;  // another start of the same folder is at it
const LOCK_KEPT_MS = 10 * 60_000;
const MAX_OUTPUT = 32 * 1024 * 1024;
const MAX_DETAIL = 2_000;
const ARGS_LENGTH = 20_000;     // Windows takes 32,767 characters
const NAMES = 3;

// No git may ask anything: nobody may be there. And none leaves something running, or starts a program of the user's.
const QUIET = ['core.askPass=', 'credential.interactive=false', 'gc.auto=0', 'maintenance.auto=false', 'core.fsmonitor=false',
  'core.hooksPath=.git/no-hooks', 'merge.autostash=false'].flatMap((one) => ['-c', one]);
const NOT_OURS = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_ASK_YESNO'];
const QUIET_ENV = {
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
  GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C',
  ...Object.fromEntries(NOT_OURS.map((name) => [name, undefined])), // of a hook or a git alias that "npm start" was typed in
};

const PACKAGE_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides', 'allowScripts'];
const UNDER_WAY = { MERGE_HEAD: 'a merge', 'rebase-merge': 'a rebase', 'rebase-apply': 'a rebase', CHERRY_PICK_HEAD: 'a cherry-pick', REVERT_HEAD: 'a revert' };

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const short = (commit) => commit.slice(0, 7);
const lstat = (file) => { try { return fs.lstatSync(file); } catch { return null; } };

// ---- where things are, and whether the app runs ----

const dataFolder = ({ env, home }) => (env.SWITCHBOARD_DATA_DIR ? path.resolve(env.SWITCHBOARD_DATA_DIR) : path.join(home, '.switchboard'));

/**
 * What Electron calls userData: main.js names it for a data folder of its own, else it is the name of the app in the
 * folder of the system for such things. Null when that cannot be known.
 */
function userDataFolder({ root, env, platform, home }) {
  if (env.SWITCHBOARD_DATA_DIR) return path.resolve(env.SWITCHBOARD_DATA_DIR, 'electron');
  const { productName, name } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const base = platform === 'win32' ? env.APPDATA
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || path.join(home, '.config');
  return base && (productName || name) ? path.join(base, productName || name) : null;
}

/**
 * Whether a Switchboard runs on this userData, by what Chromium keeps there (process_singleton_win.cc, process_singleton_posix.cc).
 * Windows: "lockfile" is open as long as it runs, for nobody else to write, and Windows deletes it when the program ends in any
 * way. One that can be opened was left by a power cut. Elsewhere: "SingletonLock", a link to "<computer>-<pid>".
 * What cannot be told counts as running.
 */
function isRunning(dir, platform) {
  if (!dir) return true;
  try {
    if (platform === 'win32') { fs.closeSync(fs.openSync(path.join(dir, 'lockfile'), 'r+')); return false; }
    const [, computer, pid] = /^(.*)-(\d+)$/.exec(fs.readlinkSync(path.join(dir, 'SingletonLock')));
    return computer !== os.hostname() || isAlive(Number(pid));
  } catch (err) { return err.code !== 'ENOENT'; }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; }
}

function isTurnedOff(dataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'update-at-start.json'), 'utf8').replace(/^\ufeff/, '')).on === false; } catch { return false; }
}

/** A lock whose start is gone, or one so old that its number can be that of another program by now. */
function isLeftOver(file) {
  try {
    const age = Date.now() - fs.statSync(file).mtimeMs;
    const pid = Number(fs.readFileSync(file, 'utf8'));
    return age > LOCK_KEPT_MS || (pid ? !isAlive(pid) : age > 2_000); // its number is written a moment after it is made
  } catch { return false; }
}

/**
 * Two starts at once: the second would take what the first one has half done for a failure, and put it back.
 * Answers a function that lets go, or null: another start has been at it, or it cannot be done here.
 */
async function takeTurn(gitDir, waitMs) {
  const file = path.join(gitDir, 'switchboard-update.lock');
  const letGo = () => { try { fs.rmSync(file, { force: true }); } catch { /* the next start sees that nobody holds it */ } };
  let hasWaited = false;
  for (const until = Date.now() + waitMs; Date.now() < until; await wait(100)) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      if (!hasWaited) return letGo;
      letGo();
      return null;
    } catch (err) { if (err.code !== 'EEXIST') return null; }
    if (isLeftOver(file)) letGo(); else hasWaited = true;
  }
  return null;
}

// ---- Git ----

/**
 * git(args, { timeout, input, encoding }) -> { ok, code, out, said, timedOut }, and never throws. Null without a git.
 * runGit ends a git that takes too long with all it has started, and does not wait for output that somebody else holds open.
 */
function gitIn({ root, env, platform }) {
  const found = findGit({ platform, env });
  if (!found) return null;
  return (args, { timeout, input, encoding }) => new Promise((resolve) => {
    runGit(found.file, [...QUIET, ...args], { cwd: root, vars: { ...found.vars, ...QUIET_ENV }, timeout, maxBuffer: MAX_OUTPUT, input, encoding },
      (err, out, said) => resolve({ ok: !err, code: err ? err.code : 0, out: out || '', said: String(said || '').trim(), timedOut: err?.killed === true }));
  });
}

/** What went wrong, in Git's own words. */
const wordsOf = ({ said, timedOut, code }) => [timedOut && 'Git took too long, and was stopped.', said || (!timedOut && `Git ended with ${code}.`)].filter(Boolean).join('\n').slice(0, MAX_DETAIL);
/** The line of them that says it. */
const lineOf = (words) => { const lines = words.split('\n'); return lines.find((line) => /^(?:fatal|error): /.test(line)) || lines[0]; };

/** Fetches that one branch. Answers whether it worked, at the latest when the time is over. */
async function fetchRelease(git, branch, ms) {
  const fetching = git(['fetch', '--quiet', '--no-tags', '--no-prune', '--no-recurse-submodules', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`],
    { timeout: ms * 0.7 }); // the rest is for ending it
  let timer;
  const over = new Promise((resolve) => { timer = setTimeout(resolve, ms, { ok: false, timedOut: true, said: '' }); });
  const result = await Promise.race([fetching, over]);
  clearTimeout(timer);
  return result;
}

/** The files that are changed here, of `git status --porcelain -z`. */
function changedNames(out) {
  const names = [];
  const records = out.split('\0');
  for (let i = 0; i < records.length; i++) {
    if (!records[i]) continue;
    names.push(records[i].slice(3));
    if (/^(?:[RC]|.[RC])/.test(records[i])) i++; // the name it had before
  }
  return names;
}

/** "a was changed here", "a, b, c and 2 more files were changed here" */
function sayChanged(names) {
  const shown = names.slice(0, NAMES);
  const more = names.length - shown.length;
  if (more) shown.push(`${more} more ${more === 1 ? 'file' : 'files'}`);
  const last = shown.pop();
  return `${shown.length ? `${shown.join(', ')} and ` : ''}${last} ${names.length === 1 ? 'was' : 'were'} changed here`;
}

/** What Git has not finished in this folder, or ''. */
function underWay(gitDir) {
  const found = Object.keys(UNDER_WAY).find((name) => lstat(path.join(gitDir, name)));
  if (found) return `${UNDER_WAY[found]} is not finished here`;
  return lstat(path.join(gitDir, 'index.lock')) ? 'another Git command is working here, or has left the file .git/index.lock' : '';
}

/** The texts of these files of commits, "commit:path", with one git. Null for one that is not there. */
async function readBlobs(git, names, timeout) {
  const result = await git(['cat-file', '--batch'], { timeout, input: `${names.join('\n')}\n`, encoding: 'base64' });
  if (!result.ok) return null;
  const bytes = Buffer.from(result.out, 'base64');
  const texts = [];
  for (let at = 0; texts.length < names.length;) {
    const end = bytes.indexOf(10, at);
    if (end < 0) return null;
    const size = / blob (\d+)$/.exec(bytes.toString('utf8', at, end))?.[1];
    texts.push(size === undefined ? null : bytes.toString('utf8', end + 1, end + 1 + Number(size)));
    at = end + 1 + (size === undefined ? 0 : Number(size) + 1);
  }
  return texts;
}

/** Whether the other version needs an "npm install". What cannot be read may need one. */
function packagesDiffer([wasPackage, isPackage, wasLock, isLock]) {
  const partsOf = (text) => { const all = JSON.parse(text); return PACKAGE_FIELDS.map((name) => all[name] || {}); };
  // Of the app itself the lock has only its version, and once more what package.json says.
  const lockOf = (text) => {
    if (text === null) return null;
    const { name: _name, version: _version, packages: { '': _app, ...packages } = {}, ...rest } = JSON.parse(text);
    return { ...rest, packages };
  };
  try {
    return !isDeepStrictEqual(partsOf(wasPackage), partsOf(isPackage)) || (wasLock !== isLock && !isDeepStrictEqual(lockOf(wasLock), lockOf(isLock)));
  } catch { return true; }
}

// ---- the step forward, and back when it breaks off ----

/** What tells whether a file was written since: null when it is not there. */
function stampOf(file) {
  const stat = lstat(file);
  return stat && `${stat.mode} ${stat.size} ${stat.mtimeMs} ${stat.ino}`;
}

/** The files in which the two commits differ, as they are now: [{ name, file, isNew, stamp }]. Null when Git does not say. */
async function filesBetween(git, root, from, to, timeout) {
  const result = await git(['diff-tree', '-r', '-z', '--no-renames', '--name-status', from, to], { timeout });
  if (!result.ok) return null;
  const parts = result.out.split('\0');
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const file = path.join(root, parts[i + 1]);
    files.push({ name: parts[i + 1], file, isNew: parts[i] === 'A', stamp: stampOf(file) });
  }
  return files;
}

/** The folders above these files that are not there yet, the deepest first. */
function missingFolders(root, files) {
  const missing = new Set();
  for (const { file } of files) {
    for (let dir = path.dirname(file); dir.length > root.length && !missing.has(dir) && !lstat(dir)?.isDirectory(); dir = path.dirname(dir)) missing.add(dir);
  }
  return [...missing].sort((a, b) => b.length - a.length);
}

/** Lists of names that fit into a command line each. */
function inParts(names) {
  const parts = [];
  let length = Infinity;
  for (const name of names) {
    if (length + name.length > ARGS_LENGTH) { parts.push([]); length = 0; }
    parts.at(-1).push(name);
    length += name.length + 3;
  }
  return parts;
}

/**
 * Git changes the files first, then its index, then the branch, and stops where it cannot go on. The tree was clean before.
 * So of the files in which the two versions differ, those that were written since then get the text of the old one, and
 * nothing else is touched: a file that Git refused to write over is as it was. Answers whether all is as before.
 */
async function putBack({ git, root, gitDir, from, files, newFolders, wasStopped }) {
  const quick = { timeout: 30_000 };
  // There was none before, and the git that made it was ended.
  if (wasStopped) try { fs.rmSync(path.join(gitDir, 'index.lock'), { force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* seen below */ }
  if (!(await git(['diff-index', '--cached', '--quiet', from], quick)).ok) {
    for (const part of inParts(files.map(({ name }) => name))) await git(['reset', '--quiet', from, '--', ...part], quick);
  }
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await wait(500); // a scanner has the new files for a moment
    const written = files.filter(({ file, stamp }) => stampOf(file) !== stamp);
    for (const { file } of written.filter(({ isNew, stamp }) => isNew && stamp === null)) {
      try { fs.rmSync(file, { force: true }); } catch { /* once more, or seen below */ }
    }
    for (const dir of newFolders) try { fs.rmdirSync(dir); } catch { /* it was not made, or somebody uses it */ }
    for (const part of inParts(written.filter(({ isNew }) => !isNew).map(({ name }) => name))) await git(['checkout', '--quiet', from, '--', ...part], quick);
    const [head, status] = [await git(['rev-parse', 'HEAD'], quick), await git(['status', '--porcelain', '--untracked-files=no'], quick)];
    const isLeft = files.some(({ file, isNew, stamp }) => isNew && stamp === null && lstat(file));
    if (head.out.trim() === from && status.ok && !status.out && !isLeft) return true;
  }
  return false;
}

// ---- the start ----

/**
 * Answers what it did, for the tests: { kind, ... } as in the note, or { kind } alone for what gets none.
 *   say       writes a line where "npm start" was typed
 *   ms        { fetch, local, merge, turn }: how long each may take
 */
async function updateAtStart({ root: folder = path.join(__dirname, '..'), env = process.env, platform = process.platform, home = os.homedir(), say = print, ms = {} } = {}) {
  const root = path.resolve(folder);
  const limits = { fetch: FETCH_MS, local: LOCAL_MS, merge: MERGE_MS, turn: OTHER_START_MS, ...ms };
  const gitDir = path.join(root, '.git');
  if (!lstat(gitDir)?.isDirectory()) return { kind: 'no-checkout' }; // a worktree is somebody's work, and has data of its own
  const dataDir = dataFolder({ env, home });
  if (isTurnedOff(dataDir)) return { kind: 'off' };
  const userData = userDataFolder({ root, env, platform, home });
  if (isRunning(userData, platform)) return { kind: 'running' };
  const git = gitIn({ root, env, platform });
  if (!git) return { kind: 'no-git' };
  const letGo = await takeTurn(gitDir, limits.turn);
  if (!letGo) return { kind: 'other-start' };
  try {
    return await install({ root, gitDir, dataDir, git, say, limits, isRunningNow: () => isRunning(userData, platform) });
  } finally { letGo(); }
}

async function install({ root, gitDir, dataDir, git, say, limits, isRunningNow }) {
  let left = limits.local;
  /** One look at the folder. All of them together have a limit, on a drive that hardly answers too. */
  const look = async (args) => {
    const began = Date.now();
    const result = await git(args, { timeout: Math.max(1, left) });
    left -= Date.now() - began;
    return result;
  };

  // ".git" says that it is this folder's own, and not one further up that Git found because this one is broken.
  const [itsDir, ref] = (await look(['rev-parse', '--git-dir', '--symbolic-full-name', 'HEAD'])).out.split('\n');
  if (itsDir !== '.git' || !ref?.startsWith('refs/heads/')) return { kind: 'no-branch' };
  const branch = ref === 'refs/heads/main' ? 'main' : 'integ/features';
  const release = `origin/${branch}`;

  const fetched = await fetchRelease(git, branch, limits.fetch);
  const [from, to] = (await look(['rev-parse', 'HEAD', `refs/remotes/${release}`])).out.split('\n');
  const isKnown = /^[0-9a-f]{40,64}$/.test(to || '');
  if (!fetched.ok && (isKnown || fetched.timedOut)) say(`No look for a new version: ${fetched.timedOut ? 'there was no answer in time.' : lineOf(wordsOf(fetched))}`);
  if (!isKnown) return { kind: 'no-release' };
  if (from === to) return { kind: 'newest' };
  const contains = async (one, other) => (await look(['merge-base', '--is-ancestor', other, one])).code;
  if (await contains(from, to) === 0) return { kind: 'newest' };

  const note = { from, to, detail: '' };
  const tell = (kind, detail, line) => {
    Object.assign(note, { kind, detail, atMs: Date.now() });
    say(line);
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      writeWhole(path.join(dataDir, 'update-note.json'), `${JSON.stringify(note)}\n`);
    } catch { /* it was said here */ }
    return note;
  };

  const isAhead = await contains(to, from);
  if (isAhead === 1) { // somebody works on this branch, and would be told at each start: here is enough
    say(`${short(to)} of ${release} was not installed: this branch has commits of its own.`);
    return { kind: 'apart' };
  }
  const status = await look(['status', '--porcelain', '-z', '--untracked-files=no']);
  const blobs = await readBlobs(git, [`${from}:package.json`, `${to}:package.json`, `${from}:package-lock.json`, `${to}:package-lock.json`], Math.max(1, left));
  const files = await filesBetween(git, root, from, to, Math.max(1, left));
  if (isAhead !== 0 || !status.ok || !blobs || !files) {
    say(`${short(to)} of ${release} was not installed: Git gave no answer about this folder.${status.ok ? '' : ` ${lineOf(wordsOf(status))}`}`);
    return { kind: 'no-answer' };
  }
  const inTheWay = underWay(gitDir) || (status.out && sayChanged(changedNames(status.out)));
  if (inTheWay) return tell('changed', inTheWay, `A new version of Switchboard was not installed: ${inTheWay}.`);
  if (packagesDiffer(blobs)) {
    return tell('packages', release, `A new version of Switchboard is ready and needs other packages. To install it: git merge --ff-only ${release}, npm install, npm start`);
  }
  if (isRunningNow()) return { kind: 'running' }; // opened with its icon meanwhile

  const newFolders = missingFolders(root, files);
  const merged = await git(['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', to], { timeout: limits.merge });
  // The branch is the last thing that Git moves: one that was stopped after that has done it all.
  if (merged.ok || (await git(['rev-parse', 'HEAD'], { timeout: 30_000 })).out.trim() === to) return tell('updated', '', `Switchboard was updated from ${short(from)} to ${short(to)}.`);
  // Without the lock Git has touched nothing, and what changes meanwhile is somebody else's.
  const isBack = /Unable to create '[^\n]*index\.lock'/.test(merged.said) || await putBack({ git, root, gitDir, from, files, newFolders, wasStopped: merged.timedOut });
  return tell(isBack ? 'failed' : 'half', wordsOf(merged), isBack
    ? `A new version of Switchboard could not be installed, and the one from before starts. Git says: ${lineOf(wordsOf(merged))}`
    : 'A new version of Switchboard was installed only in part. "git status" shows which files differ.');
}

/** At once, so that nothing is lost at the end, and nobody has to read it. */
function print(line) {
  try { fs.writeSync(1, `${line}\n`); } catch { /* nobody listens */ }
}

if (require.main === module) {
  const end = () => process.exit(0);
  updateAtStart().then(end, end);
}

module.exports = { updateAtStart, isTurnedOff, userDataFolder, isRunning, takeTurn, packagesDiffer, changedNames, sayChanged };
