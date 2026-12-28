'use strict';
// git-worktrees.js: the worktrees of a repository, for the Worktrees view of the
// Git tab: what each one holds, and which can go without anything being lost.
//
//  - Looking is done as in git-graph-service.js: no lock, no hook, no program a
//    repository names, only a few gits at once, each with a limit.
//  - A worktree goes only through "git worktree remove" without --force, and only
//    after check() has found nothing against it, right before. git looks for
//    changed and untracked files itself; what it does not look for is looked for
//    here: a session that runs in it, a link that leads out of it (older versions
//    of git for Windows, 2.39 among them, go through a junction and delete what is
//    behind it),
//    another repository or worktree inside, commits that are on no branch, and
//    files git was told not to compare.
//  - The branch always stays, and nothing here runs unasked.
//  - The paths come from the repository, which somebody else may have made. One on
//    another network share is not touched, nor one behind a link to a share: asking
//    for it would sign in there.

const fsp = require('fs/promises');
const path = require('path');
const { Worker } = require('worker_threads');
const { withFilterArgs } = require('./git-filters');
const { withOwnStore } = require('./git-lfs-store');
const { worktreePlace, headStamp, indexStamp } = require('./git-place');
const { fileKey } = require('./file-identity');
const networkLink = require('./network-link');
const { withoutFolders } = require('./log-detail');
const { beginWorktree } = require('./unfinished');
const { branchesOf } = require('./git-refs');
const { branchNameProblem } = require('./public/branch-name');

const GITS_AT_ONCE = 6;      // as LIMITS.processes in git-graph-service.js
const CHECKS_AT_ONCE = 2;    // each one reads a whole folder
const CHANGE_TIMEOUT_MS = 10 * 60_000;
const MB = 1024 * 1024;
const MAX_INDEX_BYTES = 64 * MB;
const MAX_LIST_BYTES = 64 * MB;
const NAMED = 3;
const IGNORED_NAMED = 10;
const QUESTIONS_KEPT = 500;
const COMMITS_KEPT = 5000;
const ALONE_BYTES = 4 * MB; // some 40,000 commits that are not pushed
const WALKER = path.join(__dirname, 'workers', 'walk-folder.js');

// --- Words ---

const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** "a, b, c and 4 more". total: how many there are, when `names` are not all. */
function named(names, total = names.length) {
  const shown = names.slice(0, NAMED).map((name) => (name.length > 80 ? '…' + name.slice(-79) : name));
  return shown.join(', ') + (total > shown.length ? ` and ${total - shown.length} more` : '');
}
const OPERATIONS = { am: 'A series of patches (git am)', sequence: 'A series of cherry-picks or reverts', rebase: 'A rebase', merge: 'A merge', 'cherry-pick': 'A cherry-pick', revert: 'A revert', bisect: 'A bisect' };

// What Git ignores is deleted with a worktree. The question has room for a few
// names, so what nobody can make again comes first, and what a program makes last.
const PACKAGES = /^(?:.*?\/)?(?:node_modules|\.?venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.tox|\.gradle|\.next|\.nuxt|\.turbo|\.parcel-cache)\//;
const RANKS = [
  [/(^|\/)\.env[^/]*\/?$|\.(env|db3?|sqlite3?|mdb|key|pem|pfx|p12|sql|dump|bak)(-\w+)?$|(^|\/)(secret|credential)[^/]*\/?$|\.local(\.[^/]*)?$/i, 0],
  [PACKAGES, 3], [/(^|\/)(dist|build|out|target|coverage|bin|obj|\.cache)\//, 3],
  [/\.(log|tmp|pyc|o|obj|class|tsbuildinfo)$|(^|\/)(\.DS_Store|Thumbs\.db)$/i, 2],
];
const rankOf = (name) => (RANKS.find(([is]) => is.test(name)) || [null, 1])[1];
/** A folder of packages is one name, also where Git lists each file in it. */
function ignoredOnes(names) {
  const all = [...new Set(names.map((name) => PACKAGES.exec(name)?.[0] || name))];
  return all.map((name) => [rankOf(name), name]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).map(([, name]) => name);
}

/** What speaks against removing a worktree, as sentences. facts: what describe() found, as far as it is known. */
function reasonsToStay(entry, facts = {}) {
  if (entry.main) return ['This is the main folder of the repository.'];
  if (entry.gone) return ['Its folder is gone already.'];
  if (entry.foreign) return ['It is on another network folder, where Switchboard does not look.'];
  const why = [];
  const { running = 0, tasks = [], schedules = [] } = entry.sessions || {};
  if (running) why.push(running === 1 ? 'A session is running in it.' : `${running} sessions are running in it.`);
  if (tasks.length) why.push(`${tasks.length === 1 ? 'A task is' : 'Tasks are'} running in it: ${named(tasks)}.`);
  if (schedules.length) why.push(`${schedules.length === 1 ? 'A scheduled task starts' : 'Scheduled tasks start'} in it: ${named(schedules)}. Turn ${schedules.length === 1 ? 'it' : 'them'} off first.`);
  if (entry.locked !== null) why.push(`It is locked${entry.locked ? `: “${entry.locked.slice(0, 200)}”` : ''}. “git worktree unlock” in a terminal opens it.`);
  if (facts.error) why.push(`Git could not read it: ${facts.error}`);
  if (facts.changed) why.push(`${count(facts.changed, 'file is', 'files are')} not committed: ${named(facts.changedNames, facts.changed)}.`);
  if (facts.untracked) why.push(`${count(facts.untracked, 'file is', 'files are')} not tracked by Git: ${named(facts.untrackedNames, facts.untracked)}.`);
  if (!entry.branch && facts.only !== 0 && !facts.error) {
    why.push(facts.only ? `${count(facts.only, 'commit is', 'commits are')} on no branch and would be lost.` : 'It is on no branch, and Git could not say whether its commits are on another one.');
  }
  return why;
}

// --- Reading git's output ---

/** The records of "worktree list --porcelain". git names the main one first. */
function parseList(output, end) {
  const entries = [];
  let entry = null;
  for (const line of output.split(end)) {
    if (!line) { entry = null; continue; }
    const at = line.indexOf(' ');
    const [key, value] = at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + 1)];
    if (key === 'worktree') {
      entry = { path: path.resolve(value), given: value, main: !entries.length, head: '', branch: '', bare: false, locked: null, gone: false };
      entries.push(entry);
    } else if (!entry) continue;
    else if (key === 'HEAD') entry.head = /^0+$/.test(value) ? '' : value;
    else if (key === 'branch') entry.branch = value.replace(/^refs\/heads\//, '');
    else if (key === 'bare') entry.bare = true;
    else if (key === 'locked') entry.locked = value;
    else if (key === 'prunable') entry.gone = true;
  }
  return entries;
}

const isMissing = (file) => fsp.lstat(file).then(() => false, (err) => err.code === 'ENOENT' || err.code === 'ENOTDIR');
const isBehindLink = (name) => { const { root } = path.parse(name); return networkLink.leadsToNetwork(root, name.slice(root.length)); };
/** One key for the spellings of a folder: a mapped Z:\App is \\nas\app, whatever its case. A share is not asked (fileKey). */
const folderKey = (name, host) => fileKey((host?.platform === 'win32' ? path.win32 : path).normalize(name), host);
const shareOf = (name) => (/^[\\/]{2}/.test(name) ? name.split(/[\\/]+/).slice(1, 3).join('/').toLowerCase() : '');

const anyone = async () => {}; // no checkout of its own is asked for

/** Run a few of them at a time. */
async function some(items, atOnce, work) {
  const left = [...items.entries()];
  const results = Array(items.length);
  const take = async () => { for (let next = left.shift(); next; next = left.shift()) results[next[0]] = await work(next[1]); };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, take));
  return results;
}

const ORIGIN_HEAD = 'refs/remotes/origin/HEAD';
/** What refsOf() answers. ids: ref → its commit; first: the ref that origin/HEAD names. */
function withMain(ids, first = '') {
  const placesOf = (name) => [`refs/heads/${name}`, `refs/remotes/origin/${name}`].filter((ref) => ids.has(ref));
  const main = [first.replace('refs/remotes/origin/', ''), 'main', 'master'].find((name) => name && placesOf(name).length) || '';
  return { refs: [...ids.keys()], ids, main, mainRefs: main ? placesOf(main) : [] };
}

/**
 * git                    git.js
 * uses()                 [{ id, folder, running, working, at }] of every session the app knows; at: when it was used last, in ms. One can be there twice, with two folders
 * tasks()                [{ label, projectPath }] of the tasks that run
 * schedules()            the same of the scheduled tasks that are turned on and have a folder of their own
 * unsaved()              a promise of the files with text that was typed in the app and not saved, by their paths
 * withoutWatches(top, act)   runs act() while the app watches nothing below `top` (file-watch.js)
 * onRemoved(path)        a worktree is gone
 */
function createGitWorktrees({ git = require('./git'), uses = () => [], tasks = () => [], schedules = () => [], unsaved = async () => [], withoutWatches = (_top, act) => act(), onRemoved = async () => {}, log }) {
  let running = 0;
  const waiting = [];
  async function read(args, cwd, options) {
    if (running >= GITS_AT_ONCE) await new Promise((resolve) => waiting.push(resolve));
    else running += 1;
    try {
      return await withOwnStore(args, (all) => git.runBounded([...git.GLOBAL_ARGS, ...all], cwd, { env: git.GIT_ENV, ...options }));
    } finally {
      const next = waiting.shift();
      if (next) next(); // it takes over this place
      else running -= 1;
    }
  }
  /** Output that is only right as a whole. */
  async function text(args, cwd, options) {
    const { stdout, truncated } = await read(args, cwd, options);
    if (truncated) throw new Error('Git lists more here than Switchboard can read. “git worktree list” in a terminal lists it.');
    return stdout;
  }

  // --- The list ---

  const lists = new Map(); // folder → its entries, as list() found them last

  async function entriesOf(folder) {
    const ask = (...more) => text(['worktree', 'list', '--porcelain', ...more], folder);
    let entries;
    try { entries = parseList(await ask('-z'), '\0'); } catch (err) {
      if (err.code !== 129) throw err; // 129: a git before 2.36 does not know -z
      entries = parseList(await ask(), /\r?\n/);
    }
    if (!entries.length) throw new Error('Git lists no worktree of this repository. Read the list again.');
    const home = shareOf(entries[0].path);
    const homeIsBehind = !home && isBehindLink(entries[0].path);
    await Promise.all(entries.map(async (entry) => {
      const share = shareOf(entry.path);
      entry.foreign = share ? share !== home : !homeIsBehind && isBehindLink(entry.path);
      // An older git does not say that a folder is gone.
      if (!entry.main && !entry.foreign && entry.locked === null) entry.gone ||= await isMissing(path.join(entry.path, '.git'));
      if (entry.locked !== null) entry.absent = !entry.foreign && await isMissing(entry.path);
    }));
    addSessions(entries);
    return entries;
  }

  /** Finds the entry a folder is in, or null. A folder in a worktree that lies in the main folder is not the main folder's. */
  function finderOf(entries) {
    const keys = new Map();
    const keyOf = (name) => { if (!keys.has(name)) keys.set(name, folderKey(name)); return keys.get(name); };
    const places = entries.filter((entry) => !entry.foreign).map((entry) => ({ entry, key: keyOf(entry.path) })).sort((a, b) => b.key.length - a.key.length);
    return (folder) => {
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) return null;
      const key = keyOf(folder);
      return places.find((place) => key === place.key || (key.startsWith(place.key) && /[\\/]/.test(key[place.key.length])))?.entry || null;
    };
  }

  /** The sessions and tasks of each. atRest: ids of sessions that do not count as running, for they are stopped before anything goes. One that works counts all the same. */
  function addSessions(entries, atRest = new Set()) {
    for (const entry of entries) if (!entry.foreign) entry.sessions = { count: 0, running: 0, at: 0, tasks: [] };
    const find = finderOf(entries);
    const placeOf = (folder) => find(folder)?.sessions;
    const seen = new Set(); // one session with two folders in the same worktree is one
    for (const { id, folder, running: runs, working, at } of uses()) {
      const entry = find(folder);
      if (!entry) continue;
      const { sessions } = entry;
      const key = id === undefined ? null : `${id}\n${entry.path}`;
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      sessions.count += 1;
      if (runs && (working || !atRest.has(id))) sessions.running += 1;
      if (working) sessions.working = (sessions.working || 0) + 1; // for git-land.js: one that rests at its prompt writes nothing
      sessions.at = Math.max(sessions.at, at || 0);
    }
    for (const { label, projectPath } of tasks()) placeOf(projectPath)?.tasks.push(label);
    for (const { label, projectPath } of schedules()) {
      const place = placeOf(projectPath);
      if (place) (place.schedules ||= []).push(label);
    }
  }

  const told = new Map(); // hash → { at, subject }: a commit never says something else
  /** hash → { at, subject } of the last commits. One git for all that are not known, or none. */
  async function commitsOf(entries, cwd) {
    if (told.size > COMMITS_KEPT) told.clear(); // before it is looked at: then all of these are asked for
    const hashes = [...new Set(entries.map((entry) => entry.head).filter(Boolean))].filter((hash) => !told.has(hash));
    if (hashes.length) for (const [hash, commit] of await askCommits(hashes, cwd)) told.set(hash, commit);
    return new Map(entries.filter(({ head }) => told.has(head)).map(({ head }) => [head, told.get(head)]));
  }
  async function askCommits(hashes, cwd) {
    const { stdout } = await read(['log', '--stdin', '--no-walk=unsorted', '--ignore-missing', '-z', '--no-color', '--no-notes', '--format=tformat:%H%x00%ct%x00%<(200,trunc)%s'],
      cwd, { input: hashes.join('\n') + '\n' });
    const fields = stdout.split('\0');
    const found = new Map();
    for (let i = 0; i + 2 < fields.length; i += 3) found.set(fields[i], { at: Number(fields[i + 1]) * 1000, subject: fields[i + 2].trimEnd() });
    return found;
  }

  /** What can be told of all of them with two gits. */
  async function list(folder) {
    const entries = await entriesOf(folder);
    const commits = await commitsOf(entries, folder).catch((err) => { log.warn(`[worktrees] the last commits are not known: ${withoutFolders(err.message)}`); return new Map(); });
    lists.set(folder, entries);
    return entries.map((entry) => ({ ...entry, commit: commits.get(entry.head) || null, stays: reasonsToStay(entry, { only: 0 }) }));
  }

  const toldOf = (lost) => ({ lost: lost.length, lostNames: lost.slice(0, NAMED) });
  const knows = (folder, target) => (lists.get(folder) || []).some((entry) => entry.path === target && !entry.foreign);
  function entryIn(entries, target) {
    // The folder of a session can be spelled in another way than git spells it.
    const entry = entries.find((one) => one.path === target) || (typeof target === 'string' && path.isAbsolute(target) && entries.find((one) => folderKey(one.path) === folderKey(target)));
    if (!entry) throw new Error('This worktree is not in the list any more');
    return entry;
  }

  // --- One of them ---

  /**
   * Its files, as "git status" tells of them. ignored: those too that git was told to ignore. names: all that are not committed.
   * fresh: the config is read in any case, as before one is removed or merged into. isLast: as in git-filters.js.
   */
  async function filesOf(dir, { ignored = false, fresh = ignored, isLast = false } = {}) {
    // With core.ignorecase from a repository that came from Windows, git takes a new A.txt for a.txt and tells nothing of it.
    const byCase = process.platform === 'linux' ? ['-c', 'core.ignorecase=false'] : [];
    const ask = (off, ...more) => read([...off, ...byCase, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=dirty', ...(ignored ? ['--ignored=matching'] : []), ...more], dir);
    const out = await withFilterArgs(read, dir, await worktreePlace(dir), { fresh, isLast }, (off) => ask(off).catch((err) => {
      if (!git.MISSING.test(err.message)) throw err;
      return ask(off, '--no-renames'); // a partial clone: git.js readStatus
    }));
    const changes = git.parsePorcelain(out.stdout);
    if (out.truncated) changes.pop(); // its name can be cut short
    const names = (is) => changes.filter(is).map((change) => change.path);
    const [changed, untracked, given] = [names(({ code }) => code !== '??' && code !== '!!'), names(({ code }) => code === '??'), names(({ code }) => code === '!!')];
    const left = ignoredOnes(given);
    return {
      names: [...changed, ...untracked], changed: changed.length, changedNames: changed.slice(0, NAMED), untracked: untracked.length, untrackedNames: untracked.slice(0, NAMED),
      ignored: left.length, ignoredNames: left.slice(0, IGNORED_NAMED), ignoredAll: left, cut: out.truncated,
    };
  }

  /** How many commits are on no other branch, on no tag and not pushed. */
  async function onlyHere({ head, branch }, cwd) {
    if (!head) return 0;
    return Number(await text(['rev-list', '--count', head, '--not', ...(branch ? [`--exclude=${branch}`] : []), '--branches', '--remotes', '--tags', '--'], cwd));
  }

  /**
   * The same for all of them, for the list: a function of an entry, null for one that has to be asked about by itself.
   * One git names every commit that is at no remote and on no tag, and whose it is follows from their parents.
   */
  async function onlyInEach(entries, cwd) {
    const loose = entries.filter((entry) => entry.head && !entry.branch);
    const [{ ids }, { stdout, truncated }] = await Promise.all([refsSeen(cwd),
      read(['rev-list', '--topo-order', '--parents', '--ignore-missing', '--branches', '--stdin', '--not', '--remotes', '--tags', '--'], cwd, { input: loose.map(({ head }) => `${head}\n`).join(''), maxBytes: ALONE_BYTES })]);
    if (truncated) return () => null;
    const MANY = Symbol('several branches');
    const owner = new Map(); // commit → the one branch that has it, or MANY
    const from = new Map();  // commit → the worktrees without a branch that have it
    const own = (id, name) => owner.set(id, owner.has(id) && owner.get(id) !== name ? MANY : name);
    const come = (id, ones) => from.set(id, from.has(id) ? new Set([...from.get(id), ...ones]) : ones);
    for (const [ref, id] of ids) if (ref.startsWith('refs/heads/')) own(id, ref.slice('refs/heads/'.length));
    for (const entry of loose) come(entry.head, new Set([entry]));
    const counts = new Map();
    const add = (whose) => counts.set(whose, (counts.get(whose) || 0) + 1);
    // Children come before their parents.
    for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
      const [id, ...parents] = line.split(' ');
      const [name, ones] = [owner.get(id), from.get(id)];
      if (name === undefined) ones?.forEach(add); else if (name !== MANY) add(name);
      for (const parent of parents) { if (name !== undefined) own(parent, name); if (ones) come(parent, ones); }
    }
    // A branch that has moved since the list was made is not the one that was counted.
    return (entry) => (!entry.branch ? counts.get(entry) || 0 : ids.get(`refs/heads/${entry.branch}`) === entry.head ? counts.get(entry.branch) || 0 : null);
  }
  const alone = new WeakMap(); // the entries of a list → onlyInEach() of them

  /** onlyHere() as part of a look at all of a list. */
  async function onlySeen(entry, entries, cwd) {
    if (!entry.head) return 0;
    if (entries.length > 2) {
      if (!alone.has(entries)) alone.set(entries, onlyInEach(entries, cwd).catch(() => () => null));
      const found = (await alone.get(entries))(entry);
      if (found !== null) return found;
    }
    return onlyHere(entry, cwd);
  }

  /** "HEAD" of a worktree whose folder is gone, as the main folder calls it. */
  async function headOfGone(entry, main) {
    const top = path.join(path.resolve(main, (await text(['rev-parse', '--git-common-dir'], main)).replace(/\r?\n$/, '')), 'worktrees');
    for (const id of await fsp.readdir(top)) {
      const file = await fsp.readFile(path.join(top, id, 'gitdir'), 'utf8').catch(() => '');
      if (file && path.dirname(path.resolve(top, id, file.replace(/\r?\n$/, ''))) === entry.path) return `worktrees/${id}/HEAD`;
    }
    throw new Error('Git has this worktree on its list, but nothing about its branch any more.');
  }

  /**
   * The commits that go with a worktree: only the history of its own HEAD (the
   * reflog) still has them. One made on no branch before another was checked out
   * is there and nowhere else. What a branch, a tag, a stash or their history
   * has is not among them.
   */
  async function lostWith(entry, main) {
    const [ref, cwd] = entry.gone ? [await headOfGone(entry, main), main] : ['HEAD', entry.path];
    // refs/worktree/ is each worktree's own, and goes with it as well. Without its folder nobody can ask for them.
    const [past, own] = await Promise.all([
      text(['rev-list', '--walk-reflogs', '--ignore-missing', ref, '--'], cwd),
      entry.gone ? '' : text(['for-each-ref', '--format=%(objectname)', 'refs/worktree/'], cwd),
    ]);
    const hashes = [...new Set(`${past}\n${own}`.split(/\r?\n/).filter(Boolean))];
    if (!hashes.length) return [];
    // --single-worktree: the HEAD of the main folder counts, that of a worktree does not.
    const out = await text(['log', '--stdin', '--ignore-missing', '--single-worktree', '-z', '--no-color', '--no-notes', '--format=tformat:%h %<(80,trunc)%s', '--not', '--all', '--reflog'],
      main, { input: hashes.join('\n') + '\n' });
    return out.split('\0').filter(Boolean).map((line) => line.trimEnd());
  }

  /** main: the main folder. For one without a folder also the commits that go when it is forgotten. */
  async function describe(entry, cwd, main, options, countOnly = () => onlyHere(entry, cwd)) {
    if (entry.foreign || entry.absent || entry.bare) return { changed: 0, untracked: 0, only: null };
    const only = countOnly().catch(() => null);
    try {
      const { names, ...files } = entry.gone ? { changed: 0, untracked: 0 } : await filesOf(entry.path, options);
      return { ...files, only: await only, ...entry.gone && toldOf(await lostWith(entry, main)) };
    } catch (err) {
      return { error: err.message, only: await only };
    }
  }

  /** What takes a look into one: { changed, untracked, only, stays, … }. only: null when it is not known. */
  async function details(folder, target) {
    const entries = lists.get(folder) || await entriesOf(folder);
    const entry = entryIn(entries, target);
    const { ignoredAll, ...facts } = await describe(entry, folder, entries[0].path, {}, () => onlySeen(entry, entries, folder));
    return { ...facts, stays: reasonsToStay(entry, facts) };
  }

  // --- Looking through a folder ---

  const walks = new Map(); // worker → who asked
  function walk(folder, { sizes = false, by = null } = {}) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WALKER, { workerData: { folder, sizes } });
      walks.set(worker, by);
      const end = (settle, value) => { walks.delete(worker); settle(value); };
      worker.once('message', ({ found, error }) => (error ? end(reject, new Error(error)) : end(resolve, found)));
      worker.once('error', (err) => end(reject, err));
      worker.once('exit', () => end(reject, new Error('stopped')));
    });
  }
  const stops = new Map(); // who asked → how often they closed their view
  /** Throws once the view of `by` is closed. Asked between two steps of a long look: a git that runs goes on to its end. */
  function untilStopped(by) {
    const before = stops.get(by);
    return () => { if (by !== null && stops.get(by) !== before) throw new Error('stopped'); };
  }
  /** The view of `by` is closed: nobody waits for these any more. */
  function stop(by) {
    stops.set(by, (stops.get(by) || 0) + 1);
    for (const [worker, who] of walks) if (who === by) worker.terminate();
  }

  async function size(folder, target, by) {
    const entry = entryIn(lists.get(folder) || await entriesOf(folder), target);
    if (entry.foreign || entry.gone) throw new Error('The folder of this worktree is not on this computer, so it has no size.');
    const { bytes, unread } = await walk(entry.path, { sizes: true, by });
    return { bytes, partly: unread.length > 0 };
  }

  // --- May it go? ---

  /** Files git was told not to compare, and that are there: a change in one shows nowhere. */
  async function unwatchedFiles(dir) {
    const out = await text(['ls-files', '-v', '-z'], dir, { maxBytes: MAX_INDEX_BYTES });
    const marked = out.split('\0').filter((line) => /^[a-zS] /.test(line)).map((line) => line.slice(2));
    const there = await some(marked, 20, async (name) => !(await isMissing(path.join(dir, name))));
    return marked.filter((_, i) => there[i]);
  }

  /** What is not finished in the folder with this git directory: a key of OPERATIONS, or null. */
  async function operationIn(gitDir) {
    const operation = git.gitOperation(gitDir);
    if (operation === 'rebase' && !(await isMissing(path.join(gitDir, 'rebase-apply', 'applying')))) return 'am';
    // Between two commits of a series there is no CHERRY_PICK_HEAD, only the list of what is still to come.
    return operation || (await isMissing(path.join(gitDir, 'sequencer', 'todo')) ? null : 'sequence');
  }

  /** What reasonsToStay does not know: all that takes longer. */
  async function deepReasons(entry, entries, by, goOn) {
    const dir = entry.path;
    const [own, ownCommon, common] = (await Promise.all([
      text(['rev-parse', '--absolute-git-dir'], dir), text(['rev-parse', '--git-common-dir'], dir), text(['rev-parse', '--git-common-dir'], entries[0].path),
    ])).map((out, i) => path.resolve(i < 2 ? dir : entries[0].path, out.replace(/\r?\n$/, '')));
    if (fileKey(ownCommon) !== fileKey(common) || fileKey(own) === fileKey(common)) return ['The folder belongs to another repository.'];
    const why = [];
    const key = fileKey(dir);
    const inside = entries.filter((other) => other !== entry && !other.foreign && !other.gone && fileKey(other.path).startsWith(key + path.sep));
    if (inside.length) why.push(`${inside.length === 1 ? 'Another worktree is' : 'Other worktrees are'} inside it: ${named(inside.map((other) => path.relative(dir, other.path)))}.`);
    const operation = await operationIn(own);
    if (operation) why.push(`${OPERATIONS[operation]} is not finished in it.`);
    if (!(await isMissing(path.join(dir, '.gitmodules')))) why.push('It has submodules, and Git does not remove a worktree with those.');
    const unwatched = await unwatchedFiles(dir);
    if (unwatched.length) why.push(`Git was told not to look for changes in ${count(unwatched.length, 'file')}: ${named(unwatched)}.`);
    if (why.length) return why; // the rest reads the whole folder
    goOn();
    const { links, mounts, repositories, unread, inner } = await walk(dir, { by });
    entry.inner = inner;
    if (links.length) why.push(`It has a link that leads out of it: ${links[0]}. What is behind it could be deleted too. Remove the link first.`);
    if (mounts.length) why.push(`Another disk or folder is mounted in it: ${mounts[0]}. What is there would be deleted too. Unmount it first.`);
    if (repositories.length) why.push(`Another repository is inside it: ${repositories[0]}.`);
    if (unread.length) why.push(`This part of it cannot be read: ${unread[0]}.`);
    return why;
  }

  /** Text that is only in an editor of the app goes nowhere once its file is gone. */
  async function unsavedIn(entry, entries) {
    const find = finderOf(entries);
    const names = [...new Set(await unsaved())].filter((file) => find(file) === entry).map((file) => path.relative(entry.path, file));
    return names.length ? [`Text that you typed in Switchboard is not saved: ${named(names)}.`] : [];
  }

  async function checkEntry(entry, entries, by, goOn = untilStopped(by)) {
    goOn();
    const first = reasonsToStay(entry, { only: 0 });
    if (!first.length) first.push(...await unsavedIn(entry, entries));
    if (first.length) return { stays: first };
    const { ignoredAll, ...facts } = await describe(entry, entries[0].path, entries[0].path, { ignored: true });
    goOn();
    const stays = reasonsToStay(entry, facts);
    if (!stays.length && facts.cut) stays.push('It has too many files to look at.');
    if (!stays.length) stays.push(...await deepReasons(entry, entries, by, goOn));
    if (stays.length) return { ...facts, stays };
    const lost = await lostWith(entry, entries[0].path);
    return { ...facts, ...toldOf(lost), stays, goes: new Set([...lost, ...ignoredAll]) };
  }

  // What each question named, for the removal that follows it. The page gets a number.
  const questions = new Map();
  let lastQuestion = 0;
  function asked({ goes, ...rest }) {
    if (!goes) return rest;
    questions.set(++lastQuestion, goes);
    if (questions.size > QUESTIONS_KEPT) questions.delete(questions.keys().next().value);
    return { ...rest, question: lastQuestion };
  }

  /**
   * { stays, branch, head, sessions, ignored, ignoredNames, only, lost, lostNames, question }: stays is empty when it can go.
   * sessions: how many sessions worked in it, running or not.
   * atRest: the ids of the sessions in it the user is asked about, which are stopped before remove(). That counts them again.
   * seen: the answer of an earlier look. Then it throws what is against removing it, as remove() does, before anything is stopped.
   */
  async function check(folder, target, by = null, { atRest = [], seen = null } = {}) {
    const goOn = untilStopped(by);
    const entries = await entriesOf(folder);
    if (Array.isArray(atRest) && atRest.length) addSessions(entries, new Set(atRest));
    const entry = entryIn(entries, target);
    if (seen) { await agreedTo(entry, entries, seen, by, goOn); return { ready: true }; }
    return { path: entry.path, branch: entry.branch, head: entry.head, sessions: entry.sessions?.count || 0, ...asked(await checkEntry(entry, entries, by, goOn)) };
  }

  /** Throws unless it can go now, with nothing more than the user was told of. Answers what throws when one of these names is more. */
  async function agreedTo(entry, entries, seen, by, goOn) {
    if (!seen || entry.branch !== seen.branch || entry.head !== seen.head) throw new Error('It has another branch or commit now than a moment ago. Look at it again.');
    const { stays, goes } = await checkEntry(entry, entries, by, goOn);
    if (stays.length) throw new Error(stays.join('\n'));
    const agreed = questions.get(seen.question);
    const mustBeAll = (names) => { if (!agreed || names.some((one) => !agreed.has(one))) throw new Error('More would go with it now than a moment ago. Look at it again.'); };
    mustBeAll([...goes]);
    return mustBeAll;
  }

  // One after the other: two at once would each look at what the other is changing.
  let changing = Promise.resolve();
  function inTurn(work) {
    const result = changing.then(work);
    changing = result.catch(() => {});
    return result;
  }

  /**
   * Takes the links out that lead to a folder inside: they go with the rest anyway.
   * An older git for Windows walks through them, and where two lead to each other,
   * as pnpm makes them, in a circle until the name is too long. The worktree is off
   * its list by then, and half of it is left. Those that git keeps track of stay:
   * without one git would see a change. Answers what puts them back.
   */
  async function takeOutLinks({ path: dir, inner = [] }) {
    if (!inner.length) return async () => {};
    const out = await text(['ls-files', '-s', '-z'], dir, { maxBytes: MAX_INDEX_BYTES });
    const tracked = new Set(out.split('\0').filter((line) => line.startsWith('120000 ')).map((line) => path.normalize(line.slice(line.indexOf('\t') + 1))));
    const gone = [];
    const putBack = async () => {
      for (const { link, target } of gone) await fsp.symlink(target, link, 'junction').catch((err) => log.warn(`[worktrees] not put back: ${withoutFolders(err.message)}`));
    };
    try {
      for (const name of inner) {
        if (tracked.has(name)) continue;
        const link = path.join(dir, name);
        const target = path.resolve(path.dirname(link), await fsp.readlink(link));
        await fsp.unlink(link);
        gone.push({ link, target });
      }
    } catch (err) { await putBack(); throw err; }
    return putBack;
  }

  /**
   * For a checkout that goes in another way than remove() (projects.js, detachFolder). On Windows git
   * takes one off its list and leaves the folder a program works in, and older versions delete what is
   * behind a junction. Throws what is in the way, or answers what puts the links back.
   */
  async function readyToGo(dir, { platform = process.platform } = {}) {
    if (platform !== 'win32') return async () => {};
    const key = folderKey(dir);
    const isIn = (folder) => typeof folder === 'string' && path.isAbsolute(folder) && (folderKey(folder) + path.sep).startsWith(key + path.sep);
    if (uses().some((one) => one.running && isIn(one.folder))) throw new Error('A session runs in it. Stop it first.');
    const task = tasks().find((one) => isIn(one.projectPath));
    if (task) throw new Error(`“${task.label}” runs in it. Stop it first.`);
    const { links, mounts, inner } = await walk(dir);
    const out = [...links, ...mounts][0];
    if (out) throw new Error(`It has a link that leads out of it: ${out}. What is behind it could be deleted too. Remove the link first.`);
    return takeOutLinks({ path: dir, inner });
  }

  /**
   * seen: { branch, head, question } as check() or mergedOnes() told them.
   * own, here and below: rejects when Git does not answer for the checkout of `folder` any more. Asked right before each git that writes.
   */
  const remove = (folder, target, seen, { own: isOwn = anyone } = {}) => inTurn(async () => {
    await isOwn();
    const entries = await entriesOf(folder);
    const entry = entryIn(entries, target);
    const own = await worktreePlace(entry.path);
    const stampsNow = () => (own ? Promise.all([headStamp(own), indexStamp({ root: entry.path, ...own })]) : ['', '']);
    const before = await stampsNow();
    const mustBeAll = await agreedTo(entry, entries, seen, null); // a view that closes does not stop this
    // Once more and last: the look at every folder takes its time, and git says nothing of a file it was told to ignore.
    const { names, ignoredAll, cut } = await filesOf(entry.path, { ignored: true, isLast: true });
    if (cut) throw new Error('It has too many files to look at.');
    mustBeAll([...names, ...ignoredAll]);
    // A commit on no branch goes too, and a change that git was told since not to look for. Mostly no git for that: it would leave a gap of its own.
    const [head, index] = await stampsNow();
    if (index !== before[1] && (await unwatchedFiles(entry.path)).length) throw new Error('Git was told just now not to look for changes in some of its files. Look at it again.');
    if (head !== before[0]) throw new Error('Something was committed or checked out in it just now. Look at it again.');
    // A session can have started during the look.
    addSessions(entries);
    const now = reasonsToStay(entry, { only: 0 });
    if (now.length) throw new Error(now.join('\n'));
    const putBack = process.platform === 'win32' ? await takeOutLinks(entry) : async () => {};
    try {
      await isOwn();
      // git looks for changes again, and counts untracked files also where the user's config leaves them out.
      await withoutWatches(entry.path, () => git.run(['-c', 'status.showUntrackedFiles=normal', 'worktree', 'remove', entry.given], entries[0].path, { timeout: CHANGE_TIMEOUT_MS, top: entries[0].path }));
    } catch (err) {
      const left = await entriesOf(folder).catch(() => entries);
      if (left.some((one) => one.path === entry.path)) { await putBack(); throw err; }
      log.warn(`[worktrees] ${path.basename(entry.path)} is off the list, but not all of its folder is gone: ${withoutFolders(err.message)}`);
      await onRemoved(entry.path);
      throw new Error(`Git took it off its list, but could not delete all of its folder. A program may be using it. What is left is in ${entry.path}\n\n${err.message}`);
    }
    log.info(`[worktrees] removed ${path.basename(entry.path)}`);
    await onRemoved(entry.path);
    return { branch: entry.branch };
  });

  // --- Clean up ---

  /** Every branch, the one used last first, and which is the main one: origin's first choice, or main, or master. ids: ref → its commit. */
  async function refsOf(cwd) {
    const lines = (await text(['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(symref)%00%(objectname)', 'refs/heads', 'refs/remotes'], cwd, { maxBytes: MAX_LIST_BYTES })).split(/\r?\n/).filter(Boolean).map((line) => line.split('\0'));
    return withMain(new Map(lines.filter(([, symref]) => !symref).map(([ref, , id]) => [ref, id])), lines.find(([ref]) => ref === ORIGIN_HEAD)?.[1]);
  }

  /** The same for a look, out of the files of the repository where they say it; then in no order. isPlain: as in git-refs.js. */
  async function refsSeen(cwd) {
    const known = await branchesOf(await git.placeOf(cwd));
    return known ? { ...withMain(known.ids, known.symrefs.get(ORIGIN_HEAD)), isPlain: known.isPlain } : { ...await refsOf(cwd), isPlain: false };
  }

  /** Those that can go and whose branch is merged into the main one, and those that are merged but stay. */
  async function mergedOnes(folder, by = null) {
    const goOn = untilStopped(by);
    const [entries, { main, mainRefs }] = await Promise.all([entriesOf(folder), refsOf(folder)]);
    if (!main) return { main, safe: [], staying: [] };
    const merged = new Set((await Promise.all(mainRefs.map((ref) => text(['for-each-ref', `--merged=${ref}`, '--format=%(refname:lstrip=2)', 'refs/heads'], folder)))).flatMap((out) => out.split(/\r?\n/)));
    const those = entries.filter((entry) => !entry.main && !entry.gone && entry.branch && entry.branch !== main && merged.has(entry.branch));
    const commits = await commitsOf(those, folder).catch(() => new Map());
    const checked = await some(those, CHECKS_AT_ONCE, async (entry) => ({
      path: entry.path, branch: entry.branch, head: entry.head, sessions: entry.sessions, commit: commits.get(entry.head) || null,
      ...await checkEntry(entry, entries, by, goOn).then(asked).catch((err) => { if (err.message === 'stopped') throw err; return { stays: [err.message] }; }),
    }));
    return { main, safe: checked.filter((one) => !one.stays.length), staying: checked.filter((one) => one.stays.length) };
  }

  // --- Those whose folder is gone ---

  /** paths: the ones the question named. git forgets all that are gone, so these have to be all. */
  const prune = (folder, paths, { own: isOwn = anyone } = {}) => inTurn(async () => {
    const entries = await entriesOf(folder);
    const gone = entries.filter((entry) => entry.gone).map((entry) => entry.path);
    if (!Array.isArray(paths) || gone.length !== paths.length || !gone.every((one) => paths.includes(one))) throw new Error('The list has changed meanwhile. Look at it again.');
    await isOwn();
    if (gone.length) await git.run(['worktree', 'prune'], entries[0].path, { top: entries[0].path });
    log.info(`[worktrees] forgot ${gone.length} whose folder is gone`);
    return { count: gone.length };
  });

  // --- A new one ---

  const isIgnored = async (cwd, name) => {
    const before = git.GLOBAL_ARGS.filter((arg) => arg !== '--literal-pathspecs'); // check-ignore does not take it
    const { stdout } = await git.runBounded([...before, 'check-ignore', '-z', '--stdin'], cwd, { env: git.GIT_ENV, input: `./${name}\0`, allowExitCodes: [1] });
    return stdout !== '';
  };

  /** What the dialog begins with: { refs, from, base }. base: the folder that new ones go into. */
  async function plan(folder) {
    // Where Claude Code puts its own, but not where Git would list it among the untracked files of the main folder.
    const isFree = (cwd) => isIgnored(cwd, '.claude/worktrees/new').catch(() => false);
    // The main folder is mostly the one around ".git": that is asked about while git says which it is.
    const { commonDir } = await git.placeOf(folder);
    const likely = path.basename(commonDir) === '.git' ? path.dirname(commonDir) : '';
    const [[main], { refs, mainRefs }, isLikelyOwn] = await Promise.all([entriesOf(folder), refsOf(folder), likely && isFree(likely)]);
    const own = path.join(main.path, '.claude', 'worktrees');
    const isOwn = !main.bare && await (main.path === likely ? isLikelyOwn : isFree(main.path));
    return { refs, from: mainRefs[0] || (main.branch ? `refs/heads/${main.branch}` : refs[0] || ''), base: isOwn ? own : path.join(path.dirname(main.path), `${path.basename(main.path).replace(/\.git$/, '')}-worktrees`) };
  }

  const add = (folder, { name, from, target } = {}, { own: isOwn = anyone } = {}) => inTurn(async () => {
    const problem = branchNameProblem(name);
    if (problem) throw new Error(problem);
    // git has the last word on its own rules.
    const checking = text(['check-ref-format', '--branch', name], folder).catch((err) => { if (err.timedOut) throw err; return ''; });
    const [looking, listing] = [refsOf(folder), entriesOf(folder)];
    for (const one of [checking, looking, listing]) one.catch(() => {}); // each is awaited below, unless one before it says no
    const same = await checking;
    if (same.replace(/\r?\n$/, '') !== name) throw new Error('Git does not take this name for a branch.');
    const { refs, ids } = await looking;
    if (refs.some((ref) => ref.toLowerCase() === `refs/heads/${name}`.toLowerCase())) throw new Error(`There is a branch “${name}” already.`);
    if (!refs.includes(from)) throw new Error('The branch to start from is not there any more.');
    if (typeof target !== 'string' || !path.isAbsolute(target) || target.includes('\0')) throw new Error('Enter the full path of the new folder.');
    const place = path.resolve(target);
    if (!(await isMissing(place))) throw new Error('There is something at this path already. Choose a folder that does not exist yet.');
    const entries = await listing;
    const key = fileKey(place);
    const common = (await git.placeOf(folder)).commonDir;
    if (key.startsWith(fileKey(common) + path.sep)) throw new Error('This is inside the folder where Git keeps the repository.');
    // The outer one could never be removed while this one is there.
    const around = entries.find((entry) => !entry.main && !entry.foreign && key.startsWith(fileKey(entry.path) + path.sep));
    if (around) throw new Error(`This is inside another worktree: ${around.path}`);
    if (entries.some((entry) => !entry.foreign && fileKey(entry.path) === key)) throw new Error("A worktree at this path is still on Git's list, though its folder is gone. Take it off the list first, or choose another folder.");
    const main = entries[0].path;
    const folders = []; // that git makes on the way to it, the inner one first
    for (let up = path.dirname(place); up !== path.dirname(up) && await isMissing(up); up = path.dirname(up)) folders.push(up);
    // On its own and first: it fails when somebody else made the branch meanwhile, so from here on it is ours.
    const start = ids.get(from);
    await isOwn();
    const end = beginWorktree({ main, place, key, name, start, folders });
    try {
      await git.run(['branch', '--no-track', name, start], main, { top: main });
      try {
        await git.worktreeAdd(main, place, name, { isThere: true });
      } catch (err) {
        const kept = await undoAdd({ main, place, key, name, start, folders }).catch((why) => why.message);
        throw kept ? new Error(`${err.message}\n\nWhat was made before that is still there: ${place}\n${kept}`) : err;
      }
    } finally { end(); }
    log.info(`[worktrees] made ${path.basename(place)}`);
    fresh.set(place, { main, place, key, name, start, folders });
    return { path: place, branch: name, base: start };
  });

  // Those that add() made and nobody has worked in yet, for whoever makes several and wants all or none.
  const fresh = new Map();
  /** Takes back what add() has just made. Answers why something had to stay, or ''. */
  const undo = (place) => inTurn(async () => {
    const made = fresh.get(place);
    if (!made) return 'It was not made just now.';
    fresh.delete(place);
    return undoAdd(made);
  });
  /** From here on it is somebody's work, and only remove() takes it away. */
  const settle = (place) => { fresh.delete(place); };

  /**
   * Takes away what add() made before it failed: git leaves the branch, and
   * after a hook that said no the folder too. Only what is ours: this branch
   * while nothing was committed on it, the worktree that has it, and folders
   * that are empty. Answers why something had to stay, or ''.
   */
  async function undoAdd({ main, place, key, name, start, folders }) {
    const made = (await entriesOf(main)).find((entry) => entry.branch === name && !entry.foreign && fileKey(entry.path) === key);
    if (made) {
      if (!(await isMissing(place))) {
        // A hook can have made a link to a folder of the user, and older versions of git for Windows go through it.
        const { links, mounts } = await walk(place);
        if (links.length || mounts.length) return `It has a link that leads out of it: ${[...links, ...mounts][0]}.`;
      }
      // Twice: one that git did not get to finish is locked.
      await git.run(['worktree', 'remove', '--force', '--force', made.given], main, { timeout: CHANGE_TIMEOUT_MS, top: main });
    }
    await git.run(['update-ref', '-d', `refs/heads/${name}`, start], main, { top: main });
    for (const folder of folders) await fsp.rmdir(folder).catch(() => {}); // not one with something in it
    return '';
  }

  /**
   * After a start of the app that was ended while add() was at work. Git keeps a worktree
   * locked while it makes it, and writes its index last: with one it is whole, and is only
   * unlocked. Without, nobody can have worked in it, and it is taken back with its branch,
   * so that the same name can be made again. waitMs: for a git that outlives the app.
   */
  async function finishAdd(made, { waitMs = 0 } = {}) {
    let isElsewhere = false; // somebody has checked the branch out in another folder since
    const find = async () => {
      const entries = (await entriesOf(made.main)).filter((one) => one.branch === made.name);
      const entry = entries.find((one) => !one.foreign && fileKey(one.path) === made.key);
      isElsewhere = entries.length > (entry ? 1 : 0);
      if (!entry || entry.locked === null) return { entry, isWhole: !!entry && !entry.gone };
      // No answer in time does not say that it is half made: then it stays, and the next start looks again.
      const gitDir = await text(['rev-parse', '--absolute-git-dir'], made.place).catch((err) => {
        // Nor does a git that could not be started: a full computer, a scanner. ENOENT: the folder is not there.
        if (err.timedOut || (typeof err.code === 'string' && err.code !== 'ENOENT')) throw err;
        return '';
      });
      return { entry, isWhole: !!gitDir && !(await isMissing(path.join(gitDir.replace(/\r?\n$/, ''), 'index'))) };
    };
    let { entry, isWhole } = await find();
    if (waitMs && !(isWhole && entry.locked === null)) {
      await new Promise((resolve) => { setTimeout(resolve, waitMs).unref?.(); });
      ({ entry, isWhole } = await find());
    }
    if (isWhole) {
      if (entry.locked === 'initializing') await inTurn(() => git.run(['worktree', 'unlock', entry.given], made.main, { top: made.main }));
      return;
    }
    if (isElsewhere) return;
    const kept = await inTurn(() => undoAdd(made));
    log.info(`[worktrees] ${path.basename(made.place)} was not made to its end: ${kept || 'taken back'}`);
  }

  return {
    list, finishAdd, details, size, check, remove, readyToGo, mergedOnes, prune, plan, add, undo, settle, stop, knows,
    read, text, entriesOf, refsOf, refsSeen, filesOf, unwatchedFiles, operationIn, inTurn, // for git-land.js
  };
}

module.exports = { createGitWorktrees, folderKey, parseList, reasonsToStay, count, named, OPERATIONS };
