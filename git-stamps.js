// git-stamps.js: tells the Git tab which of the changed files may have changed
// again, so that it does not ask git for every diff once more.
//
// `stamp` says when and how a file was last written. The page compares it with
// the one it read the diff under: only a file with another stamp is read again.
// It only looks (lstat), and never follows a link.
//
// null means "cannot be told": a folder (a submodule, or a repository inside
// this one), or a file past the limits below. The page reads those every time.
// The latter have `listedAt`, the time in ms: what was written later is another file.

const fsp = require('fs/promises');
const path = require('path');

const MAX_FILES = 5_000;
const BUDGET_MS = 400;
const AT_ONCE = 64;

async function stampOf(file) {
  try {
    const stat = await fsp.lstat(file, { bigint: true });
    if (stat.isDirectory()) return null;
    return [stat.mtimeNs, stat.ctimeNs, stat.size, stat.ino].join('-');
  } catch (err) {
    return err.code === 'ENOENT' ? 'gone' : null;
  }
}

/** Gives each change its stamp. Never rejects. */
async function stampChanges(root, changes, { maxFiles = MAX_FILES, budgetMs = BUDGET_MS } = {}) {
  const listedAt = Date.now();
  const until = listedAt + budgetMs;
  for (const change of changes) change.stamp = null;
  let i = 0;
  for (; i < Math.min(changes.length, maxFiles) && Date.now() < until; i += AT_ONCE) {
    await Promise.all(changes.slice(i, Math.min(i + AT_ONCE, maxFiles)).map(async (change) => {
      change.stamp = await stampOf(path.join(root, change.path));
    }));
  }
  for (const change of changes.slice(Math.min(i, maxFiles))) change.listedAt = listedAt;
}

/** Which of `seen` ({ path, stamp, listedAt }, from an earlier list) are not the same on disk any more: Set of paths. */
async function changedSince(root, seen) {
  const changed = new Set();
  for (let i = 0; i < seen.length; i += AT_ONCE) {
    await Promise.all(seen.slice(i, i + AT_ONCE).map(async ({ path: name, stamp, listedAt }) => {
      if (stamp) { if (await stampOf(path.join(root, name)) !== stamp) changed.add(name); return; }
      if (!listedAt) return;
      const stat = await fsp.lstat(path.join(root, name)).catch(() => null);
      // Not mtime: a program can set that, also to a time that is still to come.
      if (stat && !stat.isDirectory() && stat.ctimeMs > listedAt) changed.add(name);
    }));
  }
  return changed;
}

module.exports = { stampChanges, changedSince };
