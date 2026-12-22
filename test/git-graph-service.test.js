const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const realGit = require('../git');
const { createGitGraphService, assertHash, revspecFor, safeRelative, clipDiff, parseChanges, LIMITS } = require('../git-graph-service');
const { gitIn, gitWith, initRepo, configure } = require('../test-support/git-repo');

// The history service (git-graph-service.js), against throwaway repositories.
// First ported from doctly/switchboard fedffd5 test/git-graph-service.test.js
// and test/git.test.js; what this fork's service does on top is tested too.

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

function tmp(prefix = 'switchboard-gg-') {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** On Windows another program can hold one of thousands of small files for long: the folder is in the temp folder then. */
function rm(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (err) { if (process.platform !== 'win32') throw err; }
}

let shared = null;
test.after(() => { if (shared) rm(shared); });

/**
 * The repository of the tests that change nothing in it: one commit on main.
 * Built once for the file. A test that writes, commits or configures takes
 * makeRepo instead.
 */
function sharedRepo() {
  if (!shared) {
    shared = initRepo(tmp());
    write(shared, 'README.md', '# hello\n');
    commit(shared, 'init');
  }
  return shared;
}

/** A copy of the shared repository for one test alone, removed when it ends. */
function makeRepo(t) {
  const source = sharedRepo();
  const repo = tmp();
  t.after(() => rm(repo));
  fs.cpSync(source, repo, { recursive: true });
  // The index holds the times of the files it was made for, not of the copies.
  gitIn(repo, 'update-index', '-q', '--refresh');
  return repo;
}

function write(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}

function commit(repo, message) {
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '--allow-empty', '-m', message);
  return headOf(repo);
}

/** The commit HEAD is at, read from the files of .git: a commit has just written them. */
function headOf(repo) {
  const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8').trim();
  let gitDir = path.join(repo, '.git');
  let commonDir = gitDir;
  if (fs.statSync(gitDir).isFile()) {      // a linked worktree
    gitDir = path.resolve(repo, read(gitDir).replace(/^gitdir: /, ''));
    commonDir = path.resolve(gitDir, read(gitDir, 'commondir'));
  }
  const head = read(gitDir, 'HEAD');
  return assertHash(head.startsWith('ref: ') ? read(commonDir, head.slice('ref: '.length)) : head);
}

const same = (a, b) => path.relative(a, b) === '';

/** The service, with every git call it makes written down. */
function setup(git = {}) {
  const calls = [];
  const service = createGitGraphService({
    git: {
      runBounded: (args, cwd, options) => {
        calls.push({ args, options });
        return (git.runBounded || realGit.runBounded)(args, cwd, options);
      },
    },
  });
  return { service, calls };
}

// Each test has a repository of its own, so some run at the same time. (The body is not indented: it is the rest of the file.)
test.describe('git-graph-service', { concurrency: 4 }, () => {

// --- What the page may send ---

test('a hash is a full hash and nothing else', () => {
  const sha1 = 'a'.repeat(40);
  assert.equal(assertHash(sha1), sha1);
  assert.equal(assertHash('b'.repeat(64)), 'b'.repeat(64));
  for (const bad of ['', 'HEAD', '--output=x', '-' + 'a'.repeat(39), 'a'.repeat(39), 'a'.repeat(41), sha1 + '^', sha1 + '\n', null, undefined, 7, [sha1], { toString: () => sha1 }]) {
    assert.throws(() => assertHash(bad), /not a commit hash/, JSON.stringify(bad));
  }
});

test('the refs to walk: a full ref name or HEAD, never an option', () => {
  assert.deepEqual(revspecFor({}), ['HEAD', '--branches', '--remotes', '--tags']);
  assert.deepEqual(revspecFor({ remotes: false, tags: false }), ['HEAD', '--branches']);
  assert.deepEqual(revspecFor({ ref: 'HEAD' }), ['HEAD']);
  assert.deepEqual(revspecFor({ ref: 'refs/heads/feat/größe' }), ['refs/heads/feat/größe']);
  for (const bad of ['main', '--all', '-n1', 'refs/stash', 'refs/heads/', 'refs/heads/a..b', 'refs/heads/a b', 'refs/heads/a^', 'refs/heads/a:b',
    'refs/heads/a@{1}', 'refs/heads/x\0y', 'refs/heads/' + 'x'.repeat(2000), 5, ['refs/heads/main']]) {
    assert.throws(() => revspecFor({ ref: bad }), /not a branch or tag name/, JSON.stringify(bad));
  }
});

test('a file path stays in the repository', () => {
  const root = path.resolve('/repo');
  assert.equal(safeRelative(root, 'a/b.txt'), 'a/b.txt');
  assert.equal(safeRelative(root, '..names/ok.txt'), '..names/ok.txt');
  assert.equal(safeRelative(root, '--output=x'), '--output=x', 'a name like an option is a name; it goes after --');
  for (const bad of ['', '..', '../outside.txt', 'a/../../outside.txt', path.resolve('/elsewhere/x'), 'a\0b', 'x'.repeat(5000), null, 5, ['a']]) {
    assert.throws(() => safeRelative(root, bad), /path/i, JSON.stringify(bad));
  }
});

test('every git call is read only, takes no lock, runs no helper and is bounded', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'new.txt', 'x\n');
  const { service, calls } = setup();
  const log = await service.log(repo);
  await service.commit(repo, log.head);
  await service.compare(repo, log.head, null);
  await service.fileDiff(repo, { from: log.head, to: null, path: 'new.txt' });
  assert.ok(calls.length > 8);
  const reads = new Set(['rev-parse', 'symbolic-ref', 'for-each-ref', 'log', 'status', 'diff', 'config']);
  for (const { args, options } of calls) {
    assert.equal(options.env.GIT_OPTIONAL_LOCKS, '0');
    assert.equal(options.env.GIT_NO_LAZY_FETCH, '1');
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'none', 'git before 2.45 does not know the other one');
    assert.ok(options.timeout > 0 && options.timeout <= 20_000, args.join(' '));
    assert.ok(options.maxBytes > 0 && options.maxBytes <= 8 * 1024 * 1024, args.join(' '));
    assert.ok(args.includes('core.fsmonitor='), 'a repository may not name a program to run');
    const verb = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c');
    assert.ok(reads.has(verb), `${verb} is not on the list of reading commands`);
    if (verb === 'config') assert.ok(args.includes('--get-regexp'), 'the config is only read');
    if (verb === 'diff') {
      assert.ok(args.includes('--no-ext-diff') && args.includes('--no-textconv'), args.join(' '));
      assert.ok(args.includes('--'), args.join(' '));
    }
  }
});

/** Every file below .git, with its size and time. */
function gitDirOf(repo) {
  return fs.readdirSync(path.join(repo, '.git'), { recursive: true }).sort().map((name) => {
    const stat = fs.statSync(path.join(repo, '.git', name));
    return stat.isFile() ? `${name}:${stat.size}:${stat.mtimeMs}` : name;
  });
}

test('the repository is not written to', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'other.txt', 'new\n');
  const snapshot = () => gitDirOf(repo);
  // The same text under another time: an ordinary "git status" rewrites the
  // index after noticing that nothing changed.
  const past = new Date(Date.now() - 100_000);
  fs.utimesSync(path.join(repo, 'README.md'), past, past);
  const before = snapshot();
  const { service } = setup();
  const log = await service.log(repo);
  await service.commit(repo, log.head);
  await service.compare(repo, log.head, null);
  await service.fileDiff(repo, { from: log.head, to: null, path: 'other.txt' });
  assert.deepEqual(snapshot(), before);
  gitIn(repo, 'status');
  assert.notDeepEqual(snapshot(), before, 'the check itself sees a rewritten index');
});

test('a partial clone: nothing is fetched, and a commit shows its files without their text', needsGit, async (t) => {
  const source = makeRepo(t);
  configure(source, { 'uploadpack.allowFilter': 'true', 'uploadpack.allowAnySHA1InWant': 'true' });
  const text = Array.from({ length: 50 }, (_, i) => `line ${i}\n`).join('');
  write(source, 'old.txt', text);
  const first = commit(source, 'first');
  gitIn(source, 'mv', 'old.txt', 'new.txt');
  write(source, 'new.txt', text + 'more\n');
  const second = commit(source, 'second');
  gitIn(source, 'rm', '-q', 'new.txt');
  commit(source, 'third');
  const parent = tmp();
  t.after(() => rm(parent));
  gitIn(parent, 'clone', '-q', '--filter=blob:none', 'file://' + source.replace(/\\/g, '/').replace(/^(?=[^/])/, '/'), 'clone');
  const clone = path.join(parent, 'clone');
  const before = gitDirOf(clone);

  const { service } = setup();
  assert.equal((await service.log(clone)).commits.length, 4);
  const detail = await service.commit(clone, second);
  assert.equal(detail.commit.subject, 'second');
  // Whether a file was renamed can only be told from its text.
  assert.deepEqual(detail.files.map(f => [f.path, f.status]), [['new.txt', 'added'], ['old.txt', 'deleted']]);
  await assert.rejects(service.fileDiff(clone, { from: first, to: second, path: 'new.txt' }), /not on this computer.*partial clone/);
  assert.deepEqual(gitDirOf(clone), before);

  // A rename in the index whose old text is missing: the open changes are still told.
  gitIn(clone, 'reset', '-q', '--soft', first);
  gitIn(clone, 'reset', '-q', '--mixed', first);
  gitIn(clone, 'update-index', '--force-remove', 'old.txt');
  write(clone, 'renamed.txt', text + 'more\n');
  gitIn(clone, 'add', 'renamed.txt');
  write(clone, 'loose.txt', 'x\n');
  const open = gitDirOf(clone);
  const log = await service.log(clone);
  assert.equal(log.statusUnknown, false);
  assert.equal(log.uncommitted.count, 3);
  assert.deepEqual((await service.compare(clone, first, null)).files.map(f => [f.path, f.status]),
    [['old.txt', 'deleted'], ['renamed.txt', 'added'], ['loose.txt', 'untracked']]);
  assert.deepEqual(gitDirOf(clone), open);
});

// --- The list ---

test('log: commits with their refs, HEAD marked, paged', needsGit, async (t) => {
  const repo = makeRepo(t);
  const first = headOf(repo);
  write(repo, 'a.txt', 'a\n');
  const second = commit(repo, 'second');
  gitIn(repo, 'tag', '-a', 'v1', '-m', 'release');
  gitIn(repo, 'tag', 'light', first);
  gitIn(repo, 'branch', 'feature');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', first);
  gitIn(repo, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

  const { service } = setup();
  const full = await service.log(repo, { limit: 10 });
  assert.equal(full.state, 'ok');
  assert.equal(full.hasMore, false);
  assert.ok(same(full.repo.root, repo));
  assert.equal(full.repo.branch, 'main');
  assert.equal(full.head, second);
  assert.deepEqual(full.commits.map(c => [c.hash, c.subject, c.parents]), [[second, 'second', [first]], [first, 'init', []]]);
  assert.equal(full.commits[0].authorName, 'Test');
  assert.deepEqual(full.refs.map(r => [r.type, r.name, r.hash, !!r.isHead]).sort(), [
    ['head', 'feature', second, false], ['head', 'main', second, true],
    ['remote', 'origin/main', first, false],
    ['tag', 'light', first, false], ['tag', 'v1', second, false],
  ]);
  assert.equal(full.refs.find(r => r.name === 'v1').ref, 'refs/tags/v1');

  const page1 = await service.log(repo, { limit: 1 });
  assert.equal(page1.hasMore, true);
  assert.deepEqual(page1.commits.map(c => c.hash), [second]);
  const page2 = await service.log(repo, { limit: 1, skip: 1, more: true });
  assert.deepEqual(page2.commits.map(c => c.hash), [first]);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.refs, null, 'a further page brings commits only');
});

test('log: a merge has both parents, and one ref shows only its own history', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'checkout', '-q', '-b', 'topic');
  write(repo, 'topic.txt', 'x\n');
  const topic = commit(repo, 'topic work');
  gitIn(repo, 'checkout', '-q', 'main');
  write(repo, 'main.txt', 'y\n');
  const main = commit(repo, 'main work');
  gitIn(repo, 'merge', '--no-ff', '-q', '-m', 'merge topic', 'topic');

  const { service } = setup();
  const all = await service.log(repo);
  assert.deepEqual(all.commits[0].parents, [main, topic]);
  assert.equal(all.commits.length, 4);
  const one = await service.log(repo, { ref: 'refs/heads/topic' });
  assert.deepEqual(one.commits.map(c => c.subject), ['topic work', 'init']);
  assert.equal(one.refs.length, 2, 'the choice of branches stays complete');
});

test('log: a ref that is gone shows everything and says so', needsGit, async (t) => {
  const repo = sharedRepo();
  const result = await setup().service.log(repo, { ref: 'refs/heads/gone' });
  assert.equal(result.refMissing, true);
  assert.equal(result.commits.length, 1);
});

test('log: a detached HEAD on no branch is still on the graph', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'checkout', '-q', '--detach');
  write(repo, 'loose.txt', 'x\n');
  const loose = commit(repo, 'on no branch');
  const result = await setup().service.log(repo);
  assert.equal(result.repo.detached, true);
  assert.equal(result.repo.branch, '');
  assert.equal(result.head, loose);
  assert.equal(result.commits[0].hash, loose);
});

test('log: a linked worktree (.git is a file) shows the same history and its own branch', needsGit, async (t) => {
  const repo = makeRepo(t);
  const other = path.join(tmp('switchboard-gg-wt-'), 'wt');
  t.after(() => rm(path.dirname(other)));
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'side', other);
  assert.ok(fs.statSync(path.join(other, '.git')).isFile());
  write(other, 'side.txt', 'x\n');
  const side = commit(other, 'side work');
  const { service } = setup();
  const result = await service.log(other);
  assert.equal(result.repo.branch, 'side');
  assert.ok(same(result.repo.root, other));
  assert.equal(result.head, side);
  assert.equal(result.commits.length, 2);
  const places = await service.repoDirs(other);
  assert.ok(same(places.commonDir, path.join(repo, '.git')));
  assert.ok(!same(places.gitDir, places.commonDir));
});

test('log: an empty repository, a plain folder, a missing folder and a bare repository each say what they are', needsGit, async (t) => {
  const { service } = setup();
  const empty = initRepo(tmp());
  t.after(() => rm(empty));
  write(empty, 'first.txt', 'x\n');
  const none = await service.log(empty);
  assert.equal(none.state, 'ok');
  assert.equal(none.head, null);
  assert.deepEqual(none.commits, []);
  assert.equal(none.repo.branch, 'main');
  assert.equal(none.uncommitted.count, 1);

  const plain = tmp();
  t.after(() => rm(plain));
  assert.deepEqual(await service.log(plain), { ok: true, state: 'not-a-repo', problem: null, folder: plain }, 'the page names the folder');
  const gone = await service.log(path.join(plain, 'gone'));
  assert.equal(gone.state, 'no-folder');
  assert.match(gone.problem, /no longer exists/);
  // An open commit says the same as the list beside it.
  for (const ask of [() => service.commit(gone.folder, 'a'.repeat(40)), () => service.compare(gone.folder, 'a'.repeat(40), null), () => service.fileDiff(gone.folder, { to: 'a'.repeat(40), path: 'a.txt' })]) {
    await assert.rejects(ask, { message: gone.problem });
  }
  await assert.rejects(service.commit(plain, 'a'.repeat(40)), /not a Git repository/);

  const repo = makeRepo(t);
  const bare = tmp();
  t.after(() => rm(bare));
  gitIn(bare, 'clone', '-q', '--bare', repo, 'b.git');
  const result = await service.log(path.join(bare, 'b.git'));
  assert.equal(result.state, 'ok');
  assert.equal(result.repo.bare, true);
  assert.equal(result.commits.length, 1);
  assert.equal(result.uncommitted, null);
});

test('log: no git on this computer is told apart from a broken repository', async (t) => {
  const dir = tmp();
  t.after(() => rm(dir));
  const missing = setup({ runBounded: async () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); } });
  const { state, problem } = await missing.service.log(dir);
  assert.deepEqual([state, problem], ['no-git', null]);
  const broken = setup({ runBounded: async () => { throw Object.assign(new Error('fatal: detected dubious ownership in repository'), { code: 128 }); } });
  await assert.rejects(broken.service.log(dir), /dubious ownership/);
});

test('log: on Windows a folder too long to start git in is not "git was not found"', { skip: process.platform !== 'win32' }, async (t) => {
  const base = tmp();
  t.after(() => rm(base));
  const long = path.join(base, 'x'.repeat(100), 'y'.repeat(200));
  fs.mkdirSync(long, { recursive: true });
  const { service } = setup({ runBounded: async () => { throw Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }); } });
  assert.match((await service.log(long)).problem, /Windows can start a program only in one of at most 258/);
});

test('log: from a folder below the top, paths are those of the repository', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'sub/in.txt', 'x\n');
  const head = commit(repo, 'sub');
  write(repo, 'sub/in.txt', 'y\n');
  write(repo, 'top.txt', 'new\n');
  const { service } = setup();
  const sub = path.join(repo, 'sub');
  assert.equal((await service.log(sub)).uncommitted.count, 2);
  const { files } = await service.compare(sub, head, null);
  assert.deepEqual(files.map(f => [f.path, f.status]), [['sub/in.txt', 'modified'], ['top.txt', 'untracked']]);
  assert.match((await service.fileDiff(sub, { from: head, to: null, path: 'sub/in.txt' })).diff, /\n-x\n\+y\n/);
  assert.match((await service.fileDiff(sub, { from: head, to: null, path: 'top.txt' })).diff, /\n\+new\n/);
});

test('log: stashes come with the commit they were taken from, whatever log.date says', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'config', 'log.date', 'iso');
  const head = headOf(repo);
  for (const text of ['one', 'two']) {
    write(repo, 'README.md', text);
    gitIn(repo, 'stash', 'push', '-q', '-m', 'wip ' + text);
  }
  write(repo, 'untracked.txt', 'dirty\n');
  const result = await setup().service.log(repo);
  assert.deepEqual(result.stashes.map(s => [s.index, s.baseHash]), [[0, head], [1, head]]);
  assert.match(result.stashes[0].message, /wip two/);
  assert.match(result.stashes[0].hash, /^[0-9a-f]{40}$/);
  assert.equal(result.uncommitted.count, 1);
  assert.equal(result.commits.length, 1, 'they are not commits of the list');
});

test('commit: a stash lists the new files it holds, each with its diff', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'README.md', '# hallo\n');
  write(repo, 'new dir/new.txt', 'one\ntwo\n');
  gitIn(repo, 'stash', 'push', '-q', '-u');
  const { service } = setup();
  const [stash] = (await service.log(repo)).stashes;
  const detail = await service.commit(repo, stash.hash);
  assert.deepEqual(detail.files, [
    { path: 'README.md', oldPath: null, status: 'modified', insertions: 1, deletions: 1 },
    { path: 'new dir/new.txt', oldPath: null, status: 'untracked', insertions: 2, deletions: 0 },
  ]);
  assert.equal(detail.fileCount, 2);
  const ask = (name) => service.fileDiff(repo, { from: detail.commit.parents[0], to: stash.hash, path: name });
  assert.match((await ask('new dir/new.txt')).diff, /new file mode 100644[^]*\n\+one\n\+two\n/);
  assert.match((await ask('README.md')).diff, /\n-# hello\n\+# hallo\n/);
  assert.equal((await ask('nope.txt')).diff, '');

  // Only new files, and one without.
  write(repo, 'alone.txt', 'x\n');
  gitIn(repo, 'stash', 'push', '-q', '-u');
  write(repo, 'README.md', '# hullo\n');
  gitIn(repo, 'stash', 'push', '-q');
  const [without, alone] = (await service.log(repo)).stashes;
  assert.deepEqual((await service.commit(repo, alone.hash)).files.map(f => [f.path, f.status]), [['alone.txt', 'untracked']]);
  assert.deepEqual((await service.commit(repo, without.hash)).files.map(f => [f.path, f.status]), [['README.md', 'modified']]);
});

test('commit: a file taken out of the index before the stash is listed once', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'rm', '-q', '--cached', 'README.md');
  write(repo, 'README.md', '# hallo\n');
  write(repo, 'new.txt', 'one\n');
  gitIn(repo, 'stash', 'push', '-q', '-u');
  const { service } = setup();
  const [stash] = (await service.log(repo)).stashes;
  assert.match(gitIn(repo, 'ls-tree', '--name-only', stash.hash + '^3'), /README\.md/, 'git keeps it on both sides');
  const { files, fileCount } = await service.commit(repo, stash.hash);
  assert.deepEqual(files.map(f => [f.path, f.status]), [['README.md', 'modified'], ['new.txt', 'untracked']]);
  assert.equal(fileCount, 2);
});

test('commit: a merge of three is not taken for a stash', needsGit, async (t) => {
  const repo = makeRepo(t);
  const [, second, third] = ['main', 'b', 'c'].map((name) => {
    if (name !== 'main') { gitIn(repo, 'checkout', '-q', '--orphan', name); gitIn(repo, 'rm', '-q', '-rf', '.'); write(repo, name + '.txt', name + '\n'); commit(repo, name); }
    return gitIn(repo, 'rev-parse', 'HEAD');
  });
  const tree = gitIn(repo, 'rev-parse', 'main^{tree}');
  const merge = gitIn(repo, 'commit-tree', tree, '-p', 'main', '-p', second, '-p', third, '-m', 'merge');
  assert.deepEqual((await setup().service.commit(repo, merge)).files, []);
});

test('log: more refs than the limit: the answer says so', needsGit, async (t) => {
  const repo = makeRepo(t);
  const { service } = setup();
  const few = await service.log(repo);
  assert.equal(few.refsTruncated, false);
  const packed = (count) => fs.writeFileSync(path.join(repo, '.git', 'packed-refs'), '# pack-refs with: peeled fully-peeled sorted \n'
    + Array.from({ length: count }, (_, i) => `${few.head} refs/tags/t${String(i).padStart(6, '0')}\n`).join(''));
  packed(LIMITS.refs - 1); // and main
  const full = await service.log(repo);
  assert.deepEqual([full.refs.length, full.refsTruncated], [LIMITS.refs, false]);
  packed(LIMITS.refs);
  const over = await service.log(repo);
  assert.deepEqual([over.refs.length, over.refsTruncated], [LIMITS.refs, true]);
  assert.equal((await service.log(repo, { more: true })).refsTruncated, false, 'a further page brings no refs');

  // Cut by its size: no ref with half a hash.
  const small = setup({ runBounded: (args, cwd, options) => realGit.runBounded(args, cwd, args.includes('for-each-ref') ? { ...options, maxBytes: 1000 } : options) });
  const cut = await small.service.log(repo);
  assert.equal(cut.refsTruncated, true);
  assert.ok(cut.refs.length > 1 && cut.refs.every(ref => ref.hash === few.head));
});

test('log: the names of branches and tags cannot be read: the commits still come, and it is said', needsGit, async (t) => {
  const repo = makeRepo(t);
  const { service } = setup();
  assert.equal((await service.log(repo)).refsUnknown, false);
  // A branch whose commit is not there. Such a branch is no reason for "git log" to stop.
  fs.writeFileSync(path.join(repo, '.git', 'refs', 'heads', 'broken'), '1234567890'.repeat(4) + '\n');
  const broken = await service.log(repo);
  assert.deepEqual([broken.commits.map(c => c.subject), broken.refs, broken.refsUnknown], [['init'], [], true]);

  // The commits are not asked for after the names, but with them.
  const order = [];
  let namesEnd;
  const slow = setup({
    runBounded: (args, cwd, options) => {
      if (args.includes('for-each-ref')) { order.push('names'); return new Promise((_, reject) => { namesEnd = () => reject(Object.assign(new Error('git for-each-ref timed out'), { timedOut: true })); }); }
      if (args.includes('--date-order')) { order.push('commits'); setImmediate(() => namesEnd()); }
      return realGit.runBounded(args, cwd, options);
    },
  });
  const late = await slow.service.log(repo);
  assert.deepEqual(order, ['names', 'commits']);
  assert.deepEqual([late.commits.length, late.refsUnknown, late.repo.branch], [1, true, 'main']);
  assert.equal((await service.log(repo, { more: true })).refsUnknown, false, 'a further page brings no names');

  const empty = initRepo(tmp());
  t.after(() => rm(empty));
  const none = await setup({ runBounded: (args, cwd, options) => (args.includes('for-each-ref') ? Promise.reject(new Error('no')) : realGit.runBounded(args, cwd, options)) }).service.log(empty);
  assert.deepEqual([none.commits, none.refsUnknown], [[], true]);
});

test('log: a very long subject is cut, and separators in it do no harm', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'S'.repeat(5000));
  gitIn(repo, 'commit', '-q', '--allow-empty', '-m', 'odd\x1e\x1f <img src=x> end');
  const { commits } = await setup().service.log(repo);
  assert.equal(commits.length, 3);
  assert.match(commits[0].subject, /^odd.* <img src=x> end$/);
  assert.ok(commits[1].subject.length <= 400 && /^S+\.\.$/.test(commits[1].subject), 'cut with two dots');
  assert.equal(commits[2].subject, 'init');
});

test('log: too much output gives the whole commits that came, and more to load', needsGit, async (t) => {
  const repo = makeRepo(t);
  for (const n of ['b', 'c', 'd']) gitIn(repo, 'commit', '-q', '--allow-empty', '-m', n);
  const { service } = setup({
    runBounded: (args, cwd, options) => realGit.runBounded(args, cwd, args.includes('log') ? { ...options, maxBytes: 1700 } : options),
  });
  const result = await service.log(repo);
  assert.ok(result.commits.length > 0 && result.commits.length < 4);
  assert.ok(result.commits.every(c => c.hash.length === 40 && c.subject));
  assert.equal(result.hasMore, true);
});

test('log: a repository too large for date order is read in git\'s own order from then on', needsGit, async (t) => {
  const repo = sharedRepo();
  const orders = [];
  const { service } = setup({
    runBounded: (args, cwd, options) => {
      if (args.includes('log') && !args.includes('-g')) {
        orders.push(args.includes('--date-order') ? 'date' : 'plain');
        if (args.includes('--date-order')) return Promise.reject(Object.assign(new Error('git timed out'), { timedOut: true }));
      }
      return realGit.runBounded(args, cwd, options);
    },
  });
  assert.equal((await service.log(repo)).commits.length, 1);
  assert.equal((await service.log(repo)).commits.length, 1);
  assert.deepEqual(orders, ['date', 'plain', 'plain']);
});

test('log: a status that takes too long costs the uncommitted row, not the list', needsGit, async (t) => {
  const repo = sharedRepo();
  const { service } = setup({
    runBounded: (args, cwd, options) => (args.includes('status')
      ? Promise.reject(Object.assign(new Error('git status timed out'), { timedOut: true })) : realGit.runBounded(args, cwd, options)),
  });
  const result = await service.log(repo);
  assert.equal(result.commits.length, 1);
  assert.equal(result.uncommitted, null);
  assert.equal(result.statusUnknown, true);
});

test('log: the size of a page is capped, and odd numbers do no harm', needsGit, async (t) => {
  const repo = sharedRepo();
  const { service, calls } = setup();
  await service.log(repo, { limit: 1e9, skip: -5 });
  await service.log(repo, { limit: 'x; rm', skip: 'y', more: true });
  const counts = calls.flatMap(c => c.args).filter(a => /^--(max-count|skip)/.test(a));
  assert.deepEqual(counts, [`--max-count=${LIMITS.commitsPerPage + 1}`, '--max-count=301']);
});

test('log: no more than fifty stashes are asked for', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'update-ref', '--create-reflog', '-m', 'one', 'refs/stash', 'HEAD');
  const { service, calls } = setup();
  assert.equal((await service.log(repo)).stashes.length, 1);
  assert.ok(calls.some(({ args }) => args.includes('refs/stash') && args.includes(`--max-count=${LIMITS.stashes}`)));
});

// --- One commit, two commits, one file ---

test('commit: message, people, and the files against the first parent', needsGit, async (t) => {
  const repo = makeRepo(t);
  const first = headOf(repo);
  write(repo, 'README.md', '# changed\n');
  write(repo, 'Added file.txt', 'one\ntwo\n');
  const hash = commit(repo, 'second\n\nBody line\n\nand more');
  const { service } = setup();
  const detail = await service.commit(repo, hash);
  assert.equal(detail.commit.subject, 'second');
  assert.equal(detail.commit.body, 'Body line\n\nand more');
  assert.deepEqual(detail.commit.parents, [first]);
  assert.equal(detail.commit.authorEmail, 'test@example.com');
  assert.deepEqual(detail.files, [
    { path: 'Added file.txt', oldPath: null, status: 'added', insertions: 2, deletions: 0 },
    { path: 'README.md', oldPath: null, status: 'modified', insertions: 1, deletions: 1 },
  ]);
  assert.equal(detail.fileCount, 2);

  const root = await service.commit(repo, first);
  assert.deepEqual(root.files.map(f => [f.path, f.status]), [['README.md', 'added']], 'the first commit is shown against nothing');
});

test('commit: a message that is cut says so, also one without an empty line', needsGit, async (t) => {
  const repo = makeRepo(t);
  const { service } = setup();
  const lines = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
  const read = async (message) => (await service.commit(repo, gitWith(message, repo, 'commit-tree', 'HEAD^{tree}', '-F', '-'))).commit;
  const plain = await read('short\n');
  assert.deepEqual([plain.subject, plain.body, plain.bodyCut], ['short', '', false]);
  const body = await read(`short\n\n${lines}\n`);
  assert.deepEqual([body.subject, body.body.length, body.bodyCut], ['short', LIMITS.bodyChars, true]);
  const subject = await read(`${lines}\n`);
  assert.deepEqual([subject.subject.length, subject.body, subject.bodyCut], [LIMITS.subjectChars + 1, '', true]);
  const huge = await read('x'.repeat(3 * 1024 * 1024));
  assert.deepEqual([huge.subject.length, huge.bodyCut], [LIMITS.subjectChars + 1, true]);
});

test('parseChanges: a rename, a type change, a name with a tab, and an entry cut short', () => {
  const entry = (code, ...names) => [`:100644 100644 aaaaaaa bbbbbbb ${code}`, ...names];
  const raw = [...entry('T', 'link'), ...entry('R090', 'old name', 'new\tname'), ...entry('A', 'Data'), ...entry('D', 'gone'), ''].join('\0');
  const numstat = ['1\t1\tlink', '3\t2\t', 'old name', 'new\tname', '-\t-\tData', '0\t9\tgone', ''].join('\0');
  assert.deepEqual(parseChanges(raw, numstat), [
    { path: 'link', oldPath: null, status: 'modified', insertions: 1, deletions: 1 },
    { path: 'new\tname', oldPath: 'old name', status: 'renamed', insertions: 3, deletions: 2 },
    { path: 'Data', oldPath: null, status: 'added', insertions: 0, deletions: 0, binary: true },
    { path: 'gone', oldPath: null, status: 'deleted', insertions: 0, deletions: 9 },
  ]);
  assert.deepEqual(parseChanges([...entry('M', 'whole'), ...entry('R100', 'half')].join('\0'), null).map(f => f.path), ['whole']);
});

test('compare: a file whose time alone changed is not a change, one whose mode changed is', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'touched.txt', 'x\n');
  const head = commit(repo, 'second');
  const past = new Date(Date.now() - 100_000);
  fs.utimesSync(path.join(repo, 'touched.txt'), past, past);
  assert.deepEqual((await setup().service.compare(repo, head, null)).files, []);
  const mode = (m) => [`:100644 ${m} aaaaaaa 0000000 M`, 'run.sh', ''].join('\0');
  assert.equal(parseChanges(mode('100755'), '0\t0\trun.sh\0').length, 1);
  assert.equal(parseChanges(mode('100644'), '0\t0\trun.sh\0').length, 0);
  assert.equal(parseChanges(mode('100644'), null).length, 1, 'without the numbers nothing is left out');
});

test('commit: a bad or unknown hash is refused', needsGit, async (t) => {
  const repo = sharedRepo();
  const { service, calls } = setup();
  await assert.rejects(service.commit(repo, '--output=x'), /not a commit hash/);
  await assert.rejects(service.compare(repo, 'HEAD', null), /not a commit hash/);
  await assert.rejects(service.fileDiff(repo, { from: 'HEAD~1', to: null, path: 'README.md' }), /not a commit hash/);
  assert.equal(calls.length, 0, 'before any git ran');
  await assert.rejects(service.commit(repo, 'd'.repeat(40)));
});

test('commit: a great many files are counted and the list is cut', needsGit, async (t) => {
  const repo = makeRepo(t);
  const total = LIMITS.files + 5;
  // The commit is made in one go, by one program: only what is in it counts
  // here, so the files are not written to the disk.
  const files = Array.from({ length: total }, (_, i) => `M 100644 inline f${i}\ndata 0\n\n`).join('');
  gitWith('commit refs/heads/main\ncommitter Test <test@example.com> now\ndata 4\nmany\nfrom refs/heads/main^0\n' + files,
    repo, 'fast-import', '--quiet', '--date-format=now');
  const detail = await setup().service.commit(repo, headOf(repo));
  assert.equal(detail.files.length, LIMITS.files);
  assert.equal(detail.fileCount, total);
});

test('fileDiff: commit to commit, against nothing, a rename, and nothing but the one path', needsGit, async (t) => {
  const repo = makeRepo(t);
  const first = headOf(repo);
  write(repo, 'long.txt', 'a\nb\nc\nd\ne\nf\n');
  write(repo, '[l]ong.txt', 'star\n');
  const second = commit(repo, 'second');
  gitIn(repo, 'mv', 'long.txt', 'moved.txt');
  write(repo, 'moved.txt', 'a\nb\nc\nd\ne\nF\n');
  const third = commit(repo, 'third');
  const { service } = setup();

  assert.match((await service.fileDiff(repo, { from: null, to: first, path: 'README.md' })).diff, /\n\+# hello\n/);
  const star = (await service.fileDiff(repo, { from: first, to: second, path: '[l]ong.txt' })).diff;
  assert.match(star, /\+star/);
  assert.doesNotMatch(star, /b\/long\.txt/, 'a path is a name, not a pattern');
  const moved = (await service.fileDiff(repo, { from: second, to: third, path: 'moved.txt', oldPath: 'long.txt' })).diff;
  assert.match(moved, /rename from long\.txt/);
  assert.match(moved, /\n-f\n\+F\n/);
  await assert.rejects(service.fileDiff(repo, { from: first, to: second, path: '../outside.txt' }), /path/);
  await assert.rejects(service.fileDiff(repo, { from: first, to: second, path: 'a', oldPath: '../outside.txt' }), /path/);
});

test('the open changes of a repository without a commit, also where hashes are SHA-256', needsGit, async (t) => {
  for (const format of ['sha1', 'sha256']) {
    const repo = tmp();
    t.after(() => rm(repo));
    const made = spawnSync('git', ['init', '-q', '-b', 'main', `--object-format=${format}`], { cwd: repo, encoding: 'utf8' });
    if (made.status !== 0) { t.diagnostic(`this git has no ${format}`); continue; }
    write(repo, 'staged.txt', 'one\n');
    gitIn(repo, 'add', 'staged.txt');
    write(repo, 'new.txt', 'two\n');
    const { service } = setup();
    const { files } = await service.compare(repo, null, null);
    assert.deepEqual(files.map(f => [f.path, f.status]), [['staged.txt', 'added'], ['new.txt', 'untracked']], format);
    for (const { path: name } of files) assert.match((await service.fileDiff(repo, { path: name })).diff, /\n\+(one|two)/, `${format} ${name}`);
  }
});

test('fileDiff: a file git does not know is read only when git lists it as untracked', needsGit, async (t) => {
  const repo = makeRepo(t);
  const head = headOf(repo);
  write(repo, '.gitignore', 'secret.txt\n');
  write(repo, 'secret.txt', 'hidden\n');
  write(repo, 'deep/er/new.txt', 'shown\n');
  const { service } = setup();
  assert.match((await service.fileDiff(repo, { from: head, to: null, path: 'deep/er/new.txt' })).diff, /\+shown/);
  assert.equal((await service.fileDiff(repo, { from: head, to: null, path: 'secret.txt' })).diff, '');
  assert.equal((await service.fileDiff(repo, { from: head, to: null, path: '.git/config' })).diff, '');
});

test('fileDiff: a repository\'s own diff program and color setting are not used', needsGit, async (t) => {
  const repo = makeRepo(t);
  const first = headOf(repo);
  write(repo, '.gitattributes', '*.md diff=evil\n');
  write(repo, 'README.md', '# two\n');
  const second = commit(repo, 'second');
  configure(repo, { 'diff.external': 'false', 'diff.evil.textconv': 'false', 'core.fsmonitor': 'false', 'color.ui': 'always' });
  const { service } = setup();
  assert.match((await service.fileDiff(repo, { from: first, to: second, path: 'README.md' })).diff, /\n-# hello\n\+# two\n/);
  assert.equal((await service.log(repo)).commits[0].subject, 'second');
});

test('a repository\'s filters (Git LFS is one) do not run: not for the count, the files or a diff', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, '.gitattributes', '*.md filter=Evil.One\n*.txt filter=two\n*.log filter=evil\n');
  const head = commit(repo, 'attributes');
  const marker = path.join(repo, '.git', 'ran').replace(/\\/g, '/');
  const program = `echo ran >> '${marker}'; cat`;
  configure(repo, { 'filter.Evil.One.clean': program, 'filter.Evil.One.required': 'true', 'filter.two.process': program, 'filter.two.required': 'true', 'filter.evil.clean': program });
  write(repo, 'README.md', '# hallo\n'); // as long as before: git has to look inside
  write(repo, 'new.txt', 'new\n');
  const { service } = setup();
  assert.equal((await service.log(repo)).uncommitted.count, 2);
  const { files } = await service.compare(repo, head, null);
  assert.deepEqual(files.map(f => [f.path, f.status]), [['README.md', 'modified'], ['new.txt', 'untracked']]);
  assert.match((await service.fileDiff(repo, { from: head, to: null, path: 'README.md' })).diff, /\n-# hello\n\+# hallo\n/);
  assert.match((await service.fileDiff(repo, { from: head, to: null, path: 'new.txt' })).diff, /\n\+new\n/);
  assert.equal(fs.existsSync(marker), false);
  gitIn(repo, 'diff', '--', 'README.md');
  assert.equal(fs.existsSync(marker), true, 'the check itself sees a filter that runs');
});

test('a filter whose name cannot be switched off: the files on disk are not looked at', needsGit, async (t) => {
  const repo = makeRepo(t);
  const head = headOf(repo);
  gitIn(repo, 'config', 'filter.a=b.clean', 'cat');
  write(repo, 'README.md', '# hallo\n');
  const { service, calls } = setup();
  const log = await service.log(repo);
  assert.equal(log.commits.length, 1);
  assert.equal(log.statusUnknown, true);
  await assert.rejects(service.compare(repo, head, null), /filter/);
  await assert.rejects(service.fileDiff(repo, { from: head, to: null, path: 'README.md' }), /filter/);
  assert.equal((await service.commit(repo, head)).files.length, 1, 'commits are not affected');
  assert.ok(!calls.some(c => c.args.includes('status')));
});

test('clipDiff: long lines and long diffs are cut and say so', () => {
  assert.deepEqual(clipDiff('a\nb\n', false), { diff: 'a\nb\n', truncated: false });
  const wide = clipDiff('+' + 'x'.repeat(100_000) + '\nshort\n', false);
  assert.ok(wide.diff.length < LIMITS.lineChars + 100);
  assert.match(wide.diff, /more characters\nshort\n$/);
  assert.equal(wide.truncated, true);
  const tall = clipDiff('y\n'.repeat(LIMITS.diffLines + 10), false);
  assert.equal(tall.diff.split('\n').length, LIMITS.diffLines);
  assert.equal(tall.truncated, true);
  assert.equal(clipDiff('a', true).truncated, true);
});

test('fileDiff: output over the limit is stopped, not refused', needsGit, async (t) => {
  const repo = makeRepo(t);
  const first = headOf(repo);
  write(repo, 'big.txt', 'line of text\n'.repeat(100_000));
  const second = commit(repo, 'big');
  const result = await setup().service.fileDiff(repo, { from: first, to: second, path: 'big.txt' });
  assert.equal(result.truncated, true);
  assert.match(result.diff, /\+line of text/);
});

test('only a few git processes run at once', async (t) => {
  const dir = tmp();
  t.after(() => rm(dir));
  // Each its own: for the same folder they share one git.
  const folders = Array.from({ length: 40 }, (_, i) => path.join(dir, String(i)));
  for (const one of folders) fs.mkdirSync(one);
  let running = 0;
  let most = 0;
  const { service } = setup({
    runBounded: async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise(setImmediate);
      running -= 1;
      throw Object.assign(new Error('fatal: not a git repository'), { code: 128 });
    },
  });
  await Promise.all(folders.map(one => service.log(one)));
  assert.equal(most, LIMITS.processes);
  assert.equal(running, 0);
});

});
