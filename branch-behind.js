'use strict';
// branch-behind.js: how far a branch is behind the main one, and the newest state of
// origin when somebody asks for it. Bringing the main branch in is git-land.js.
//
//   behind(folder, { branches })   how many commits of the main branch each of them lacks
//   fetch(folder, { by })          gets what is new at origin
//   stop(by)
//
//  - The main branch is that of origin as this computer has it, else the local one.
//  - Nothing here fetches by itself: fetch() is a click of the user. The hooks and the
//    sign-in are those of a "git fetch" in a terminal, but nobody can type a password.
//  - Only what is known of the remotes changes, also where the settings of origin name
//    branches or tags of the user as the place for what comes (a mirror).
//  - All branches are counted by one git. One before 2.41 cannot, and is asked for each. What was
//    counted between two commits is not asked again (git-counted.js).

const fsp = require('fs/promises');
const path = require('path');
const { asText, netEnv } = require('./pull-make');
const { withoutFolders } = require('./log-detail');
const { fileKey } = require('./file-identity');
const { checkedOut } = require('./git-refs');
const { createCounted } = require('./git-counted');

const ANSWER_MS = 30_000;
const FETCH_MS = 10 * 60_000;
const ARGS_MAX = 20_000; // Windows has room for 32,000 characters on a command line
const LOG_TAIL = 4096;
const HEADS = 'refs/heads/';
const REMOTES = 'refs/remotes/';

/** The main branch that counts, out of refsOf() or refsSeen() of git-worktrees.js: { name, branch, ref, head, remote }, or null. branch: "origin/main", or "main". */
function mainFrom({ main, mainRefs, ids }) {
  const ref = mainRefs.find((one) => one.startsWith(REMOTES)) || mainRefs[0];
  if (!ref) return null;
  const remote = ref.startsWith(REMOTES);
  return { name: main, branch: ref.slice((remote ? REMOTES : HEADS).length), ref, head: ids.get(ref), remote };
}

/** The names in parts that fit on a command line each. */
function inParts(names, most = ARGS_MAX) {
  const parts = [];
  let size = Infinity;
  for (const name of names) {
    if (size + name.length > most) { parts.push([]); size = 0; }
    parts.at(-1).push(name);
    size += name.length + 3;
  }
  return parts;
}

/** Why origin could not be read, in words: [sentence, whether what git printed says more]. partly: it has answered before. */
function refusal(err, partly = false) {
  const said = String(err.stderr || '');
  if (err.timedOut) return ['The remote “origin” gave no answer. Look at the connection, then try again.', false];
  if (/Authentication failed|Permission denied|could not read (?:Username|Password)|terminal prompts disabled|returned error: 40[13]|Host key verification failed/i.test(said)) {
    return ['The remote “origin” refused the sign-in. “git fetch” in a terminal can ask you for it. Git said:', true];
  }
  if (/Could not resolve host|Connection (?:refused|timed out|reset|closed)|Failed to connect|Could not connect|Network is unreachable|No route to host/i.test(said)) {
    return ['The remote “origin” gave no answer. Look at the connection, then try again. Git said:', true];
  }
  return [partly ? 'Not all of “origin” could be fetched. Git said:' : 'The remote “origin” could not be read. Git said:', true];
}

/** worktrees: git-worktrees.js of the same repositories. */
function createBranchBehind({ git = require('./git'), worktrees, log, answerMs = ANSWER_MS }) {
  const { read, text, refsSeen } = worktrees;

  let isOld = false; // a git that does not count for all at once
  /** [[key, number]]: how many commits of `head` each of these branches does not have. ids: branch → its commit. */
  async function countNow(cwd, head, ids) {
    const all = async (part) => {
      const out = await text(['for-each-ref', `--format=%(refname)%00%(objectname)%00%(ahead-behind:${head})`, ...part.map((name) => HEADS + name)], cwd);
      // With the commit the branch is at now: it can be another one by this time.
      return out.split(/\r?\n/).filter(Boolean).map((line) => { const [, id, numbers] = line.split('\0'); return [id, Number(numbers.split(' ')[1])]; });
    };
    if (!isOld) {
      try { return (await Promise.all(inParts([...ids.keys()]).map(all))).flat(); } catch (err) {
        if (!/unknown field name/.test(err.message)) throw err;
        isOld = true;
      }
    }
    return Promise.all([...new Set(ids.values())].map(async (id) => [id, Number(await text(['rev-list', '--count', head, '--not', id, '--'], cwd))]));
  }

  const counted = createCounted();
  /** branch → how many commits of `head` it does not have. refs: refsSeen(). */
  async function countFor(cwd, head, branches, refs) {
    const ids = new Map(branches.map((name) => [name, refs.ids.get(HEADS + name)]));
    const place = refs.isPlain ? await git.placeOf(cwd) : null;
    const counts = await counted(place, head, [...ids.values()], (left) => countNow(cwd, head, new Map([...ids].filter(([, id]) => left.includes(id)))));
    return new Map([...ids].filter(([, id]) => counts.has(id)).map(([name, id]) => [name, counts.get(id)]));
  }

  /**
   * When this computer last heard of the main branch at origin, in ms, or null: a fetch writes down
   * what it found, also when nothing was new; a push and a clone leave a line in the history of the ref.
   */
  async function askedAt(folder, { name, ref, head }) {
    const { commonDir } = await git.placeOf(folder);
    const others = await fsp.readdir(path.join(commonDir, 'worktrees')).catch(() => []);
    const found = (line) => { const [id, , what = ''] = line.split('\t'); return id === head && what.startsWith(`branch '${name}' of `); };
    const fetched = [commonDir, ...others.map((id) => path.join(commonDir, 'worktrees', id))].map(async (dir) => {
      const file = path.join(dir, 'FETCH_HEAD');
      try { return (await fsp.readFile(file, 'utf8')).split('\n').some(found) ? (await fsp.stat(file)).mtimeMs : 0; } catch { return 0; }
    });
    const history = async (file, is = () => true) => {
      try {
        const last = (await tailOf(path.join(commonDir, 'logs', file))).trimEnd().split('\n').at(-1);
        return is(last) ? Number(/> (\d+) [+-]\d{4}(?:\t|$)/.exec(last)?.[1] || 0) * 1000 : 0;
      } catch { return 0; }
    };
    return Math.max(...await Promise.all([...fetched, history(ref), history(`${REMOTES}origin/HEAD`, (line) => line.includes('\tclone: '))])) || null;
  }

  async function tailOf(file) {
    const handle = await fsp.open(file);
    try {
      const { size } = await handle.stat();
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(size, LOG_TAIL)), 0, Math.min(size, LOG_TAIL), Math.max(0, size - LOG_TAIL));
      return buffer.toString('utf8', 0, bytesRead);
    } finally { await handle.close(); }
  }

  const hasOrigin = async (cwd) => (await read(['config', '--get', 'remote.origin.url'], cwd, { allowExitCodes: [1] })).stdout.trim() !== '';

  /**
   * branches: those that are asked about, or 'trees' for all that are checked out in a worktree; without them, the one the folder is on.
   * Answers { branch, main: { name, branch, remote } or null, at, canFetch, counts: { branch: number } }.
   * counts has no main branch that is counted from, and none that is not there. at: null when it is not known.
   */
  async function behind(folder, { branches } = {}) {
    if (branches === 'trees') branches = await git.placeOf(folder).then(checkedOut) || (await worktrees.entriesOf(folder)).map((entry) => entry.branch).filter(Boolean);
    const isList = Array.isArray(branches);
    if (isList && !branches.every((name) => typeof name === 'string')) throw new Error('This is not a list of branches');
    const [refs, own] = await Promise.all([refsSeen(folder), isList ? null : git.folderBranch(folder)]);
    const main = mainFrom(refs);
    const wanted = main ? [...new Set(isList ? branches : [own?.branch])].filter((name) => name && refs.ids.has(HEADS + name) && HEADS + name !== main.ref) : [];
    const [counts, at, canFetch] = await Promise.all([
      wanted.length ? countFor(folder, main.head, wanted, refs) : new Map(),
      main?.remote ? askedAt(folder, main) : null,
      refs.refs.some((ref) => ref.startsWith(`${REMOTES}origin/`)) || hasOrigin(folder),
    ]);
    return { branch: own?.branch || '', main: main && { name: main.name, branch: main.branch, remote: main.remote }, at, canFetch, counts: Object.fromEntries(counts) };
  }

  // --- The newest state ---

  const runs = new Map(); // the key of the repository → { by: Set of who asked, end, stopped, done }

  /** What "git fetch" gets as its settings say, but only what goes to the branches of a remote: its last arguments. */
  async function whatToFetch(folder) {
    const { stdout } = await read(['config', '-z', '--get-regexp', '^remote\\.origin\\.(url|fetch)$'], folder, { allowExitCodes: [1] });
    const entries = stdout.split('\0').filter(Boolean).map((entry) => { const at = entry.indexOf('\n'); return at < 0 ? [entry, ''] : [entry.slice(0, at), entry.slice(at + 1)]; });
    const valuesOf = (key) => entries.filter(([name, value]) => name === key && value.trim()).map(([, value]) => value);
    if (!valuesOf('remote.origin.url').length) throw new Error('This repository has no remote “origin”, so there is nothing to fetch.');
    const all = valuesOf('remote.origin.fetch');
    const isRemote = (one) => /:(?:refs\/)?remotes\//.test(one);
    if (!all.some(isRemote)) throw new Error('This repository is not set up to keep the branches of “origin” beside your own, as after “git clone --bare” or “--mirror”. Nothing was fetched.');
    const those = all.filter((one) => isRemote(one) || one.startsWith('^'));
    // With --refmap= the settings do not count any more. Without it git would follow them as well.
    return those.length === all.length ? ['origin'] : ['--refmap=', 'origin', ...those];
  }

  /**
   * An error has what git printed as `output`, and `partly` when something may have come all the same. Two that ask for one repository wait for the same answer.
   * own: rejects when Git does not answer for the checkout of this folder any more. Asked right before the fetch.
   */
  async function fetch(folder, { by = null, own = async () => {} } = {}) {
    const place = await git.placeOf(folder);
    const key = fileKey(place.commonDir); // two windows can know it by two names
    let run = runs.get(key);
    if (!run) {
      run = { by: new Set(), end: () => {}, stopped: false };
      runs.set(key, run);
      run.done = fetchNow(folder, run, { own, top: place.root || folder }).finally(() => runs.delete(key));
    }
    run.by.add(by);
    await run.done;
    return {};
  }

  async function fetchNow(folder, run, { own, top }) {
    const ask = (args, timeout, more) => {
      if (run.stopped) throw new Error('stopped');
      return git.runBounded(args, folder, { env: netEnv(), timeout, top, onStart: (stop) => { run.end = stop; }, ...more });
    };
    const what = await whatToFetch(folder);
    let partly = false;
    try {
      // First whether it answers at all: git forgets when it fetched last as soon as a fetch fails, and one that brings much can take minutes.
      await ask(['ls-remote', 'origin', 'HEAD'], answerMs);
      await own();
      partly = true;
      await ask(['fetch', '--no-recurse-submodules', '--no-auto-gc', '--no-prune-tags', ...what], FETCH_MS, { hooks: true });
    } catch (err) {
      if (run.stopped) throw Object.assign(new Error('The fetch was stopped.'), { partly });
      if (err.code === 'NOT_OWN') throw err;
      log.info(`[fetch] ${err.timedOut ? 'no answer' : withoutFolders(asText(err.message))}`);
      const [why, more] = refusal(err, partly);
      throw Object.assign(new Error(why), { output: more ? asText(err.stderr) : '', partly });
    }
    log.info('[fetch] done');
  }

  /** Ends the fetch that this window alone waits for. */
  function stop(by) {
    for (const run of runs.values()) {
      if (!run.by.delete(by) || run.by.size) continue;
      run.stopped = true;
      run.end();
    }
  }

  return { behind, fetch, stop };
}

module.exports = { createBranchBehind, mainFrom, inParts, refusal };
