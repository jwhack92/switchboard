'use strict';
// test-support/git-repo.js: throwaway repositories for the tests, with as few
// git programs as possible. On Windows each one costs 40 to 100 ms, and the
// suite used to start more of them to build repositories than to test with.
//
//   gitIn(repo, ...args)          runs git, answers its trimmed output
//   gitWith(input, repo, ...args) the same with text on its standard input
//   gitRaw(repo, ...args)         the same output, not trimmed (for -z)
//   initRepo(folder)              "git init", without starting one
//   configure(repo, entries)      "git config" for many keys, without starting one;
//                                 with a file and its first lines, that file instead
//   commitAll(repo, message)      "add -A" and "commit"; answers the hash
//   hashOf(repo, ref)             "rev-parse" of HEAD or a full ref, without starting one
//   setRef(repo, ref, hash)       "update-ref", without starting one
//   bareOf(repo, place)           "clone --bare", without starting one
//   checkoutNew(repo, branch)     "checkout -b", without starting one
//   commitSame(repo, message)     "commit --allow-empty" with nothing staged, without starting one
//   repoWith(files, folder)       a repository with these files in one commit; the second one starts none
//   worktreeWith(repo, place, branch, commits)
//                                 "worktree add -b" and commits in it; the second one starts none
//   heldTimers(t, ms)             the time limits of that length, run by hand
//   stopsGrowing(size)            whether a program that writes on and on has ended
//
// These are for building. What a test is about still goes through the app's own
// modules or a plain git. As source-cut.js this file asserts nothing.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { findGit } = require('../git-program');

// After a commit git starts two more programs to see whether the repository
// needs tidying up, and it never does here. Whoever signs their own commits
// would have a signing program started for each of these as well.
const BUILD_CONFIG = { 'maintenance.auto': 'false', 'commit.gpgSign': 'false', 'tag.gpgSign': 'false' };

let program; // on Windows the real git, not the starter that would start it
function gitWith(input, repo, ...args) { return gitText(input, repo, args).trim(); }
const gitIn = (repo, ...args) => gitWith(undefined, repo, ...args);
const gitRaw = (repo, ...args) => gitText(undefined, repo, args);

function gitText(input, repo, args, vars) {
  program ||= findGit() || { file: 'git', vars: {} };
  const env = { ...process.env, ...program.vars, ...vars, GIT_CONFIG_COUNT: String(Object.keys(BUILD_CONFIG).length) };
  Object.entries(BUILD_CONFIG).forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  const r = spawnSync(program.file, args, { cwd: repo, encoding: 'utf8', env, input, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed${r.error ? ': ' + r.error.message : ''}`);
  return r.stdout;
}

const tidy = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** The time of a file in whole seconds: what git compares with core.checkStat=minimal. */
const secondOf = (file) => Math.floor(fs.statSync(file).mtimeMs / 1000);
const setSecond = (file, second) => fs.utimesSync(file, second, second);

/**
 * With the times of the files: the index holds them, so git takes the copies
 * for the files it knows (REPO_CONFIG).
 * Not fs.cpSync: on Windows it copies into another folder when the name has an umlaut or accent.
 */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const one of fs.readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, one.name), path.join(to, one.name)];
    if (one.isDirectory()) copyTree(source, target);
    else if (one.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(source), target);
    else copyFile(source, target);
  }
}

function copyFile(source, target) {
  fs.copyFileSync(source, target);
  // Git makes its objects read-only, and nothing asks for their time.
  if (fs.statSync(target).mode & 0o200) setSecond(target, secondOf(source));
}

/** The folder of what is built once and copied. It goes when the process ends. */
let store = null;
function stored(name) {
  if (!store) {
    store = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-template-')));
    process.on('exit', () => { try { tidy(store); } catch { /* the system's own cleaning gets it */ } });
  }
  return path.join(store, name);
}

// Git compares size and time of a file, and not what a copy cannot have (inode,
// time of creation, parts of a second). And no tidying up after what the app does there either.
const REPO_CONFIG = { 'core.checkStat': 'minimal', 'maintenance.auto': 'false' };

function initRepo(folder) {
  const empty = stored('empty');
  if (!fs.existsSync(empty)) {
    fs.mkdirSync(empty);
    // No template: git would copy a dozen sample hooks into every repository.
    gitIn(empty, 'init', '-q', '-b', 'main', '--template=');
    configure(empty, { 'user.name': 'Test', 'user.email': 'test@example.com', 'core.autocrlf': 'false', 'commit.gpgSign': 'false' });
  }
  copyTree(empty, folder);
  return folder;
}

/** entries: { 'section.key': value } or { 'section.any.name.key': value }. */
function configure(repo, entries, file = path.join(repo, '.git', 'config'), start = null) {
  const quoted = (value) => '"' + String(value).replace(/["\\]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
  const text = Object.entries(entries).map(([key, value]) => {
    const [first, last] = [key.indexOf('.'), key.lastIndexOf('.')];
    const name = key.slice(first + 1, last).replace(/["\\]/g, '\\$&');
    return `[${key.slice(0, first)}${first === last ? '' : ` "${name}"`}]\n\t${key.slice(last + 1)} = ${quoted(value)}\n`;
  }).join('');
  if (start === null) fs.appendFileSync(file, text);
  else fs.writeFileSync(file, start + text);
}

/** date: of the commit, as GIT_COMMITTER_DATE takes it. */
function commitAll(repo, message, date) {
  gitIn(repo, 'add', '-A');
  gitText(undefined, repo, ['commit', '-q', '--allow-empty', '-m', message], date && { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  return hashOf(repo);
}

const readText = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };

/** { own, common }: the .git folder of a checkout, and the one its worktrees share. */
function gitFolders(repo) {
  const at = path.join(repo, '.git');
  if (!fs.existsSync(at)) return { own: repo, common: repo }; // a bare one
  if (fs.statSync(at).isDirectory()) return { own: at, common: at };
  const own = path.resolve(repo, readText(at).replace(/^gitdir: /, ''));
  return { own, common: path.resolve(own, readText(path.join(own, 'commondir')) || '.') };
}

/** The full name of the branch that is checked out, or '' when HEAD is detached. */
const headRef = ({ own }) => /^ref: (.+)$/.exec(readText(path.join(own, 'HEAD')))?.[1] || '';

/** The hash of HEAD, or of a ref by its full name. Where it is no file of its own, git is asked. */
function hashOf(repo, ref = 'HEAD') {
  const folders = gitFolders(repo);
  const name = ref === 'HEAD' ? headRef(folders) : ref;
  const text = readText(name ? path.join(folders.common, name) : path.join(folders.own, 'HEAD'));
  return /^[0-9a-f]{40}$/.test(text) ? text : gitIn(repo, 'rev-parse', '--verify', ref);
}

/**
 * A commit with the files of the one before it, as "git commit --allow-empty"
 * makes it, with its lines in the reflogs. It takes nothing that is staged.
 *   branch  another one than HEAD; it begins at `from` when it is not there
 *   ms      the time of the commit
 */
function commitSame(repo, message, { branch = '', from = 'HEAD', ms = Date.now(), name = 'Test', email = 'test@example.com' } = {}) {
  const folders = gitFolders(repo);
  const ref = branch ? `refs/heads/${branch}` : headRef(folders);
  const file = ref ? path.join(folders.common, ref) : path.join(folders.own, 'HEAD');
  const parent = branch && !fs.existsSync(file) ? hashOf(repo, from) : hashOf(repo, ref || 'HEAD');
  const who = `${name} <${email}> ${Math.floor(ms / 1000)} +0000`;
  const body = Buffer.from(`tree ${treeOf(repo, folders, parent)}\nparent ${parent}\nauthor ${who}\ncommitter ${who}\n\n${message}\n`);
  const object = Buffer.concat([Buffer.from(`commit ${body.length}\0`), body]);
  const hash = crypto.createHash('sha1').update(object).digest('hex');
  writeNew(objectFile(folders, hash), zlib.deflateSync(object));
  const line = `${parent} ${hash} ${who}\tcommit: ${message.split('\n')[0]}\n`;
  if (ref) appendLog(path.join(folders.common, 'logs', ref), line);
  if (!branch) appendLog(path.join(folders.own, 'logs', 'HEAD'), line);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, hash + '\n');
  return hash;
}
/** The ref of that full name is at the hash from now on. It gets no line in a reflog. */
function setRef(repo, ref, hash) {
  const file = path.join(gitFolders(repo).common, ref);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, hash + '\n');
}
function bareOf(repo, place) {
  copyTree(path.join(repo, '.git'), place);
  for (const name of ['index', 'logs']) fs.rmSync(path.join(place, name), { recursive: true, force: true });
  configure(place, { 'core.bare': 'true' }, path.join(place, 'config')); // the last one counts
  return place;
}
/** The new branch begins at HEAD, so neither the files nor the index change. */
function checkoutNew(repo, branch) {
  setRef(repo, `refs/heads/${branch}`, hashOf(repo));
  fs.writeFileSync(path.join(gitFolders(repo).own, 'HEAD'), `ref: refs/heads/${branch}\n`);
}
const objectFile = ({ common }, hash) => path.join(common, 'objects', hash.slice(0, 2), hash.slice(2));
const appendLog = (file, line) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, line); };
function writeNew(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, data);
}
function treeOf(repo, folders, commit) {
  const file = objectFile(folders, commit);
  if (!fs.existsSync(file)) return gitIn(repo, 'rev-parse', `${commit}^{tree}`); // in a pack
  return /\0tree ([0-9a-f]{40})\n/.exec(zlib.inflateSync(fs.readFileSync(file)).toString('latin1'))[1];
}

function writeFiles(folder, files) {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(folder, name);
    if (text === null) { fs.rmSync(file); continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

/**
 * files: { 'a/b.txt': text }. The first repository with these files is built,
 * the others are copies of it.
 *   key   what else the commit depends on, as the user's config
 *   date  of the commit
 *   past  the files are older than the index: git reads one of the same second again
 */
const built = new Map();
function repoWith(files, folder, { key = '', date, past = false } = {}) {
  const wanted = JSON.stringify([key, date, past, files]);
  if (!built.has(wanted)) {
    const first = initRepo(stored(`repo${built.size}`));
    configure(first, REPO_CONFIG);
    writeFiles(first, files);
    const now = Math.floor(Date.now() / 1000);
    for (const name of Object.keys(files)) setSecond(path.join(first, name), past ? now - 100 : now);
    commitAll(first, 'init', date);
    setSecond(path.join(first, '.git', 'index'), now);
    built.set(wanted, first);
  }
  copyTree(built.get(wanted), folder);
  return folder;
}

/**
 * A worktree at `place` on a new branch that begins at main, with a commit for
 * each { name: text } (null: the file goes), "<branch> 1" and so on. Git makes
 * the first one of its kind in a copy of the repository; what it added there is
 * copied for the others: objects, the branch and the worktree.
 */
const grown = new Map();
const objectsIn = (repo) => fs.readdirSync(path.join(repo, '.git', 'objects'), { recursive: true }).filter((name) => /^[0-9a-f]{2}[\\/]./.test(name)).map((name) => path.join('objects', name));
function worktreeWith(repo, place, branch, commits = []) {
  const main = hashOf(repo, 'refs/heads/main');
  const target = path.join(repo, '.git');
  const wanted = JSON.stringify([main, readText(path.join(target, 'config')), branch, path.basename(place), commits]);
  if (!grown.has(wanted)) {
    const base = stored(`tree${grown.size}`);
    const [source, tree] = [path.join(base, 'repo'), path.join(base, 'tree', path.basename(place))];
    copyTree(target, path.join(source, '.git'));
    const before = new Set(objectsIn(source));
    gitIn(source, 'worktree', 'add', '-q', '-b', branch, tree, 'main');
    commits.forEach((files, i) => { writeFiles(tree, files); commitAll(tree, `${branch} ${i + 1}`); });
    grown.set(wanted, { source: path.join(source, '.git'), tree, admin: path.basename(gitFolders(tree).own), objects: objectsIn(source).filter((name) => !before.has(name)) });
  }
  const { source, tree, admin, objects } = grown.get(wanted);
  const own = path.join(target, 'worktrees', admin);
  const ref = path.join('refs', 'heads', branch);
  for (const taken of [place, own, path.join(target, ref)]) if (fs.existsSync(taken)) throw new Error(`${taken} is there already`);
  for (const name of [...objects, ref, path.join('logs', ref)]) {
    fs.mkdirSync(path.dirname(path.join(target, name)), { recursive: true });
    if (!fs.existsSync(path.join(target, name))) copyFile(path.join(source, name), path.join(target, name));
  }
  copyTree(path.join(source, 'worktrees', admin), own);
  copyTree(tree, place);
  // The two know each other by their full paths, which git writes with "/".
  const slashed = (name) => name.split(path.sep).join('/');
  fs.writeFileSync(path.join(own, 'gitdir'), slashed(path.join(place, '.git')) + '\n');
  fs.rmSync(path.join(place, '.git')); // git hides it on Windows, and a hidden file cannot be written over
  fs.writeFileSync(path.join(place, '.git'), `gitdir: ${slashed(own)}\n`);
  return place;
}

/**
 * Holds back every timer of exactly this length, so that a test says when a time
 * limit is over instead of waiting for it: on a busy computer the program under
 * the limit may not even have started by then. Answers () => how many it ran.
 * Those of the length `never` do not run at all.
 */
function heldTimers(t, ms, { never } = {}) {
  const { setTimeout: real, clearTimeout: clear } = globalThis;
  const held = new Map();
  t.mock.method(globalThis, 'setTimeout', (fn, wait, ...args) => {
    if (wait !== ms && wait !== never) return real(fn, wait, ...args);
    const timer = { unref: () => timer, ref: () => timer };
    if (wait === never) return timer;
    held.set(timer, () => fn(...args));
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => { if (!held.delete(timer)) clear(timer); });
  return () => { const due = [...held.values()]; held.clear(); due.forEach(run => run()); return due.length; };
}

/**
 * Waits until what size() says stays the same for a second. False when it still
 * grows after a minute. On a busy Windows computer a program ends a little later
 * than the one that was told to end it.
 */
async function stopsGrowing(size) {
  for (let i = 0, last = -1; i < 60; i += 1) {
    const now = size();
    if (now === last) return true;
    last = now;
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
  return false;
}

module.exports = { gitIn, gitWith, gitRaw, initRepo, configure, commitAll, hashOf, setRef, bareOf, checkoutNew, commitSame, repoWith, worktreeWith, heldTimers, stopsGrowing };
