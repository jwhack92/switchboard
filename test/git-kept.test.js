'use strict';
// What the Git tab keeps of a repository (git-place.js, git-filters.js, git.js) against
// what other programs do to it meanwhile: nothing that only the repository names may run,
// and nothing older than what is there may be believed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/git-here');
require('../test-support/patient-git');
const starter = require('../git-off-main');
let started = [];
let onStart = null; // is told of each git before it starts
const { runGit } = starter;
starter.runGit = (file, args, ...rest) => { started.push(args); onStart?.(args); return runGit(file, args, ...rest); };

const git = require('../git');
const places = require('../git-place');
const { filtersFrom } = require('../git-filters');
const stage = require('../git-stage');
const { commit } = require('../git-commit');
const { discard } = require('../git-discard');
const { gitIn, configure, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const slash = (file) => file.split(path.sep).join('/');
const write = (repo, name, text) => fs.writeFileSync(path.join(repo, name), text);
const old = (file) => { const then = new Date(Date.now() - 60_500); fs.utimesSync(file, then, then); };
const aMoment = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); // twice what the clock of the files can be behind

function folder(t) {
  const made = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-kept-')));
  t.after(() => fs.rmSync(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  t.after(() => { onStart = null; });
  return made;
}
/** With a file that the filter "z" is for, which nobody has set up yet, and nothing in it is of this moment. */
function makeRepo(t) {
  const repo = repoWith({ 'a.txt': 'a\n', 'b.md': 'b\n', '.gitattributes': '*.txt filter=z\n' }, folder(t));
  old(path.join(repo, '.git', 'config'));
  aMoment();
  return repo;
}
const mark = (repo) => path.join(repo, '.git', 'ran');
const program = (repo) => `touch '${slash(mark(repo))}'; cat`;
const hasRun = (repo) => fs.existsSync(mark(repo));
const seenIn = async (repo, name) => (await git.snapshot(repo)).changes.filter((change) => change.path === name);
const canLink = () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-link-'));
  try { fs.symlinkSync('x', path.join(at, 'link')); return true; } catch { return false; } finally { fs.rmSync(at, { recursive: true, force: true }); }
};

test('a config that is a link, as git-new-workdir makes it: what is written where it leads counts', { skip: needsGit.skip || (!canLink() && 'no links here') }, async (t) => {
  const repo = makeRepo(t);
  const config = path.join(repo, '.git', 'config');
  fs.renameSync(config, `${config}.real`);
  fs.symlinkSync('config.real', config);
  aMoment();
  write(repo, 'a.txt', 'A\n');
  await git.snapshot(repo);
  fs.appendFileSync(`${config}.real`, `[filter "z"]\n\tclean = "${program(repo)}"\n`);
  assert.deepEqual((await git.snapshot(repo)).filtersOff, ['z']);
  assert.equal(hasRun(repo), false);
});

test('a submodule that a session adds while files are staged here: its filter does not run', needsGit, async (t) => {
  const repo = makeRepo(t);
  const sub = repoWith({ 'x.txt': 'x\n', '.gitattributes': '*.txt filter=z\n' }, path.join(repo, 'sub'));
  configure(sub, { 'filter.z.clean': program(repo) });
  write(sub, 'x.txt', 'X\n');
  write(repo, 'b.md', 'B\n');
  const seen = await seenIn(repo, 'b.md');
  onStart = (args) => {
    if (!args.includes('update-index')) return;
    onStart = null;
    gitIn(repo, '-c', 'advice.addEmbeddedRepo=false', 'add', 'sub');
  };
  const { state } = await stage.setStaged(repo, seen, true);
  assert.equal(onStart, null);
  assert.deepEqual(state.changes.map(({ path: name, code }) => [name, code]), [['b.md', 'M '], ['sub', 'AM']]);
  assert.equal(hasRun(repo), false);
});

test('a filter that comes into the config while staging or a commit waits for another git: nothing is done', needsGit, async (t) => {
  for (const act of ['stage', 'commit']) {
    const repo = makeRepo(t);
    write(repo, 'a.txt', 'A\n');
    if (act === 'commit') { gitIn(repo, 'add', 'a.txt'); write(repo, 'a.txt', 'B\n'); }
    const seen = await seenIn(repo, 'a.txt');
    const [head, index] = [gitIn(repo, 'rev-parse', 'HEAD'), gitIn(repo, 'ls-files', '--stage')];
    const lock = path.join(repo, '.git', 'index.lock');
    fs.writeFileSync(lock, 'theirs');
    const { lstat } = fs.promises;
    // The first look at the lock finds it. Then its git ends, and has written the config.
    const looked = t.mock.method(fs.promises, 'lstat', async (file, ...more) => {
      const answer = await lstat(file, ...more);
      if (file === lock) { looked.mock.restore(); configure(repo, { 'filter.z.clean': program(repo) }); fs.rmSync(lock); }
      return answer;
    });
    const options = { waitMs: 60_000, lookMs: 10 };
    await assert.rejects(act === 'stage' ? stage.setStaged(repo, seen, true, options) : commit(repo, { message: 'm', seen }, options), /names other filters/);
    assert.deepEqual([hasRun(repo), gitIn(repo, 'rev-parse', 'HEAD'), gitIn(repo, 'ls-files', '--stage')], [false, head, index]);
  }
});

test('a filter that comes into the config while the recycle bin takes the copy does not write the file, also from a file it includes', needsGit, async (t) => {
  for (const included of [false, true]) {
    const repo = makeRepo(t);
    const more = path.join(repo, '.git', 'more');
    if (included) { fs.writeFileSync(more, ''); configure(repo, { 'include.path': 'more' }); }
    write(repo, 'a.txt', 'A\n');
    const seen = await seenIn(repo, 'a.txt');
    const trash = async () => { configure(repo, { 'filter.z.smudge': program(repo) }, included ? more : undefined, included ? '' : undefined); };
    const { left } = await discard(repo, seen, { trash });
    assert.match(left[0]?.why || '', /names other filters/);
    assert.deepEqual([hasRun(repo), fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')], [false, 'A\n']);
    // Known from the start it is said as ever, and an include that says nothing new is in nobody's way.
    write(repo, 'b.md', 'B\n');
    assert.deepEqual((await discard(repo, await seenIn(repo, 'b.md'), { trash: async () => {} })).left, []);
  }
});

test('a clock that is set back does not keep an answer for longer', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'A\n');
  await git.snapshot(repo);
  const asks = async () => { started = []; await git.fileDiff(repo, 'a.txt'); await git.snapshot(repo); return started.filter((args) => args.includes('config')).length; };
  assert.equal(await asks(), 0);
  const [clock, steady] = [Date.now(), performance.now()];
  t.mock.method(Date, 'now', () => clock - 3_600_000);
  t.mock.method(performance, 'now', () => steady + 11_000);
  assert.ok(await asks() > 0);
});

test('a time that cannot tell: just before the question, or in the same two seconds on a disk that knows no others', () => {
  const at = 1_797_965_200_000;
  const file = (mtimeMs, ctimeMs = 0) => ({ mtimeMs, ctimeMs, isDirectory: () => false });
  const since = (stat, platform = 'linux') => places.isWrittenSince(stat, at + 1_900, platform);
  assert.equal(since(file(at)), true, 'a whole second');
  assert.equal(since(file(at + 1)), false);
  assert.equal(since(file(at - 2_000)), false);
  assert.equal(since(file(at + 1_895)), true);
  assert.equal(since(file(at + 5_000_001)), true, 'the clock was set back');
  assert.equal(since(file(1, at + 1_950)), true, 'moved there, with its old time');
  assert.equal(since(file(1, at + 1_950), 'win32'), false, 'the note of a virus scanner');
  assert.equal(since({ birthtimeMs: 1, mtimeMs: at + 5_000, ctimeMs: at + 5_000, isDirectory: () => true }), false, 'something in a folder is new');
});

test('a user who includes a config for one branch only: what is known does not hold for another branch', () => {
  const user = (key) => ({ user: true, key, value: 'x' });
  assert.equal(filtersFrom([user('includeif.onbranch:main.path')]).steady, false);
  const { steady, everywhere } = filtersFrom([user('includeif.gitdir:~/work/.path')]);
  assert.deepEqual([steady, everywhere], [true, false]);
});

test('HEAD that moves without a log, also from a packed branch and in a worktree, is another state', needsGit, async (t) => {
  const repo = makeRepo(t);
  configure(repo, { 'core.logAllRefUpdates': 'false' });
  const tree = path.join(folder(t), 'tree');
  gitIn(repo, 'worktree', 'add', '-q', '-b', 'team/other', tree);
  for (const one of [repo, tree]) {
    gitIn(repo, 'pack-refs', '--all');
    fs.rmSync(path.join(repo, '.git', 'logs'), { recursive: true, force: true });
    const place = await git.placeOf(one);
    let before = await places.headStamp(place);
    assert.equal(await places.headStamp(place), before);
    for (let i = 0; i < 2; i += 1) {
      const next = gitIn(one, 'commit-tree', '-p', 'HEAD', '-m', `theirs ${i}`, 'HEAD^{tree}');
      gitIn(one, 'update-ref', 'HEAD', next);
      const now = await places.headStamp(place);
      assert.notEqual(now, before);
      before = now;
    }
  }
});

test('with reftable HEAD is in the tables, and their list counts', async (t) => {
  const gitDir = folder(t);
  fs.mkdirSync(path.join(gitDir, 'reftable'));
  write(gitDir, 'HEAD', 'ref: refs/heads/.invalid\n'); // as git leaves it there for good
  write(gitDir, 'reftable/tables.list', 'one\n');
  const place = { gitDir, commonDir: gitDir };
  const before = await places.headStamp(place);
  assert.equal(await places.headStamp(place), before);
  write(gitDir, 'reftable/tables.list', 'one\ntwo\n');
  assert.notEqual(await places.headStamp(place), before);
});

test('while a commit runs, staging, discarding and another commit are refused before any git and any wait', needsGit, async (t) => {
  const repo = makeRepo(t);
  await git.placeOf(repo);
  let free;
  const before = stage.inTurn(() => new Promise((resolve) => { free = resolve; })); // something slow in another repository
  stage.committing.add(repo);
  t.after(() => { stage.committing.delete(repo); free(); });
  started = [];
  const refused = { message: /A commit is being made/ };
  await assert.rejects(stage.setStaged(repo, ['b.md'], true), refused);
  await assert.rejects(discard(repo, [], { trash: async () => {} }), refused);
  await assert.rejects(commit(repo, { message: 'm', seen: [] }), refused);
  assert.deepEqual(started, []);
  // The row goes on after them, in the order of the clicks.
  stage.committing.clear();
  const order = [];
  stage.committing.add('elsewhere');
  t.after(() => stage.committing.delete('elsewhere'));
  const rest = [stage.unlessCommitting(repo, async () => order.push('first')), stage.inTurn(async () => order.push('second'))];
  free();
  await Promise.all([before, ...rest]);
  assert.deepEqual(order, ['first', 'second']);
});
