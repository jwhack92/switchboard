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

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { gitIn, initRepo, configure, commitAll, repoWith } = require('../test-support/git-repo');

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-partial-')));
test.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let count = 0;
/** A clone without old texts, set back one commit: what a.txt was is not there. Made once, and copied. */
function makeClone() {
  const first = path.join(base, 'clone');
  if (!count) {
    const text = Array.from({ length: 50 }, (_, i) => `line ${i}\n`).join('');
    const source = repoWith({ 'a.txt': text + 'x\n' }, path.join(base, 'source'));
    configure(source, { 'uploadpack.allowFilter': 'true', 'uploadpack.allowAnySHA1InWant': 'true' });
    fs.writeFileSync(path.join(source, 'a.txt'), text + 'y\n');
    commitAll(source, 'second');
    gitIn(base, 'clone', '-q', '-c', 'core.autocrlf=false', '--filter=blob:none', 'file://' + source.replace(/\\/g, '/').replace(/^(?=[^/])/, '/'), 'clone');
    gitIn(first, 'reset', '-q', '--soft', 'HEAD~1');
  }
  const clone = path.join(base, `clone${count += 1}`);
  fs.cpSync(first, clone, { recursive: true });
  return { clone, missing: () => gitIn(clone, 'rev-list', '--objects', '--all', '--missing=print').split('\n').filter(line => line.startsWith('?')) };
}

test('a renamed file whose old text is missing: status and snapshot still answer, as deleted and added', needsGit, async () => {
  const { clone, missing } = makeClone();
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

test('a diff that needs a missing text says so, and the lines count as not counted', needsGit, async () => {
  const { clone, missing } = makeClone();
  const before = missing();
  await assert.rejects(git.fileDiff(clone, 'a.txt'), /not on this computer.*partial clone/);
  assert.deepEqual((await git.snapshot(clone)).stats, { insertions: 0, deletions: 0, uncounted: true });
  assert.deepEqual(missing(), before, 'nothing was fetched');
});

test('a repository without a commit: its files have a diff, and nothing is called uncounted', needsGit, async () => {
  const empty = initRepo(path.join(base, 'empty'));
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
