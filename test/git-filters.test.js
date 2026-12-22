// Which clean filters run when the app only looks at files (git-filters.js):
// those the user has set up for all repositories, with the user's own values,
// and none that only a repository's config names. Real repositories, and a home
// folder of its own for the user's config.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-filters-')));
test.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10 }));
// Before the first git: git.js looks at these once.
process.env.HOME = path.join(base, 'home');
process.env.XDG_CONFIG_HOME = path.join(base, 'home', 'xdg');
fs.mkdirSync(process.env.HOME);
const userConfig = path.join(process.env.HOME, '.gitconfig');

const git = require('../git');
const { readFilters, planFilters, filtersFrom } = require('../git-filters');
const { createGitGraphService } = require('../git-graph-service');

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };
const needsLfs = { skip: needsGit.skip || (spawnSync('git', ['lfs', 'version']).status !== 0 && 'git-lfs not installed') };

function gitIn(repo, ...args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`);
  return r.stdout.trim();
}

const slashes = (file) => file.split(path.sep).join('/');
const marker = (name) => slashes(path.join(base, name));
const ran = (name) => fs.existsSync(marker(name));
/** A filter that leaves a file behind when it runs. */
const leaves = (name, then = 'cat') => `echo ran > '${marker(name)}'; ${then}`;
// As nbstripout: lines of output are not committed.
const STRIP = 'sed /^out/d';

/** The user's own config for one test: [[key, value], ...]. */
function users(entries) {
  fs.writeFileSync(userConfig, '[user]\n\tname = Test\n\temail = test@example.com\n[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n');
  for (const [key, value] of entries) gitIn(base, 'config', '--file', userConfig, key, value);
}

let count = 0;
/** A repository whose *.nb files have the filter "z", with these files in one commit. */
function makeRepo(files = { 'a.nb': 'code\nout 1\n', 'b.nb': 'more\nout 1\n' }, folder = path.join(base, `repo${count += 1}`)) {
  fs.mkdirSync(folder, { recursive: true });
  gitIn(folder, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(folder, '.gitattributes'), '*.nb filter=z\n');
  // Older than the index: git reads a file of the same second again.
  const past = new Date(Date.now() - 100_000);
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(folder, name), text);
    fs.utimesSync(path.join(folder, name), past, past);
  }
  gitIn(folder, 'add', '-A');
  gitIn(folder, 'commit', '-q', '-m', 'init');
  return folder;
}

const service = createGitGraphService();
/** What both pages say: the Git tab's list and the History's. */
async function look(repo) {
  const [snapshot, status, log] = await Promise.all([git.snapshot(repo), git.status(repo), service.log(repo)]);
  const { files } = await service.compare(repo, log.head, null);
  const paths = snapshot.changes.map(change => change.path).sort();
  assert.equal(status.dirty, paths.length > 0);
  assert.equal(log.uncommitted ? log.uncommitted.count : 0, paths.length);
  assert.deepEqual(files.map(file => file.path).sort(), paths);
  return { paths, stats: snapshot.stats, off: snapshot.filtersOff };
}
const changed = (diff) => diff.split('\n').filter(line => /^[+-](?!\+\+ |-- )/.test(line));

test('a filter the user has set up runs: no file is changed only for it, and a diff has what would be committed', needsGit, async () => {
  users([['filter.z.clean', STRIP], ['filter.z.required', 'true']]);
  const repo = makeRepo();
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  fs.writeFileSync(path.join(repo, 'b.nb'), 'MORE\nout 2\n');
  assert.deepEqual(await look(repo), { paths: ['b.nb'], stats: { insertions: 1, deletions: 1 }, off: [] });
  for (const { diff } of [await git.fileDiff(repo, 'b.nb'), await service.fileDiff(repo, { from: gitIn(repo, 'rev-parse', 'HEAD'), to: null, path: 'b.nb' })]) {
    assert.deepEqual(changed(diff), ['-more', '+MORE']);
  }
});

test('Git LFS: a file with a new time is not a changed file', needsLfs, async () => {
  users([['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'], ['filter.lfs.required', 'true']]);
  const repo = makeRepo({});
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  fs.writeFileSync(path.join(repo, 'a.bin'), 'a large file\n');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'lfs');
  assert.match(gitIn(repo, 'show', 'HEAD:a.bin'), /git-lfs/, 'the filter is on');
  const past = new Date(Date.now() - 100_000);
  fs.utimesSync(path.join(repo, 'a.bin'), past, past);
  assert.deepEqual((await look(repo)).paths, []);
  fs.writeFileSync(path.join(repo, 'a.bin'), 'A large file\n');
  assert.deepEqual((await look(repo)).paths, ['a.bin']);

  // Its extensions are programs too, and here the repository names one.
  gitIn(repo, 'config', 'lfs.extension.x.clean', `sh ${marker('extension.sh')}`);
  gitIn(repo, 'config', 'lfs.extension.x.smudge', 'cat');
  gitIn(repo, 'config', 'lfs.extension.x.priority', '0');
  fs.writeFileSync(marker('extension.sh'), leaves('extension'));
  assert.deepEqual((await look(repo)).off, ['lfs']);
  assert.equal(ran('extension'), false);
  gitIn(repo, 'diff', '--stat');
  assert.equal(ran('extension'), true, 'the check itself sees it run');
});

/** Every file and folder below this one, with a file's text. */
function everything(folder) {
  const names = fs.readdirSync(folder, { recursive: true }).map(String).sort();
  return new Map(names.map((name) => {
    const file = path.join(folder, name);
    return [slashes(name), fs.statSync(file).isFile() ? fs.readFileSync(file).toString('hex') : 'folder'];
  }));
}

test('Git LFS leaves nothing behind when the app only looks: no hook, no copy of a changed file', needsLfs, async (t) => {
  users([['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'], ['filter.lfs.required', 'true']]);
  // The look has a folder of its own for its temporary files here.
  const temp = path.join(base, 'temp');
  fs.mkdirSync(temp);
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) {
    const before = process.env[name];
    process.env[name] = temp;
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  const makeLfs = (folder) => {
    const repo = makeRepo({}, folder);
    fs.writeFileSync(path.join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    fs.writeFileSync(path.join(repo, 'a.bin'), 'a large file\n');
    fs.writeFileSync(path.join(repo, 'b.bin'), 'another one\n');
    return repo;
  };
  const repo = makeLfs();
  const inner = makeLfs(path.join(repo, 'lib'));
  for (const folder of [inner, repo]) { gitIn(folder, 'add', '-A'); gitIn(folder, 'commit', '-q', '-m', 'lfs'); }
  const past = new Date(Date.now() - 100_000);
  for (const folder of [repo, inner]) {
    fs.writeFileSync(path.join(folder, 'a.bin'), 'a changed file, and longer\n');
    fs.utimesSync(path.join(folder, 'b.bin'), past, past);
    // What the commit above has left there.
    fs.rmSync(path.join(folder, '.git', 'hooks'), { recursive: true, force: true });
  }
  const lookAtAll = async () => {
    assert.deepEqual((await git.snapshot(repo)).changes.map(change => change.path), ['a.bin', 'lib']);
    await git.status(repo);
    const head = gitIn(repo, 'rev-parse', 'HEAD');
    assert.equal((await service.log(repo)).uncommitted.count, 1);
    await service.compare(repo, head, null);
    for (const { diff } of [await git.fileDiff(repo, 'a.bin'), await service.fileDiff(repo, { from: head, to: null, path: 'a.bin' })]) {
      assert.deepEqual(changed(diff).map(line => line.split(' ')[0]), ['-oid', '-size', '+oid', '+size']);
    }
    await git.fileDiff(repo, 'lib');
  };
  for (const hooks of [null, '.husky']) {
    if (hooks) for (const folder of [repo, inner]) gitIn(folder, 'config', 'core.hooksPath', hooks);
    const before = everything(repo);
    await lookAtAll();
    const after = everything(repo);
    assert.deepEqual([...after.keys()].filter(name => !before.has(name)), []);
    assert.deepEqual(after, before);
  }
  assert.deepEqual(fs.readdirSync(temp), []);

  gitIn(repo, 'diff', '--stat');
  const plain = [...everything(repo).keys()];
  assert.ok(plain.includes('.husky/pre-push') && plain.filter(name => name.startsWith('.git/lfs/objects/')).length > 6, 'the check itself sees what a plain git leaves');
});

test('the user\'s values count, also when the repository names the same filter with others', needsGit, async () => {
  users([['filter.z.clean', STRIP]]);
  const repo = makeRepo();
  gitIn(repo, 'config', 'filter.z.clean', leaves('own-clean'));
  gitIn(repo, 'config', 'filter.z.required', 'true');
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  assert.deepEqual((await look(repo)), { paths: [], stats: { insertions: 0, deletions: 0 }, off: [] });
  // git has no way to put "clean" back in charge once a "process" is set.
  gitIn(repo, 'config', 'filter.z.process', leaves('own-process'));
  assert.deepEqual([(await look(repo)).paths, (await look(repo)).off], [['a.nb'], ['z']]);
  assert.deepEqual([ran('own-clean'), ran('own-process')], [false, false]);
});

test('a filter only the repository\'s own config names does not run, and is named where a changed file uses it', needsGit, async () => {
  users([]);
  const include = (repo, file) => { fs.writeFileSync(path.join(repo, '.git', 'more'), fs.readFileSync(file)); fs.writeFileSync(file, '[include]\n\tpath = more\n'); };
  const kinds = {
    local: (repo) => gitIn(repo, 'config', 'filter.z.clean', leaves('local', STRIP)),
    included: (repo) => { gitIn(repo, 'config', 'filter.z.clean', leaves('included', STRIP)); include(repo, path.join(repo, '.git', 'config')); },
    worktree: (repo) => { gitIn(repo, 'config', 'extensions.worktreeConfig', 'true'); gitIn(repo, 'config', '--worktree', 'filter.z.clean', leaves('worktree', STRIP)); },
  };
  for (const [kind, setUp] of Object.entries(kinds)) {
    const repo = makeRepo();
    fs.writeFileSync(path.join(repo, 'plain.txt'), 'x\n');
    gitIn(repo, 'add', 'plain.txt');
    setUp(repo);
    assert.deepEqual((await look(repo)).off, [], 'no changed file uses it');
    fs.writeFileSync(path.join(repo, 'new.nb'), 'x\n');
    assert.deepEqual((await look(repo)).off, [], 'a new file is one with or without it');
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
  }
});

test('in a submodule the same: the user\'s filter runs, its own does not', needsGit, async () => {
  users([['filter.z.clean', STRIP]]);
  const repo = makeRepo();
  const inner = makeRepo(undefined, path.join(repo, 'lib'));
  const deep = makeRepo(undefined, path.join(inner, 'deep'));
  for (const folder of [inner, repo]) { gitIn(folder, 'add', '-A'); gitIn(folder, 'commit', '-q', '-m', 'sub'); }
  const past = new Date(Date.now() - 100_000);
  for (const folder of [repo, inner, deep]) fs.writeFileSync(path.join(folder, 'a.nb'), 'code\nout 2\n');
  gitIn(deep, 'config', 'filter.z.clean', leaves('deep'));
  const { changes: none, filtersOff: nothing } = await git.snapshot(repo);
  assert.deepEqual([none, nothing], [[], []]);

  users([]);
  gitIn(repo, 'checkout', '-q', '--', 'a.nb');
  fs.utimesSync(path.join(repo, 'a.nb'), past, past);
  const { changes, filtersOff } = await git.snapshot(repo);
  assert.deepEqual([changes.map(change => change.path), filtersOff], [['lib'], ['z']]);
  assert.equal(ran('deep'), false);
});

test('what the user\'s config has for some folders only is the user\'s as well', needsGit, async () => {
  users([]);
  const repo = makeRepo();
  users([[`includeIf.gitdir:${slashes(repo)}/.path`, 'work.inc']]);
  fs.writeFileSync(path.join(path.dirname(userConfig), 'work.inc'), `[filter "z"]\n\tclean = ${STRIP}\n`);
  gitIn(repo, 'add', '--renormalize', '.');
  gitIn(repo, 'commit', '-q', '-m', 'filtered');
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  assert.deepEqual((await look(repo)).paths, []);
});

test('a git that cannot say whose a value is: asked with and without the repository', needsGit, async () => {
  users([['filter.z.clean', STRIP], ['filter.same.clean', 'cat']]);
  const repo = makeRepo();
  gitIn(repo, 'config', 'filter.z.clean', 'other');
  gitIn(repo, 'config', 'filter.same.clean', 'cat');
  gitIn(repo, 'config', 'filter.own.process', 'x\ty');
  const asked = [];
  const reader = (old) => (args, root, options) => {
    asked.push(args);
    if (old && args.includes('--show-scope')) return Promise.reject(Object.assign(new Error('error: unknown option `show-scope\''), { code: 129 }));
    return git.runBounded(args, root, options);
  };
  const [now, before] = [await readFilters(reader(false), repo), await readFilters(reader(true), repo)];
  assert.deepEqual([...before].sort(), [...now].sort());
  assert.deepEqual([now.get('z').user.clean, now.get('z').own, now.get('same').own, now.get('own').user], [STRIP, ['clean'], ['clean'], null]);
  assert.equal(asked.length, 4);
  await assert.rejects(readFilters(() => Promise.reject(Object.assign(new Error('bad config'), { code: 128 })), repo), /bad config/);
});

test('one command for several repositories', () => {
  const user = (clean) => ({ user: true, key: 'filter.z.clean', value: clean });
  const own = { user: false, key: 'filter.z.clean', value: 'own' };
  const plan = (...lists) => { const { args, off } = planFilters(lists.map(filtersFrom)); return [args.filter(arg => arg !== '-c'), [...off]]; };
  const pinned = (clean) => [`filter.z.clean=${clean}`, 'filter.z.required=false'];
  const emptied = ['filter.z.clean=', 'filter.z.process=', 'filter.z.required=false'];
  assert.deepEqual(plan([user('a')], []), [[], []], 'nothing to say');
  assert.deepEqual(plan([user('a'), own], [user('a')]), [pinned('a'), []]);
  assert.deepEqual(plan([user('a')], [own]), [emptied, ['z']], 'the user has it for one of the two only');
  assert.deepEqual(plan([user('a'), own], [user('b')]), [emptied, ['z']]);
  assert.deepEqual(plan([user('a'), user('b'), own]), [pinned('b'), []], 'the last value counts');
  assert.deepEqual(plan([user(''), own]), [emptied, ['z']]);
  const long = (whose) => ({ user: whose, key: 'filter.z.process', value: 'p' });
  assert.deepEqual(plan([user('a'), long(true), own, long(false)]), [['filter.z.clean=a', 'filter.z.required=false', 'filter.z.process=p'], []]);
  assert.deepEqual(plan([user('a'), long(false)]), [emptied, ['z']], 'an empty "process" would keep "clean" from running');
  assert.deepEqual(plan([{ user: true, key: 'filter.a=b.clean', value: 'x' }]), [[], []]);
  assert.throws(() => plan([{ user: false, key: 'filter.a=b.clean', value: 'x' }]), /cannot be switched off/);
});

test('a filter that fails is a message, not a clean tree', needsGit, async () => {
  users([['filter.z.clean', 'cat']]);
  const repo = makeRepo();
  users([['filter.z.clean', 'echo broken >&2; false'], ['filter.z.required', 'true']]);
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  await assert.rejects(git.snapshot(repo), /broken[^]*filter 'z' failed/);
  await assert.rejects(git.status(repo), /filter 'z' failed/);
  await assert.rejects(git.fileDiff(repo, 'a.nb'), /filter 'z' failed/);
  assert.equal((await service.log(repo)).statusUnknown, true);
});

test('a filter that hangs ends at the time limit, and costs the History only the open changes', needsGit, async () => {
  users([['filter.z.clean', 'cat']]);
  const repo = makeRepo();
  fs.writeFileSync(path.join(base, 'beat.pl'), 'while (1) { open F, ">>", $ARGV[0]; print F "x"; close F; select undef, undef, undef, 0.1 }');
  users([['filter.z.clean', `perl '${marker('beat.pl')}' '${marker('beat')}'; cat`]]);
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  const log = await service.log(repo);
  assert.deepEqual([log.commits.length, log.statusUnknown, log.uncommitted], [1, true, null]);
  const size = () => fs.statSync(marker('beat')).size;
  const after = size();
  await new Promise(resolve => setTimeout(resolve, 1_000));
  assert.equal(size(), after, 'the filter runs on');
});

test('a filter gets the user\'s own language settings', needsGit, async (t) => {
  users([['filter.z.clean', 'sed "s/^out.*/$LC_ALL/"']]);
  const before = process.env.LC_ALL;
  process.env.LC_ALL = 'en_US.UTF-8';
  t.after(() => { if (before === undefined) delete process.env.LC_ALL; else process.env.LC_ALL = before; });
  const repo = makeRepo();
  assert.match(gitIn(repo, 'show', 'HEAD:a.nb'), /en_US/);
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  assert.deepEqual((await look(repo)).paths, []);
});

test('looking never writes the index and never takes its lock, with a filter running too', needsGit, async (t) => {
  users([['filter.z.clean', leaves('looked', STRIP)]]);
  const repo = makeRepo();
  const inner = makeRepo(undefined, path.join(repo, 'lib'));
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'sub');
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
  const quiet = async () => { for (let n = -1; n !== seen.length;) { n = seen.length; await new Promise(resolve => setTimeout(resolve, 300)); } };
  const watchers = [repo, inner].map(folder => fs.watch(path.join(folder, '.git'), (_type, name) => seen.push(String(name))));
  t.after(() => watchers.forEach(watcher => watcher.close()));
  await quiet(); // what the lines above did can still be reported
  seen.length = 0;
  const indexes = () => [repo, inner].map(folder => fs.readFileSync(path.join(folder, '.git', 'index')).toString('hex'));
  const before = indexes();
  fs.rmSync(marker('looked'), { force: true });

  await git.status(repo);
  const { changes } = await git.snapshot(repo);
  assert.deepEqual(changes.map(change => change.path), ['b.nb', 'lib', 'new.nb']);
  for (const name of ['b.nb', 'lib', 'new.nb']) await git.fileDiff(repo, name);
  await service.log(repo);
  await service.compare(repo, head, null);
  for (const name of ['b.nb', 'new.nb']) await service.fileDiff(repo, { from: head, to: null, path: name });
  assert.equal(ran('looked'), true, 'the filter ran');
  await quiet();
  assert.deepEqual(indexes(), before);
  assert.deepEqual(seen.filter(name => name.startsWith('index')), []);

  again();
  gitIn(repo, 'status');
  await quiet();
  assert.ok(seen.includes('index.lock'), 'the check itself sees a lock');
  assert.notDeepEqual(indexes(), before);
});
