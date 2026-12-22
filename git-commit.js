'use strict';
// git-commit.js: "Commit" in the Git tab: what `git commit` does with what is staged.
//
//   lastCommit(dir) → { id, short, subject, message, shared } or null before the first
//   commit(dir, { message, amend, seen }) → { changes, made, stale, failed, state, last }
//   stop(dir)       ends the commit that runs in this repository
//
// seen: { path, code, oldPath, inIndex } of every file that was staged in the list
// on screen. Another set by now: `stale`, and nothing is committed.
// amend: the id of the commit to replace, or null. shared: a remote branch has it,
// as far as this computer knows; then it is not replaced.
// made: { id, short, subject, differs }. differs: files that went in otherwise than
// they were staged, which a hook can do, and another git while the hooks run.
// failed: { why, output }, with what git and the hooks printed.
// state: as in git-stage.js, unless it is stale. last: the new commit as lastCommit() has it.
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
const { indexStamp } = require('./git-place');
const { inTurn, committing, notWhileCommitting, indexFree, lockFile, lockedError } = require('./git-stage');

const COMMIT_TIMEOUT_MS = 30 * 60_000; // hooks can run all tests of a project
const MAX_MESSAGE = 1024 * 1024;
const MAX_LIST_BYTES = 64 * 1024 * 1024;
const NOT_DONE = 'nothing was committed';
// These run before the commit is made, and can stage files.
const HOOKS_BEFORE = ['pre-commit', 'prepare-commit-msg', 'commit-msg'];
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const look = async (root, args, more) => (await git.runBounded([...git.GLOBAL_ARGS, ...args], root, { env: git.GIT_ENV, ...more })).stdout;

/**
 * The last commit with its parents, or null before the first one. withFiles: also `files`, what it changed
 * from its parent as committedFiles() says it, and `short` is as long as `id` then: git shortens both or none.
 */
async function headOf(root, { withFiles = false } = {}) {
  const raw = withFiles ? ['--root', '-z', ...RAW] : [];
  // --ignore-missing: before the first commit it says nothing, and does not fail.
  const out = await look(root, ['log', '-1', '--ignore-missing', '--no-color', '--no-notes', ...raw, '--format=%H%x00%h%x00%P%x00%s%x00%B%x00', 'HEAD', '--'], withFiles ? { maxBytes: MAX_LIST_BYTES } : {});
  if (!out.trim()) return null;
  const [id, short, parents, subject, message, ...rest] = out.split('\0'); // a message holds no NUL
  return { id, short, parents, subject, message: message.trimEnd(), ...withFiles && { files: filesFrom(rest.join('\0').replace(/^[\0\n]+/, '')) } };
}

/** The last commit when no remote branch has it, or ''. */
const unsharedHead = async (root) => (await look(root, ['rev-list', '--max-count=1', 'HEAD', '--not', '--remotes', '--'])).trim();

/** Whether a remote branch has it, as of the last fetch or push. */
const isShared = async (root, id) => !(await look(root, ['rev-list', '--max-count=1', id, '--not', '--remotes', '--'])).trim();

async function lastCommit(dir) {
  // Without an answer it counts as shared, and is not replaced.
  const [head, unshared] = await Promise.all([headOf(dir), unsharedHead(dir).catch(() => '')]);
  if (!head) return null;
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

const RAW = ['--raw', '--no-renames', '--no-abbrev', '--ignore-submodules=none'];
/** The same for what is different in commit `id` from commit `before`. */
const committedFiles = async (root, before, id) => filesFrom(await look(root, ['diff-tree', '-r', '-z', ...RAW, before, id, '--'], { maxBytes: MAX_LIST_BYTES }));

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
async function prepare(dir, { message, amend, seen }, options, tries = 3) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('A commit needs a message');
  if (message.length > MAX_MESSAGE || message.includes('\0')) throw new Error('This message is too long, or not text');
  if (!Array.isArray(seen) || !seen.every(isSeen)) throw new Error('This is not a list of files');
  const ownPlace = await git.placeOf(dir);
  const stamp = await indexStamp(ownPlace);
  const { root, place, head, changes, off, leftOff } = await git.changedFiles(dir);
  notWhileCommitting(root);
  if (changes.some(change => change.status === 'conflicted')) throw new Error('Some files have a conflict. Solve it first.');
  const operation = git.gitOperation(place.gitDir);
  if (operation && operation !== 'bisect') throw new Error(`A ${operation} is in progress in this repository, and a commit would be a part of it. Finish it in a terminal.`);
  const staged = changes.filter(isStaged);
  if (stagedKey(staged) !== stagedKey(seen)) return { root, stale: true, changes };
  if (!staged.length && !amend) throw new Error('Nothing is staged');
  let before = head.oid ? { id: head.oid } : null;
  if (amend) {
    if (before?.id !== amend) return { root, stale: true, changes };
    let shared;
    [before, shared] = await Promise.all([headOf(root), isShared(root, amend)]);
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
  // A session's git came between the look and this: look again. Its commit must not be the one that is amended.
  const moved = !!amend && (await look(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { allowExitCodes: [1] })).trim() !== amend;
  if (moved || await indexStamp(ownPlace) !== stamp) return tries > 1 ? prepare(dir, { message, amend, seen }, options, tries - 1) : { root, stale: true, changes };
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
  if (err.timedOut) return stopped ? 'It was stopped, and nothing was committed.' : 'It took longer than 30 minutes and was ended. Nothing was committed.';
  if (/index\.lock.*File exists/.test(err.message)) return lockedError(await lockFile(root), NOT_DONE).message;
  if (/failed to write commit object/.test(err.stderr) && /sign|passphrase|pinentry|secret key|private key/i.test(err.stderr)) {
    return 'Nothing was committed: the signature could not be made. If the key asks for a passphrase, a terminal is needed: commit there.';
  }
  return 'Nothing was committed. This is what Git and the hooks said:';
}

const stops = new Map(); // root → what ends the commit there

async function commit(dir, request, options) {
  const amend = request?.amend || null;
  const ready = await inTurn(() => prepare(dir, { ...request, amend }, options));
  const { root, staged, before, args } = ready;
  if (ready.stale) return { changes: ready.changes, made: null, stale: true };
  try {
    let error = null;
    let stopped = false;
    await git.runBounded(args, root, {
      env: { ...NO_TERMINAL, SSH_ASKPASS: process.env.SSH_ASKPASS || 'false' }, input: request.message, timeout: options?.timeoutMs || COMMIT_TIMEOUT_MS, hooks: true,
      onStart: (stop) => stops.set(root, () => { stopped = true; stop(); }),
    }).catch((err) => { error = err; });
    stops.delete(root);
    // Not what git said counts, but what is there: a hook that runs after the commit can fail or hang too.
    const [now, state, unshared] = await Promise.all([headOf(root, { withFiles: !amend }), git.stateAfter(dir), unsharedHead(root).catch(() => '')]);
    const { changes } = state;
    const parents = amend ? before.parents : before?.id || '';
    const isOurs = !!now && now.id !== before?.id && now.parents === parents
      && (!error || now.message.includes(request.message.trim().split(/\r?\n/)[0].trimEnd()));
    if (error && !isOurs) return { changes, state, made: null, failed: { why: await refused(root, error, { stopped }), output: asText(error.stderr) } };
    // Without an error and not the last one: a session has made another since.
    const short = isOurs && (state.commits.find(({ hash }) => hash === now.id)?.shortHash || now.id.slice(0, 7));
    const made = isOurs ? { id: now.id, short, subject: now.subject, differs: differences(stagedFiles(staged), now.files || await committedFiles(root, before.id, now.id)) }
      : { id: '', short: '', subject: request.message.trim().split(/\r?\n/)[0], differs: [] };
    const after = error ? { why: 'The commit is made, but a hook that runs after it did not end well:', output: asText(error.stderr) } : undefined;
    const last = isOurs ? { id: now.id, short, subject: now.subject, message: now.message, shared: unshared !== now.id } : null;
    return { changes, state, made, last, failed: after };
  } finally {
    stops.delete(root);
    committing.delete(root);
  }
}

async function stop(dir) {
  const { root } = await git.placeOf(dir);
  stops.get(root)?.();
  return { stopped: stops.has(root) };
}

module.exports = { lastCommit, commit, stop, asText };
