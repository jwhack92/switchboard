'use strict';
// worktree-pulls.js: which pull request belongs to which worktree.
//
// A pull request is known by its session (public/pull-requests.js, pulls-made.js), and
// a worktree outlives the session. Nothing is asked of GitHub here, and nothing makes
// it be asked: this puts together what pull-checks.js has seen already, also before a
// restart, and what the index has kept. The one program that runs is git, to name the
// remotes.
//
//   of(folder, entries) → { [path]: { url, by, moved } }
//     entries  [{ path, branch, head, main }], as the list of the worktrees has them
//     by       'branch': it was made of this branch, or 'folder': a session in this folder
//              opened it, and its branch is not known
//     moved    the last commit here is another one than the one GitHub had
//
// The names of the branch and of its owner come from GitHub. They are compared and never shown.

const { linkOf } = require('./public/pull-requests');
const { repoWebUrl } = require('./repo-web-url');
const { fileKey, fullPath } = require('./file-identity');

const isOpen = (one) => one.state === 'open' || one.state === 'draft';
/** The one to show first: an open one, then the newest. */
const byRank = (a, b) => isOpen(b) - isOpen(a) || b.number - a.number;

/** "https://github.com/owner/name" in small letters, of the address of a pull request, or ''. */
function repositoryOf(link) {
  const page = repoWebUrl(`${new URL(link.url).origin}/${link.repo}`);
  return page ? page.toLowerCase() : '';
}

/**
 * seen()      [{ url, state, head, branch, owner }]: what gh has said (pull-checks.js)
 * made()      [{ url, branch }]: those that were made in the app (pulls-made.js)
 * sessions()  [{ folder, urls }]: the sessions whose transcript names some
 */
function createWorktreePulls({ git = require('./git'), seen, made, sessions }) {
  /** The addresses can hold a password: they are compared and go nowhere. */
  async function remotesOf(folder) {
    const { stdout: out } = await git.read(['remote', '-v'], folder);
    return new Set(out.split(/\r?\n/).map((line) => repoWebUrl(/^[^\t]*\t(.*) \((?:fetch|push)\)/.exec(line)?.[1])).filter(Boolean).map((page) => page.toLowerCase()));
  }

  /** path → the addresses its sessions have. One that lies in another worktree is in the inner one. */
  function inFolders(entries) {
    const keys = new Map(); // many sessions have the same folder, and each look goes to the disk
    const keyOf = (name) => {
      if (!keys.has(name)) { const full = typeof name === 'string' && fullPath(name); keys.set(name, full ? fileKey(full) : ''); }
      return keys.get(name);
    };
    const places = entries.map(({ path }) => ({ path, key: keyOf(path) })).filter(({ key }) => key).sort((a, b) => b.key.length - a.key.length);
    const found = new Map(entries.map(({ path }) => [path, []]));
    for (const { folder, urls } of sessions()) {
      const key = keyOf(folder);
      const place = key && places.find((one) => key === one.key || (key.startsWith(one.key) && /[\\/]/.test(key[one.key.length])));
      if (place) found.get(place.path).push(...urls);
    }
    return found;
  }

  async function of(folder, entries) {
    const known = new Map(); // url → what is known of it
    const learn = (url, more) => { const link = linkOf(url); if (link) known.set(url, { ...link, state: '', head: '', branch: '', owner: '', repository: repositoryOf(link), ...known.get(url), ...more }); };
    const inFolder = inFolders(entries);
    for (const url of [...inFolder.values()].flat()) learn(url);
    for (const { url, branch } of made()) learn(url, { branch });
    for (const { url, state, head, branch, owner } of seen()) learn(url, { state, head, owner: owner || '', ...(branch && { branch }) });
    if (!known.size) return {};
    const remotes = await remotesOf(folder);
    const owners = new Set([...remotes].map((page) => page.split('/')[3]));
    // A stranger's fork has a “main” too, and it is not the one here.
    const isOurs = (one) => !one.owner || owners.has(one.owner.toLowerCase());
    const answer = {};
    for (const { path, branch, head, main } of entries) {
      const own = new Set(inFolder.get(path));
      // Of another repository only when a session here opened it: from a fork, into the one it came from.
      const isOf = (one) => (one.branch ? one.branch === branch && (own.has(one.url) || (isOurs(one) && remotes.has(one.repository)))
        : !!one.head && one.head === head && remotes.has(one.repository));
      const [first] = [...known.values()].filter(isOf).sort(byRank);
      // In the main folder the branches come and go, so there it says nothing about this one.
      const guess = first || !branch || main ? null : [...own].map((url) => known.get(url)).filter((one) => one && !one.branch && remotes.has(one.repository)).sort(byRank)[0];
      const one = first || guess;
      if (one) answer[path] = { url: one.url, by: first ? 'branch' : 'folder', moved: !!one.head && !!head && one.head !== head };
    }
    return answer;
  }

  return { of };
}

module.exports = { createWorktreePulls };
