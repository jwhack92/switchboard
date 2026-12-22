'use strict';
// git-commit.js: "Commit" in the Git tab: what `git commit` does with what is staged.
//
//   lastCommit(dir) → { id, short, subject, message, shared } or null before the first
//   commit(dir, { message, amend, seen }) → { changes, made, stale, failed }
//                   changes: null when they could not be read after it
//   stop(dir)       ends the commit that runs in this repository
//
// seen: { path, code, oldPath, inIndex } of every file that was staged in the list
// on screen. Another set by now: `stale`, and nothing is committed.
// amend: the id of the commit to replace, or null. shared: a remote branch has it,
// as far as this computer knows; then it is not replaced.
// made: { id, short, subject, differs }. differs: files that went in otherwise than
// they were staged, which a hook can do, and another git while the hooks run.
// failed: { why, output }, with what git and the hooks printed.
//
// It is the user's own order: the hooks and the signing of the repository run as
// in a terminal, and get none of the options git.js puts before a look, but these:
// no watcher, and no filter that only the repository names. A hook that stages
// files would do that without the filter too, so with both it is left to a terminal.
//
// Nobody can type anything here. What would ask for a passphrase in a terminal
// fails at once instead of waiting; a program with a window of its own can ask.
// git holds the index only for a moment before the hooks run, not for as long as
// they take: nothing of it is locked meanwhile, for a session either.

const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { inTurn, committing, notWhileCommitting, indexFree, lockFile, lockedError } = require('./git-stage');

const COMMIT_TIMEOUT_MS = 30 * 60_000; // hooks can run all tests of a project
const MAX_MESSAGE = 1024 * 1024;
const MAX_LIST_BYTES = 64 * 1024 * 1024;
const MAX_SINCE = 1000; // commits looked at for the one just made
const NOT_DONE = 'nothing was committed';
// These run before the commit is made, and can stage files.
const HOOKS_BEFORE = ['pre-commit', 'prepare-commit-msg', 'commit-msg'];
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const look = async (root, args, more) => (await git.runBounded([...git.GLOBAL_ARGS, ...args], root, { env: git.GIT_ENV, ...more })).stdout;

const headId = async (root) => (await look(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowExitCodes: [1] })).trim();

/** A commit with its parents. Without an id the last one, or null before the first one. */
async function commitOf(root, id) {
  id ||= await headId(root);
  if (!id) return null;
  const [short, parents, subject, ...message] = (await look(root, ['log', '-1', '--no-color', '--no-notes', '--format=%h%x00%P%x00%s%x00%B', id, '--'])).split('\0');
  return { id, short, parents, subject, message: message.join('\0').trimEnd() };
}

/** The commit with these parents that has come since `before`, or null: the last one, or one below it when a session has made more. */
async function commitSince(root, before, parents) {
  if (!await headId(root)) return null;
  const lines = (await look(root, ['rev-list', '--parents', `--max-count=${MAX_SINCE}`, 'HEAD', ...(before ? [`^${before.id}`] : []), '--'])).split('\n');
  const line = lines.find(one => one && one.split(' ').slice(1).join(' ') === parents);
  return line ? commitOf(root, line.split(' ')[0]) : null;
}

/**
 * Whether git can have made the commit and still answer with an error: it was ended, by its time or by
 * something else, or could only not write the index after it. With any other exit code it has made none.
 */
const canBeMade = (err) => err.timedOut || typeof err.code !== 'number' || /repository has been updated/.test(err.stderr);

/** Whether a remote branch has it, as of the last fetch or push. */
const isShared = async (root, id) => !(await look(root, ['rev-list', '--max-count=1', id, '--not', '--remotes', '--'])).trim();

async function lastCommit(dir) {
  const head = await commitOf(dir);
  if (!head) return null;
  const { id, short, subject, message } = head;
  return { id, short, subject, message, shared: await isShared(dir, id) };
}

const isStaged = (change) => change.status !== 'conflicted' && change.staged;

/** One text for what is staged: the files, and what the last commit and the index have of each. */
const stagedKey = (changes) => JSON.stringify(changes.map(({ path: name, code, oldPath, inIndex }) => [name, code[0], (code[0] === 'R' || code[0] === 'C') && oldPath, inIndex]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));

/** path → "mode id" it gets, or 'gone'. */
function stagedFiles(changes) {
  const files = new Map();
  for (const { path: name, code, oldPath, inIndex } of changes) {
    const [, mode, , id] = inIndex.split(' ');
    files.set(name, code[0] === 'D' ? 'gone' : `${mode} ${id}`);
    if (code[0] === 'R') files.set(oldPath, 'gone');
  }
  return files;
}

/** The same for what a commit changed. before: the id of the one to compare with, or null for none. */
async function committedFiles(root, before, id) {
  const between = before ? [before, id] : ['--root', '--no-commit-id', id];
  const parts = (await look(root, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=none', ...between, '--'], { maxBytes: MAX_LIST_BYTES })).split('\0');
  const files = new Map();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [, mode, , now] = parts[i].split(' ');
    files.set(parts[i + 1], Number(mode) ? `${mode} ${now}` : 'gone');
  }
  return files;
}

function differences(wanted, got) {
  return [...new Set([...wanted.keys(), ...got.keys()])].filter(name => wanted.get(name) !== got.get(name)).sort();
}

/** What a program printed, as text: without colors and what gpg tells git, and of a line that was written over again only the last. */
const asText = (output) => String(output || '').replace(/\r\n/g, '\n').replace(ESCAPES, '')
  .split('\n').filter(line => !line.startsWith('[GNUPG:] ')).map(line => line.slice(line.lastIndexOf('\r', line.length - 2) + 1).trimEnd()).join('\n').trim();

async function hooksBefore(root) {
  const found = await Promise.all(HOOKS_BEFORE.map(async (name) => {
    // Without the option that hides the hooks from every look.
    const { stdout } = await git.runBounded(['rev-parse', '--git-path', `hooks/${name}`], root, { env: git.GIT_ENV });
    return fsp.stat(path.resolve(root, stdout.replace(/\r?\n$/, ''))).then(stat => stat.isFile(), () => false);
  }));
  return HOOKS_BEFORE.filter((_, i) => found[i]);
}

const isSeen = (one) => !!one && typeof one.path === 'string' && typeof one.code === 'string' && typeof one.inIndex === 'string';

/** Another text once somebody has written the index, if only to refresh it. */
async function indexStamp(root) {
  const file = path.resolve(root, (await look(root, ['rev-parse', '--git-path', 'index'])).replace(/\r?\n$/, ''));
  return () => fsp.stat(file, { bigint: true }).then(stat => [stat.mtimeNs, stat.size, stat.ino].join('-'), () => '');
}

/** All that has to be so before git is started. Holds the repository when it answers with `args`. */
async function prepare(dir, { message, amend, seen }, options, tries = 3) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('A commit needs a message');
  if (message.length > MAX_MESSAGE || message.includes('\0')) throw new Error('This message is too long, or not text');
  if (!Array.isArray(seen) || !seen.every(isSeen)) throw new Error('This is not a list of files');
  const stampNow = await indexStamp(dir);
  const stamp = await stampNow();
  const { root, changes, off, leftOff } = await git.changedFiles(dir);
  notWhileCommitting(root);
  if (changes.some(change => change.status === 'conflicted')) throw new Error('Some files have a conflict. Solve it first.');
  const gitDir = (await look(root, ['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '');
  const operation = git.gitOperation(gitDir);
  if (operation && operation !== 'bisect') throw new Error(`A ${operation} is in progress in this repository, and a commit would be a part of it. Finish it in a terminal.`);
  const staged = changes.filter(isStaged);
  if (stagedKey(staged) !== stagedKey(seen)) return { root, stale: true, changes };
  if (!staged.length && !amend) throw new Error('Nothing is staged');
  const before = await commitOf(root);
  if (amend) {
    if (before?.id !== amend) return { root, stale: true, changes };
    if (await isShared(root, amend)) throw new Error('A remote branch has the last commit by now, so it is not replaced');
  }
  if (leftOff.length) {
    const hooks = await hooksBefore(root);
    if (hooks.length) {
      throw new Error(`This repository sets up a filter of its own (${leftOff[0].slice(0, 40)}), which Switchboard does not run, and a hook (${hooks[0]}) that could stage files without it. `
        + 'Nothing was committed. “git commit” in a terminal does.');
    }
  }
  await indexFree(await lockFile(root), options).catch((err) => { throw err.code === 'LOCKED' ? Object.assign(new Error(err.message.replace('nothing was staged or unstaged', NOT_DONE)), { code: 'LOCKED' }) : err; });
  // A session's git came between the look and this: look again. Its commit must not be the one that is amended.
  const moved = !!amend && await headId(root) !== amend;
  if (moved || await stampNow() !== stamp) return tries > 1 ? prepare(dir, { message, amend, seen }, options, tries - 1) : { root, stale: true, changes };
  committing.add(root);
  return { root, staged, before, args: ['-c', 'core.fsmonitor=', '-c', 'i18n.commitEncoding=UTF-8', ...off,
    'commit', '--quiet', '--cleanup=whitespace', ...(amend ? ['--amend'] : []), '-F', '-'] };
}

const NO_TERMINAL = {
  LANGUAGE: 'en', LC_MESSAGES: 'C', // refused() knows git's words
  // The terminal the app was started from is not the place to ask.
  GPG_TTY: undefined,
  // ssh-keygen asks this program, and it says nothing.
  SSH_ASKPASS_REQUIRE: 'force',
};

/** Why git made no commit, in words for its user. */
async function refused(root, err, { stopped }) {
  if (err.timedOut) return stopped ? STOPPED : 'It took longer than 30 minutes and was ended. Nothing was committed.';
  if (/index\.lock.*File exists/.test(err.message)) return lockedError(await lockFile(root), NOT_DONE).message;
  if (/failed to write commit object/.test(err.stderr) && /sign|passphrase|pinentry|secret key|private key/i.test(err.stderr)) {
    return 'Nothing was committed: the signature could not be made. If the key asks for a passphrase, a terminal is needed: commit there.';
  }
  return 'Nothing was committed. This is what Git and the hooks said:';
}

const STOPPED = 'It was stopped, and nothing was committed.';
const stops = new Map();    // root → what ends the commit there
const waiting = new Set();  // { dir, stopped } of each commit for which git has not been started yet

const listOf = (dir) => git.changedFiles(dir).then(found => found.changes, () => null);

async function commit(dir, request, options) {
  const amend = request?.amend || null;
  const turn = { dir: path.resolve(dir), stopped: false };
  waiting.add(turn);
  const ready = await inTurn(() => prepare(dir, { ...request, amend }, options)).finally(() => waiting.delete(turn));
  const { root, staged, before, args } = ready;
  if (ready.stale) return { changes: ready.changes, made: null, stale: true };
  try {
    if (turn.stopped) return { changes: await listOf(dir), made: null, failed: { why: STOPPED, output: '' } };
    let error = null;
    let stopped = false;
    await git.runBounded(args, root, {
      env: { ...NO_TERMINAL, SSH_ASKPASS: process.env.SSH_ASKPASS || 'false' }, input: request.message, timeout: options?.timeoutMs || COMMIT_TIMEOUT_MS, hooks: true,
      onStart: (stop) => stops.set(root, () => { stopped = true; stop(); }),
    }).catch((err) => { error = err; });
    stops.delete(root);
    // Not what git said counts, but what is there: a hook that runs after the commit can fail or hang too.
    const parents = amend ? before.parents : before?.id || '';
    // When git said yes it is made, also if it cannot be looked up now.
    const now = !error ? await commitSince(root, before, parents).catch(() => null) : canBeMade(error) ? await commitSince(root, before, parents) : null;
    const isOurs = !!now && (!error || now.message.includes(request.message.trim().split(/\r?\n/)[0].trimEnd()));
    // From here on nothing may hide what has become of the commit. Without a list the page reads it again.
    const changes = await listOf(dir);
    if (error && !isOurs) return { changes, made: null, failed: { why: await refused(root, error, { stopped }), output: asText(error.stderr) } };
    let failed = error ? { why: 'The commit is made, but a hook that runs after it did not end well:', output: asText(error.stderr) } : undefined;
    // Without an error and not found: a session has replaced it since.
    if (!isOurs) return { changes, made: { id: '', short: '', subject: request.message.trim().split(/\r?\n/)[0], differs: [] }, failed };
    const differs = await committedFiles(root, before?.id, now.id).then(files => differences(stagedFiles(staged), files), (err) => {
      failed ||= { why: 'The commit is made, but it was not compared with what was staged:', output: err.message };
      return [];
    });
    return { changes, made: { id: now.id, short: now.short, subject: now.subject, differs }, failed };
  } finally {
    stops.delete(root);
    committing.delete(root);
  }
}

async function stop(dir) {
  const early = [...waiting].filter(turn => turn.dir === path.resolve(dir));
  for (const turn of early) turn.stopped = true;
  const root = path.resolve((await look(dir, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, ''));
  stops.get(root)?.();
  return { stopped: early.length > 0 || stops.has(root) };
}

module.exports = { lastCommit, commit, stop, asText, NO_TERMINAL };
