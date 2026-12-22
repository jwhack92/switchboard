// git-stamps.js: tells the Git tab which of the changed files may have changed
// again, so that it does not ask git for every diff once more.
//
// `stamp` says when and how a file was last written. The page compares it with
// the one it read the diff under: only a file with another stamp is read again.
// It only looks (lstat), and never follows a link.
//
// null means "cannot be told": a folder (a submodule, or a repository inside
// this one), or a file past the limits below. The page reads those every time.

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
  const until = Date.now() + budgetMs;
  for (const change of changes) change.stamp = null;
  for (let i = 0; i < Math.min(changes.length, maxFiles) && Date.now() < until; i += AT_ONCE) {
    await Promise.all(changes.slice(i, Math.min(i + AT_ONCE, maxFiles)).map(async (change) => {
      change.stamp = await stampOf(path.join(root, change.path));
    }));
  }
}

module.exports = { stampChanges };
