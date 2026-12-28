'use strict';
// git-land.js: "Merge into…" of the Worktrees view: brings the work of one or
// more branches into another one. And "Bring in main…", the other way round.
//
//   look(folder, { into, branches })   what would happen, and whether it fits
//   look(folder, { into, bring: true })   the same for the main branch, as origin has it, into this one
//   merge(folder, request, options)    does it, after the same look once more
//   merges(folder)                     those made here that can still be undone
//   undo(folder, id)
//
//  - Looking changes nothing. "git merge-tree --write-tree" merges without a
//    folder; the trees it writes go into a temporary store (withOwnObjects).
//    No hook, filter or merge program that only the repository names is started.
//  - Where the target is checked out, "git merge" runs in that folder, and only
//    while it has nothing uncommitted and nobody writes in it. The hooks and the
//    signing run as in git-commit.js. What fails there is taken back (takeBack).
//  - Where it is checked out nowhere there is no folder to merge in: the commit is
//    made with commit-tree, and update-ref moves the branch only if it is still
//    where it was. The hooks of a commit do not run then. The dialog says so.
//  - Branches are looked up in the list git gives, and passed on as refs/heads/…
//    in full or as the id of a commit: a name is never read as an option.
//  - Nothing here pushes, pulls or fetches.
//  - A start of git can take most of a second. So what does not need the answer of another one is asked
//    beside it, also when a "no" of that one makes it useless. Before a change all is looked at once more, and
//    the order counts there: first the files, then which of them git does not watch, and where the branch is.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { inTurn: afterStaging, committing, notWhileCommitting, indexFree, lockFile, lockedError } = require('./git-stage');
const { NO_TERMINAL, asText } = require('./git-commit');
const { count, named, OPERATIONS } = require('./git-worktrees');
const { withoutFolders } = require('./log-detail');
const { fileKey } = require('./file-identity');
const { makeOwnTemp } = require('./own-temp');
const { mainFrom } = require('./branch-behind');
const { indexStamp } = require('./git-place');
const { branchesOf } = require('./git-refs');

const NOTE_MS = 2000; // git writes a line of its own in less
const MERGE_TIMEOUT_MS = 30 * 60_000; // hooks can run all tests of a project
const MAX_BRANCHES = 20;
const MAX_MESSAGE = 8000; // it goes on a command line, and Windows has room for 32,000 characters
const COMMITS_TOLD = 50;
const FILES_TOLD = 300;
const MERGES_KEPT = 100; // "Bring in main" can be for all worktrees at once
const MAX_LIST_BYTES = 64 * 1024 * 1024;
const USER_SCOPES = new Set(['system', 'global', 'command']);
const ZERO = /^0+$/;

const refOf = (branch) => `refs/heads/${branch}`;
const line = (out) => out.replace(/\r?\n$/, '');
const stale = (text) => Object.assign(new Error(text), { stale: true });

/** Settings for one git, beside those the environment brings. As variables: "-c" ends a name at its first "=". */
function configEnv(entries, env = process.env) {
  const from = Number(env.GIT_CONFIG_COUNT) || 0;
  const all = { GIT_CONFIG_COUNT: String(from + entries.length) };
  entries.forEach(([key, value], i) => { all[`GIT_CONFIG_KEY_${from + i}`] = key; all[`GIT_CONFIG_VALUE_${from + i}`] = value; });
  return all;
}

/** The records of "diff-tree --numstat -z": [{ path, oldPath, added, removed }]; null: not text. */
function parseNumstat(output) {
  const parts = output.split('\0');
  const files = [];
  for (let i = 0; i + 1 < parts.length; i += 1) {
    const [added, removed, ...name] = parts[i].split('\t');
    const number = (text) => (text === '-' ? null : Number(text));
    const file = { path: name.join('\t'), oldPath: null, added: number(added), removed: number(removed) };
    if (!file.path) { [file.oldPath, file.path] = [parts[i + 1], parts[i + 2]]; i += 2; }
    files.push(file);
  }
  return files;
}

/** git: git.js. worktrees: git-worktrees.js of the same repositories. */
function createGitLand({ git = require('./git'), worktrees, log }) {
  const { read, text, entriesOf } = worktrees;
  /** For what writes. cwd: the top of a checkout, or a bare repository. */
  const own = (args, cwd, more) => git.runBounded(['-c', 'core.fsmonitor=', '-c', 'i18n.commitEncoding=UTF-8', ...args], cwd, { ...more, top: cwd });

  // --- What is there ---
  // Where a repository is comes from git.placeOf(), which asks git again only when that can have changed.
  // What is in it is asked anew each time.

  /** Every branch of this computer with its commit, the one used last first, out of refsOf(). */
  const headsOf = ({ ids }) => new Map([...ids].filter(([ref]) => ref.startsWith('refs/heads/')).map(([ref, head]) => [ref.slice('refs/heads/'.length), head]));

  /** Tells whether two folders are of one repository: each can come in a spelling of its own, as typed or as git has it. */
  const repositoryOf = async (cwd) => fileKey(await commonOf(cwd));
  const commonOf = async (cwd) => (await git.placeOf(cwd)).commonDir;

  /** branch → what is not finished on it: a rebase or a bisect takes a folder off its branch, and comes back to it. */
  async function heldBranches(common) {
    const others = await fsp.readdir(path.join(common, 'worktrees')).catch(() => []);
    const held = new Map();
    const note = (ref, what) => { const name = ref.trim().replace(/^refs\/heads\//, ''); if (name) held.set(name, what); };
    await Promise.all([common, ...others.map((id) => path.join(common, 'worktrees', id))].map(async (dir) => {
      const inside = (...name) => fsp.readFile(path.join(dir, ...name), 'utf8').catch(() => '');
      note(await inside('rebase-merge', 'head-name'), 'rebase');
      note(await inside('rebase-apply', 'head-name'), 'rebase');
      note(await inside('BISECT_START'), 'bisect');
      for (const ref of (await inside('rebase-merge', 'update-refs')).split('\n')) if (ref.startsWith('refs/heads/')) note(ref, 'rebase');
    }));
    return held;
  }
  /**
   * The last look before update-ref moves a branch that is checked out nowhere: a folder that has it by now would not
   * know of it. A rebase takes the branch off its folder and sets it at its end. So its files are read before the list and
   * after it: one that ends or begins meanwhile is in one of the two. Answers { inFolder, held }.
   */
  async function whoHas(folder, branch) {
    const heldNow = async () => (await heldBranches(await commonOf(folder))).get(branch);
    const before = await heldNow();
    const inFolder = (await entriesOf(folder)).some((entry) => entry.branch === branch);
    return { inFolder, held: before || await heldNow() };
  }
  const heldText = (what) => `${OPERATIONS[what]} of it is not finished.`;

  /**
   * What goes with every merge here, as settings: a merge program that only this
   * repository names does not run. "exit 1" says that the file does not fit, so
   * nothing is taken for merged that is not.
   */
  function settingsFrom(stdout, into) {
    const parts = stdout.split('\0');
    const users = new Map();
    const owns = new Set();
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [key, ...value] = parts[i + 1].split('\n');
      if (!/^merge\.[^]*\.driver$/.test(key)) continue;
      if (USER_SCOPES.has(parts[i])) users.set(key, value.join('\n')); else owns.add(key);
    }
    return {
      programs: [...owns].filter((key) => !users.has(key)).map((key) => key.slice('merge.'.length, -'.driver'.length)),
      entries: [
        ...[...owns].map((key) => [key, users.get(key) ?? 'exit 1']),
        // It can hold any option of a merge, "--no-commit" or "-s ours" among them.
        [`branch.${into}.mergeoptions`, ''], ['submodule.recurse', 'false'],
      ],
    };
  }

  const mergeConfig = async (cwd) => (await read(['config', '--show-scope', '-z', '--get-regexp', '^merge\\.'], cwd, { allowExitCodes: [1] })).stdout;
  /** folder → mergeConfig() of it, for the folders a merge that is looked at from here can go into, while git still lists them. */
  async function configsAhead(folder) {
    const { root, commonDir } = await git.placeOf(folder);
    const dirs = new Set([root, path.basename(commonDir) === '.git' && path.dirname(commonDir)].filter(Boolean));
    return new Map([...dirs].map((dir) => { const asked = mergeConfig(dir); asked.catch(() => {}); return [dir, asked]; }));
  }

  // --- Whether it fits ---

  /** Runs act(env) with a store for new objects that goes afterwards. The repository's own is read from. */
  async function withOwnObjects(cwd, act) {
    // The environment can name another place for them.
    const objects = process.env.GIT_OBJECT_DIRECTORY ? path.resolve(cwd, line(await text(['rev-parse', '--git-path', 'objects'], cwd))) : path.join(await commonOf(cwd), 'objects');
    const store = await makeOwnTemp('merge');
    const quoted = `"${objects.split(path.sep).join('/').replace(/["\\]/g, '\\$&')}"`;
    const more = process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    try {
      return await act({ GIT_OBJECT_DIRECTORY: store, GIT_ALTERNATE_OBJECT_DIRECTORIES: more ? quoted + path.delimiter + more : quoted });
    } finally {
      await fsp.rm(store, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  /** How many commits only one of the two has: { ours, theirs }. One git, where "is it in there" and "how many" would be three. */
  async function apart(cwd, env, ours, theirs) {
    const [left, right] = (await text(['rev-list', '--count', '--left-right', `${ours}...${theirs}`, '--'], cwd, { env })).split('\t').map(Number);
    return { ours: left, theirs: right };
  }
  const isIn = async (cwd, env, commit, other) => (await text(['rev-list', '--max-count=1', commit, '--not', other, '--'], cwd, { env })) === '';

  /**
   * Resolves when all of them have ended, with the first one's answer; the others may have failed, and tell it
   * whoever awaits them. For gits that use the temporary store: it goes when nobody needs it, and not before.
   */
  async function allOver(first, ...others) {
    const [one] = await Promise.allSettled([first, ...others]);
    if (one.status === 'rejected') throw one.reason;
    return [one.value, ...others];
  }

  /** One merge without a folder: { tree } or { conflicts } or { unrelated }. */
  async function mergeTrees(cwd, env, ours, theirs) {
    try {
      const out = await text(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ours, theirs], cwd, { env, timeout: MERGE_TIMEOUT_MS });
      return { tree: out.split('\0')[0].trim() };
    } catch (err) {
      // 1 says that it does not fit, also in the rare case that no file is named for it.
      if (err.code === 1) return { conflicts: [...new Set(String(err.stdout).split('\0').slice(1).filter(Boolean))] };
      if (/unrelated histories/i.test(err.message)) return { unrelated: true };
      if (err.code === 129) throw new Error(`To see whether branches fit together takes Git 2.38 or newer. This computer has: ${await git.version() || 'none'}.`);
      if (git.MISSING.test(err.message)) throw missing();
      throw err;
    }
  }
  const missing = () => new Error('This repository was cloned without all of its files, and some that this merge needs are not on this computer. Switchboard does not fetch them. A terminal does.');

  async function filesBetween(cwd, env, from, to) {
    try {
      return parseNumstat(await text(['diff-tree', '-r', '-z', '-M', '--numstat', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', from, to, '--'], cwd, { env, maxBytes: MAX_LIST_BYTES }));
    } catch (err) { throw git.MISSING.test(err.message) ? missing() : err; }
  }

  async function commitsOf(cwd, env, head, base) {
    const out = await text(['log', '-z', `--max-count=${COMMITS_TOLD}`, '--no-color', '--no-notes', '--format=tformat:%h%x00%ct%x00%<(200,trunc)%s', head, '--not', base, '--'], cwd, { env });
    const fields = out.split('\0');
    const commits = [];
    for (let i = 0; i + 2 < fields.length; i += 3) commits.push({ short: fields[i], at: Number(fields[i + 1]) * 1000, subject: fields[i + 2].trimEnd() });
    return commits;
  }

  const TEMPORARY = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((who) => [[`GIT_${who}_NAME`, 'Switchboard'], [`GIT_${who}_EMAIL`, 'none'], [`GIT_${who}_DATE`, '@0 +0000']]));

  /**
   * One branch after the other onto the target, as the merges would go. One that
   * does not fit is left out, and the next is tried without it.
   * sources: [{ branch, head }]. Answers the same with what was found, and `end`:
   * the commit (or one like it, or its tree) that the target would be at.
   * isTold: with the commits of each, which only the page needs.
   * changes: what changesBetween() says from the target to `end`, or null when nobody has asked yet.
   */
  async function tryAll(cwd, env, target, sources, { isTold = true } = {}) {
    let at = target;
    let changes = null;
    const found = [];
    for (const source of sources) {
      const { branch, head } = source;
      const merging = mergeTrees(cwd, env, at, head);
      const listing = isTold ? commitsOf(cwd, env, head, at) : Promise.resolve([]);
      const [{ ours, theirs }] = await allOver(apart(cwd, env, at, head), merging, listing);
      if (!theirs) { found.push({ ...source, already: true, fits: false, conflicts: [], files: [], fileCount: 0, commits: [], commitCount: 0 }); continue; }
      const canForward = !ours;
      const [result, commits] = await Promise.all([merging, listing]);
      const one = { ...source, commits, commitCount: theirs, fits: !!result.tree, unrelated: !!result.unrelated, conflicts: result.conflicts || [], canForward, clashes: [] };
      let files = [];
      if (result.tree) {
        const isLast = source === sources.at(-1);
        [files, changes] = await allOver(filesBetween(cwd, env, at, result.tree), isLast ? changesBetween(cwd, env, target, result.tree) : Promise.resolve(null)).then((both) => Promise.all(both));
        one.tree = result.tree;
        // After the last one only a diff is made with it (whyNotThese), and that takes a tree too.
        at = canForward ? head : isLast ? result.tree : line(await text(['commit-tree', '-p', at, '-p', head, '-m', branch, result.tree], cwd, { env: { ...env, ...TEMPORARY } }));
      } else if (!result.unrelated) {
        const [base] = (await text(['merge-base', target, head], cwd, { env })).split(/\r?\n/);
        files = await filesBetween(cwd, env, base, head);
        // With the target itself, or with one that goes in before it?
        if (at !== target && (await mergeTrees(cwd, env, target, head)).tree) {
          for (const other of found.filter((before) => before.fits)) {
            if (!(await mergeTrees(cwd, env, other.head, head)).tree) one.clashes.push(other.branch);
          }
          if (!one.clashes.length) one.clashes = found.filter((before) => before.fits).map((before) => before.branch);
        }
      }
      const sum = (key) => files.reduce((total, file) => total + (file[key] || 0), 0);
      found.push({ ...one, files: files.slice(0, FILES_TOLD), fileCount: files.length, added: sum('added'), removed: sum('removed') });
    }
    return { found, end: at, changes };
  }

  // --- The folder the target is checked out in ---

  /** path → { was, is } of what is different: 'none', 'module' or 'file'. */
  async function changesBetween(cwd, env, from, to) {
    const parts = (await text(['diff-tree', '-r', '-z', '--raw', '--no-renames', '--ignore-submodules=none', from, to, '--'], cwd, { env, maxBytes: MAX_LIST_BYTES })).split('\0');
    const kind = (mode) => (ZERO.test(mode) ? 'none' : mode === '160000' ? 'module' : 'file');
    const changes = new Map();
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [was, is] = parts[i].slice(1).split(' ');
      changes.set(parts[i + 1], { was: kind(was), is: kind(is) });
    }
    return changes;
  }

  /** Files on disk that git does not know and would write over: it asks nobody about those it was told to ignore. */
  async function inTheWay(dir, changes) {
    const gone = new Set([...changes].filter(([, { is }]) => is === 'none').map(([name]) => name));
    const spelled = new Set([...gone].map((name) => name.toLowerCase())); // a.txt that becomes A.txt, where both are one file
    const known = new Map();
    const statOf = (name) => {
      if (!known.has(name)) known.set(name, fsp.lstat(path.join(dir, name)).catch(() => null));
      return known.get(name);
    };
    const found = new Set();
    for (const [name, { was }] of changes) {
      if (was !== 'none') continue;
      const parts = name.split('/');
      for (let i = 1; i < parts.length; i += 1) {
        const above = parts.slice(0, i).join('/');
        const stat = await statOf(above);
        if (!stat) break;
        if (!stat.isDirectory() && !gone.has(above)) found.add(above);
      }
      const stat = await statOf(name);
      if (!stat || spelled.has(name.toLowerCase())) continue;
      if (!stat.isDirectory()) { found.add(name); continue; }
      const inside = await fsp.readdir(path.join(dir, name), { recursive: true, withFileTypes: true });
      const left = inside.filter((one) => !one.isDirectory()).map((one) => path.relative(dir, path.join(one.parentPath, one.name)).split(path.sep).join('/')).find((one) => !gone.has(one));
      if (left) found.add(left);
    }
    return [...found];
  }

  /** "git worktree add --force" has one branch in two folders: the second would not know of a merge, and its next commit would take it back. */
  function whyTwice(entries, branch) {
    const places = entries.filter((entry) => entry.branch === branch && !entry.gone).map((entry) => entry.path);
    return places.length > 1 ? [`It is checked out in ${places.length} folders, and only one of them would get the files: ${named(places)}.`] : [];
  }

  /** Other worktrees in this folder, as git names them there: Claude Code makes its own in .claude/worktrees. They are no files that somebody forgot to commit. */
  const treesIn = (entry, entries) => new Set(entries.filter((other) => other !== entry && !other.foreign && !other.gone && !other.absent)
    .map((other) => path.relative(entry.path, other.path)).filter((name) => name && !path.isAbsolute(name) && name.split(path.sep)[0] !== '..').map((name) => `${name.split(path.sep).join('/')}/`));

  function whyNotThere(entry) {
    if (entry.foreign) return ['It is checked out in another network folder, where Switchboard does not look.'];
    return entry.gone || entry.absent ? [`It is checked out in a folder that is gone: ${entry.path}`] : [];
  }

  /** What speaks against changing this folder now, as sentences. What is quick to know. entries: all worktrees. fresh: false for a look that nothing is changed after (git-filters.js). */
  async function whyNotIn(entry, entries, { ignoreModules = new Set(), fresh = true } = {}) {
    const at = entry.path;
    const why = whyNotThere(entry);
    if (why.length) return why;
    const { working = 0, tasks = [] } = entry.sessions || {};
    if (working) why.push(`${working === 1 ? 'A session is' : `${working} sessions are`} working in its folder. Wait until ${working === 1 ? 'it has' : 'they have'} finished.`);
    if (tasks.length) why.push(`${tasks.length === 1 ? 'A task is' : 'Tasks are'} running in its folder: ${named(tasks)}.`);
    const operation = await worktrees.operationIn((await git.placeOf(at)).gitDir);
    if (operation) why.push(`${OPERATIONS[operation]} is not finished in its folder.`);
    const files = await worktrees.filesOf(at, { fresh });
    const trees = treesIn(entry, entries);
    const open = files.names.filter((name) => !ignoreModules.has(name) && !trees.has(name));
    if (open.length || files.cut) why.push(`${count(open.length, 'file is', 'files are')} not committed in its folder: ${named(open)}.`);
    return why;
  }

  /** What whyNotThese() asks that needs no list of files: it can be asked before there is one. */
  function lookAhead(entry, { fresh = true } = {}) {
    if (whyNotThere(entry).length) return null; // then nobody comes so far
    const ahead = { unwatched: worktrees.unwatchedFiles(entry.path), filters: git.filtersLeftOff(entry.path, { fresh }) };
    for (const asked of Object.values(ahead)) asked.catch(() => {}); // whoever needs it awaits it
    return ahead;
  }

  /** And what depends on the files that change. from, to: commits or trees. known: the changes between them, if somebody has them. Answers { why, off, changes, mustNameNoOther }. */
  async function whyNotThese(entry, env, from, to, { known = null, fresh = true, ahead = lookAhead(entry, { fresh }) } = {}) {
    const dir = entry.path;
    const changes = known || await changesBetween(dir, env, from, to);
    const why = [];
    why.push(...await whyBlocked(dir, changes), ...await whyUnwatched(changes, ahead.unwatched));
    const { off, leftOff, ownFilters, mustNameNoOther } = await ahead.filters;
    const written = [...changes].filter(([, { is }]) => is === 'file').map(([name]) => name);
    // A list of attributes that comes with the merge can give any file a filter.
    const filters = leftOff.length && written.some((name) => /(^|\/)\.gitattributes$/.test(name)) ? leftOff : await ownFilters(written);
    if (filters.length) why.push(`Some files need a filter that only this repository sets up (${filters[0].slice(0, 40)}), and Switchboard does not run such a program. “git merge” in a terminal does.`);
    return { why, off, changes, mustNameNoOther };
  }

  async function whyBlocked(dir, changes) {
    const blocking = await inTheWay(dir, changes);
    return blocking.length ? [`${count(blocking.length, 'file', 'files')} in its folder that Git does not keep would be written over: ${named(blocking)}.`] : [];
  }
  async function whyUnwatched(changes, asked) {
    const unwatched = (await asked).filter((name) => changes.has(name));
    return unwatched.length ? [`Git was told not to look for changes in ${named(unwatched)}, and this would write over ${unwatched.length === 1 ? 'it' : 'them'}.`] : [];
  }

  /**
   * The last look before a git that changes the folder, which takes whatever is checked out there: the ones
   * at the files take their time. One git, and then only files. at: the commit the branch has to be at.
   */
  async function whyMoved(dir, branch, at, { mustNameNoOther }) {
    const entries = await entriesOf(dir);
    const now = entries.find((one) => one.path === dir);
    if (now?.branch !== branch) return [`“${branch}” is not checked out in its folder any more.`];
    if (now.head !== at) return [`“${branch}” has other commits now than a moment ago.`];
    if (whyNotThere(now).length) return whyNotThere(now);
    const twice = whyTwice(entries, branch);
    if (twice.length) return twice;
    if (now.sessions?.working || now.sessions?.tasks.length) return ['A session or a task has begun to work in its folder.'];
    const operation = await worktrees.operationIn((await git.placeOf(dir)).gitDir);
    if (operation) return [`${OPERATIONS[operation]} is not finished in its folder.`];
    await mustNameNoOther();
    return [];
  }

  /**
   * whyMoved(), after a look at which files git does not watch, that is asked again when the index was written since
   * then: that is how somebody hides a file. stamp: of the index before that first look.
   */
  async function whyMovedOrHidden(dir, branch, at, filters, changes, stamp) {
    const place = await git.placeOf(dir);
    for (let tries = 3; tries; tries -= 1) {
      const moved = await whyMoved(dir, branch, at, filters);
      if (moved.length) return moved;
      const now = await indexStamp(place);
      if (now === stamp) return [];
      stamp = now;
      const hidden = await whyUnwatched(changes, worktrees.unwatchedFiles(dir));
      if (hidden.length) return hidden;
    }
    return ['Other Git commands are changing this repository.'];
  }

  // --- The look ---

  function wanted(branches) {
    const names = Array.isArray(branches) ? [...new Set(branches)] : [];
    if (!names.length || !names.every((name) => typeof name === 'string')) throw new Error('This is not a list of branches');
    if (names.length > MAX_BRANCHES) throw new Error(`At most ${MAX_BRANCHES} branches can be merged at once.`);
    return names;
  }

  /** The branch that is chosen first: the main one, or else that of the main folder. */
  const firstTarget = (main, entries, heads, names) => [main, entries[0].branch].find((name) => name && heads.has(name) && !names.includes(name)) || '';

  /** What look() and merge() begin with. Without `into` the target is the one that stands out, or null. */
  async function gather(folder, { into: named, branches, bring }) {
    const names = bring ? [] : wanted(branches);
    const [entries, refs, held, configs] = await Promise.all([entriesOf(folder), worktrees.refsOf(folder), commonOf(folder).then(heldBranches), configsAhead(folder)]);
    const { main } = refs;
    const heads = headsOf(refs);
    const into = named || firstTarget(main, entries, heads, names);
    for (const name of names) if (!heads.has(name)) throw stale(`The branch “${name}” is not there any more.`);
    if (into && !heads.has(into)) throw stale(`The branch “${into}” is not there any more.`);
    if (names.includes(into)) throw new Error('A branch cannot be merged into itself.');
    const placeOf = (branch) => entries.find((entry) => entry.branch === branch) || null;
    const target = into ? { branch: into, head: heads.get(into), entry: placeOf(into) } : null;
    return { entries, heads, main, held, target, configs, sources: bring ? [mainInto(into, refs)] : names.map((branch) => ({ branch, head: heads.get(branch) })), placeOf };
  }

  /** The main branch as what is merged. remote: it is a branch of origin, and is checked out nowhere. */
  function mainInto(into, refs) {
    const main = mainFrom(refs);
    if (!main) throw new Error('This repository has no branch “main” or “master”, and origin names no other one.');
    if (main.ref === refOf(into)) throw new Error(`“${into}” is the main branch itself.`);
    return { branch: main.branch, head: main.head, remote: main.remote };
  }

  /** Runs act(env, cwd, settings) for looks at merges into this target. */
  async function withLook({ entries, target, configs }, act) {
    const here = target.entry && !target.entry.foreign && !target.entry.gone && !target.entry.absent;
    // Attributes say how a file is merged, and come from the folder: that of the target, or else its commit.
    const cwd = here ? target.entry.path : entries[0].path;
    const settings = settingsFrom(await (configs.get(cwd) || mergeConfig(cwd)), target.branch);
    return withOwnObjects(cwd, (objects) => act({
      ...git.GIT_ENV, ...configEnv(settings.entries), ...objects, ...(here ? {} : { GIT_ATTR_SOURCE: target.head }),
    }, cwd, settings));
  }

  /** What goes on in the folder of a branch that is to be merged: it does not stop it, but one wants to know. */
  async function notesOn(entry) {
    if (!entry || entry.foreign || entry.gone || entry.absent) return [];
    const notes = [];
    const { working = 0, tasks = [] } = entry.sessions || {};
    if (working) notes.push(`${working === 1 ? 'A session is' : `${working} sessions are`} still working in it.`);
    if (tasks.length) notes.push(`${tasks.length === 1 ? 'A task is' : 'Tasks are'} still running in it: ${named(tasks)}.`);
    const { names } = await worktrees.filesOf(entry.path).catch(() => ({ names: null }));
    if (!names) notes.push('Git could not say whether files are not committed there. Such files do not go along.');
    else if (names.length) notes.push(`${count(names.length, 'file is', 'files are')} not committed there and ${names.length === 1 ? 'does' : 'do'} not go along: ${named(names)}.`);
    return notes;
  }

  const messageFor = ({ branch, remote }, into) => `Merge ${remote ? 'remote-tracking ' : ''}branch '${branch}' into ${into}`; // as git writes it

  /**
   * { targets, main, target, sources, programs }. target: null when none is
   * chosen and none stands out. target.why: why it cannot be merged into now.
   * isThere: its folder is on this computer. places: the folders of all worktrees. programs: merge programs that only the repository names, and that did not run.
   */
  async function look(folder, { into = '', branches, bring = false } = {}) {
    if (bring && !into) throw new Error('Choose a branch to merge into.');
    const all = await gather(folder, { into, branches, bring });
    const { main, target, sources, held, placeOf } = all;
    const targets = [...all.heads.keys()].filter((name) => !sources.some(({ branch }) => branch === name));
    if (!target) return { targets, main, target: null, sources: [], programs: [] };
    const placeOfSource = ({ branch, remote }) => (remote ? null : placeOf(branch));
    const { entry } = target;
    const inFolder = entry && whyNotIn(entry, all.entries, { fresh: false });
    inFolder?.catch(() => {}); // it is awaited below
    const ahead = entry && lookAhead(entry, { fresh: false });
    const noted = new Map(sources.map((source) => [source.branch, notesOn(placeOfSource(source))]));
    for (const asked of noted.values()) asked.catch(() => {});
    return withLook(all, async (env, cwd, { programs }) => {
      const { found, end, changes } = await tryAll(cwd, env, target.head, sources);
      const why = held.has(target.branch) ? [heldText(held.get(target.branch))] : [];
      if (entry) {
        why.push(...whyTwice(all.entries, target.branch), ...await inFolder);
        if (!why.length && end !== target.head) why.push(...(await whyNotThese(entry, env, target.head, end, { known: changes, ahead })).why);
      }
      const isShallow = found.some((one) => one.unrelated) && line(await text(['rev-parse', '--is-shallow-repository'], cwd)) === 'true';
      const told = await Promise.all(found.map(async ({ tree, ...one }) => ({
        ...one, place: placeOfSource(one)?.path || '', notes: await noted.get(one.branch),
        why: !one.remote && held.has(one.branch) ? heldText(held.get(one.branch))
          : !one.unrelated ? ''
            : isShallow ? 'This repository was cloned without its older commits, so Git cannot see where the two branches part. “git fetch --unshallow” in a terminal gets them.'
              : 'The two branches have no commit in common.',
        message: messageFor(one, target.branch),
      })));
      return { targets, main, programs, places: all.entries.map((one) => one.path), target: { branch: target.branch, head: target.head, place: entry?.path || '', isThere: !!entry && !entry.foreign && !entry.gone && !entry.absent, why }, sources: told };
    });
  }

  // --- Merging ---

  const made = new Map(); // number → { common, into, was, is, isRemotes, branches, at }: what undo() may take back. isRemotes: a fast-forward to a commit of origin
  let lastMade = 0;
  const runs = new Set(); // the merges that were asked for: { by, folder, into, stopped, end }

  /** The commit a branch is at now, and its parents after it: [] when the branch is gone. */
  async function tipOf(cwd, branch) {
    const lines = (await text(['for-each-ref', '--format=%(refname) %(objectname) %(parent)', refOf(branch)], cwd)).split(/\r?\n/).map((one) => one.trim().split(' '));
    return lines.find(([ref]) => ref === refOf(branch))?.slice(1) || [];
  }
  /** As git itself sees whether a merge is going on: by its file. */
  const isMerging = async (cwd) => fs.existsSync(path.join((await git.placeOf(cwd)).gitDir, 'MERGE_HEAD'));
  const headAt = async (cwd, ref) => line((await read(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd, { allowExitCodes: [1] })).stdout);
  /**
   * Whether the merge that is open there is that of `head`. git writes its note on it once a hook
   * has failed: also when it is being ended itself, and then the note can be empty, for a moment or
   * for good. One that stays empty belongs to no merge that somebody else has at work there.
   */
  async function isMergeOf(cwd, head) {
    const file = path.join((await git.placeOf(cwd)).gitDir, 'MERGE_HEAD');
    const isEmpty = () => fs.statSync(file, { throwIfNoEntry: false })?.size === 0;
    for (const until = Date.now() + NOTE_MS; isEmpty() && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 50));
    return isEmpty() || await headAt(cwd, 'MERGE_HEAD') === head;
  }
  /** Whether a remote branch has it, as of the last fetch or push. */
  const isShared = async (cwd, id, of = '--remotes') => (await text(['rev-list', '--max-count=1', id, '--not', of, '--'], cwd)) === '';
  /** The newest commit of a branch that no remote branch has, or ''. */
  const firstNotShared = (cwd, branch) => text(['rev-list', '--max-count=1', refOf(branch), '--not', '--remotes', '--'], cwd).then(line, () => '');
  /** After a fast-forward to a commit of origin that one is there of course: then the branch itself counts. */
  const isMergeShared = (cwd, { into, is, isRemotes }) => isShared(cwd, is, isRemotes ? `--glob=refs/remotes/*/${into}` : undefined);

  /** Runs one git of the user's own order, with hooks and signing: { error, stopped }. */
  async function runOwn(args, cwd, { env, input, timeoutMs }, run) {
    if (run.stopped) return { error: Object.assign(new Error('stopped'), { timedOut: true, stdout: '', stderr: '' }), stopped: true };
    let error = null;
    await own(args, cwd, {
      env: { ...NO_TERMINAL, SSH_ASKPASS: process.env.SSH_ASKPASS || 'false', GIT_NO_LAZY_FETCH: '1', GIT_MERGE_AUTOEDIT: 'no', ...env }, input, timeout: timeoutMs || MERGE_TIMEOUT_MS, hooks: true,
      onStart: (stop) => { run.end = stop; },
    }).then(({ stdout }) => { input = stdout; }, (err) => { error = err; });
    run.end = () => {};
    return { error, stopped: run.stopped, stdout: input };
  }

  /** Why git made no merge. dir: '' without a folder. isFirst: false when others were merged before it. */
  async function refused(dir, { error, stopped }, isFirst = true) {
    const none = (alone, after) => (isFirst ? alone : after);
    if (error.timedOut) return stopped ? none('It was stopped, and nothing was merged.', 'It was stopped.') : none('It took too long and was ended. Nothing was merged.', 'It took too long and was ended.');
    if (dir && /index\.lock.*File exists/.test(error.message)) return lockedError(await lockFile(dir), none('nothing was merged', 'it stopped there')).message;
    if (/^CONFLICT /m.test(error.stdout)) return none('It does not fit after all, so nothing was merged:', 'It does not fit after all:');
    // Without a folder no hook runs, and git says less when ssh does not sign.
    if (/sign|passphrase|pinentry|secret key|private key/i.test(error.stderr) && (!dir || /failed to write commit object|gpg failed|failed to sign/i.test(error.stderr))) {
      return `${none('Nothing was merged: the', 'The')} signature could not be made. If the key asks for a passphrase, a terminal is needed: merge there.`;
    }
    return none('Nothing was merged. This is what Git and the hooks said:', 'This is what Git and the hooks said:');
  }

  /**
   * After a merge that failed: the folder as it was before it. It had nothing
   * uncommitted then, so what is staged now, and what is different in the files of
   * the merge, comes from the merge, from a hook, or from somebody who has written
   * since. Where that is not just what the merge wrote (tree), it is put into the
   * stash first, so nothing is lost. Other files that somebody has changed and not
   * staged stay as they are.
   * What somebody else has begun there is not touched: git says so and does nothing, or it began since.
   * Answers a sentence when it put something there or left it, or ''.
   */
  async function takeBack(dir, { head, tree, changes, off }) {
    const lock = await lockFile(dir);
    await indexFree(lock);
    const operation = await worktrees.operationIn((await git.placeOf(dir)).gitDir);
    if (operation && !(operation === 'merge' && await isMergeOf(dir, head))) return `${OPERATIONS[operation]} was begun in the folder meanwhile, so nothing there was touched.`;
    // The user can have told git to go into submodules: what is not committed there would go.
    const more = { timeout: MERGE_TIMEOUT_MS, env: configEnv([['submodule.recurse', 'false']]) };
    const list = (...args) => text([...args, '-z'], dir, { maxBytes: MAX_LIST_BYTES }).then((out) => out.split('\0').filter(Boolean));
    // Conflicts have their marks in the files, and no hook has run.
    if ((await list('ls-files', '--unmerged')).length) await own([...off, 'merge', '--abort'], dir, more);
    const left = (await worktrees.filesOf(dir, { fresh: true })).names.filter((name) => changes.has(name));
    if (!left.length && !await isMerging(dir)) return '';
    const isFile = (name) => { const { was, is } = changes.get(name) || {}; return was !== 'module' && is !== 'module'; };
    const staged = await list('diff-index', '--cached', '--name-only', '--no-renames', '--ignore-submodules=all', 'HEAD');
    const input = [...new Set([...left, ...staged])].filter(isFile).map((name) => `${name}\0`).join('');
    // Not "add": it fails for a file that the merge has deleted.
    if (input) await own([...off, 'update-index', '--add', '--remove', '--replace', '-z', '--stdin'], dir, { ...more, input });
    const isOnlyOurs = line((await own(['write-tree'], dir).catch(() => ({ stdout: '' }))).stdout) === tree;
    const kept = isOnlyOurs ? '' : line((await own([...off, 'stash', 'create', 'A merge that was taken back'], dir, more)).stdout);
    if (kept) await own(['stash', 'store', '-m', 'Switchboard: from a merge that was taken back', kept], dir);
    // To where the branch is now: a commit that somebody has made meanwhile stays. Not --hard: that takes every change along.
    await own([...off, 'reset', '--merge', '--quiet', 'HEAD'], dir, more);
    return kept ? `What a hook or another program had changed in the folder meanwhile is in the stash (${kept.slice(0, 10)}).` : '';
  }

  /**
   * What has come up in the folder since the look, as sentences: the hooks of the merge
   * before this one can have taken minutes. at: the commit the target has to be at.
   * listed: the worktrees, when they were listed only just now.
   */
  async function whyNotAnyMore({ branch, head, entry }, at, { changes, mustNameNoOther }, listed) {
    const dir = entry.path;
    const entries = listed || await entriesOf(dir);
    const now = entries.find((one) => one.path === dir);
    if (now?.branch !== branch) return [`“${branch}” is not checked out in its folder any more.`];
    if (now.head !== at) return [`“${branch}” has another commit now than a moment ago.`];
    const why = await whyNotIn(now, entries, { ignoreModules: new Set([...changes].filter(([, { was, is }]) => was === 'module' || is === 'module').map(([name]) => name)) });
    if (why.length) return why;
    // Not beside the look at the files: one that somebody hides in between would be in neither. Those of the merges before this one are on disk by right.
    const stamp = await indexStamp(await git.placeOf(dir));
    const [unwatched, there] = await Promise.all([worktrees.unwatchedFiles(dir), at === head ? new Map() : changesBetween(dir, git.GIT_ENV, head, at)]);
    why.push(...await whyUnwatched(changes, unwatched));
    if (why.length) return why;
    // By itself and last: beside a git that takes longer, a branch that is checked out meanwhile would get the merge.
    const moved = await whyMovedOrHidden(dir, branch, at, { mustNameNoOther }, changes, stamp);
    return moved.length ? moved : whyBlocked(dir, new Map([...changes].filter(([name]) => there.get(name)?.is !== 'file')));
  }

  /**
   * The hook after a merge runs before git puts its notes on the merge away. When git is ended
   * during that hook the commit is made, and only MERGE_HEAD stays: without this it would look
   * like a merge that is not finished. Not one that a hook or a session has begun since.
   */
  async function putAway(dir, head, now) {
    if (await headAt(dir, 'MERGE_HEAD') === head && await headAt(dir, 'HEAD') === now) await own(['merge', '--quit'], dir);
  }
  /** The branch that has this commit instead of the target, as it is told. '' when none has. */
  async function wentTo(dir, target, head) {
    const on = (await text(['rev-parse', '--symbolic-full-name', 'HEAD'], dir)).trim();
    if (on === refOf(target) || !await isIn(dir, git.GIT_ENV, head, 'HEAD')) return '';
    return on === 'HEAD' ? 'A commit' : `“${on.replace(/^refs\/heads\//, '')}”`;
  }
  const afterText = (branch, { error, stopped }) => (stopped ? `“${branch}” is merged, and the hook that runs after it was stopped.`
    : error.timedOut ? `“${branch}” is merged, but a hook that runs after it took too long and was ended.` : `“${branch}” is merged, but a hook that runs after it did not end well:`);

  /** In the folder where the target is checked out, one after the other: { done, failed, hookFailed, is, isOurs }.
   *  isOurs: there is no commit of somebody else among those from the target to `is`.
   *  failed.isUnsure: git ran, and then nobody could read whether it is merged. */
  async function mergeInFolder({ target, found, settings, listed }, { off, changes, mustNameNoOther }, { isOwn, ...options }, run) {
    const dir = target.entry.path;
    const done = [];
    const env = configEnv(settings.entries);
    let at = target.head;
    let isOurs = true;
    let hasRun = false;
    let free = '';
    // An error here is not thrown: nobody would hear of those that are merged by then, nor could take them back.
    const brokeOff = (branch) => (err) => {
      log.warn(`[merge] broke off: ${withoutFolders(err.message)}`);
      return { done, is: at, isOurs, failed: { branch, isUnsure: hasRun, output: '', why: hasRun ? `Git ran, and then it could not be read what came of it: ${err.message}` : err.message } };
    };
    for (const one of found) {
      hasRun = false;
      const end = await mergeNext(one).catch(brokeOff(one.branch));
      if (end) return end;
    }
    return { done, is: at, isOurs, free };

    /** Answers how it all ends, or nothing: then the next one is merged. */
    async function mergeNext(one) {
      const { branch, head, tree, message, forward } = one;
      const before = at;
      const why = await whyNotAnyMore(target, before, { changes, mustNameNoOther }, one === found[0] ? listed : null);
      if (run.stopped) why.splice(0, why.length, await refused(dir, { error: { timedOut: true }, stopped: true }, !done.length));
      if (why.length) return { done, failed: { branch, why: why.join('\n'), output: '' }, is: at, isOurs };
      // Without the second one an ignored file that came since the look is written over. A merge that is no fast-forward does so whatever it is told.
      const how = forward ? ['--ff-only', '--no-overwrite-ignore'] : ['--no-ff', '--cleanup=whitespace', '-m', message];
      // --quiet: git says at the end that it is done, and when the app is gone and nobody reads that,
      // it dies there: the commit is made, and MERGE_HEAD stays. Conflicts are named all the same.
      await isOwn();
      hasRun = true;
      const ran = await runOwn([...off, 'merge', '--quiet', '--commit', '--no-squash', '--no-autostash', '--no-edit', '--no-log', '--no-stat', ...how, head], dir, { env, ...options }, run);
      // Not what git said counts, but what is there: a hook that runs after the merge can fail too.
      // And there is the branch: with "checkout -b" in a hook the merge goes to another one.
      // Whether a remote has it is asked at the same time, for keep(): that one looks whether it is about this commit.
      const [[now = '', ...parents], isFree] = await Promise.all([tipOf(dir, target.branch), one === found.at(-1) && !ran.error ? firstNotShared(dir, target.branch) : '']);
      free = isFree;
      const isOnlyThis = now === head || (parents.length === 2 && parents[0] === before && parents[1] === head); // and no commit on top
      const isThere = now !== before && (isOnlyThis || await isIn(dir, git.GIT_ENV, head, now));
      if (isThere && ran.error) await putAway(dir, head, now);
      // One of something else, that is not finished, somebody has begun since.
      const isOpen = await isMerging(dir) && await headAt(dir, 'MERGE_HEAD') === head;
      if (isThere && !isOpen) {
        isOurs &&= isOnlyThis;
        done.push(branch);
        at = now;
        if (ran.error) return { done, is: at, isOurs, hookFailed: { why: afterText(branch, ran), output: asText(ran.error.stderr) } };
        return null;
      }
      const elsewhere = ran.error ? '' : await wentTo(dir, target.branch, head);
      if (elsewhere) return { done, is: at, isOurs, failed: { branch, why: `${elsewhere} was checked out in its folder meanwhile, and the merge went there. “${target.branch}” is as it was.`, output: '' } };
      if (!ran.error) ran.error = Object.assign(new Error('Git made no merge'), { stdout: '', stderr: 'Git made no merge' });
      const reason = await refused(dir, ran, !done.length);
      const output = asText(`${ran.error.stdout}\n${ran.error.stderr}`);
      let kept = '';
      // Somebody has written there since the look, or begun a merge of their own: git says so before it does anything, and what is there stays.
      if (/would be overwritten by merge|You have not concluded your|because you have unmerged files/.test(ran.error.stderr)) return { done, is: at, isOurs, failed: { branch, why: reason, output } };
      try { kept = await takeBack(dir, { head, tree, changes, off }); } catch (err) {
        log.warn(`[merge] not taken back: ${withoutFolders(err.message)}`);
        kept = `But not all of it could be taken back: ${err.message}\n“git merge --abort” in a terminal in ${dir} does it.`;
      }
      return { done, is: at, isOurs, failed: { branch, why: (reason.endsWith(':') ? [kept, reason] : [reason, kept]).filter(Boolean).join('\n'), output } }; // the output comes under it
    }
  }

  /** Where it is checked out nowhere: all of them, or none. */
  async function mergeWithoutFolder(folder, { target, found, settings, cwd }, { isOwn, ...options }, run) {
    const env = { ...git.GIT_ENV, ...configEnv(settings.entries), GIT_ATTR_SOURCE: target.head };
    const sign = line((await read(['config', '--type=bool', '--get', 'commit.gpgSign'], cwd, { allowExitCodes: [1] })).stdout) === 'true';
    let at = target.head;
    for (const { branch, head, message, forward } of found) {
      if (forward) { at = head; continue; }
      const { tree } = await mergeTrees(cwd, env, at, head);
      const ran = await runOwn(['commit-tree', ...(sign ? ['-S'] : []), '-p', at, '-p', head, '-F', '-', tree], cwd, { input: message, ...options }, run);
      if (ran.error) return { done: [], failed: { branch, why: await refused('', ran), output: asText(ran.error.stderr) } };
      at = line(ran.stdout);
    }
    if (run.stopped) return { done: [], failed: { branch: found[0].branch, why: 'It was stopped, and nothing was merged.', output: '' } };
    // A signature can have taken minutes.
    const { inFolder, held } = await whoHas(folder, target.branch);
    if (inFolder) throw stale(`“${target.branch}” was checked out in a folder meanwhile. Look at it again.`);
    if (held) throw stale(`“${target.branch}”: ${heldText(held)} Nothing was merged.`);
    await isOwn();
    await own(['update-ref', '--no-deref', '-m', `merge ${found.map(({ branch }) => branch).join(', ')}: made by Switchboard`, refOf(target.branch), at, target.head], cwd)
      .catch((err) => { throw /cannot lock ref/.test(err.message) ? stale(`“${target.branch}” has another commit now, or another Git command is changing it. Nothing was merged. Look at it again.`) : err; });
    return { done: found.map(({ branch }) => branch), is: at, isOurs: true };
  }

  function checkRequest({ into, head, sources, bring = false, asItIs = false } = {}) {
    if (typeof into !== 'string' || !into || (typeof head !== 'string' && !asItIs)) throw new Error('Choose a branch to merge into.');
    if (bring && asItIs) return { into, bring };
    if (!Array.isArray(sources)) throw new Error('This is not a list of branches');
    for (const { forward, message } of sources) {
      if (forward) continue;
      if (typeof message !== 'string' || !message.trim()) throw new Error('A merge commit needs a message.');
      if (message.length > MAX_MESSAGE || message.includes('\0')) throw new Error('This message is too long, or not text.');
    }
    return { into, bring: bring === true, branches: sources.map(({ branch }) => branch) };
  }

  /** One change of the worktrees at a time, and after what is being staged now. */
  const inTurn = (work) => worktrees.inTurn(() => afterStaging(async () => {}).then(work));

  /**
   * request: { into, head, sources: [{ branch, head, message, forward }] }, the heads
   * as look() told them. An error with `stale` says that something has moved since.
   * Answers { done, was, is, undo, failed, hookFailed }. undo: a number for undo(), or null.
   * { into, bring: true, asItIs: true } brings the main branch in without a look before: one of
   * several (branch-behind.js in public). An error has `conflicts` then, and nothing to do is { done: [], already }.
   * own: rejects when Git does not answer for the checkout of this folder any more. Asked right before each git that writes.
   */
  function merge(folder, request, { by = null, own: isOwn = async () => {}, ...options } = {}) {
    const run = { by, folder, into: request?.into, stopped: false, end: () => {} };
    runs.add(run);
    return inTurn(() => mergeNow(folder, request, { isOwn, ...options }, run)).finally(() => runs.delete(run));
  }

  async function mergeNow(folder, request, { isOwn, timeoutMs, waitMs }, run) {
    await isOwn(); // others can have been before it
    const all = await gather(folder, checkRequest(request));
    const { target, held, sources } = all;
    const asItIs = !!request.bring && !!request.asItIs;
    if (!asItIs && target.head !== request.head) throw stale(`“${target.branch}” has another commit now than a moment ago. Look at it again.`);
    for (const [i, { branch, head }] of sources.entries()) {
      if (!asItIs && request.sources[i]?.head !== head) throw stale(`“${branch}” has another commit now than a moment ago. Look at it again.`);
    }
    for (const branch of [target.branch, ...sources.filter((one) => !one.remote).map((one) => one.branch)]) if (held.has(branch)) throw new Error(`“${branch}”: ${heldText(held.get(branch))}`);
    const { entry } = target;
    const inFolder = entry && whyNotIn(entry, all.entries);
    inFolder?.catch(() => {}); // it is awaited below
    const ahead = entry && lookAhead(entry);
    const ready = await withLook(all, async (env, cwd, settings) => {
      const [before, trying] = await allOver(entry ? inFolder.then((why) => [...whyTwice(all.entries, target.branch), ...why]) : Promise.resolve([]), tryAll(cwd, env, target.head, sources, { isTold: false }));
      if (before.length) throw new Error(before.join('\n'));
      const { found, end, changes } = await trying;
      const not = found.filter((one) => !one.fits);
      if (asItIs && not[0]?.already) return null;
      if (asItIs && not.length) throw Object.assign(new Error(not[0].unrelated ? 'The two branches have no commit in common.' : 'It does not fit.'), { conflicts: not[0].conflicts });
      if (not.length) throw stale(not[0].already ? `“${not[0].branch}” is in “${target.branch}” already.` : `“${not[0].branch}” does not fit. Look at it again.`);
      const plan = found.map((one, i) => ({ branch: one.branch, head: one.head, tree: one.tree, remote: one.remote,
        ...(asItIs ? { message: messageFor(one, target.branch), forward: one.canForward } : { message: request.sources[i].message, forward: !!request.sources[i].forward }) }));
      if (found.some((one, i) => plan[i].forward && !one.canForward)) throw stale('A fast-forward is not possible any more. Look at it again.');
      const folderReady = entry ? await whyNotThese(entry, env, target.head, end, { known: changes, ahead }) : null;
      if (folderReady?.why.length) throw new Error(folderReady.why.join('\n'));
      return { target, found: plan, settings, cwd, folderReady };
    });
    if (!ready) return { done: [], already: true, undo: null };
    let result;
    if (entry) {
      const { root } = await git.placeOf(entry.path);
      notWhileCommitting(root);
      const lock = await lockFile(root);
      await indexFree(lock, { waitMs }).catch((err) => { throw err.code === 'LOCKED' ? lockedError(lock, 'nothing was merged') : err; });
      // A session can have begun, and its git made a commit, during the look.
      const listed = await entriesOf(folder);
      const [now] = listed.filter((one) => one.path === entry.path);
      if (now?.branch !== target.branch || now.head !== target.head) throw stale(`“${target.branch}” has moved during the look. Look at it again.`);
      if (now.sessions?.working || now.sessions?.tasks.length) throw new Error('A session or a task has begun to work in its folder. Nothing was merged.');
      committing.add(root);
      try { result = await mergeInFolder({ ...ready, listed }, ready.folderReady, { isOwn, timeoutMs }, run); } finally { committing.delete(root); }
    } else result = await mergeWithoutFolder(folder, ready, { isOwn, timeoutMs }, run);
    const { is = target.head, isOurs, free = '', ...told } = result;
    log.info(`[merge] ${result.done.length} of ${sources.length} merged`);
    // Not when a hook or a session has made a commit in between: it would go too.
    return { ...told, was: target.head, is, undo: result.done.length && isOurs ? await keep(ready.cwd, { into: target.branch, was: target.head, is, branches: result.done, isRemotes: ready.found.some((one) => one.remote && one.head === is) }, free) : null };
  }

  // --- Undo ---

  /** free: what firstNotShared() said of its branch. Answers its number, or null when it cannot be undone. The merge is done whatever happens here. */
  async function keep(cwd, one, free = '') {
    try {
      const common = await commonOf(cwd);
      const id = ++lastMade;
      made.set(id, { ...one, common, repository: fileKey(common), at: Date.now() });
      if (made.size > MERGES_KEPT) made.delete(made.keys().next().value);
      // Where the branch is was looked at right after the merge, and undo() looks again.
      return (one.isRemotes || free !== one.is) && await isMergeShared(cwd, one) ? null : id;
    } catch (err) {
      log.warn(`[merge] no undo: ${withoutFolders(err.message)}`);
      return null;
    }
  }

  /** One text for the remote branches, out of the files: after the last git there is no other one. The same always when they do not say it. */
  const remotesNow = async (folder) => JSON.stringify([...(await branchesOf(await git.placeOf(folder)))?.ids || []].filter(([ref]) => ref.startsWith('refs/remotes/')).sort());
  const PUSHED = 'Something was pushed or fetched just now. Nothing was undone. Try again.';
  const sharedText = (into) => `A remote branch has the last commit of “${into}”, so this merge is not undone.`;
  async function whyNotUndo(cwd, one) {
    const { into, is } = one;
    const shared = isMergeShared(cwd, one);
    shared.catch(() => {}); // it is awaited below
    if (await headAt(cwd, refOf(into)) !== is) return `“${into}” has other commits now, so this merge cannot be undone here.`;
    if (await shared) return sharedText(into);
    return '';
  }

  /**
   * "git reset" cannot be told where the branch has to be. When a commit was made, or another branch checked
   * out, between the last look and it, it goes back to where git has noted that it came from.
   */
  async function putOnTop(dir, { into, was, is }, off) {
    const [from, tip, now] = await Promise.all(['ORIG_HEAD', refOf(into), 'HEAD'].map((ref) => headAt(dir, ref)));
    if (now !== was || !from || ((from === was || from === is) && tip !== is)) return;
    // Another branch that was at this commit already: it is as it was, and the merge is still there.
    if (from !== was) await own([...off, 'reset', '--keep', '--quiet', from], dir, { timeout: MERGE_TIMEOUT_MS, env: configEnv([['submodule.recurse', 'false']]) });
    throw new Error(`Another program changed the branch in the folder of “${into}” at the same moment. The folder is as it was before, and nothing was undone. Try again.`);
  }

  /** The newest first: [{ id, into, branches, at }]. */
  async function merges(folder) {
    if (!made.size) return [];
    const [repository, heads] = await Promise.all([repositoryOf(folder), worktrees.refsSeen(folder).then(headsOf)]);
    const open = [...made].filter(([, one]) => one.repository === repository && heads.get(one.into) === one.is);
    if (!open.length) return [];
    // One git for all: what came with these merges and is at no remote. Only those it does not name are asked about by themselves.
    const alone = new Set((await text(['rev-list', ...open.map(([, one]) => one.is), '--not', '--remotes', ...open.map(([, one]) => one.was), '--'], folder, { maxBytes: MAX_LIST_BYTES })).split(/\r?\n/));
    const isOpen = await Promise.all(open.map(async ([, one]) => alone.has(one.is) || !await isMergeShared(folder, one)));
    return open.filter((_, i) => isOpen[i]).map(([id, { into, branches, at }]) => ({ id, into, branches, at })).reverse();
  }

  /** own: as for merge(). */
  const undo = (folder, id, { own: isOwn = async () => {} } = {}) => inTurn(async () => {
    await isOwn();
    const one = made.get(id);
    if (!one || one.repository !== await repositoryOf(folder)) throw new Error('This merge cannot be undone here any more. Nothing was changed.');
    const { into, was, is, common } = one;
    const [listing, comparing] = [entriesOf(folder), changesBetween(folder, git.GIT_ENV, is, was)];
    for (const asked of [listing, comparing]) asked.catch(() => {}); // each is awaited below
    const why = await whyNotUndo(folder, one);
    if (why) throw new Error(why);
    const entries = await listing;
    const held = (await heldBranches(common)).get(into); // after the list: a rebase takes the branch off its folder
    if (held) throw new Error(`“${into}”: ${heldText(held)}`);
    const entry = entries.find((other) => other.branch === into);
    if (entry) {
      const away = whyNotThere(entry);
      if (away.length) throw new Error(away.join('\n'));
      const { root } = await git.placeOf(entry.path);
      notWhileCommitting(root);
      // Before the looks: whoever has the index now stages or commits something.
      const lock = await lockFile(root);
      await indexFree(lock).catch(() => { throw lockedError(lock, 'nothing was undone'); });
      const changes = await comparing;
      const modules = new Set([...changes].filter(([, change]) => change.is === 'module' || change.was === 'module').map(([name]) => name));
      const against = [...whyTwice(entries, into), ...await whyNotIn(entry, entries, { ignoreModules: modules })];
      if (against.length) throw new Error(against.join('\n'));
      // A push can have come while the files were looked at.
      const [stamp, remotes] = await Promise.all([indexStamp(await git.placeOf(entry.path)), remotesNow(folder)]);
      const [{ why: these, off, mustNameNoOther }, isPushed] = await Promise.all([whyNotThese(entry, git.GIT_ENV, is, was, { known: changes }), isMergeShared(folder, one)]);
      if (isPushed) throw new Error(sharedText(into));
      if (these.length) throw new Error(these.join('\n'));
      const moved = await whyMovedOrHidden(entry.path, into, is, { mustNameNoOther }, changes, stamp);
      if (!moved.length) moved.push(...await whyBlocked(entry.path, changes));
      if (moved.length) throw new Error(`${moved.join('\n')} Nothing was undone.`);
      if (await remotesNow(folder) !== remotes) throw new Error(PUSHED);
      await isOwn();
      await own([...off, 'reset', '--keep', '--quiet', was], entry.path, { timeout: MERGE_TIMEOUT_MS, env: configEnv([['submodule.recurse', 'false']]) });
      await putOnTop(entry.path, one, off);
    } else {
      const remotes = await remotesNow(folder);
      if (await isMergeShared(folder, one)) throw new Error(sharedText(into));
      // By itself and last, as whyMoved(): the first list is from before the other questions.
      const now = await whoHas(folder, into);
      if (now.inFolder) throw new Error(`“${into}” was checked out in a folder meanwhile. Nothing was undone. Try again.`);
      if (now.held) throw new Error(`“${into}”: ${heldText(now.held)} Nothing was undone.`);
      if (await remotesNow(folder) !== remotes) throw new Error(PUSHED);
      await isOwn();
      await own(['update-ref', '--no-deref', '-m', 'undo a merge: made by Switchboard', refOf(into), was, is], entries[0].path);
    }
    made.delete(id);
    log.info('[merge] undone');
    return { into, branches: one.branches };
  });

  /** Ends the merges that this window has asked for, also one that has not begun yet. */
  const stop = (by) => { for (const run of runs) if (run.by === by) { run.stopped = true; run.end(); } };

  /** For the question before a quit, as the tasks tell it: nobody would take back a merge that fails then. */
  const running = () => [...runs].map(({ folder, into }) => ({ label: `Merge into ${into}`, projectPath: folder }));

  return { look, merge, merges, undo, stop, running };
}

module.exports = { createGitLand, parseNumstat, configEnv };
