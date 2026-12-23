'use strict';
// work-page-git.js: what git knows of the work of a session in one repository or
// worktree, for the page "Work of this session" (work-page.js).
//
// It only looks, with the calls of git.js: nothing is fetched. "Pushed" means that a
// branch of a remote had the commit at the last fetch or push from this computer.
//
// A commit is one of the session's when git answered it with its hash (sure), or when
// it was written by the user of this repository while the session worked.

const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { unmergedBranches } = require('./project-branches');

const COMMITS_LOOKED_AT = 2000;
const COUNTED_BYTES = 2 * 1024 * 1024; // a new file larger than this has no number of lines
const COUNTED_MS = 1500;
const AT_ONCE = 16;
/** git gives whole seconds, and the answer to a command is written after it. */
const BEFORE_MS = 1000;
const AFTER_MS = 5000;

const FORMAT = '--format=%H%x00%h%x00%at%x00%ct%x00%ae%x00%S%x00%s'; // with -z: a subject can hold any other character
const FIELDS = 7;

/** trees: the commits other worktrees are at, without a branch. */
function commitsFrom(stdout, onHead, trees = []) {
  const fields = stdout.split('\0');
  return Array.from({ length: Math.floor(fields.length / FIELDS) }, (_, i) => {
    const [hash, short, at, committed, email, ref, subject] = fields.slice(i * FIELDS, (i + 1) * FIELDS);
    const branch = onHead || trees.includes(ref) ? null : ref.replace(/^refs\/heads\//, '');
    return { hash, short, ms: Number(at) * 1000, committedMs: Number(committed) * 1000, email, subject, branch, onHead };
  });
}

/** path -> [added, removed], of `git diff --numstat -z`. null for both: not text. */
function linesFrom(stdout) {
  const lines = new Map();
  const records = stdout.split('\0');
  for (let i = 0; i < records.length; i++) {
    const found = /^(\d+|-)\t(\d+|-)\t([^]*)$/.exec(records[i]);
    if (!found) continue;
    // A renamed file: nothing here, then its old name and its new one.
    const name = found[3] || records[i += 2];
    lines.set(name, found[1] === '-' ? [null, null] : [Number(found[1]), Number(found[2])]);
  }
  return lines;
}

/** The lines of new files, which no diff counts. Not of all when there are very many. */
async function countNew(root, files) {
  const until = Date.now() + COUNTED_MS;
  const waiting = files.filter((file) => file.status === 'untracked');
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let file = waiting.pop(); file && Date.now() < until; file = waiting.pop()) {
      const name = path.join(root, file.path);
      try {
        const stat = await fsp.lstat(name);
        if (!stat.isFile() || stat.size > COUNTED_BYTES) continue;
        const content = await fsp.readFile(name);
        if (content.includes(0)) continue;
        let count = content.length && content.at(-1) !== 10 ? 1 : 0;
        for (let at = content.indexOf(10); at !== -1; at = content.indexOf(10, at + 1)) count++;
        Object.assign(file, { added: count, removed: 0 });
      } catch { /* it is gone again */ }
    }
  }));
}

/**
 * spans      [[from, to]] in ms, when the session worked; named: the hashes git answered it with
 * changedOf  (root, [{ path, oldPath }]) -> { by: [[path, ms]], those the session changed, and when;
 *            rest: [path], what else it changed below root and is still there }
 * Answers { root, common, branch, detached, worktree, commits, remote, files, others, ignored, stashes, lost,
 * elsewhere, branches, base, problems }. files: not committed and changed by the session; others: how many
 * more are not committed; otherCommits: [{ hash, ms }], not pushed, and neither in its time nor of its user; ignored: changed by it, and git ignores them; stashes: how many were made while it
 * worked; lost: how many of `named` are on no branch any more; elsewhere: those of `named` that are not here.
 * problems: what could not be read, as sentences for the page.
 */
async function workIn(folder, { spans, named, changedOf }) {
  const { root, checkout } = await git.openCheckout(folder);
  const problems = [];
  const or = (what, fallback) => (err) => { problems.push(`${what}: ${err.message}`); return fallback; };
  const text = async (args, options) => {
    const { stdout, truncated } = await git.read(args, root, { maxBytes: 16 * 1024 * 1024, allowExitCodes: [1], ...options });
    if (truncated) throw new Error('git says too much');
    return stdout;
  };
  const [place, common, email, remotes, hasHead] = await Promise.all([
    git.folderBranch(root), git.gitCommonDir(root).then((dir) => fsp.realpath(dir)),
    text(['config', '--get', 'user.email']), text(['remote']), text(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']),
  ]);
  const user = email.trim().toLowerCase();
  const sure = new Map();
  for (const hash of named) sure.set(hash.slice(0, 7), [...(sure.get(hash.slice(0, 7)) || []), hash]);
  const since = spans.length ? `--since=${new Date(spans[0][0] - BEFORE_MS).toISOString()}` : null;
  const isRemote = !!remotes.trim();

  /**
   * What is not pushed is asked without a date: git stops at the first commit that is older, and one
   * with a wrong date would hide all that come before it. The dates only bound the pushed ones.
   */
  async function commitsOf() {
    if (!since) return { commits: [], otherCommits: [], lost: 0, elsewhere: [] };
    const log = (...of) => text(['log', '-z', FORMAT, `-${COMMITS_LOOKED_AT}`, ...of, '--']);
    const head = hasHead ? ['HEAD'] : [];
    const trees = (await text(['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/)
      .map((tree) => /^HEAD ([0-9a-f]{40,64})\r?\ndetached$/m.exec(tree)?.[1]).filter((hash) => hash && !/^0+$/.test(hash));
    const both = async (...of) => {
      const lists = await Promise.all([hasHead ? log(...of, 'HEAD') : '', log(...of, '--branches', ...trees, '--not', ...head)]);
      return [commitsFrom(lists[0], true), commitsFrom(lists[1], false, trees)];
    };
    const [open, dated] = await Promise.all([both(...(isRemote ? ['--not', '--remotes', '--not'] : [])), isRemote ? both(since) : []]);
    if (open.some((list) => list.length === COMMITS_LOOKED_AT && list.at(-1).committedMs >= spans[0][0] - BEFORE_MS)) {
      problems.push(`Only the newest ${COMMITS_LOOKED_AT.toLocaleString('en-US')} commits that are not pushed were looked at`);
    }
    const all = new Map(dated.flat().map((commit) => [commit.hash, { ...commit, pushed: true }]));
    for (const commit of open.flat()) all.set(commit.hash, { ...commit, pushed: false });
    const found = new Set();
    const commits = [...all.values()].flatMap(({ email: author, committedMs, ...commit }) => {
      const names = (sure.get(commit.hash.slice(0, 7)) || []).filter((hash) => commit.hash.startsWith(hash));
      for (const name of names) found.add(name);
      const inTime = (!user || author.toLowerCase() === user) && spans.some(([from, to]) => commit.ms >= from - BEFORE_MS && commit.ms <= to + AFTER_MS);
      return names.length || inTime ? [{ ...commit, sure: names.length > 0 }] : [];
    });
    const mine = new Set(commits.map((commit) => commit.hash));
    const otherCommits = [...all.values()].filter((commit) => !commit.pushed && !mine.has(commit.hash) && commit.ms >= spans[0][0] - BEFORE_MS && commit.ms <= spans.at(-1)[1] + AFTER_MS)
      .map(({ hash, ms }) => ({ hash, ms }));
    return { commits, otherCommits, ...await missing(named.filter((name) => !found.has(name)), [...head, ...trees], new Set([...all.values()].map((commit) => commit.ms))) };
  }

  /** Of the commits git told the session about, those on no branch, and those of another repository. */
  async function missing(names, tips, times) {
    if (!names.length) return { lost: 0, elsewhere: [] };
    const known = (await text(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: names.map((name) => `${name}\n`).join('') })).split(/\r?\n/);
    const here = names.flatMap((_, i) => /^([0-9a-f]{40,64}) commit$/.exec(known[i])?.[1] || []);
    // Digits alone can be any number in brackets.
    const elsewhere = names.filter((name, i) => known[i]?.endsWith(' missing') && /[a-f]/.test(name));
    if (!here.length) return { lost: 0, elsewhere };
    const loose = new Set(here);
    const left = commitsFrom(await text(['log', '-z', FORMAT, '--stdin', '--not', ...tips, '--branches', '--remotes', '--tags'], { input: here.map((hash) => `${hash}\n`).join('') }), false);
    // One that was amended or rebased has the time it was written in common with what took its place.
    return { lost: left.filter((commit) => loose.has(commit.hash) && !times.has(commit.ms)).length, elsewhere };
  }

  /** git lists a stash as a commit, with the time it was made. */
  async function stashesOf() {
    const made = await text(['log', '-g', '-1000', '--format=%ct', 'refs/stash', '--'], { allowExitCodes: [128] }); // 128: there is none
    return made.split(/\r?\n/).filter((at) => at && spans.some(([from, to]) => at * 1000 >= from - BEFORE_MS && at * 1000 <= to + AFTER_MS)).length;
  }

  async function ignoredOf(names) {
    if (!names.length) return [];
    // As rulingLine() in git.js: this command does not take --literal-pathspecs, and "./" keeps a name a name.
    const { stdout } = await git.runBounded([...git.GLOBAL_ARGS.filter((arg) => arg !== '--literal-pathspecs'), 'check-ignore', '-z', '--stdin'], root,
      { env: git.GIT_ENV, input: names.map((name) => `./${name}\0`).join(''), maxBytes: 16 * 1024 * 1024, allowExitCodes: [1] });
    return stdout.split('\0').filter(Boolean).map((name) => name.replace(/^\.\//, ''));
  }

  async function filesOf() {
    const changes = await git.listChanges(root, checkout);
    const { by, rest } = await changedOf(root, changes.map(({ path: name, oldPath }) => ({ path: name, oldPath })));
    const ignored = await ignoredOf(rest).catch(or('Which files git ignores cannot be told', []));
    if (!by.length) return { files: [], others: changes.length, ignored };
    const old = new Map(changes.map((change) => [change.path, change]));
    const names = [...new Set(by.flatMap(([name]) => [name, old.get(name).oldPath]).filter(Boolean))];
    const [committed, numbers] = await Promise.all([
      hasHead ? git.lastCommits(root, names, by.reduce((first, [, ms]) => Math.min(first, ms), Infinity)).catch((err) => { if (err.timedOut) throw err; return new Map(); }) : new Map(),
      hasHead ? git.read([...checkout.off, ...git.DIFF_ARGS, ...checkout.submodules, '--numstat', '-z', 'HEAD', '--'], root, { maxBytes: 16 * 1024 * 1024 })
        .then(({ stdout }) => linesFrom(stdout), () => new Map()) : new Map(),
    ]);
    // What it changed before the last commit of the file is in that commit.
    const files = by.filter(([name, ms]) => !ms || ms >= Math.max(committed.get(name) || 0, committed.get(old.get(name).oldPath) || 0) + 1000)
      .map(([name, ms]) => ({ path: name, status: old.get(name).status, ms, added: numbers.get(name)?.[0] ?? null, removed: numbers.get(name)?.[1] ?? null }));
    await countNew(root, files);
    return { files: files.sort((a, b) => b.ms - a.ms), others: changes.length - files.length, ignored };
  }

  const [{ commits, otherCommits, lost, elsewhere }, { files, others, ignored }, stashes, open] = await Promise.all([
    commitsOf().catch(or('Its commits cannot be told', { commits: [], otherCommits: [], lost: 0, elsewhere: [] })),
    filesOf().catch(or('What is not committed cannot be told', { files: [], others: 0, ignored: [] })),
    stashesOf().catch(or('The stashes cannot be told', 0)),
    unmergedBranches(root).catch(or('The branches cannot be told', { base: null, branches: [] })),
  ]);
  const hashes = new Set(commits.map((commit) => commit.hash));
  return {
    root, common, ...place, remote: isRemote, commits: commits.sort((a, b) => b.ms - a.ms), files, others, otherCommits, ignored, stashes, lost, elsewhere,
    base: open.base, branches: open.branches.filter((branch) => hashes.has(branch.hash)).map(({ name, hash, ahead }) => ({ name, hash, ahead })), problems,
  };
}

module.exports = { workIn, linesFrom };
