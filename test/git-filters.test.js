// Which clean filters run when the app only looks at files (git-filters.js):
// those the user has set up for all repositories, with the user's own values,
// and none that only a repository's config names. Real repositories, and a home
// folder of its own for the user's config (test-support/filter-repo.js). What only
// a repository's config names is in git-filters-own.test.js, Git LFS in
// git-filters-lfs.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

require('../test-support/git-here');
const { base, userConfig, service, users, makeRepo, look, changed, slashes, marker, ran, STRIP, cleanUp } = require('../test-support/filter-repo');
const git = require('../git');
const { readFilters, planFilters, filtersFrom } = require('../git-filters');
const { TIMES } = require('../test-support/patient-git');
const { gitIn, configure, heldTimers, stopsGrowing } = require('../test-support/git-repo');

test.after(cleanUp);
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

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
  configure(repo, { 'filter.z.clean': 'other', 'filter.same.clean': 'cat', 'filter.own.process': 'x\ty' });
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

test('on a slow disk the question for the filters has the time of whoever asks', async () => {
  const limits = [];
  await readFilters(async (args, root, { timeout }) => { limits.push(timeout); return { stdout: '' }; }, 'repo');
  assert.deepEqual(limits, [undefined]);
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
  assert.throws(() => plan([{ user: false, key: 'filter.\ufffdA.clean', value: 'x' }]), /cannot be switched off/);
  assert.deepEqual(plan([{ user: true, key: 'filter.\ufffdA.clean', value: 'x' }]), [[], []]);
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

test('a filter that hangs ends at the time limit, and costs the History only the open changes', needsGit, async (t) => {
  users([['filter.z.clean', 'cat']]);
  const repo = makeRepo();
  // For a minute, not for ever: a test run that is cut off ends none of its programs.
  fs.writeFileSync(path.join(base, 'beat.pl'), 'for (1..600) { open F, ">>", $ARGV[0]; print F "x"; close F; select undef, undef, undef, 0.1 }');
  users([['filter.z.clean', `perl '${marker('beat.pl')}' '${marker('beat')}'; cat`]]);
  fs.writeFileSync(path.join(repo, 'a.nb'), 'code\nout 2\n');
  const size = () => (ran('beat') ? fs.statSync(marker('beat')).size : 0);
  // What git-graph-service.js gives the status, and how long the end of all may take on Windows.
  const timeIsUp = heldTimers(t, 6_000 * TIMES, { never: 5_000 });
  const asked = service.log(repo);
  for (const end = Date.now() + 30_000; !size() && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(size(), 'the filter has started');
  assert.equal(timeIsUp(), 1);
  const log = await asked;
  assert.deepEqual([log.commits.length, log.statusUnknown, log.uncommitted], [1, true, null]);
  assert.equal(await stopsGrowing(size), true, 'the filter runs on');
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
