'use strict';
// settings-carry-folders.js: where the folders of another computer are here. A guess, which
// the user sees and can change (settings-carry.js).
//
// The paths come from a file somebody made. Only one on a drive of this computer is looked
// at: a look at \\server\share sends that server the name and a proof of the password of whoever
// is logged on to Windows. A path like that counts when Switchboard has the folder here already.

const fs = require('fs');
const { samePathKey } = require('./public/worktree-groups');
const { pathsOf } = require('./settings-carry-file');

const ANSWER_MS = 2000;
const MOST_PLACES = 40;

const isShare = (folder) => /^[\\/]{2}/.test(folder);
/** A drive that does not answer is one without the folder. */
const inTime = (promise, otherwise, ms = ANSWER_MS) => {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, otherwise); });
  return Promise.race([promise.catch(() => otherwise), late]).finally(() => clearTimeout(timer));
};
/** Null: no answer yet, which is not "no". */
const isFolder = (folder, fsp = fs.promises) => inTime(fsp.stat(folder).then((stat) => stat.isDirectory(), (err) => {
  if (['ENOENT', 'ENOTDIR'].includes(err.code)) return false;
  throw err;
}), null);

/**
 * paths: the folders in the file; from: the system it was made on; known: the folders Switchboard has here.
 * Answers a Map: samePathKey(path) -> { here, how: 'same' | 'guess' }, without those that nothing was found for.
 */
async function guessFolders(paths, { from, known, platform = process.platform, fsp = fs.promises }) {
  const theirs = pathsOf(from);
  const ours = pathsOf(platform);
  const found = new Map();
  const spelled = new Map(known.map((folder) => [samePathKey(folder), folder]));
  const parts = (folder, paths_) => folder.split(paths_ === pathsOf('win32') ? /[\\/]+/ : /\/+/).filter(Boolean).map((one) => one.toLowerCase());
  const looked = new Map();
  const isThere = (folder) => {
    if (!looked.has(folder)) looked.set(folder, isShare(folder) && !spelled.has(samePathKey(folder)) ? Promise.resolve(false) : isFolder(folder, fsp));
    return looked.get(folder);
  };
  const isOurs = (folder) => (platform === 'win32') === (from === 'win32') && ours.isAbsolute(folder);

  // The same path.
  await Promise.all(paths.map(async (folder) => {
    const own = spelled.get(samePathKey(folder)) || folder;
    if (isOurs(folder) && await isThere(own)) found.set(samePathKey(folder), { here: own, how: 'same' });
  }));

  // One that Switchboard has, with the same name: the one whose path ends most alike, if it is one.
  const byName = Map.groupBy([...spelled.values()], (folder) => ours.basename(folder).toLowerCase());
  const alike = (a, b) => { let n = 0; while (n < a.length && n < b.length && a.at(-1 - n) === b.at(-1 - n)) n++; return n; };
  const best = (folder, candidates) => {
    const own = parts(folder, theirs);
    const rated = candidates.map((here) => ({ here, n: alike(own, parts(here, ours)) })).sort((a, b) => b.n - a.n);
    return rated.length && rated[0].n > (rated[1]?.n ?? 0) ? rated[0].here : null;
  };
  const left = () => paths.filter((folder) => !found.has(samePathKey(folder)));
  const guess = (folder, here) => { if (here) found.set(samePathKey(folder), { here, how: 'guess' }); };
  await Promise.all(left().map(async (folder) => {
    const candidates = [];
    for (const one of byName.get(theirs.basename(folder).toLowerCase()) || []) if (await isThere(one)) candidates.push(one);
    guess(folder, best(folder, candidates));
  }));

  // One beside a folder that Switchboard has: each place is listed once.
  if (left().length) {
    const places = [...new Map([...spelled.values()].map((folder) => ours.dirname(folder)).map((place) => [samePathKey(place), place])).values()].slice(0, MOST_PLACES);
    const inside = await Promise.all(places.map((place) => inTime(fsp.readdir(place, { withFileTypes: true }), [])));
    const beside = Map.groupBy(inside.flatMap((entries, i) => entries.filter((entry) => entry.isDirectory()).map((entry) => ours.join(places[i], entry.name))), (folder) => ours.basename(folder).toLowerCase());
    for (const folder of left()) guess(folder, best(folder, beside.get(theirs.basename(folder).toLowerCase()) || []));
  }
  return found;
}

module.exports = { guessFolders, isFolder, isShare };
