// git-graph-service.js: what the History view shows, read from git.
//
// Ported from doctly/switchboard fedffd5 (git-graph-service.js and the graph
// functions of its git.js), and changed on the way:
//
//  - READ ONLY, and it stays that way: every git child takes no lock
//    (GIT_OPTIONAL_LOCKS=0 keeps "status" from rewriting the index, and "diff",
//    which does not ask it, is told by diff.autoRefreshIndex), fetches nothing
//    (GIT_NO_LAZY_FETCH, and for a git before 2.45, which does not know it, no
//    protocol is allowed), and runs no program a repository's config names
//    (core.fsmonitor, diff.external, textconv). Of the filters only those run
//    that the user has set up for all their repositories (git-filters.js;
//    what Git LFS writes then goes elsewhere: git-lfs-store.js).
//    With any other a file is compared as it is on disk, and counts as changed
//    when only its time is new.
//  - What the page sends is checked before any git runs: a commit is a full
//    hash, a ref is a full refs/... name, a path stays in the repository and
//    goes after "--" as a name, not a pattern. The FOLDER is not checked here:
//    git-graph-ipc.js turns a project or a session into one.
//  - BOUNDED. Every child has a time limit and an output limit, and only a few
//    run at once. Too much output is cut, not refused. No synchronous file
//    call: upstream read files and walked folders on the main thread.
//  - Upstream works in the attached folder; here every command runs at the top
//    of the repository, so a session in a subfolder gets right paths.
//  - A folder that has no history answers with a `state` the page has words
//    for: no-folder, no-git, not-a-repo. A `problem` with the folder itself
//    comes as a sentence.

const fsp = require('fs/promises');
const folderAccess = require('./folder-access');
const { parsePorcelain, safeRelative, GLOBAL_ARGS, GIT_ENV, DIFF_ARGS, MISSING } = require('./git');
const { filterArgs, withFilterArgs } = require('./git-filters');
const { withOwnStore } = require('./git-lfs-store');
const { picturesOf } = require('./git-pictures');
const places = require('./git-place');
const refsIn = require('./git-refs');

const LIMITS = {
  commitsPerPage: 5000,
  refs: 5000,
  stashes: 50,
  files: 1000,
  subjectChars: 2000,
  bodyChars: 20_000,
  diffLines: 4000,
  lineChars: 1000,
  processes: 6,
};
const MB = 1024 * 1024;
const DEFAULT_PAGE = 300;

// git's name for "no files at all", for SHA-1 and SHA-256 repositories.
const EMPTY_TREE = {
  40: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  64: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321',
};

// --- What the page may send ---

function assertHash(value) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw new Error('This is not a commit hash');
  return value;
}

/** The revisions "git log" starts from. Every entry is HEAD, a fixed flag or a full ref name. */
function revspecFor({ ref = null, remotes = true, tags = true } = {}) {
  // HEAD too: detached, it can be on no branch at all.
  if (ref == null) return ['HEAD', '--branches', ...(remotes ? ['--remotes'] : []), ...(tags ? ['--tags'] : [])];
  if (ref === 'HEAD') return ['HEAD'];
  const ok = typeof ref === 'string' && ref.length <= 1024
    && /^refs\/(?:heads|remotes|tags)\/[^\x00-\x20\x7f~^:?*[\\]+$/.test(ref) && !/\.\.|@\{/.test(ref);
  if (!ok) throw new Error('This is not a branch or tag name');
  return [ref];
}

const whole = (value, fallback, min, max) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// --- Reading git's output ---

/**
 * Records of a fixed number of NUL-ended fields. A commit's text cannot hold a
 * NUL, so no subject or name can pass itself off as another field. A record
 * cut short by the output limit is left out.
 */
function records(output, size) {
  const fields = output.split('\0');
  const out = [];
  for (let i = 0; i + size < fields.length; i += size) out.push(fields.slice(i, i + size));
  return out;
}

// %<(n,trunc) cuts a field to n columns and pads a short one with spaces.
const LOG_FIELDS = ['%H', '%P', '%<(120,trunc)%an', '%aI', '%cI', '%<(400,trunc)%s'];

function parseLog(output) {
  return records(output, LOG_FIELDS.length).map(([hash, parents, authorName, authorDate, commitDate, subject]) => ({
    hash,
    parents: parents.split(' ').filter(Boolean),
    authorName: authorName.trimEnd(),
    authorDate,
    commitDate,
    subject: subject.trimEnd(),
  }));
}

const REF_TYPES = { heads: 'head', remotes: 'remote', tags: 'tag' };

/** The refs of "for-each-ref", at most LIMITS.refs, and whether there are more. */
function refList({ stdout, truncated }) {
  const lines = stdout.split('\n');
  lines.pop(); // what follows the last line break: nothing, or a line cut short
  const isStash = (line) => line.split('\0')[1] === 'refs/stash';
  const refs = lines.filter(line => !isStash(line));
  const cut = truncated || lines.length > LIMITS.refs; // the stash comes after the branches, and can be cut off
  return { refs: parseRefs(refs.slice(0, LIMITS.refs).join('\n')), truncated: truncated || refs.length > LIMITS.refs, hasStash: cut || lines.some(isStash) };
}

function parseRefs(output) {
  const refs = [];
  for (const line of output.split('\n')) {
    const [headMark, ref, object, peeled] = line.split('\0');
    const m = /^refs\/(heads|remotes|tags)\/(.+)$/.exec(ref || '');
    // origin/HEAD only says which branch is the remote's own first choice.
    if (!m || peeled === undefined || (m[1] === 'remotes' && /^[^/]+\/HEAD$/.test(m[2]))) continue;
    refs.push({ type: REF_TYPES[m[1]], name: m[2], ref, hash: peeled || object, ...(headMark === '*' ? { isHead: true } : {}) });
  }
  return refs;
}

const STATUS_NAMES = { A: 'added', D: 'deleted', R: 'renamed', C: 'added', U: 'conflicted' };

/** The changed files, from "diff --raw -z" and "diff --numstat -z" (null: the numbers are not known). */
function parseChanges(raw, numstat) {
  const byPath = new Map();
  const names = raw.split('\0');
  names.pop(); // what follows the last NUL: nothing, or a name cut short
  for (let i = 0; i < names.length;) {
    const m = /^:(\d+) (\d+) \S+ (\S+) ([A-Z])\d*$/.exec(names[i++]);
    if (!m) break;
    const [, oldMode, newMode, newHash, code] = m;
    const oldPath = code === 'R' || code === 'C' ? names[i++] : null;
    const filePath = names[i++];
    if (filePath === undefined) break;
    byPath.set(filePath, {
      file: { path: filePath, oldPath, status: STATUS_NAMES[code] || 'modified', insertions: 0, deletions: 0 },
      // A file on disk whose time changed: git has not looked inside it yet.
      unsure: code === 'M' && oldMode === newMode && /^0+$/.test(newHash),
    });
  }
  const numbers = (numstat || '').split('\0');
  numbers.pop();
  for (let i = 0; i < numbers.length;) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(numbers[i++]);
    if (!m) break;
    // A rename has an empty name here and two names after it.
    const filePath = m[3] || numbers[i + 1];
    if (!m[3]) i += 2;
    const entry = byPath.get(filePath);
    if (!entry) continue;
    if (m[1] === '-') entry.file.binary = true;
    else Object.assign(entry.file, { insertions: Number(m[1]), deletions: Number(m[2]) });
    if (entry.file.binary || entry.file.insertions || entry.file.deletions) entry.unsure = false;
  }
  // No changed line in it after all: only its time is new.
  const known = [...byPath.values()].filter(entry => numstat === null || !entry.unsure);
  return known.map(entry => entry.file);
}

/** A diff the page can draw: not too many lines, and no line too long. */
function clipDiff(text, truncated) {
  let lines = text.split('\n');
  if (lines.length > LIMITS.diffLines) { lines = lines.slice(0, LIMITS.diffLines); truncated = true; }
  const diff = lines.map((line) => {
    if (line.length <= LIMITS.lineChars) return line;
    truncated = true;
    return `${line.slice(0, LIMITS.lineChars)} … ${line.length - LIMITS.lineChars} more characters`;
  }).join('\n');
  return { diff, truncated };
}

// --- The service ---

const PLAIN_FOR_MS = 10 * 60_000;

function createGitGraphService({ git = require('./git'), now = () => performance.now() } = {}) {
  // Clicking down a list starts several children per commit: hold the rest back.
  let running = 0;
  const waiting = [];
  async function read(args, cwd, { timeout = 15_000, maxBytes = 4 * MB, allowExitCodes, encoding } = {}) {
    if (running >= LIMITS.processes) await new Promise(resolve => waiting.push(resolve));
    else running += 1;
    try {
      return await withOwnStore(args, all => git.runBounded([...GLOBAL_ARGS, ...all], cwd, { timeout, maxBytes, allowExitCodes, encoding, env: GIT_ENV }));
    } finally {
      const next = waiting.shift();
      if (next) next(); // it takes over this place
      else running -= 1;
    }
  }
  const text = async (args, cwd, options) => (await read(args, cwd, options)).stdout.trim();
  /** The fallback is for a git that says no, not for one that gave no answer in time. */
  const textOr = (args, cwd, fallback) => text(args, cwd).catch((err) => { if (err.timedOut) throw err; return fallback; });

  /** Where the repository of a folder is, or { state, problem } when there is none. */
  async function locate(folder) {
    try { await folderAccess.mustAnswer(folder); } catch (err) { return { state: 'no-folder', problem: err.message }; }
    const stat = await fsp.stat(folder).catch(() => null);
    if (!stat || !stat.isDirectory()) return { state: 'no-folder', problem: folderAccess.whatIsWrong(folder) };
    const problem = folderAccess.whatIsWrong(folder);
    if (problem) return { state: 'no-folder', problem };
    let place;
    try { place = await places.placeOf(read, folder); } catch (err) {
      if (err.code === 'ENOENT') return { state: 'no-git', problem: folderAccess.whatIsWrong(folder, { failed: true }) };
      if (/not a git repository/i.test(err.message)) return { state: 'not-a-repo' };
      throw err;
    }
    const { bare, inside, root, gitDir, commonDir } = place;
    return { state: 'ok', bare, worktree: inside, root: root || gitDir, gitDir, commonDir };
  }

  /** As locate, for the calls that only make sense in a repository. */
  async function repository(folder) {
    const repo = await locate(folder);
    if (repo.state !== 'ok') throw new Error(repo.problem || 'This folder is not a Git repository');
    return repo;
  }

  // Repositories whose history could not be sorted by date in time, and when. Too large, or the computer was
  // busy: after a while it is tried again.
  const plainOrder = new Map();
  const isPlain = (root) => now() - (plainOrder.get(root) ?? -Infinity) < PLAIN_FOR_MS;

  async function commitsOf(root, revspec, skip, limit) {
    // --ignore-missing: newer versions of git show nothing at all when one branch points
    // to a commit that is not there.
    const run = (order, timeout) => read(['log', '--ignore-missing', ...order, '-z', '--no-color', '--no-show-signature', '--no-notes',
      ...(skip ? [`--skip=${skip}`] : []), `--max-count=${limit + 1}`,
      `--pretty=tformat:${LOG_FIELDS.join('%x00')}`, ...revspec, '--'], root, { timeout, maxBytes: 8 * MB });
    let out;
    if (!isPlain(root)) {
      try {
        // Children before parents, whatever the clocks said. git has to walk
        // the whole history for this first (unless it has a commit-graph file).
        out = await run(['--date-order'], 8_000);
      } catch (err) {
        if (!err.timedOut) throw err;
        plainOrder.set(root, now());
      }
    }
    if (!out) out = await run([], 20_000);
    const commits = parseLog(out.stdout);
    return { commits: commits.slice(0, limit), hasMore: out.truncated || commits.length > limit };
  }

  async function stashesOf(root) {
    // Not "stash list": its stash@{n} becomes a date under log.date. The list
    // is a reflog, newest first, so the place in it is the number.
    const out = await read(['log', '-g', '-z', '--no-color', '--no-show-signature', `--max-count=${LIMITS.stashes}`,
      '--pretty=tformat:%H%x00%P%x00%aI%x00%<(400,trunc)%gs', 'refs/stash', '--'], root).catch((err) => { if (err.timedOut) throw err; return { stdout: '' }; }); // no stash, no ref
    return records(out.stdout, 4).map(([hash, parents, date, message], index) => ({
      hash, index, date, baseHash: parents.split(' ')[0] || null, message: message.trimEnd(),
    }));
  }

  async function status(root, off, untracked, options, ...names) {
    const ask = (...more) => read([...off, 'status', '--porcelain=v1', '-z', `--untracked-files=${untracked}`, '--ignore-submodules=dirty', ...more, '--', ...names], root, options);
    try {
      return await ask();
    } catch (err) {
      if (!MISSING.test(err.message)) throw err;
      return ask('--no-renames'); // as in changes()
    }
  }

  /** { head, branch }: the last commit, and the branch it is on; '' where there is none. */
  async function headOf(repo) {
    // Out of the files where they say it, or the commits would wait for one more git.
    const known = await refsIn.headOf(repo);
    if (known) return known;
    const { root } = repo;
    const lines = (await text(['rev-parse', '--revs-only', 'HEAD^{commit}', '--symbolic-full-name', 'HEAD'], root)).split(/\r?\n/);
    const head = /^[0-9a-f]{40,64}$/.test(lines[0]) ? lines.shift() : '';
    // Before the first commit it does not say the name.
    const branch = lines[0] || await textOr(['symbolic-ref', '--quiet', 'HEAD'], root, '');
    return { head, branch: branch === 'HEAD' ? '' : branch.replace(/^refs\/heads\//, '') };
  }

  /** log(), and once more from the start when git finds nothing where a moment ago it did (git-place.js). */
  async function log(folder, opts) {
    try { return await logNow(folder, opts); } catch (err) {
      if ((err.code !== 'ENOENT' && !/not a git repository/i.test(err.message)) || !places.forget(folder)) throw err;
      return logNow(folder, opts);
    }
  }

  /**
   * One page of the list. opts, all optional and all from the page:
   *   ref      a full ref name or 'HEAD'; everything when absent
   *   remotes, tags   false leaves those refs out of "everything"
   *   limit, skip     the page
   *   more     a further page: commits only
   */
  async function logNow(folder, opts) {
    const { ref = null, remotes, tags, more = false } = opts || {};
    const wanted = { ref, remotes: remotes !== false, tags: tags !== false };
    revspecFor(wanted); // refuse a bad ref before any git runs
    const limit = whole(opts && opts.limit, DEFAULT_PAGE, 1, LIMITS.commitsPerPage);
    const skip = whole(opts && opts.skip, 0, 0, 10_000_000);

    const repo = await locate(folder);
    if (repo.state !== 'ok') return { ok: true, state: repo.state, problem: repo.problem || null, folder };
    const { root } = repo;

    // The commits do not wait for the names, and come without them if need be:
    // one branch whose commit is gone, and git lists no name at all.
    const naming = more ? { refs: null, truncated: false }
      : read(['for-each-ref', `--count=${LIMITS.refs + 2}`, '--format=%(HEAD)%00%(refname)%00%(objectname)%00%(*objectname)',
        'refs/heads', 'refs/remotes', 'refs/stash', 'refs/tags'], root).then(refList).catch(() => ({ refs: [], truncated: false, unknown: true, hasStash: true }));
    const [{ head, branch }, refFound] = await Promise.all([
      headOf(repo),
      ref == null ? '' : textOr(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root, ''),
    ]);
    const refMissing = ref != null && !refFound;
    if (refMissing) wanted.ref = null;
    const revspec = revspecFor(wanted).filter(entry => entry !== 'HEAD' || head);
    // No commit at all: asked for nothing, "git log" would fail over HEAD.
    const without = head ? null : await naming;
    const nothing = !revspec.length || (without && without.refs && !without.refs.length && !without.unknown);

    let statusUnknown = false;
    let stashesUnknown = false;
    const [{ refs, truncated: refsTruncated, unknown: refsUnknown = false }, page, stashes, uncommitted] = await Promise.all([
      naming,
      nothing ? { commits: [], hasMore: false } : commitsOf(root, revspec, skip, limit),
      more ? [] : naming.then(({ hasStash }) => (hasStash ? stashesOf(root).catch(() => { stashesUnknown = true; return []; }) : [])),
      // The commits wait for this one, so it gets less time than elsewhere.
      more || !repo.worktree ? null : withFilterArgs((args, cwd, options) => read(args, cwd, { ...options, timeout: 5_000 }), root, repo, {}, off => status(root, off, 'normal', { timeout: 6_000, maxBytes: MB }))
        .then((out) => { const { length } = parsePorcelain(out.stdout); return length ? { count: length, more: out.truncated } : null; })
        .catch(() => { statusUnknown = true; return null; }),
    ]);
    return {
      ok: true,
      state: 'ok',
      folder,
      repo: { root, bare: repo.bare, branch, detached: !branch },
      head: head || null,
      commits: page.commits,
      hasMore: page.hasMore,
      refs,
      refsTruncated,
      refsUnknown,
      stashes,
      uncommitted,
      statusUnknown,
      stashesUnknown,
      refMissing,
    };
  }

  /** The two sides of a diff: a hash, or null for nothing (from) and for the files on disk (to). */
  function sides(from, to) {
    if (from != null) assertHash(from);
    if (to != null) assertHash(to);
    return [from || EMPTY_TREE[(to || '').length] || EMPTY_TREE[40], ...(to ? [to] : [])];
  }

  /** The same for a repository. Without a hash on either side (no commit yet) only git knows how long its hashes are. */
  async function revsOf(root, from, to) {
    const revs = sides(from, to);
    if (from != null || to != null || await textOr(['rev-parse', '--show-object-format'], root, '') !== 'sha256') return revs;
    return [EMPTY_TREE[64]];
  }

  /** Files git does not know: all of them, or per folder where that is too many. Null when git did not say. */
  async function untracked(root, off) {
    for (const mode of ['all', 'normal']) {
      const out = await status(root, off, mode, { timeout: 8_000, maxBytes: 2 * MB }).catch(() => null);
      if (!out || (out.truncated && mode === 'all')) continue;
      return parsePorcelain(out.stdout).filter(change => change.status === 'untracked')
        .map(change => ({ path: change.path, oldPath: null, status: 'untracked', insertions: 0, deletions: 0 }));
    }
    return null;
  }

  const switchedOff = async (root) => filterArgs(read, root, await places.placeOf(read, root));

  async function changes(root, from, to) {
    const revs = await revsOf(root, from, to);
    const off = to == null ? await switchedOff(root) : [];
    const raw = (...more) => read([...off, ...DIFF_ARGS, '--raw', '-z', ...more, ...revs, '--'], root);
    const [names, numbers, extra] = await Promise.all([
      // To see a rename git compares texts, and in a partial clone some are missing.
      raw().catch((err) => { if (MISSING.test(err.message)) return raw('--no-renames'); throw err; }),
      read([...off, ...DIFF_ARGS, '--numstat', '-z', ...revs, '--'], root).catch(() => null), // only the numbers
      to == null ? untracked(root, off) : [],
    ]);
    const files = [...parseChanges(names.stdout, numbers && !numbers.truncated ? numbers.stdout : null), ...(extra || [])];
    return { files: files.slice(0, LIMITS.files), fileCount: files.length, filesCut: names.truncated, ...(extra ? {} : { newUnknown: true }) };
  }

  /**
   * The commit that holds a stash's new files, or null. "git stash -u" makes
   * it the third parent of the stash, a commit without a parent of its own.
   */
  async function newFilesOf(root, parents) {
    if (parents.length !== 3) return null;
    const out = await read(['log', '--max-count=1', '--no-color', '--no-show-signature', '--no-notes', '--pretty=tformat:%P%x00%<(100,trunc)%s', parents[2], '--'], root);
    const [above, subject = ''] = out.stdout.split('\0');
    return !above && subject.startsWith('untracked files on ') ? parents[2] : null;
  }

  /** The files of a commit against its first parent, and a stash's new files. */
  async function filesOf(root, hash, parents) {
    const [own, held] = await Promise.all([
      changes(root, parents[0] || null, hash),
      newFilesOf(root, parents).then(commit => commit && changes(root, null, commit)),
    ]);
    if (!held) return own;
    // A file taken out of the index and then changed is on both sides, with
    // the same text. The stash's own side says what changed in it.
    const known = new Set(own.files.map(file => file.path));
    const added = held.files.filter(file => !known.has(file.path));
    return {
      files: [...own.files, ...added.map(file => ({ ...file, status: 'untracked' }))].slice(0, LIMITS.files),
      fileCount: own.fileCount + held.fileCount - (held.files.length - added.length),
      filesCut: own.filesCut || held.filesCut,
    };
  }

  /**
   * One commit: its message and its files against its first parent. known: { parents }, those the list has of it. Its
   * files are looked for with them while git says which it has, and count when they are right.
   */
  async function commit(folder, hash, known) {
    assertHash(hash);
    const likely = Array.isArray(known?.parents) ? known.parents : null;
    if (likely) likely.forEach(assertHash);
    const { root } = await repository(folder);
    const early = likely && filesOf(root, hash, likely);
    early?.catch(() => {}); // it is awaited below, or does not count
    const fields = ['%H', '%P', '%an', '%ae', '%aI', '%cn', '%ce', '%cI', '%s', '%b'];
    const out = await read(['log', '--max-count=1', '--no-color', '--no-show-signature', '--no-notes',
      `--pretty=tformat:${fields.join('%x00')}`, hash, '--'], root, { maxBytes: MB });
    const [full, parentList, authorName, authorEmail, authorDate, committerName, committerEmail, commitDate, subject = '', body = ''] = out.stdout.split('\0');
    const parents = (parentList || '').split(' ').filter(Boolean);
    const message = body.trimEnd();
    return {
      ok: true,
      commit: {
        hash: full, parents, authorName, authorEmail, authorDate, committerName, committerEmail, commitDate,
        // A message without an empty line is all subject to git.
        subject: subject.length > LIMITS.subjectChars ? `${subject.slice(0, LIMITS.subjectChars)}…` : subject,
        body: message.slice(0, LIMITS.bodyChars),
        bodyCut: out.truncated || subject.length > LIMITS.subjectChars || message.length > LIMITS.bodyChars,
      },
      ...(await (early && full === hash && parents.join() === likely.join() ? early : filesOf(root, full, parents))),
    };
  }

  /** The files that differ between two commits, or a commit and the files on disk (to = null). */
  async function compare(folder, from, to) {
    sides(from, to);
    const { root } = await repository(folder);
    return { ok: true, ...(await changes(root, from, to)) };
  }

  /** One file's diff. from and to as in compare; oldPath is where a renamed file was. */
  async function fileDiff(folder, spec) {
    const { from = null, to = null, path: filePath, oldPath = null } = spec || {};
    sides(from, to); // refuse a bad hash before any git runs
    const { root } = await repository(folder);
    const revs = await revsOf(root, from, to);
    const names = [...(oldPath ? [safeRelative(root, oldPath)] : []), safeRelative(root, filePath)];
    const off = to == null ? await switchedOff(root) : [];
    const diffOf = (between) => read([...off, ...DIFF_ARGS, '--unified=3', ...between, '--', ...names], root, { maxBytes: MB }).catch((err) => {
      throw MISSING.test(err.message) ? new Error('the text of this file is not on this computer (a partial clone), and History does not fetch it') : err;
    });
    let out = await diffOf(revs);
    if (to != null && !out.stdout) {
      // One of the new files of a stash is not in the stash's own commit.
      const held = await newFilesOf(root, await parentsOf(root, to));
      if (held) out = await diffOf(sides(null, held));
    }
    if (to == null && !out.stdout) {
      // A file git does not know has no diff. It is read from disk only when
      // git itself lists it, so this cannot be used to read an ignored file.
      const name = names[names.length - 1];
      const listed = await status(root, off, 'all', {}, name);
      if (parsePorcelain(listed.stdout).some(change => change.status === 'untracked' && change.path === name)) {
        const nothing = process.platform === 'win32' ? 'NUL' : '/dev/null';
        out = await read([...off, ...DIFF_ARGS, '--no-index', '--unified=3', '--', nothing, name], root, { maxBytes: MB, allowExitCodes: [1] });
      }
    }
    return { ok: true, ...clipDiff(out.stdout, out.truncated) };
  }

  /** The same file as a picture, before and after: git-pictures.js. */
  async function filePictures(folder, spec) {
    const { from = null, to = null, path: filePath, oldPath = null } = spec || {};
    sides(from, to);
    const { root } = await repository(folder);
    const name = safeRelative(root, filePath);
    const asked = { from, name, oldName: oldPath ? safeRelative(root, oldPath) : name };
    const pictures = await picturesOf(read, root, { ...asked, to });
    if (to != null && !pictures.before && !pictures.after) {
      const held = await newFilesOf(root, await parentsOf(root, to)); // as in fileDiff
      if (held) return { ok: true, ...(await picturesOf(read, root, { ...asked, to: held })) };
    }
    return { ok: true, ...pictures };
  }

  const parentsOf = async (root, hash) => (await text(['log', '--max-count=1', '--no-show-signature', '--no-notes', '--pretty=tformat:%P', hash, '--'], root)).split(' ');

  /** The folders whose files say that something changed, for git-graph-watch.js. Null without a repository. */
  async function repoDirs(folder) {
    const repo = await locate(folder);
    return repo.state === 'ok' ? { gitDir: repo.gitDir, commonDir: repo.commonDir } : null;
  }

  return { log, commit, compare, fileDiff, filePictures, repoDirs };
}

module.exports = { createGitGraphService, assertHash, revspecFor, safeRelative, clipDiff, parseChanges, LIMITS };
