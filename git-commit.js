'use strict';
// git-commit.js: "Commit" in the Git tab: what `git commit` does with what is staged.
//
//   lastCommit(dir) → { id, short, subject, message, shared } or null before the first
//   commit(dir, { message, amend, seen }) → { changes, made, stale, failed, state, last }
//                   changes and state: null when they could not be read after it
//   stop(dir)       ends the commit that runs in this repository
//
// seen: { path, code, oldPath, inIndex } of every file that was staged in the list
// on screen. Another set by now: `stale`, and nothing is committed.
// amend: the id of the commit to replace, or null. shared: a remote branch has it,
// as far as this computer knows; then it is not replaced.
// made: { id, short, subject, differs }. differs: files that went in otherwise than
// they were staged, which a hook can do, and another git while the hooks run.
// failed: { why, output }, with what git and the hooks printed.
// state: as in git-stage.js, unless it is stale. last: the new commit as lastCommit() has it,
// or null when it is not the last one any more, or that could not be told.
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
const { indexStamp, headStamp } = require('./git-place');
const { unlessCommitting, committing, notWhileCommitting, indexFree, lockFile, lockedError } = require('./git-stage');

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
async function commitOf(root, id = 'HEAD') {
  // --ignore-missing: before the first commit it says nothing, and does not fail.
  const out = await look(root, ['log', '-1', '--ignore-missing', '--no-color', '--no-notes', '--format=%H%x00%h%x00%P%x00%s%x00%B', id, '--']);
  if (!out.trim()) return null;
  const [full, short, parents, subject, ...message] = out.split('\0');
  return { id: full, short, parents, subject, message: message.join('\0').trimEnd() };
}

/**
 * The commit with these parents that has come since `before`, or null: the last one, or one below it when
 * a session has made more. Only then the commits between are listed. isLast: it is the last one.
 */
async function commitSince(root, before, parents) {
  // Without an answer the list is asked, which can still say it.
  const head = await commitOf(root).catch(() => undefined);
  if (head === null || (head && head.id === before?.id)) return null;
  if (head?.parents === parents) return { ...head, isLast: true };
  const lines = (await look(root, ['rev-list', '--parents', `--max-count=${MAX_SINCE}`, 'HEAD', ...(before ? [`^${before.id}`] : []), '--'])).split('\n');
  const line = lines.find(one => one && one.split(' ').slice(1).join(' ') === parents);
  return line ? commitOf(root, line.split(' ')[0]) : null;
}

/**
 * Whether git can have made the commit and still answer with an error: it was ended, by its time or by
 * something else, or could only not write the index after it. With any other exit code it has made none.
 */
const canBeMade = (err) => err.timedOut || typeof err.code !== 'number' || /repository has been updated/.test(err.stderr);

/** The last commit when no remote branch has it, or ''. */
const unsharedHead = async (root) => (await look(root, ['rev-list', '--max-count=1', 'HEAD', '--not', '--remotes', '--'])).trim();

/** Whether a remote branch has it, as of the last fetch or push. */
const isShared = async (root, id) => !(await look(root, ['rev-list', '--max-count=1', id, '--not', '--remotes', '--'])).trim();

/** Whether a branch has this commit. */
const isOn = async (root, branch, id) => !(await look(root, ['rev-list', '--max-count=1', id, '--not', `refs/heads/${branch}`, '--'])).trim();

async function lastCommit(dir) {
  const [head, unshared] = await Promise.all([commitOf(dir), unsharedHead(dir).catch(err => err)]);
  if (!head) return null; // there the other one fails
  // No answer is not "shared": the page would not ask again, and hide what is written for an amended commit.
  if (typeof unshared !== 'string') throw unshared;
  const { id, short, subject, message } = head;
  return { id, short, subject, message, shared: unshared !== id };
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

const diffTree = (root, ...between) => look(root, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=none', ...between, '--'], { maxBytes: MAX_LIST_BYTES });

/** The same for what is different in commit `id` from commit `before`, or for all of it when that is null. */
const committedFiles = async (root, before, id) => filesFrom(await diffTree(root, ...(before ? [before, id] : ['--root', '--no-commit-id', id])));

/** { id, files } of the last commit, against its parent: asked before anybody knows which one it is. */
async function lastFiles(root) {
  const out = await diffTree(root, '--root', '--always', 'HEAD');
  const end = out.indexOf('\0');
  return { id: out.slice(0, end), files: filesFrom(out.slice(end + 1)) };
}

function filesFrom(raw) {
  const parts = raw.split('\0');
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
  // Without the option that hides the hooks from every look. All of them are in one folder.
  const { stdout } = await git.runBounded(['rev-parse', '--git-path', 'hooks'], root, { env: git.GIT_ENV });
  const folder = path.resolve(root, stdout.replace(/\r?\n$/, ''));
  const found = await Promise.all(HOOKS_BEFORE.map(name => fsp.stat(path.join(folder, name)).then(stat => stat.isFile(), () => false)));
  return HOOKS_BEFORE.filter((_, i) => found[i]);
}

const isSeen = (one) => !!one && typeof one.path === 'string' && typeof one.code === 'string' && typeof one.inIndex === 'string';

/** All that has to be so before git is started. Holds the repository when it answers with `args`. */
async function prepare(dir, { message, amend, seen, branch }, options, tries = 3) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('A commit needs a message');
  if (message.length > MAX_MESSAGE || message.includes('\0')) throw new Error('This message is too long, or not text');
  if (!Array.isArray(seen) || !seen.every(isSeen)) throw new Error('This is not a list of files');
  const ownPlace = await git.placeOf(dir);
  // A commit of what is staged can leave the index as it was, so HEAD counts too.
  const stampNow = async () => (await Promise.all([indexStamp(ownPlace), headStamp(ownPlace)])).join('|');
  const stamp = await stampNow();
  const { root, place, head, changes, off, leftOff, mustNameNoOther } = await git.changedFiles(dir);
  await options?.own?.(root);
  notWhileCommitting(root);
  if (changes.some(change => change.status === 'conflicted')) throw new Error('Some files have a conflict. Solve it first.');
  const operation = git.gitOperation(place.gitDir);
  if (operation && operation !== 'bisect') throw new Error(`A ${operation} is in progress in this repository, and a commit would be a part of it. Finish it in a terminal.`);
  const staged = changes.filter(isStaged);
  // On a slow computer the page can show a list from before a session changed the branch.
  if (typeof branch === 'string' && branch !== (head.oid && head.branch)) return { root, stale: true, changes };
  if (stagedKey(staged) !== stagedKey(seen)) return { root, stale: true, changes };
  if (!staged.length && !amend) throw new Error('Nothing is staged');
  let before = head.oid ? { id: head.oid } : null;
  if (amend) {
    if (before?.id !== amend) return { root, stale: true, changes };
    let shared;
    [before, shared] = await Promise.all([commitOf(root), isShared(root, amend)]);
    if (before?.id !== amend) return { root, stale: true, changes };
    if (shared) throw new Error('A remote branch has the last commit by now, so it is not replaced');
  }
  if (leftOff.length) {
    const hooks = await hooksBefore(root);
    if (hooks.length) {
      throw new Error(`This repository sets up a filter of its own (${leftOff[0].slice(0, 40)}), which Switchboard does not run, and a hook (${hooks[0]}) that could stage files without it. `
        + 'Nothing was committed. “git commit” in a terminal does.');
    }
  }
  await indexFree(await lockFile(root), options).catch((err) => { throw err.code === 'LOCKED' ? Object.assign(new Error(err.message.replace('nothing was staged or unstaged', NOT_DONE)), { code: 'LOCKED' }) : err; });
  await mustNameNoOther();
  // A session's git came between the look and this: look again. Its commit must not be the one that is amended.
  const moved = !!amend && await headId(root) !== amend;
  if (moved || await stampNow() !== stamp) return tries > 1 ? prepare(dir, { message, amend, seen, branch }, options, tries - 1) : { root, stale: true, changes };
  await options?.own?.(root);
  committing.add(root);
  return { root, staged, before, branch: head.branch, args: ['-c', 'core.fsmonitor=', '-c', 'i18n.commitEncoding=UTF-8', ...off,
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

/** { changes, state } as it is now, both null when git cannot say it: the page reads it again then. */
const stateOf = (dir) => git.changedFiles(dir, { all: true }).then(({ changes, state }) => ({ changes, state }), () => ({ changes: null, state: null }));

async function commit(dir, request, options) {
  const amend = request?.amend || null;
  const turn = { dir: path.resolve(dir), stopped: false };
  waiting.add(turn);
  const ready = await unlessCommitting(dir, () => prepare(dir, { ...request, amend }, options)).finally(() => waiting.delete(turn));
  const { root, staged, before, args } = ready;
  if (ready.stale) return { changes: ready.changes, made: null, stale: true };
  try {
    if (turn.stopped) return { ...await stateOf(dir), made: null, failed: { why: STOPPED, output: '' } };
    let error = null;
    let stopped = false;
    await git.runBounded(args, root, {
      env: { ...NO_TERMINAL, SSH_ASKPASS: process.env.SSH_ASKPASS || 'false' }, input: request.message, timeout: options?.timeoutMs || COMMIT_TIMEOUT_MS, hooks: true, top: root,
      onStart: (stop) => stops.set(root, () => { stopped = true; stop(); }),
    }).catch((err) => { error = err; });
    stops.delete(root);
    // Not what git said counts, but what is there: a hook that runs after the commit can fail or hang too.
    const parents = amend ? before.parents : before?.id || '';
    // All at the same time. Only the first can fail: nothing else may hide what has become of the commit.
    const mayBeMade = !error || canBeMade(error);
    const [now, { changes, state }, unshared, atHead] = await Promise.all([
      // When git said yes it is made, also if it cannot be looked up now.
      !mayBeMade ? null : commitSince(root, before, parents).catch((err) => { if (error) throw err; return null; }),
      stateOf(dir),
      mayBeMade ? unsharedHead(root).catch(() => null) : null,
      mayBeMade && !amend ? lastFiles(root).catch(err => ({ err })) : null,
    ]);
    const isOurs = !!now && (!error || now.message.includes(request.message.trim().split(/\r?\n/)[0].trimEnd()));
    if (error && !isOurs) return { changes, state, made: null, failed: { why: await refused(root, error, { stopped }), output: asText(error.stderr) } };
    let failed = error ? { why: 'The commit is made, but a hook that runs after it did not end well:', output: asText(error.stderr) } : undefined;
    // Without an error and not found: a session has replaced it since.
    if (!isOurs) return { changes, state, made: { id: '', short: '', subject: request.message.trim().split(/\r?\n/)[0], differs: [] }, last: null, failed };
    const { id, short, subject, message } = now;
    // git commits to whatever is checked out when it starts. Asked only when another branch is there by now.
    if (state && ready.branch && state.branch !== ready.branch && !await isOn(root, ready.branch, id).catch(() => true)) {
      failed ||= { why: `The commit is made, but not on “${ready.branch}”: ${state.detached ? 'another commit' : `“${state.branch}”`} was checked out in the folder at the same moment.`, output: '' };
    }
    const compared = async () => {
      if (atHead?.err && now.isLast) throw atHead.err;
      return atHead?.id === id ? atHead.files : committedFiles(root, before?.id, id);
    };
    const differs = await compared().then(got => differences(stagedFiles(staged), got), (err) => {
      failed ||= { why: 'The commit is made, but it was not compared with what was staged:', output: err.message };
      return [];
    });
    // Only when all three saw the same last commit: the page does not ask for it again.
    const isLast = now.isLast && unshared !== null && state?.commits[0]?.hash === id;
    return { changes, state, made: { id, short, subject, differs }, last: isLast ? { id, short, subject, message, shared: unshared !== id } : null, failed };
  } finally {
    stops.delete(root);
    committing.delete(root);
  }
}

async function stop(dir) {
  const early = [...waiting].filter(turn => turn.dir === path.resolve(dir));
  for (const turn of early) turn.stopped = true;
  const { root } = await git.placeOf(dir);
  stops.get(root)?.();
  return { stopped: early.length > 0 || stops.has(root) };
}

module.exports = { lastCommit, commit, stop, asText, NO_TERMINAL };
