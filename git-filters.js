// git-filters.js: which clean filters run when the app only looks at files.
//
// A filter turns a file on disk into what git would commit: Git LFS makes a
// pointer of it, nbstripout takes the output out of a notebook. Without its
// filter such a file looks changed when it is not. But a filter is a program,
// and a folder can arrive with a .git/config somebody else wrote. So:
//
//  - a filter the user has set up for all their repositories (git's system,
//    global and command scope) runs, always with the user's own values;
//  - one that only the config of the repository or worktree names, also in a
//    file that config includes, does not run. git.js says so in the Git tab
//    where a changed file uses it.
//
// Everything here only reads the config. git has no switch for this, so the
// answer is a list of "-c" options that go before the command.

const { configStamp, configWritten } = require('./git-place');

const USER_SCOPES = new Set(['system', 'global', 'command']);
// Git LFS runs programs of its own, its "extensions", and takes them from the
// same config.
//
// git is asked by the beginning only: with a UTF-8 locale the "." of its pattern
// does not match a byte that is not UTF-8 (glibc), so it left out such a name.
// "include" and "includeif" name files that hold more of it: see `steady`.
const KEYS_BEGIN = '^(filter|lfs\\.extension|include|includeif)\\.';
const KEYS = /^(filter\.[^]*\.(clean|process|required)|lfs\.extension\.[^]*\.clean)$/;
const MAX_BYTES = 64 * 1024;

/** The NUL-ended entries of "git config -z": key and value, with the scope before them if it was asked for. */
function parseEntries(output, withScope) {
  const parts = output.split('\0');
  const entries = [];
  for (let i = withScope ? 1 : 0; i < parts.length - 1; i += withScope ? 2 : 1) {
    const [key, ...value] = parts[i].split('\n');
    // A key without "=" stands for true.
    entries.push({ user: withScope && USER_SCOPES.has(parts[i - 1]), key, value: value.length ? value.join('\n') : 'true' });
  }
  return entries;
}

/**
 * The entries of a repository, each with whether it is the user's own. git
 * before 2.26 cannot tell, so there it is asked twice: what is there without
 * the repository is the user's. (Not --show-origin: of an included file it says
 * the name, and not who included it.)
 */
async function readEntries(read, root) {
  const ask = async (before, ...options) => {
    // Exit code 1: there is none.
    const { stdout, truncated } = await read([...before, 'config', ...options, '-z', '--get-regexp', KEYS_BEGIN], root, { maxBytes: MAX_BYTES, allowExitCodes: [1] });
    if (truncated) throw new Error('this repository has too many filters, so the files on disk are not read');
    return stdout;
  };
  try {
    return parseEntries(await ask([], '--show-scope'), true);
  } catch (err) {
    if (err.code !== 129) throw err; // 129: git does not know the option
  }
  const [all, outside] = await Promise.all([ask([]), ask([`--git-dir=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`])]);
  const users = parseEntries(outside, false);
  const rest = parseEntries(all, false);
  for (const { key, value } of users) {
    const at = rest.findIndex(entry => entry.key === key && entry.value === value);
    if (at >= 0) rest.splice(at, 1);
  }
  return [...users.map(entry => ({ ...entry, user: true })), ...rest];
}

const OPTIONS = ['clean', 'process', 'required'];

/**
 * The filters of one repository, by name: { user, own }. `user` has the user's
 * values, or is null when they have not set this filter up; `own` has the
 * options that the repository's config names. Beside them, for all of it:
 * `steady`: nothing else than its own config files can change what the repository
 * names, nor another branch what the user does. `everywhere`: and it is the same in all its worktrees, as nobody includes a file
 * for some folders only. `named`: the filters it names in any way, also with a "smudge" alone.
 */
function filtersFrom(entries) {
  const filters = new Map();
  const ofRepository = entries.filter(({ user }) => !user).map(({ key }) => key);
  filters.steady = !ofRepository.some(key => /^include(if)?\./.test(key)) && !entries.some(({ key }) => key.startsWith('includeif.onbranch:'));
  filters.everywhere = filters.steady && !entries.some(({ key }) => key.startsWith('includeif.'));
  filters.named = new Set(ofRepository.map(key => /^filter\.([^]*)\.[^.]*$/.exec(key)?.[1]).filter(name => name !== undefined));
  let foreign = false;
  for (const { user, key, value } of entries) {
    if (!KEYS.test(key)) continue;
    if (key.startsWith('lfs.')) { foreign ||= !user; continue; }
    const [, name, option] = /^filter\.([^]*)\.([a-z]+)$/.exec(key);
    if (!filters.has(name)) filters.set(name, { user: {}, own: [] });
    const filter = filters.get(name);
    if (user) filter.user[option] = value;
    else if (!filter.own.includes(option)) filter.own.push(option);
  }
  for (const filter of filters.values()) {
    // The user's Git LFS would run a program of the repository.
    if (foreign) Object.assign(filter, { user: {}, own: OPTIONS });
    if (!filter.user.clean && !filter.user.process) filter.user = null;
  }
  return filters;
}

const readFilters = async (read, root) => filtersFrom(await readEntries(read, root));

const KEPT_MS = 10_000;
const KEPT = 200;
const kept = new Map();   // top folder, or git folder for all its worktrees → { at, stamp, filters }
const asking = new Map(); // git folder → the question that is on its way
const sharing = new Map(); // top folder and stamp → the same

/**
 * readFilters, but not again right after it was asked, while the config files have not been written.
 * place: { gitDir, commonDir } of the repository, or null when it is not known. fresh: ask in any case, for whoever writes something then.
 */
async function filtersNow(read, root, place, { fresh = false } = {}) {
  if (!place) return readFilters(read, root);
  const from = Date.now();
  const stamp = await configStamp(place); // before git reads them
  const known = () => [root, place.commonDir].map(key => kept.get(key)).find(one => one && one.stamp === stamp && performance.now() - one.at < KEPT_MS)?.filters;
  if (!fresh) {
    // Asked for this very folder a moment ago, of the same files: one answer for both.
    const shared = () => (known() ? null : sharing.get(`${root}\n${stamp}`));
    if (shared()) return shared();
    // The worktrees of one repository are all looked at together.
    if (!known()) await asking.get(place.commonDir)?.catch(() => {});
    if (known()) return known();
    if (shared()) return shared();
  }
  const at = performance.now(); // not the clock, which can be set back
  // Whoever waits for it finds it kept.
  const question = (async () => {
    const filters = await readFilters(read, root);
    const isKept = filters.steady && !await configWritten(place, from);
    for (const key of [root, place.commonDir]) kept.delete(key);
    if (kept.size >= KEPT) kept.clear();
    if (isKept) kept.set(filters.everywhere ? place.commonDir : root, { at, stamp, filters });
    return filters;
  })();
  if (!asking.has(place.commonDir)) asking.set(place.commonDir, question);
  const key = `${root}\n${stamp}`;
  sharing.set(key, question);
  try { return await question; } finally {
    if (asking.get(place.commonDir) === question) asking.delete(place.commonDir);
    if (sharing.get(key) === question) sharing.delete(key);
  }
}

/** The values that put the user's in the place of the repository's `own`, or null when that cannot be done. */
function usersValues(user, own) {
  // git runs `clean` only where no `process` is set, and an empty one is set.
  if (!user || (user.process === undefined && own.includes('process'))) return null;
  return { clean: '', required: 'false', ...user };
}

/**
 * One command can look into several repositories, those of submodules, and its
 * options count for all of them. `args` are the options, and `off` the names of
 * the filters that do not run.
 */
function planFilters(repositories) {
  const args = [];
  const off = new Set();
  for (const name of new Set(repositories.flatMap(filters => [...filters.keys()]))) {
    const found = repositories.map(filters => filters.get(name)).filter(Boolean);
    const own = found.flatMap(filter => filter.own);
    if (!own.length) continue; // nobody but the user names it
    // "-c" ends a name at the first "=". U+FFFD stands for bytes that are not
    // UTF-8: the filter has another name than the one read here.
    if (/[=\ufffd]/.test(name)) throw new Error('a filter of this repository cannot be switched off, so the files on disk are not read');
    // The user's config can hold something for some folders only.
    const asText = ({ user }) => user && JSON.stringify(OPTIONS.map(option => user[option]));
    const values = found.every(filter => asText(filter) === asText(found[0])) ? usersValues(found[0].user, own) : null;
    if (!values) off.add(name);
    for (const [option, value] of Object.entries(values || { clean: '', process: '', required: 'false' })) args.push('-c', `filter.${name}.${option}=${value}`);
  }
  return { args, off };
}

/**
 * The options for a command that reads the files on disk of one repository.
 * They do not cover a submodule, which has a config of its own: use them with
 * --ignore-submodules=dirty, or checkoutArgs in git.js. place: as for filtersNow.
 */
async function filterArgs(read, root, place, options) {
  return planFilters([await filtersNow(read, root, place, options)]).args;
}

/**
 * The filters as they were asked for last, however long ago, while no config file has been written; else null.
 * For a look that runs beside filtersNow() and does not count when that says something else. What the repository
 * names cannot be another by then (`steady`), so nothing of its own runs in such a look either.
 */
async function filtersBefore(root, place) {
  if (!place) return null;
  const stamp = await configStamp(place);
  return [root, place.commonDir].map(key => kept.get(key)).find(one => one && one.stamp === stamp)?.filters || null;
}

/**
 * act(args) with the args of filterArgs(). They are asked for again before most looks, and nearly always they are
 * the same: so act() runs with those of last time meanwhile, and once more only when they are others now.
 * It must do nothing but look. isLast: act() is the last look before something is changed, so it waits for them: it
 * would be over before they are, and what somebody writes until then would be in no look.
 */
async function withFilterArgs(read, root, place, { isLast = false, ...options }, act) {
  const before = isLast ? null : await filtersBefore(root, place).then(filters => filters && planFilters([filters]).args).catch(() => null);
  const asked = filterArgs(read, root, place, options);
  if (!before) return act(await asked);
  const early = act(before);
  early.catch(() => {}); // it is awaited below, or does not count
  const args = await asked;
  return JSON.stringify(args) === JSON.stringify(before) ? early : act(args);
}

/** Which of these filters the files use. */
async function filtersOf(read, root, files, names) {
  if (!names.length || !files.length) return [];
  const { stdout } = await read(['check-attr', '-z', '--stdin', 'filter'], root, { input: files.map(file => file + '\0').join('') });
  const used = new Set(stdout.split('\0').filter((_, i) => i % 3 === 2)); // path, "filter", value
  return names.filter(name => used.has(name));
}

module.exports = { readFilters, filtersNow, filtersBefore, withFilterArgs, filtersFrom, planFilters, filterArgs, filtersOf };
