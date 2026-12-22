'use strict';
// complete-names.js: which files and folders are offered for what is typed after "@"
// (public/complete-paths.js). No disk and no process here: workers/find-in-files.js has
// the list of files, the one that "find in files" uses, and asks here.

const { rankNames } = require('./find-in-files-match');

const MOST_ROWS = 40;
const RECENT_ROWS = 8;
const HOUR_MS = 3600000;
/** What cannot be written after "@", or shown in one line: a quotation mark, control characters, a name that is no UTF-8. */
const UNFIT = /["\p{Cc}\u2028\u2029\ufffd]/u;

const byName = (a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1);

/** files: paths below the root, with "/". → what offerNames() looks through. */
function indexNames(files) {
  const fit = files.filter((file) => !UNFIT.test(file));
  const folders = new Set();
  for (const file of fit) {
    // From the inside out: the folders around a known one are known too.
    for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
      const folder = file.slice(0, at);
      if (folders.has(folder)) break;
      folders.add(folder);
    }
  }
  return { files: fit, folders, all: [...folders, ...fit] };
}

/** The folder as it is written on the disk, or null. */
function folderCalled(index, typed) {
  if (index.folders.has(typed)) return typed;
  const small = typed.toLowerCase();
  for (const folder of index.folders) if (folder.length === typed.length && folder.toLowerCase() === small) return folder;
  return null;
}

/** With nothing typed: what was changed last, then what lies directly in the folder. inside: "" or "src/" */
function offerFolder(index, inside, times) {
  const recent = [];
  const here = [];
  for (const path of index.all) {
    if (!path.startsWith(inside)) continue;
    if (path.indexOf('/', inside.length) < 0) here.push(path);
    const at = times.get(path);
    if (at === undefined || (recent.length === RECENT_ROWS && at <= recent.at(-1).at)) continue;
    const place = recent.findIndex((one) => at > one.at);
    recent.splice(place < 0 ? recent.length : place, 0, { path, at });
    if (recent.length > RECENT_ROWS) recent.pop();
  }
  here.sort((a, b) => index.folders.has(b) - index.folders.has(a) || byName(a, b));
  return [...new Set([...recent.map(({ path }) => path), ...here])].map((path) => ({ path, marks: [] }));
}

/** So much is a change worth beside the points of rankNames(): it decides between names that fit about as well. */
function recentPoints(at, now) {
  if (at === undefined) return 0;
  const hours = (now - at) / HOUR_MS;
  return hours < 1 ? 12 : hours < 24 ? 8 : hours < 24 * 7 ? 4 : 0;
}

/**
 * The files and folders for `typed`, the best first: [{ path, marks }].
 * times: path → when the file was changed, as far as that is known.
 * More than `limit`, for some may not be there any more.
 */
function offerNames(index, typed, { times = new Map(), now = Date.now(), limit = MOST_ROWS } = {}) {
  const words = typed.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const bonus = (path) => recentPoints(times.get(path), now);
  const most = limit * 2;
  const cut = words.lastIndexOf('/');
  const folder = cut > 0 ? folderCalled(index, words.slice(0, cut)) : null;
  if (!words.trim()) return offerFolder(index, '', times).slice(0, most);
  if (folder === null) return rankNames(index.all, words, { bonus, limit: most, turned: false });
  // "src/ap": what is in that folder comes first.
  const inside = folder + '/';
  const rest = words.slice(cut + 1);
  if (!rest.trim()) return offerFolder(index, inside, times).slice(0, most);
  const below = index.all.filter((path) => path.startsWith(inside)).map((path) => path.slice(inside.length));
  const found = rankNames(below, rest, { bonus: (path) => bonus(inside + path), limit: most, turned: false })
    .map(({ path, marks }) => ({ path: inside + path, marks: marks.map(([from, to]) => [from + inside.length, to + inside.length]) }));
  if (found.length >= most) return found;
  const known = new Set(found.map(({ path }) => path));
  return found.concat(rankNames(index.all, words, { bonus, limit: most, turned: false }).filter(({ path }) => !known.has(path))).slice(0, most);
}

module.exports = { indexNames, offerNames, MOST_ROWS };
