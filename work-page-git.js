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
const UNPUSHED_LOOKED_AT = 20000;
const COUNTED_BYTES = 2 * 1024 * 1024; // a new file larger than this has no number of lines
const COUNTED_MS = 1500;
const AT_ONCE = 16;
/** git gives whole seconds, and the answer to a command is written after it. */
const BEFORE_MS = 1000;
const AFTER_MS = 5000;

const FORMAT = '--format=%x01%H%x00%h%x00%at%x00%ae%x00%S%x00%s';

function commitsFrom(stdout, onHead) {
  return stdout.split('\x01').slice(1).map((record) => {
    const [hash, short, at, email, ref, subject = ''] = record.replace(/\n$/, '').split('\0');
    return { hash, short, ms: Number(at) * 1000, email, subject, branch: onHead ? null : ref.replace(/^refs\/heads\//, ''), onHead };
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
 * changedOf  (root, [{ path, oldPath }]) -> [[path, ms]], those the session changed, and when
 * Answers { root, common, branch, detached, worktree, commits, remote, files, others, branches, base,
 * problems }. files: not committed and changed by the session; others: how many more are not committed.
 * problems: what could not be read, as sentences for the page.
 */
async function workIn(folder, { spans, named, changedOf }) {
  const { root, checkout } = await git.openCheckout(folder);
  const problems = [];
  const or = (what, fallback) => (err) => { problems.push(`${what}: ${err.message}`); return fallback; };
  const text = async (...args) => (await git.read(args, root, { maxBytes: 16 * 1024 * 1024, allowExitCodes: [1] })).stdout;
  const [place, common, email, remotes, hasHead] = await Promise.all([
    git.folderBranch(root), git.gitCommonDir(root).then((dir) => fsp.realpath(dir)),
    text('config', '--get', 'user.email'), text('remote'), text('rev-parse', '--verify', '--quiet', 'HEAD^{commit}'),
  ]);
  const user = email.trim().toLowerCase();
  const sure = new Map();
  for (const hash of named) sure.set(hash.slice(0, 7), [...(sure.get(hash.slice(0, 7)) || []), hash]);
  const since = spans.length ? `--since=${new Date(spans[0][0] - BEFORE_MS).toISOString()}` : null;
  const isRemote = !!remotes.trim();

  async function commitsOf() {
    if (!since || !hasHead) return [];
    const log = (...of) => text('log', FORMAT, since, `-${COMMITS_LOOKED_AT}`, ...of, '--');
    const [here, elsewhere] = await Promise.all([log('HEAD'), log('--branches', '--not', 'HEAD')]);
    const mine = [...commitsFrom(here, true), ...commitsFrom(elsewhere, false)].flatMap(({ email: author, ...commit }) => {
      const isSure = !!sure.get(commit.hash.slice(0, 7))?.some((hash) => commit.hash.startsWith(hash));
      const inTime = (!user || author.toLowerCase() === user) && spans.some(([from, to]) => commit.ms >= from - BEFORE_MS && commit.ms <= to + AFTER_MS);
      return isSure || inTime ? [{ ...commit, sure: isSure, pushed: false }] : [];
    });
    if (mine.length && isRemote) {
      const only = new Set((await text('rev-list', since, `-${UNPUSHED_LOOKED_AT}`, 'HEAD', '--branches', '--not', '--remotes', '--')).split(/\r?\n/));
      for (const commit of mine) commit.pushed = !only.has(commit.hash);
    }
    return mine;
  }

  async function filesOf() {
    const changes = await git.listChanges(root, checkout);
    const by = changes.length ? await changedOf(root, changes.map(({ path: name, oldPath }) => ({ path: name, oldPath }))) : [];
    if (!by.length) return { files: [], others: changes.length };
    const old = new Map(changes.map((change) => [change.path, change]));
    const names = [...new Set(by.flatMap(([name]) => [name, old.get(name).oldPath]).filter(Boolean))];
    const [committed, numbers] = await Promise.all([
      hasHead ? git.lastCommits(root, names, by.reduce((first, [, ms]) => Math.min(first, ms), Infinity)).catch(() => new Map()) : new Map(),
      hasHead ? git.read([...checkout.off, ...git.DIFF_ARGS, ...checkout.submodules, '--numstat', '-z', 'HEAD', '--'], root, { maxBytes: 16 * 1024 * 1024 })
        .then(({ stdout }) => linesFrom(stdout), () => new Map()) : new Map(),
    ]);
    // What it changed before the last commit of the file is in that commit.
    const files = by.filter(([name, ms]) => !ms || ms >= Math.max(committed.get(name) || 0, committed.get(old.get(name).oldPath) || 0) + 1000)
      .map(([name, ms]) => ({ path: name, status: old.get(name).status, ms, added: numbers.get(name)?.[0] ?? null, removed: numbers.get(name)?.[1] ?? null }));
    await countNew(root, files);
    return { files: files.sort((a, b) => b.ms - a.ms), others: changes.length - files.length };
  }

  const [commits, { files, others }, open] = await Promise.all([
    commitsOf().catch(or('Its commits cannot be told', [])),
    filesOf().catch(or('What is not committed cannot be told', { files: [], others: 0 })),
    hasHead ? unmergedBranches(root).catch(or('The branches cannot be told', { base: null, branches: [] })) : { base: null, branches: [] },
  ]);
  const hashes = new Set(commits.map((commit) => commit.hash));
  return {
    root, common, ...place, remote: isRemote, commits: commits.sort((a, b) => b.ms - a.ms), files, others,
    base: open.base, branches: open.branches.filter((branch) => hashes.has(branch.hash)).map(({ name, hash, ahead }) => ({ name, hash, ahead })), problems,
  };
}

module.exports = { workIn, linesFrom };
