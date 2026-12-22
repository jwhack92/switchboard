// A partial clone has not every file's text on the disk, and the Changes view
// does not fetch what is missing (git.js, GIT_ENV). It has to say so, and to
// go on with everything that needs no text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');

const git = require('../git');

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

function gitIn(repo, ...args) {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || `git ${args[0]} failed`);
  return r.stdout.trim();
}

/** A clone without old texts, set back one commit: what a.txt was is not there. */
function makeClone(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-partial-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const source = path.join(base, 'source');
  fs.mkdirSync(source);
  gitIn(source, 'init', '-q', '-b', 'main');
  for (const [key, value] of [['user.email', 'test@example.com'], ['user.name', 'Test'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false'], ['uploadpack.allowFilter', 'true'], ['uploadpack.allowAnySHA1InWant', 'true']]) {
    gitIn(source, 'config', key, value);
  }
  const text = Array.from({ length: 50 }, (_, i) => `line ${i}\n`).join('');
  for (const [subject, last] of [['first', 'x\n'], ['second', 'y\n']]) {
    fs.writeFileSync(path.join(source, 'a.txt'), text + last);
    gitIn(source, 'add', '-A');
    gitIn(source, 'commit', '-q', '-m', subject);
  }
  gitIn(base, 'clone', '-q', '-c', 'core.autocrlf=false', '--filter=blob:none', 'file://' + source.replace(/\\/g, '/').replace(/^(?=[^/])/, '/'), 'clone');
  const clone = path.join(base, 'clone');
  gitIn(clone, 'reset', '-q', '--soft', 'HEAD~1');
  return { clone, missing: () => gitIn(clone, 'rev-list', '--objects', '--all', '--missing=print').split('\n').filter(line => line.startsWith('?')) };
}

test('a renamed file whose old text is missing: status and snapshot still answer, as deleted and added', needsGit, async (t) => {
  const { clone, missing } = makeClone(t);
  gitIn(clone, 'mv', 'a.txt', 'b.txt');
  const before = missing();
  assert.equal(before.length, 1);
  const status = await git.status(clone);
  assert.deepEqual({ branch: status.branch, dirty: status.dirty }, { branch: 'main', dirty: true });
  const snapshot = await git.snapshot(clone);
  assert.deepEqual(snapshot.changes.map(change => [change.path, change.status]), [['a.txt', 'deleted'], ['b.txt', 'added']]);
  assert.match((await git.fileDiff(clone, 'b.txt')).diff, /^\+y$/m, 'a text that is there is shown');
  assert.deepEqual(missing(), before, 'nothing was fetched');
});

test('a diff that needs a missing text says so, and the lines count as not counted', needsGit, async (t) => {
  const { clone, missing } = makeClone(t);
  const before = missing();
  await assert.rejects(git.fileDiff(clone, 'a.txt'), /not on this computer.*partial clone/);
  assert.deepEqual((await git.snapshot(clone)).stats, { insertions: 0, deletions: 0, uncounted: true });
  assert.deepEqual(missing(), before, 'nothing was fetched');
});

test('a repository without a commit: its files have a diff, and nothing is called uncounted', needsGit, async (t) => {
  const { clone } = makeClone(t);
  const empty = path.join(clone, '..', 'empty');
  fs.mkdirSync(empty);
  gitIn(empty, 'init', '-q');
  fs.writeFileSync(path.join(empty, 'new.txt'), 'one\n');
  gitIn(empty, 'add', '-A');
  assert.match((await git.fileDiff(empty, 'new.txt')).diff, /^\+one$/m);
  assert.deepEqual((await git.snapshot(empty)).stats, { insertions: 0, deletions: 0 });
});

test('the Changes view says that lines were not counted', () => {
  const ctx = vm.createContext({ PICONS: { branch: () => '' }, escapeHtml: String, formatDate: String });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'project-git-view.js'), 'utf8'), ctx);
  const html = (stats) => ctx.gitOverviewHtml({ stats, commits: [], changes: [], branch: 'main', ahead: 0, behind: 0 });
  assert.match(html({ insertions: 0, deletions: 0, uncounted: true }), /Lines not counted/);
  assert.doesNotMatch(html({ insertions: 0, deletions: 0 }), /not counted|git-stat/);
});
