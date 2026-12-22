// Git LFS when the app only looks at files: its filter runs, as the user has set it
// up for all repositories, and leaves nothing behind (git-filters.js, git-lfs-store.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { base, service, users, makeRepo, look, changed, slashes, marker, ran, leaves, cleanUp } = require('../test-support/filter-repo');
const git = require('../git');
const { gitIn, configure, commitAll } = require('../test-support/git-repo');

test.after(cleanUp);
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };
// Each look starts git-lfs dozens of times: 15 s on a free Windows runner, minutes on a very busy one.
const needsLfs = { timeout: 10 * 60_000, skip: needsGit.skip || (spawnSync('git', ['lfs', 'version']).status !== 0 && 'git-lfs not installed') };

test('Git LFS: a file with a new time is not a changed file', needsLfs, async () => {
  users([['filter.lfs.clean', 'git-lfs clean -- %f'], ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.lfs.process', 'git-lfs filter-process'], ['filter.lfs.required', 'true']]);
  const repo = makeRepo({});
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  fs.writeFileSync(path.join(repo, 'a.bin'), 'a large file\n');
  commitAll(repo, 'lfs');
  assert.match(gitIn(repo, 'show', 'HEAD:a.bin'), /git-lfs/, 'the filter is on');
  const past = new Date(Date.now() - 100_000);
  fs.utimesSync(path.join(repo, 'a.bin'), past, past);
  assert.deepEqual((await look(repo)).paths, []);
  fs.writeFileSync(path.join(repo, 'a.bin'), 'A large file\n');
  assert.deepEqual((await look(repo)).paths, ['a.bin']);

  // Its extensions are programs too, and here the repository names one.
  configure(repo, { 'lfs.extension.x.clean': `sh ${marker('extension.sh')}`, 'lfs.extension.x.smudge': 'cat', 'lfs.extension.x.priority': '0' });
  fs.writeFileSync(marker('extension.sh'), leaves('extension'));
  const [{ filtersOff }] = await Promise.all([git.snapshot(repo), service.log(repo)]);
  assert.deepEqual(filtersOff, ['lfs']);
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
  for (const folder of [inner, repo]) commitAll(folder, 'lfs');
  const past = new Date(Date.now() - 100_000);
  for (const folder of [repo, inner]) {
    fs.writeFileSync(path.join(folder, 'a.bin'), 'a changed file, and longer\n');
    fs.utimesSync(path.join(folder, 'b.bin'), past, past);
    // What the commit above has left there.
    fs.rmSync(path.join(folder, '.git', 'hooks'), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  const lookAtAll = async () => {
    const head = gitIn(repo, 'rev-parse', 'HEAD');
    const [snapshot, log, ...diffs] = await Promise.all([
      git.snapshot(repo), service.log(repo), git.fileDiff(repo, 'a.bin'), service.fileDiff(repo, { from: head, to: null, path: 'a.bin' }),
      git.status(repo), service.compare(repo, head, null), git.fileDiff(repo, 'lib'),
    ]);
    assert.deepEqual(snapshot.changes.map(change => change.path), ['a.bin', 'lib']);
    // On a busy computer git may not have counted them in time.
    if (log.uncommitted) assert.equal(log.uncommitted.count, 1);
    for (const { diff } of diffs.slice(0, 2)) {
      assert.deepEqual(changed(diff).map(line => line.split(' ')[0]), ['-oid', '-size', '+oid', '+size']);
    }
  };
  for (const hooks of [null, '.husky']) {
    if (hooks) for (const folder of [repo, inner]) configure(folder, { 'core.hooksPath': hooks });
    const before = everything(repo);
    // Every look once; with the hooks elsewhere one command of each kind, in both places that look.
    if (!hooks) await lookAtAll(); else await Promise.all([git.snapshot(repo), git.fileDiff(repo, 'a.bin'), service.log(repo)]);
    const after = everything(repo);
    assert.deepEqual([...after.keys()].filter(name => !before.has(name)), []);
    assert.deepEqual(after, before);
  }
  assert.deepEqual(fs.readdirSync(temp), []);

  gitIn(repo, 'diff', '--stat');
  const plain = [...everything(repo).keys()];
  assert.ok(plain.includes('.husky/pre-push') && plain.filter(name => name.startsWith('.git/lfs/objects/')).length > 6, 'the check itself sees what a plain git leaves');
});
