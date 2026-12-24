'use strict';
// git-refs.js: which branch a folder is on and where the branches are, out of the files of the
// repository, for looks. Where a start of git takes most of a second these were asked for again
// before everything the Git tab says.
//
//   headOf(place) → { head, branch }, branch: '' when detached
//   branchesOf(place) → { ids: Map(ref → commit), symrefs: Map(ref → ref), isPlain }, of refs/heads and refs/remotes
//
// place: { gitDir, commonDir }, of git-place.js. Both answer null for whatever they do not know for sure, and
// then git has to be asked: reftable, a HEAD that is a link, a branch without a commit, a file that holds something else.
// isPlain: no commit stands for another one (refs/replace), so what was counted between two commits stays so.
//
// Not before a commit, a merge, an Undo or a removal: there git is asked, as it always was.
// Only that no remote branch has moved since git was asked is seen here, right before an Undo.

const fsp = require('fs/promises');
const path = require('path');

const LOOSE_MAX = 2000;                 // more are packed sooner or later, and git reads them faster then
const PACKED_BYTES = 16 * 1024 * 1024;
const AT_ONCE = 32;
const ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEADS = 'refs/heads/';
const NONE = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);

/** Whether git takes this name for a ref: "main (copy)" of a program that syncs folders is none, whatever is in the file. */
const isName = (ref) => !/[\x00-\x20\x7f~^:?*[\\\ufffd]|\.\.|@\{|\/\/|\/\.|\.$|\.lock(?:\/|$)/.test(ref);
/** No ref is at the commit that is all zeros: git writes that for "none", and a computer that lost its power can. */
const isId = (text) => ID.test(text) && !/^0+$/.test(text);

const isNot = (err) => { if (NONE.has(err.code)) return null; throw err; };
/** The text of a small file, or null when there is none. */
const textOf = (file) => fsp.readFile(file, 'utf8').then((text) => text.replace(/\r?\n$/, ''), isNot);

/** ref → commit, of the refs that git has put into one file. Read after the loose ones: git writes it before it takes those away. */
async function packedIn(commonDir) {
  const file = path.join(commonDir, 'packed-refs');
  const stat = await fsp.stat(file).catch(isNot);
  const ids = new Map();
  if (!stat) return ids;
  if (stat.size > PACKED_BYTES) return null;
  for (const line of (await fsp.readFile(file, 'utf8')).split('\n')) {
    if (!line || line[0] === '#' || line[0] === '^') continue;
    const at = line.indexOf(' ');
    const [id, ref] = [line.slice(0, at), line.slice(at + 1).replace(/\r$/, '')];
    if (!isId(id) || !isName(ref)) return null;
    ids.set(ref, id);
  }
  return ids;
}

async function headOf({ gitDir, commonDir }) {
  try {
    const file = path.join(gitDir, 'HEAD');
    if ((await fsp.lstat(file)).isSymbolicLink()) return null;
    const text = await textOf(file);
    if (isId(text)) return { head: text, branch: '' };
    const ref = /^ref: (refs\/heads\/[^\r\n]+)$/.exec(text || '')?.[1];
    // With reftable git leaves this name there for good.
    if (!ref || !isName(ref)) return null;
    const head = await textOf(path.join(commonDir, ref)) ?? (await packedIn(commonDir))?.get(ref);
    return head && isId(head) ? { head, branch: ref.slice(HEADS.length) } : null;
  } catch { return null; }
}

/** The files below refs/<name>, as refs. Null when there is something else among them, or too many. */
async function looseIn(commonDir, name) {
  const top = path.join(commonDir, 'refs', name);
  const entries = await fsp.readdir(top, { recursive: true, withFileTypes: true }).catch(isNot) || [];
  const files = entries.filter((entry) => !entry.isDirectory());
  if (files.length > LOOSE_MAX || files.some((entry) => !entry.isFile())) return null;
  return files.map((entry) => ['refs', name, ...path.relative(top, path.join(entry.parentPath, entry.name)).split(path.sep)].join('/')).filter((ref) => !ref.endsWith('.lock'));
}

async function branchesOf({ commonDir }) {
  try {
    if (await fsp.lstat(path.join(commonDir, 'reftable')).catch(isNot)) return null;
    const lists = await Promise.all(['heads', 'remotes', 'replace'].map((name) => looseIn(commonDir, name)));
    if (lists.includes(null)) return null;
    const loose = [...lists[0], ...lists[1]];
    const found = new Map();
    for (let i = 0; i < loose.length; i += AT_ONCE) {
      await Promise.all(loose.slice(i, i + AT_ONCE).map(async (ref) => { found.set(ref, await textOf(path.join(commonDir, ref))); }));
    }
    const packed = await packedIn(commonDir);
    if (!packed) return null;
    const ids = new Map();
    const symrefs = new Map();
    let isPlain = !lists[2].length && !process.env.GIT_REPLACE_REF_BASE;
    for (const [ref, id] of packed) {
      if (/^refs\/(?:heads|remotes)\//.test(ref)) ids.set(ref, id); else if (ref.startsWith('refs/replace/')) isPlain = false;
    }
    for (const [ref, text] of found) {
      if (text === null) continue; // git has just packed it, or somebody has deleted it
      const leadsTo = /^ref: (refs\/[^\r\n]+)$/.exec(text)?.[1];
      ids.delete(ref);
      if (leadsTo) symrefs.set(ref, leadsTo); else if (isId(text)) ids.set(ref, text); else return null;
    }
    // Bytes that are not UTF-8 have become U+FFFD, which is no name either.
    return [...ids.keys(), ...symrefs.keys()].every(isName) ? { ids, symrefs, isPlain } : null;
  } catch { return null; }
}

/** The branches that are checked out in the main folder and in the worktrees, by their files. Null with reftable, which leaves no names there. */
async function checkedOut({ commonDir }) {
  if (await fsp.lstat(path.join(commonDir, 'reftable')).then(() => true, () => false)) return null;
  const others = await fsp.readdir(path.join(commonDir, 'worktrees')).catch(() => []);
  const heads = await Promise.all([commonDir, ...others.map((id) => path.join(commonDir, 'worktrees', id))].map((dir) => textOf(path.join(dir, 'HEAD')).catch(() => null)));
  return [...new Set(heads.map((text) => /^ref: refs\/heads\/([^\r\n]+)$/.exec(text || '')?.[1]).filter(Boolean))];
}

module.exports = { headOf, branchesOf, checkedOut };
