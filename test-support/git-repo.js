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
//   repoWith(files, folder)       a repository with these files in one commit
//   heldTimers(t, ms)             the time limits of that length, run by hand
//   stopsGrowing(size)            whether a program that writes on and on has ended
//
// These are for building. What a test is about still goes through the app's own
// modules or a plain git. As source-cut.js this file asserts nothing.

const fs = require('fs');
const os = require('os');
const path = require('path');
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

function gitText(input, repo, args) {
  program ||= findGit() || { file: 'git', vars: {} };
  const env = { ...process.env, ...program.vars, GIT_CONFIG_COUNT: String(Object.keys(BUILD_CONFIG).length) };
  Object.entries(BUILD_CONFIG).forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  const r = spawnSync(program.file, args, { cwd: repo, encoding: 'utf8', env, input, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed${r.error ? ': ' + r.error.message : ''}`);
  return r.stdout;
}

const tidy = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** Not fs.cpSync: on Windows it copies into another folder when the name has an umlaut or accent. */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const one of fs.readdirSync(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, one.name), path.join(to, one.name)];
    if (one.isDirectory()) copyTree(source, target);
    else if (one.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(source), target);
    else fs.copyFileSync(source, target);
  }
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

function commitAll(repo, message) {
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '--allow-empty', '-m', message);
  return fs.readFileSync(path.join(repo, '.git', 'refs', 'heads', gitBranch(repo)), 'utf8').trim();
}
const gitBranch = (repo) => fs.readFileSync(path.join(repo, '.git', 'HEAD'), 'utf8').trim().replace(/^ref: refs\/heads\//, '');

/**
 * files: { 'a/b.txt': text }. The first repository with these files is built,
 * the others are copies of it.
 *   key   what else the commit depends on, as the user's config
 *   past  the files are older than the index: git reads one of the same second again
 */
const built = new Map();
function repoWith(files, folder, { key = '', past = false } = {}) {
  const wanted = JSON.stringify([key, files]);
  const old = new Date(Date.now() - 100_000);
  const age = (repo) => { if (past) for (const name of Object.keys(files)) fs.utimesSync(path.join(repo, name), old, old); };
  if (!built.has(wanted)) {
    const first = initRepo(stored(`repo${built.size}`));
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(first, name)), { recursive: true });
      fs.writeFileSync(path.join(first, name), text);
    }
    commitAll(first, 'init');
    built.set(wanted, first);
  }
  copyTree(built.get(wanted), folder);
  age(folder);
  // The index holds the times of the files it was made for, not of the copies.
  gitIn(folder, 'update-index', '-q', '--refresh');
  return folder;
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

module.exports = { gitIn, gitWith, gitRaw, initRepo, configure, commitAll, repoWith, heldTimers, stopsGrowing };
