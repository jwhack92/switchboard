'use strict';
// own-checkout.js: whether what Git says of a folder is about the folder on screen.
//
// Git looks for a repository from a folder upwards. A worktree that lies in the folder
// of its repository and has lost its .git (a program cleaned it out, a delete stopped half
// way) is answered for by the checkout around it, and what is staged or discarded there
// would be of that one. So the top that Git names is compared before anything is shown,
// and again right before anything is written.
//
//   mustBeOwn(folder, { isTop, shown })   resolves with the top, rejects with a sentence for the user
//       isTop   the folder is the top of a checkout, and so Git has to name it itself.
//               Without it (a folder of a project made by hand) it can be a folder
//               further down, but not in a worktree that the repository knows of
//       shown   the top that was on screen, when it is known
//       read    the top that the files to be written were just listed for
//   isElsewhere(name, home)   whether a path that the repository at `home` names is on another share, or behind a link
//                             to one: it is not looked at then, or Windows would sign in there
//   commonDirOf(root, home)   the folder with the repository of a checkout, read from the files of `root` without a git,
//                             or null. Two checkouts are of one repository when both name the same one

const fsp = require('fs/promises');
const path = require('path');
const git = require('./git');
const { fileKey } = require('./file-identity');
const networkLink = require('./network-link');

const plain = (name) => (process.platform === 'win32' || process.platform === 'darwin' ? path.resolve(name).toLowerCase() : path.resolve(name));
const isWithin = (key, top) => key === top || (key.startsWith(top) && (/[\\/]$/.test(top) || /[\\/]/.test(key[top.length])));
const isSame = (a, b) => plain(a) === plain(b) || fileKey(path.resolve(a)) === fileKey(path.resolve(b));

const shareOf = (name) => (/^[\\/]{2}/.test(name) ? path.win32.parse(path.win32.resolve(name)).root.toLowerCase() : '');
function isElsewhere(name, home) {
  const share = shareOf(name);
  if (share) return share !== shareOf(home);
  const { root } = path.parse(name);
  return networkLink.leadsToNetwork(root, name.slice(root.length));
}

async function commonDirOf(root, home = root) {
  const textOf = async (file) => (isElsewhere(file, home) ? null : (await fsp.readFile(file, 'utf8')).replace(/\r?\n$/, ''));
  const own = path.join(root, '.git');
  try {
    if (isElsewhere(own, home)) return null;
    if ((await fsp.stat(own)).isDirectory()) return own;
    const [, named] = /^gitdir: ([^]+)$/.exec(await textOf(own)) || [];
    if (!named) return null;
    const gitDir = path.resolve(root, named);
    if (isElsewhere(gitDir, home) || !(await fsp.stat(gitDir)).isDirectory()) return null;
    // Without this file it is the repository itself: of a submodule, or one that was made apart from its files.
    const common = await textOf(path.join(gitDir, 'commondir')).catch((err) => { if (err.code === 'ENOENT') return '.'; throw err; });
    return common && path.resolve(gitDir, common);
  } catch { return null; }
}

const lost = (folder, root) => Object.assign(new Error(`${folder} is no checkout of its own any more: its .git is missing, and Git answers for the folder around it, ${root}. `
  + 'So nothing of it is shown or changed here. “git worktree repair” in a terminal there can bring it back.'), { code: 'NOT_OWN' });
const other = (root) => Object.assign(new Error(`Git answers for another folder than the one on screen: ${root}. Nothing was changed. Read the changes again first.`), { code: 'NOT_OWN' });

/** The folders that the repository has as worktrees, from its files. They are only compared: somebody else may have written them. */
async function worktreesNamed(commonDir) {
  const base = path.join(commonDir, 'worktrees');
  const names = await fsp.readdir(base).catch(() => []);
  const all = await Promise.all(names.map((name) => fsp.readFile(path.join(base, name, 'gitdir'), 'utf8')
    .then((text) => path.dirname(path.resolve(path.join(base, name), text.replace(/\r?\n$/, ''))), () => null)));
  return all.filter(Boolean);
}

async function mustBeOwn(folder, { isTop = false, shown = null, read = null } = {}) {
  const place = await git.placeOf(folder);
  const { root } = place;
  if (!place.inside) throw new Error('This folder holds no files of a Git repository');
  if (!isSame(root, folder)) {
    if (isTop) throw lost(folder, root);
    const keys = [...new Set([plain(folder), fileKey(path.resolve(folder))])];
    const named = (await worktreesNamed(place.commonDir)).map(plain);
    const own = named.filter((top) => keys.some((key) => isWithin(key, top)));
    // The nearest one counts: a worktree can lie in another one.
    if (own.some((top) => top.length > plain(root).length)) throw lost(folder, root);
  }
  if ([shown, read].some((top) => top && !isSame(top, root))) throw other(root);
  return root;
}

module.exports = { mustBeOwn, isSame, isElsewhere, commonDirOf, worktreesNamed };
