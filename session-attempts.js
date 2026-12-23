'use strict';
// session-attempts.js: one task that several sessions try, each in a worktree of its
// own, until the user keeps one of them. What belongs together is kept here, so that
// every window shows the same, also after a restart.
//
// An attempt is its folder and not a session id: after /clear, a handoff or a new
// start another session goes on in the same folder, and it is the same attempt.
//
//   task     { id, name, folder, at, attempts }   folder: where the user wanted it tried
//   attempt  { n, tree, folder, branch, base, model, effort }
//            tree: the worktree; folder: where its session runs, the same or inside it;
//            base: the commit it began at, for "what did it change"
//
// The text of the task is not kept: it is in the transcripts. Nothing here merges,
// pushes or stops anything. Worktrees are made and removed by git-worktrees.js only,
// with all of its checks.

const path = require('path');
const { randomUUID } = require('crypto');
const { samePathKey } = require('./public/worktree-groups');
const { folderNameOf } = require('./public/branch-name');
const { withoutFolders } = require('./log-detail');

const KEY = 'sessionAttempts';
const MIN = 2;
const MAX = 4;
const NAME_MAX = 60;
const ROUNDS = 50;       // so often a task of one name is tried before it needs another name
const COUNTED = 200;     // new files whose lines are counted

const isText = (value) => typeof value === 'string' && value !== '';
const isHash = (value) => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
const tidyName = (name) => {
  const chars = Array.from(String(name ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim());
  return chars.length > NAME_MAX ? `${chars.slice(0, NAME_MAX - 1).join('').trim()}…` : chars.join('');
};
const word = (value) => (typeof value === 'string' ? value.replace(/\p{Cc}/gu, '').slice(0, 100) : '');

/** "Fix the login, please" → "fix-the-login-please": a few words, for a branch and a folder. */
function slugOf(name) {
  const words = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  let slug = '';
  for (const one of words) {
    if (slug && slug.length + one.length >= 32) break;
    slug += (slug && '-') + one.slice(0, 32);
  }
  return slug || 'task';
}

/** What is stored, whatever it is, as tasks. */
function cleanTasks(stored) {
  const tasks = [];
  for (const one of stored?.v === 1 && Array.isArray(stored.tasks) ? stored.tasks : []) {
    if (!isText(one?.id) || !/^[\w-]+$/.test(one.id) || tasks.some(({ id }) => id === one.id) || !isText(one.folder) || !Array.isArray(one.attempts)) continue;
    const attempts = one.attempts
      .filter((a) => Number.isInteger(a?.n) && isText(a.tree) && isText(a.folder) && isText(a.branch) && isHash(a.base))
      .map(({ n, tree, folder, branch, base, model, effort }) => ({ n, tree, folder, branch, base, model: word(model), effort: word(effort) }));
    if (attempts.length) tasks.push({ id: one.id, name: tidyName(one.name) || 'Task', folder: one.folder, at: Number(one.at) || 0, attempts });
  }
  return tasks;
}

/**
 * load(), save(value)     where the tasks are kept
 * changed(tasks)          tells the windows
 * worktrees               git-worktrees.js
 * check, remove           of git-worktrees-ipc.js: (folder, windowId, tree, …)
 * git, history            git.js, git-graph-service.js
 * sessionsIn(folder)      the ids of the sessions there, the one used last first
 * readSession(id)         { text, workedMs } of session-attempt-read.js, or null
 * tokensOf(ids)           { id: weighted tokens }, or null
 */
function createSessionAttempts({
  load, save, changed, worktrees, check, remove, git = require('./git'), history,
  sessionsIn, readSession, tokensOf, log, now = Date.now, newId = () => randomUUID().slice(0, 8),
}) {
  const list = () => cleanTasks(load());
  function store(tasks) {
    save({ v: 1, tasks });
    changed(tasks);
  }

  function find(id, n) {
    const task = list().find((one) => one.id === id);
    if (!task) throw new Error('These attempts do not stand together any more.');
    if (n === undefined) return { task };
    const attempt = task.attempts.find((one) => one.n === n);
    if (!attempt) throw new Error('This attempt is not there any more.');
    return { task, attempt };
  }

  const read = async (args, cwd) => (await git.runBounded([...git.GLOBAL_ARGS, ...args], cwd, { env: git.GIT_ENV })).stdout.replace(/\r?\n$/, '');

  function folderGiven(folder) {
    if (!isText(folder) || !path.isAbsolute(folder) || folder.includes('\0')) throw new Error('Choose a folder.');
    return folder;
  }

  // --- To begin ---

  /** { refs, from, open }: what it can start from, and how many files of the folder are not committed. open: null when unknown. */
  async function plan(folder) {
    const { refs, from } = await worktrees.plan(folderGiven(folder));
    if (!refs.length) throw new Error('The repository has no commit yet, so there is nothing to start from.');
    const [own, open] = await Promise.all([git.folderBranch(folder).catch(() => null), openFiles(folder).catch(() => null)]);
    const here = own?.branch && `refs/heads/${own.branch}`;
    return { refs, from: refs.includes(here) ? here : from, open };
  }

  async function openFiles(folder) {
    const tree = path.resolve(await read(['rev-parse', '--show-toplevel'], folder));
    const facts = await worktrees.details(tree, tree);
    if (facts.error || !Number.isInteger(facts.changed)) return null;
    return facts.changed + facts.untracked;
  }

  /** The first names that are all free, as branches and as folders. */
  function namesFor(slug, count, { refs, taken }) {
    // "fix-1/part" is in the way of "fix-1" as well: git keeps a branch in a file.
    const branches = new Set(refs.flatMap((ref) => [ref.toLowerCase(), ref.toLowerCase().split('/').slice(0, 3).join('/')]));
    for (let round = 1; round <= ROUNDS; round += 1) {
      const names = Array.from({ length: count }, (_, i) => `${slug}${round > 1 ? `-round${round}` : ''}-${i + 1}`);
      if (names.every((name) => !branches.has(`refs/heads/${name}`) && !taken.has(folderNameOf(name).toLowerCase()))) return names;
    }
    throw new Error('There are too many branches of this name already. Begin the text with other words.');
  }

  /** What is in the folder that new worktrees go into. */
  const entriesIn = async (folder) => new Set((await require('fs/promises').readdir(folder).catch(() => [])).map((name) => name.toLowerCase()));

  /**
   * Makes the worktrees, all or none. spec: { name, from, attempts: [{ model, effort }] }.
   * Answers the task. Its sessions are started by the page.
   */
  async function make(folder, { name, from, attempts } = {}) {
    folderGiven(folder);
    if (!Array.isArray(attempts) || attempts.length < MIN || attempts.length > MAX) throw new Error(`${MIN} to ${MAX} sessions can try it.`);
    const title = tidyName(name) || 'Task';
    const { refs, base: place } = await worktrees.plan(folder);
    const names = namesFor(slugOf(title), attempts.length, { refs, taken: await entriesIn(place) });
    // A folder inside the repository is the same folder inside each worktree.
    const inside = await read(['rev-parse', '--show-prefix'], folder);
    const id = newId();
    const at = now();
    const made = [];
    // Each is written down when it is there: when the app is closed before the last, they stand in the list.
    const withMade = () => [...list().filter((one) => one.id !== id), { id, name: title, folder, at, attempts: made }];
    let task;
    try {
      for (const [i, branch] of names.entries()) {
        const { path: tree } = await worktrees.add(folder, { name: branch, from, target: path.join(place, folderNameOf(branch)) });
        made.push({ n: i + 1, tree, folder: tree, branch, base: '', model: word(attempts[i]?.model), effort: word(attempts[i]?.effort) });
        made[i].base = await read(['rev-parse', '--verify', 'HEAD^{commit}'], tree);
        if (inside && await isFolder(path.join(tree, inside))) made[i].folder = path.join(tree, inside).replace(/[\\/]+$/, '');
        if (made.length < names.length) save({ v: 1, tasks: withMade() });
      }
      const tasks = withMade();
      task = tasks.at(-1);
      store(tasks);
    } catch (err) {
      try { if (list().some((one) => one.id === id)) save({ v: 1, tasks: list().filter((one) => one.id !== id) }); } catch (error) { log.warn(`[attempts] ${id} is still written down: ${error.message}`); }
      const left = [];
      for (const { tree } of made.reverse()) {
        const why = await worktrees.undo(tree).catch((error) => error.message);
        if (why) left.push(`${tree}\n${why}`);
      }
      throw left.length ? new Error(`${err.message}\n\nThis was made before that and is still there:\n${left.join('\n')}`) : err;
    }
    for (const { tree } of made) worktrees.settle(tree);
    log.info(`[attempts] ${task.id}: ${made.length} worktrees made`);
    return task;
  }

  const isFolder = (at) => require('fs/promises').stat(at).then((stat) => stat.isDirectory(), () => false);

  // --- To compare ---

  /** What one of them did so far. What cannot be read is null, and `error` says why the files are not known. */
  async function look(id, n) {
    const { attempt } = find(id, n);
    const ids = sessionsIn(attempt.folder);
    const [said, tokens, commits, facts, files] = await Promise.all([
      Promise.all(ids.map((one) => Promise.resolve(readSession(one)).catch(() => null))),
      ids.length ? Promise.resolve(tokensOf(ids)).catch(() => null) : null,
      read(['rev-list', '--count', `${attempt.base}..HEAD`, '--'], attempt.tree).then(Number, () => null),
      worktrees.details(attempt.tree, attempt.tree).catch(() => null),
      filesOf(attempt).catch((err) => ({ error: err.message })),
    ]);
    const known = said.filter((one) => one && !one.error);
    return {
      text: known.find((one) => one.text)?.text || '',
      workedMs: known.length ? known.reduce((sum, one) => sum + one.workedMs, 0) : null,
      tokens: tokens ? ids.reduce((sum, one) => sum + (tokens[one] || 0), 0) : null,
      commits, open: facts && !facts.error && Number.isInteger(facts.changed) ? facts.changed + facts.untracked : null,
      ...files,
    };
  }

  /** Everything that is another than at its beginning, committed or not. */
  async function filesOf({ tree, base }) {
    const { files, fileCount, filesCut, newUnknown } = await history.compare(tree, base, null);
    // git counts no lines of a file it does not know.
    for (const file of files.filter(({ status }) => status === 'untracked').slice(0, COUNTED)) file.insertions = (await git.countUntrackedInsertions(tree, [file])).insertions;
    return {
      files, fileCount, filesCut, ...(newUnknown ? { newUnknown } : {}),
      insertions: files.reduce((sum, file) => sum + file.insertions, 0), deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    };
  }

  const diff = (id, n, { path: file, oldPath = null } = {}) => {
    const { attempt } = find(id, n);
    return history.fileDiff(attempt.tree, { from: attempt.base, to: null, path: file, oldPath });
  };

  // --- To end ---

  /** Where git is asked about the others: the folder they were begun in can be gone, a worktree itself for one. */
  const askedIn = async ({ task, attempt }) => (await isFolder(task.folder) ? task.folder : attempt.tree);

  /** The worktrees of the others, as mergedOnes() of git-worktrees.js tells of some: those that can go, and why the rest stay. */
  async function others(id, n, by) {
    const { task, attempt } = find(id, n);
    const folder = await askedIn({ task, attempt });
    const looked = [];
    // One after the other: each look reads a whole folder.
    for (const { tree, branch } of task.attempts.filter((one) => one.n !== n)) {
      const seen = await check(folder, by, tree).catch((err) => { if (err.message === 'stopped') throw err; return { stays: [err.message] }; });
      looked.push({ path: tree, branch, commit: null, ...seen });
    }
    return { safe: looked.filter((one) => !one.stays.length), staying: looked.filter((one) => one.stays.length) };
  }

  async function removeOne(id, n, by, tree, seen) {
    const { task, attempt } = find(id, n);
    if (!task.attempts.some((one) => one.n !== n && one.tree === tree)) throw new Error('This worktree is none of the other attempts.');
    return remove(await askedIn({ task, attempt }), by, tree, seen);
  }

  /** They are ordinary sessions from now on. Nothing of them is touched. */
  function forget(id) {
    const tasks = list();
    if (tasks.some((one) => one.id === id)) store(tasks.filter((one) => one.id !== id));
    return {};
  }

  /** A worktree is gone, from here or from the Worktrees view. */
  function removed(tree) {
    const key = samePathKey(tree);
    const tasks = list();
    if (!tasks.some((task) => task.attempts.some((one) => samePathKey(one.tree) === key))) return;
    // It is gone all the same, and whoever removed it is not told otherwise.
    try {
      store(tasks.map((task) => ({ ...task, attempts: task.attempts.filter((one) => samePathKey(one.tree) !== key) })).filter((task) => task.attempts.length));
    } catch (err) { log.warn(`[attempts] ${tree} is gone, but still written down: ${err.message}`); }
  }

  return { list, plan, make, look, diff, others, removeOne, forget, removed };
}

/** The one channel of the page. Every answer is an object: { ok: true, … } or { ok: false, error }. */
function registerSessionAttempts({ ipcMain, ...parts }) {
  const { log, worktrees } = parts;
  const attempts = createSessionAttempts(parts);
  const actions = {
    list: () => ({ tasks: attempts.list() }),
    plan: (_by, folder) => attempts.plan(folder),
    make: async (_by, folder, spec) => ({ task: await attempts.make(folder, spec) }),
    look: (_by, id, n) => attempts.look(id, n),
    diff: (_by, id, n, file) => attempts.diff(id, n, file),
    others: (by, id, n) => attempts.others(id, n, by),
    remove: (by, id, n, tree, seen) => attempts.removeOne(id, n, by, tree, seen),
    forget: (_by, id) => attempts.forget(id),
    stop: (by) => { worktrees.stop(by); return {}; },
  };
  ipcMain.handle('session-attempts', async (event, action, ...args) => {
    try {
      if (!Object.hasOwn(actions, action)) throw new Error('Unknown action');
      return { ok: true, ...await actions[action](event.sender.id, ...args) };
    } catch (err) {
      if (err.message !== 'stopped') log.warn(`[attempts] ${action}: ${withoutFolders(err.message)}`);
      return { ok: false, error: err.message };
    }
  });
  return attempts;
}

module.exports = { createSessionAttempts, registerSessionAttempts, cleanTasks, slugOf, tidyName, KEY };
