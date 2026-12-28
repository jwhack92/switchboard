'use strict';
// own-checkout.js: whether what Git says of a folder is about the folder on screen.
//
// Git looks for a repository from a folder upwards. A worktree that lies in the folder
// of its repository and has lost its .git (a program cleaned it out, a delete stopped half
// way) is answered for by the checkout around it, and what is staged or discarded there
// would be of that one. So the top that Git names is compared before anything is shown,
// and again right before anything is written. For what happens after that a git that
// writes may not look above its top (notAbove() in git.js).
//
//   mustBeOwn(folder, { isTop, tops, inProject, shown, read })   resolves with { root, gitDir }, rejects with a sentence for the user
//       isTop      the folder is the top of a checkout, and so Git has to name it itself.
//                  Without it (a folder of a project or of a session) it can be a folder
//                  further down, but not in a worktree that the repository knows of
//       tops       other folders that are known to be the top of a checkout: the folder can be in one of them
//       inProject  a project says so: the way out is to add the folder to it anew
//       shown      { root, gitDir } that was on screen, when it is known
//       read       the top that the files to be written were just listed for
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
const NEW_MS = 60_000; // a folder is no older than this after its worktree was made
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

const refusal = (text) => Object.assign(new Error(text), { code: 'NOT_OWN' });
const lost = (top, around, wayOut) => refusal(`${top} is no checkout of its own any more: its .git is missing, and Git answers for the folder around it, ${around}. `
  + `So nothing of it is shown or changed here.${wayOut}`);
const WORKTREE = ' “git worktree repair” in a terminal there can bring it back. If it is meant to be a plain folder now, “git worktree prune” there makes Git forget the worktree.';
const IN_PROJECT = ' If it is meant to be a part of that one now, remove it from the project and add it again.';
const other = (root) => refusal(`Git answers for another folder than the one on screen: ${root}. Nothing was changed. Read the changes again first.`);
const swapped = (folder) => refusal(`The .git of ${folder} leads to another checkout than a moment ago. Nothing was changed. Read the changes again first.`);

/** What the repository has written down of its worktrees, from its files: [{ top, entry }]. They are only compared: somebody else may have written them. */
async function entriesNamed(commonDir) {
  const base = path.join(commonDir, 'worktrees');
  const names = await fsp.readdir(base).catch(() => []);
  const all = await Promise.all(names.map((name) => path.join(base, name)).map((entry) => fsp.readFile(path.join(entry, 'gitdir'), 'utf8')
    .then((text) => ({ entry, top: path.dirname(path.resolve(entry, text.replace(/\r?\n$/, ''))) }), () => null)));
  return all.filter(Boolean);
}
const worktreesNamed = async (commonDir) => (await entriesNamed(commonDir)).map(({ top }) => top);

/**
 * Whether a plain folder was made where a worktree used to be: it is younger than the worktree, and nothing in it has the
 * name of anything that was checked out. When that cannot be told it is a worktree: a wrong yes would change another checkout.
 */
async function isPlainSince({ top, entry }, stat) {
  try {
    const [folder, added] = await Promise.all([stat(top), stat(entry)]);
    if (!(folder.birthtimeMs > added.birthtimeMs + NEW_MS)) return false;
    const { stdout } = await git.read([`--git-dir=${entry}`, 'ls-files', '-z'], path.dirname(entry));
    const names = new Set(stdout.split('\0').filter(Boolean).map((name) => name.split('/')[0]));
    const there = await Promise.all([...names].map((name) => fsp.lstat(path.join(top, name)).then(() => true, (err) => err.code !== 'ENOENT')));
    return names.size > 0 && !there.includes(true);
  } catch { return false; }
}

async function mustBeOwn(folder, { isTop = false, tops = [], inProject = false, shown = null, read = null, stat = fsp.stat } = {}) {
  const place = await git.placeOf(folder);
  const { inside, root, gitDir, commonDir } = place;
  if (!inside || !isSame(root, folder)) {
    const around = inside ? root : commonDir;
    /** The spellings of a path that can be compared without a question to another computer. */
    const keysOf = (name) => (isElsewhere(name, around) ? [plain(name)] : [plain(name), fileKey(path.resolve(name))]);
    const isIn = (keys, top) => top.some((one) => keys.some((key) => isWithin(key, one)));
    const [here, answers] = [folder, inside ? root : gitDir].map(keysOf);
    // Between the folder and what answers for it: a worktree can lie in another one.
    const isBetween = (top) => { const keys = keysOf(top); return isIn(here, keys) && !isIn(answers, keys); };
    for (const one of await entriesNamed(commonDir)) {
      if (isBetween(one.top) && (isElsewhere(one.top, around) || !await isPlainSince(one, stat))) throw lost(one.top, around, WORKTREE);
    }
    const top = [...(isTop ? [folder] : []), ...tops].find(isBetween);
    if (top) throw lost(top, around, inProject ? IN_PROJECT : '');
  }
  if (!inside) throw Object.assign(new Error('This folder holds no files of a Git repository'), { code: 'NO_FILES' });
  if ([shown?.root, read].some((top) => top && !isSame(top, root))) throw other(root);
  if (shown && !isSame(shown.gitDir, gitDir)) throw swapped(folder);
  return { root, gitDir };
}

module.exports = { mustBeOwn, isSame, isElsewhere, commonDirOf, worktreesNamed };
