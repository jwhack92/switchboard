'use strict';
// git-place.js: where the repository of a folder is, and what can be known of it
// without a git.
//
//   placeOf(read, dir) → { bare, inside, root, gitDir, commonDir }
//       inside: it has files on disk, and `root` is their top folder ('' otherwise).
//       Rejects with git's reason when there is no repository. read: as in git.js.
//   worktreePlace(root) → { gitDir, commonDir }, from its files
//   forget(dir)          the next question goes to git
//   indexFile(place), indexStamp(place), headStamp(place), configStamp(place), stateStamp(place)
//       a stamp is another text once somebody has written what it is about
//   configWritten(place, ms)  whether one of the config files was written since then, or just before
//
// Each start of git costs 100 to 400 ms on a busy Windows computer, and these were
// asked for again before everything the Git tab does. One git answers all of them, and
// the answer is kept for as long as git would find the same: it looks for .git from the
// folder upwards, and reads "bare" and the folder of the files (core.worktree) from the
// config of the repository, where it follows no include. So the answer holds while
//   - .git at the top is the same folder, or the same file (a worktree, a submodule),
//   - that config, and the one of the worktree, have not been written, and
//   - no folder between the two has become a repository.
// Every other command still finds the repository by itself: a folder that git refuses
// to open is refused there.
//
// What a ref says is not read here, only when its files were written: with packed refs
// or reftable it is somewhere else, and git knows where.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const KEPT = 200;
const QUESTIONS = ['--is-bare-repository', '--is-inside-work-tree', '--absolute-git-dir', '--git-common-dir', '--show-toplevel'];
// With one of these git does not look for .git from the folder upwards.
const ELSEWHERE = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR'];
const CLOCK_STEP_MS = 20;      // the times of files can be that far behind
const COARSE_STEP_MS = 2_000;  // and that far on a disk that knows only every other second (FAT)

const kept = new Map();   // dir → { place, guard }
const asking = new Map(); // dir → the answer that is on its way

/**
 * What a file is known by until it is written. Of a folder not the times: they say that something in it is
 * new. On Windows not the ctime: virus scanners write a note of theirs on a file, seconds after it was
 * made (git-stamps.js), and a commit would take that for another git at work.
 */
function stampText(stat, platform = process.platform) {
  const times = stat.isDirectory() ? [] : [stat.mtimeNs, stat.size, ...(platform === 'win32' ? [] : [stat.ctimeNs])];
  return [stat.dev, stat.ino, stat.birthtimeNs, ...times].join('-');
}

/** One text for "this file was not written since". Of a link also what it leads to: git writes there, and the link stays. */
async function written(file) {
  try {
    const own = await fsp.lstat(file, { bigint: true });
    return own.isSymbolicLink() ? `${stampText(own)}>${stampText(await fsp.stat(file, { bigint: true }))}` : stampText(own);
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? '' : `? ${Math.random()}`; // cannot be told: never the same
  }
}

/**
 * Whether a file was written after this moment, or so shortly before that its time cannot tell. Not by the mtime
 * alone: a file that was moved or copied there keeps an old one (on Windows the ctime is no help: stampText).
 * Of a folder, whether it was made then.
 */
function isWrittenSince(stat, ms, platform = process.platform) {
  if (stat.isDirectory()) return stat.birthtimeMs > ms - CLOCK_STEP_MS;
  return (platform !== 'win32' && stat.ctimeMs > ms - CLOCK_STEP_MS) || stat.mtimeMs > ms - (stat.mtimeMs % 1000 ? CLOCK_STEP_MS : COARSE_STEP_MS);
}

/** Whether one of these was written while git was asked, or just before: then its answer can be of the time before. */
const writtenSince = async (files, ms) => (await Promise.all(files.map(file => fsp.stat(file).then(stat => isWrittenSince(stat, ms), () => false)))).some(Boolean);

const configFiles = ({ gitDir, commonDir }) => [path.join(commonDir, 'config'), path.join(gitDir, 'config.worktree')];

/** What the answer for `dir` depends on, as one text, or null when it is not to be kept. */
async function guardOf(dir, place) {
  if (!place.inside || ELSEWHERE.some(name => process.env[name] !== undefined)) return null;
  const below = path.relative(place.root, dir);
  if (below.startsWith('..') || path.isAbsolute(below)) return null; // the way there is a link
  const between = [];
  for (let at = dir; path.relative(place.root, at); at = path.dirname(at)) between.push(path.join(at, '.git'), path.join(at, 'HEAD'));
  const [top, ...rest] = await Promise.all([written(path.join(place.root, '.git')), ...configFiles(place).map(file => written(file)), ...between.map(file => written(file))]);
  // Something of that name on the way: git may find another repository there.
  if (!top || rest.slice(2).some(Boolean)) return null;
  return [top, ...rest].join('|');
}

/**
 * The folder that git named with --git-common-dir. It says that from the folder it stands in, and that is where a link leads
 * to: `../.git` beside the link is another one, or none. Only then is the way there looked up; git has just gone it.
 */
async function commonFrom(dir, root, named) {
  const isUp = (way) => way.split(/[\\/]/)[0] === '..';
  const below = root ? path.relative(root, dir) : '..';
  const isThroughLink = isUp(named) && (path.isAbsolute(below) || isUp(below));
  return path.resolve(isThroughLink ? await fsp.realpath(dir).catch(() => dir) : dir, named);
}

async function parsePlace(dir, stdout) {
  const lines = stdout.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const inside = lines[1] === 'true';
  // Another number of lines: a folder has a line break in its name.
  if (lines.length !== (inside ? 5 : 4) || !/^(true|false)$/.test(lines[0])) return null;
  const root = inside ? path.resolve(lines[4]) : '';
  return { bare: lines[0] === 'true', inside, root, gitDir: path.resolve(dir, lines[2]), commonDir: await commonFrom(dir, root, lines[3]) };
}

async function askGit(read, dir) {
  let stdout;
  let failed = null;
  try { ({ stdout } = await read(['rev-parse', ...QUESTIONS], dir)); } catch (err) {
    // Without files it answers the others first, and then fails over the top folder.
    if (err.code !== 128 || !err.stdout) throw err;
    failed = err;
    stdout = err.stdout;
  }
  const place = await parsePlace(dir, stdout);
  if (place && !(failed && place.inside)) return place;
  const one = async (question) => (await read(['rev-parse', question], dir)).stdout.replace(/\r?\n$/, '');
  const inside = await one('--is-inside-work-tree') === 'true';
  const root = inside ? path.resolve(await one('--show-toplevel')) : '';
  return { bare: await one('--is-bare-repository') === 'true', inside, root,
    gitDir: path.resolve(dir, await one('--absolute-git-dir')), commonDir: await commonFrom(dir, root, await one('--git-common-dir')) };
}

async function placeOf(read, dir) {
  const known = kept.get(dir);
  if (known) {
    if (await guardOf(dir, known.place) === known.guard) return known.place;
    if (kept.get(dir) === known) kept.delete(dir);
  }
  if (!asking.has(dir)) {
    asking.set(dir, (async () => {
      const from = Date.now();
      const place = await askGit(read, dir);
      const guard = await guardOf(dir, place);
      if (guard !== null && !await writtenSince([path.join(place.root, '.git'), ...configFiles(place)], from)) {
        if (kept.size >= KEPT) kept.delete(kept.keys().next().value);
        kept.set(dir, { place, guard });
      }
      return place;
    })().finally(() => asking.delete(dir)));
  }
  return asking.get(dir);
}

/**
 * { gitDir, commonDir } of a folder that git has named as a worktree, without a git, or null: its .git
 * is the folder itself, or a file with the path of its own one in the common folder.
 */
async function worktreePlace(root) {
  const own = path.join(root, '.git');
  const read = async (file) => (await fsp.readFile(file, 'utf8')).replace(/\r?\n$/, '');
  try {
    if ((await fsp.lstat(own)).isDirectory()) return { gitDir: own, commonDir: own };
    const [, named] = /^gitdir: ([^]+)$/.exec(await read(own)) || [];
    if (!named) return null;
    const gitDir = path.resolve(root, named);
    return { gitDir, commonDir: path.resolve(gitDir, await read(path.join(gitDir, 'commondir'))) };
  } catch { return null; }
}

const forget = (dir) => kept.delete(dir);
/** Whether there was an answer for this folder. It may not hold any more. */
const isKnown = (dir) => kept.has(dir);

/** The index of a repository or worktree. */
const indexFile = ({ root, gitDir }) => (process.env.GIT_INDEX_FILE ? path.resolve(root, process.env.GIT_INDEX_FILE) : path.join(gitDir, 'index'));

/**
 * Another text once somebody has written the index, if only to refresh it: git makes a new file of it
 * each time. Not opened: on Windows that could be in the way of a git that writes it.
 */
const indexStamp = (place) => written(indexFile(place));

/**
 * Another text once a commit was made here, or HEAD moved in another way. git may keep no log of that, so the file
 * of the branch counts too: it is written each time, also when the branch was among the packed ones. With reftable
 * all of it is in the tables that these lists name.
 */
async function headStamp({ gitDir, commonDir }) {
  const head = path.join(gitDir, 'HEAD');
  const [, branch] = /^ref: (refs\/[^\r\n]+)/.exec(await fsp.readFile(head, 'utf8').catch(() => '')) || [];
  const tables = [...new Set([gitDir, commonDir])].map(dir => path.join(dir, 'reftable', 'tables.list'));
  return (await Promise.all([head, path.join(gitDir, 'logs', 'HEAD'), ...(branch ? [path.join(commonDir, branch)] : []), ...tables].map(file => written(file)))).join('|');
}

/** One text for the config, HEAD and the index as they are: what "git status" says of a file that nobody writes hangs on them. */
async function stateStamp(place) {
  return (await Promise.all([configStamp(place), headStamp(place), indexStamp(place)])).join('|');
}

/** The user's own config, where git looks for it. */
function userConfigFiles() {
  const { GIT_CONFIG_GLOBAL: named, HOME: home, XDG_CONFIG_HOME: xdg } = process.env;
  const homes = [...new Set([home, os.homedir()].filter(Boolean))];
  return [...(named ? [named] : []), ...homes.map(dir => path.join(dir, '.gitconfig')), path.join(xdg || path.join(homes[0], '.config'), 'git', 'config')];
}

/** One text for the config of the repository, and for what the user sets up for all of theirs. */
const configStamp = async (place) => (await Promise.all([...configFiles(place), ...userConfigFiles()].map(file => written(file)))).join('|');

/** Then what git said of them may be older than they are, and a stamp cannot tell. */
const configWritten = (place, ms) => writtenSince([...configFiles(place), ...userConfigFiles()], ms);

module.exports = { configWritten, isWrittenSince, placeOf, worktreePlace, forget, isKnown, stampText, indexFile, indexStamp, headStamp, stateStamp, configStamp };
