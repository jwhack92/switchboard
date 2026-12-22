// A filter that a repository's own config names, beside one of the user's or alone
// (git-filters.js), and that looking takes no lock while a filter runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { service, users, makeRepo, look, changed, marker, ran, leaves, STRIP, cleanUp } = require('../test-support/filter-repo');
const git = require('../git');
const { gitIn, configure, commitAll } = require('../test-support/git-repo');

test.after(cleanUp);
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

test('the user\'s values count, also when the repository names the same filter with others', needsGit, async () => {
  users([['filter.z.clean', STRIP]]);
  const repo = makeRepo();
  configure(repo, { 'filter.z.clean': leaves('own-clean'), 'filter.z.required': 'true' });
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  assert.deepEqual((await look(repo)), { paths: [], stats: { insertions: 0, deletions: 0 }, off: [] });
  // git has no way to put "clean" back in charge once a "process" is set.
  configure(repo, { 'filter.z.process': leaves('own-process') });
  const { paths, off } = await look(repo);
  assert.deepEqual([paths, off], [['a.nb'], ['z']]);
  assert.deepEqual([ran('own-clean'), ran('own-process')], [false, false]);
});

test('a filter only the repository\'s own config names does not run, and is named where a changed file uses it', needsGit, async () => {
  users([]);
  const include = (repo, file) => { fs.writeFileSync(path.join(repo, '.git', 'more'), fs.readFileSync(file)); fs.writeFileSync(file, '[include]\n\tpath = more\n'); };
  const kinds = {
    local: (repo) => configure(repo, { 'filter.z.clean': leaves('local', STRIP) }),
    included: (repo) => { configure(repo, { 'filter.z.clean': leaves('included', STRIP) }); include(repo, path.join(repo, '.git', 'config')); },
    worktree: (repo) => { configure(repo, { 'extensions.worktreeConfig': 'true' }); gitIn(repo, 'config', '--worktree', 'filter.z.clean', leaves('worktree', STRIP)); },
  };
  await Promise.all(Object.entries(kinds).map(async ([kind, setUp]) => {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, 'plain.txt'), 'x\n');
    gitIn(repo, 'add', 'plain.txt');
    setUp(repo);
    // All the views agree in the first kind; in the others the list alone says it here.
    const whatIsOff = async () => (kind === 'local' ? (await look(repo)).off : (await git.snapshot(repo)).filtersOff);
    assert.deepEqual(await whatIsOff(), [], 'no changed file uses it');
    fs.writeFileSync(path.join(repo, 'new.nb'), 'x\n');
    assert.deepEqual(await whatIsOff(), [], 'a new file is one with or without it');
    fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
    const { paths, off } = await look(repo);
    assert.deepEqual([paths, off], [['a.nb', 'new.nb', 'plain.txt'], ['z']], kind);
    assert.deepEqual(changed((await git.fileDiff(repo, 'a.nb')).diff), ['-out 1', '+out 2']);
    // The same from a folder below the top, and where the folder is written in another way.
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    for (const dir of [path.join(repo, 'sub'), ...(process.platform === 'win32' ? [repo.toUpperCase()] : [])]) assert.deepEqual((await git.snapshot(dir)).filtersOff, ['z'], dir);
    assert.equal(ran(kind), false, kind);
    gitIn(repo, 'status');
    assert.equal(ran(kind), true, `${kind}, plain git`);
  }));
});

test('in a submodule the same: the user\'s filter runs, its own does not', needsGit, async () => {
  users([['filter.z.clean', STRIP]]);
  const repo = makeRepo();
  const inner = makeRepo(undefined, path.join(repo, 'lib'));
  const deep = makeRepo(undefined, path.join(inner, 'deep'));
  for (const folder of [inner, repo]) commitAll(folder, 'sub');
  const past = new Date(Date.now() - 100_000);
  for (const folder of [repo, inner, deep]) fs.writeFileSync(path.join(folder, 'a.nb'), 'code\nout 2\n');
  configure(deep, { 'filter.z.clean': leaves('deep') });
  const { changes: none, filtersOff: nothing } = await git.snapshot(repo);
  assert.deepEqual([none, nothing], [[], []]);

  users([]);
  gitIn(repo, 'checkout', '-q', '--', 'a.nb');
  fs.utimesSync(path.join(repo, 'a.nb'), past, past);
  const { changes, filtersOff } = await git.snapshot(repo);
  assert.deepEqual([changes.map(change => change.path), filtersOff], [['lib'], ['z']]);
  assert.equal(ran('deep'), false);
});

test('looking never writes the index and never takes its lock, with a filter running too', needsGit, async (t) => {
  users([['filter.z.clean', leaves('looked', STRIP)]]);
  const repo = makeRepo();
  const inner = makeRepo(undefined, path.join(repo, 'lib'));
  commitAll(repo, 'sub');
  const head = gitIn(repo, 'rev-parse', 'HEAD');
  // One file has only a new time, which a plain git would write down, and one is changed.
  const again = () => {
    const past = new Date(Date.now() - 50_000 - Math.random() * 40_000);
    for (const folder of [repo, inner]) fs.utimesSync(path.join(folder, 'a.nb'), past, past);
  };
  again();
  for (const folder of [repo, inner]) fs.writeFileSync(path.join(folder, 'b.nb'), 'MORE\nout 2\n');
  fs.writeFileSync(path.join(repo, 'new.nb'), 'x\n');

  // The name of everything that comes or goes in the two .git folders.
  const seen = [];
  // Events come in order: once a file made now is reported, all that was done before is.
  let marks = 0;
  const reported = async () => {
    const names = [repo, inner].map((folder, i) => { const name = `mark-${i}-${marks += 1}`; fs.writeFileSync(path.join(folder, '.git', name), ''); return name; });
    for (const end = Date.now() + 30_000; !names.every(name => seen.includes(name));) {
      assert.ok(Date.now() < end, 'the watch reports what happens in the folder');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  };
  const watchers = [repo, inner].map(folder => fs.watch(path.join(folder, '.git'), (_type, name) => seen.push(String(name))));
  t.after(() => watchers.forEach(watcher => watcher.close()));
  await reported(); // what the lines above did can still come
  seen.length = 0;
  const indexes = () => [repo, inner].map(folder => fs.readFileSync(path.join(folder, '.git', 'index')).toString('hex'));
  const before = indexes();
  fs.rmSync(marker('looked'), { force: true });

  const [{ changes }] = await Promise.all([
    git.snapshot(repo), git.status(repo), service.log(repo), service.compare(repo, head, null),
    ...['b.nb', 'lib', 'new.nb'].map(name => git.fileDiff(repo, name)),
    ...['b.nb', 'new.nb'].map(name => service.fileDiff(repo, { from: head, to: null, path: name })),
  ]);
  assert.deepEqual(changes.map(change => change.path), ['b.nb', 'lib', 'new.nb']);
  assert.equal(ran('looked'), true, 'the filter ran');
  await reported();
  assert.deepEqual(indexes(), before);
  assert.deepEqual(seen.filter(name => name.startsWith('index')), []);

  again();
  gitIn(repo, 'status');
  await reported();
  assert.ok(seen.includes('index.lock'), 'the check itself sees a lock');
  assert.notDeepEqual(indexes(), before);
});
