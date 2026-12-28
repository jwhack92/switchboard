'use strict';
// "Discard changes…" in the Git tab (git-discard.js), against throwaway repositories
// and a recycle bin that is a folder.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const { discard } = require('../git-discard');
const { gitRaw, gitIn, repoWith, configure } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const needsAnyName = { skip: needsGit.skip || (process.platform === 'win32' && 'not on Windows') };
const slash = (file) => file.replace(/\\/g, '/');

function makeRepo(t, files = { 'a.txt': 'a\n', 'b.txt': 'b\n' }) {
  const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard gdi é ')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(path.join(top, 'bin'));
  return repoWith(files, path.join(top, 'work shop'));
}
const write = (repo, name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
const read = (repo, name) => fs.readFileSync(path.join(repo, name), 'utf8');
const codes = (repo) => Object.fromEntries(gitRaw(repo, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames').split('\0').filter(Boolean).map((one) => [one.slice(3), one.slice(0, 2)]));
const binOf = (repo) => path.join(repo, '..', 'bin');
/** What is in the bin: { path: text }. */
function binned(repo) {
  const found = {};
  const walk = (at) => { for (const one of fs.readdirSync(path.join(binOf(repo), at), { withFileTypes: true })) { const name = at ? `${at}/${one.name}` : one.name; if (one.isDirectory()) walk(name); else found[name] = read(binOf(repo), name); } };
  walk('');
  return found;
}
const trashOf = (repo) => async (file) => fs.renameSync(file, path.join(binOf(repo), path.basename(file)));
const seenIn = async (repo, ...names) => (await git.changedFiles(repo)).changes.filter((change) => !names.length || names.includes(change.path));
const NOW = new Date(2026, 11, 22, 15, 4, 5);
const run = async (repo, files, more) => discard(repo, files, { trash: trashOf(repo), now: NOW, ...more });
const leftOf = ({ left }) => Object.fromEntries(left.map(({ path: name, why }) => [name, why]));

test.describe('taking changes back', { concurrency: 4 }, () => {

test('one changed file: as in the last commit again, and its text is in the bin under its name', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'mine\n');
  write(repo, 'b.txt', 'other\n');
  const answer = await run(repo, await seenIn(repo, 'a.txt'));
  assert.deepEqual([answer.left, answer.bin, answer.changes.map((change) => change.path)], [[], 'a (discarded 2026-12-22 15.04.05).txt', ['b.txt']]);
  assert.equal(read(repo, 'a.txt'), 'a\n');
  assert.deepEqual(binned(repo), { [answer.bin]: 'mine\n' });
  assert.equal(fs.existsSync(path.join(repo, '.git', 'switchboard-discarded')), false);
});

test('each kind goes where the question says, and all texts are in the bin', needsGit, async (t) => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const repo = makeRepo(t, { 'half.txt': 'h\n', 'staged.txt': 's\n', 'gone.txt': 'g\n', 'gone-staged.txt': 'gs\n', 'old.txt': text, 'sub/deep.txt': 'd\n' });
  write(repo, 'half.txt', 'staged\n');
  write(repo, 'staged.txt', 'S\n');
  write(repo, 'sub/added.txt', 'added\n');
  fs.rmSync(path.join(repo, 'gone-staged.txt'));
  gitIn(repo, 'mv', 'old.txt', 'renamed.txt');
  gitIn(repo, 'add', '-A');
  write(repo, 'half.txt', 'later\n');
  fs.rmSync(path.join(repo, 'gone.txt'));
  write(repo, 'sub/deep.txt', 'D\n');
  write(repo, 'new größe.txt', 'new\n');
  const { left, bin, changes } = await run(repo, await seenIn(repo));
  assert.deepEqual(left, []);
  assert.deepEqual(codes(repo), { 'half.txt': 'M ' });
  assert.deepEqual(changes.map((change) => change.path), ['half.txt']);
  assert.deepEqual(['half.txt', 'staged.txt', 'gone.txt', 'gone-staged.txt', 'old.txt', 'sub/deep.txt'].map((name) => read(repo, name)), ['staged\n', 's\n', 'g\n', 'gs\n', text, 'd\n']);
  assert.equal(bin, 'work shop (discarded 2026-12-22 15.04.05)');
  assert.deepEqual(binned(repo), { [`${bin}/half.txt`]: 'later\n', [`${bin}/staged.txt`]: 'S\n', [`${bin}/sub/deep.txt`]: 'D\n', 'added.txt': 'added\n', 'renamed.txt': text, 'new größe.txt': 'new\n' });
});

// Git on Windows writes a file with other line ends than a session did, so with another size than the one it has noted.
test('a file that comes back with other line ends is no change any more, also while another git has the index', needsGit, async (t) => {
  const repo = makeRepo(t);
  gitIn(repo, 'config', 'core.autocrlf', 'true');
  write(repo, 'a.txt', 'mine\n');
  write(repo, 'b.txt', 'other\n');
  const { left, changes } = await run(repo, await seenIn(repo, 'a.txt'));
  assert.deepEqual([left, read(repo, 'a.txt'), changes.map((change) => change.path), codes(repo)], [[], 'a\r\n', ['b.txt'], { 'b.txt': ' M' }]);
  fs.writeFileSync(path.join(repo, '.git', 'index.lock'), '');
  await run(repo, await seenIn(repo, 'b.txt'));
  assert.equal(read(repo, 'b.txt'), 'b\r\n', 'git cannot note it then, and it is written all the same');
});

test('when the bin does not take it, nothing is discarded', needsGit, async (t) => {
  const repo = makeRepo(t);
  write(repo, 'a.txt', 'mine\n');
  write(repo, 'n1.txt', '1\n');
  write(repo, 'n2.txt', '2\n');
  const before = codes(repo);
  const refuses = { trash: async () => { throw new Error('no bin here'); } };
  await assert.rejects(run(repo, await seenIn(repo), refuses), /did not take a copy.*nothing was discarded.*no bin here/);
  const news = await run(repo, await seenIn(repo, 'n1.txt', 'n2.txt'), refuses);
  assert.match(leftOf(news)['n1.txt'], /did not take it: no bin here/);
  assert.match(leftOf(news)['n2.txt'], /did not take another file/);
  assert.deepEqual([codes(repo), read(repo, 'a.txt')], [before, 'mine\n']);
  // It took the copy and not the new file: the tracked one stays as it is.
  const { left } = await run(repo, await seenIn(repo), { trash: async (file) => { if (file.endsWith('n1.txt')) throw new Error('busy'); } });
  assert.deepEqual(left.map((one) => one.path).sort(), ['a.txt', 'n1.txt', 'n2.txt']);
  assert.equal(read(repo, 'a.txt'), 'mine\n');
  assert.equal(fs.existsSync(path.join(repo, '.git', 'switchboard-discarded')), false);
});

test('what is another file than the one on screen stays, also when it is written while others are copied', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' });
  for (const name of ['a.txt', 'b.txt', 'c.txt']) write(repo, name, 'seen\n');
  const seen = await seenIn(repo);
  write(repo, 'a.txt', 'a newer text\n');
  const trash = async (file) => { await trashOf(repo)(file); write(repo, 'b.txt', 'written meanwhile\n'); };
  const { left } = await run(repo, seen, { trash });
  assert.deepEqual(left.map((one) => [one.path, /changed after the list/.test(one.why)]), [['a.txt', true], ['b.txt', true]]);
  assert.deepEqual(['a.txt', 'b.txt', 'c.txt'].map((name) => read(repo, name)), ['a newer text\n', 'written meanwhile\n', 'c\n']);
  // Something else is staged of it now: the letters are the same.
  gitIn(repo, 'add', 'a.txt');
  const before = await seenIn(repo, 'a.txt');
  gitIn(repo, 'update-index', '--cacheinfo', `100644,${gitIn(repo, 'rev-parse', 'HEAD:b.txt')},a.txt`);
  gitIn(repo, 'update-index', '--cacheinfo', `100644,${gitIn(repo, 'hash-object', '-w', 'b.txt')},a.txt`);
  assert.match(leftOf(await run(repo, before))['a.txt'], /changed after the list/);
});

test('what a session writes while new files go into the bin stays too', needsGit, async (t) => {
  const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
  const repo = makeRepo(t, { 'a.txt': 'a\n', 'c.txt': 'c\n', 'old.txt': text });
  write(repo, 'a.txt', 'seen\n');
  write(repo, 'c.txt', 'seen\n');
  gitIn(repo, 'add', 'c.txt');
  gitIn(repo, 'mv', 'old.txt', 'renamed.txt');
  write(repo, 'new.txt', 'new\n');
  const trash = async (file) => {
    await trashOf(repo)(file);
    if (file.endsWith('new.txt')) for (const name of ['a.txt', 'c.txt', 'old.txt']) write(repo, name, 'written meanwhile\n');
  };
  const answer = await run(repo, await seenIn(repo), { trash });
  assert.deepEqual(['a.txt', 'c.txt', 'old.txt'].map((name) => read(repo, name)), Array(3).fill('written meanwhile\n'));
  const left = leftOf(answer);
  assert.deepEqual(Object.keys(left).sort(), ['a.txt', 'c.txt', 'renamed.txt']);
  assert.match(left['a.txt'], /changed after the list/);
  assert.match(left['renamed.txt'], /old\.txt.*is in the recycle bin/);
  assert.equal(binned(repo)['renamed.txt'], text);
});

test('a conflict, a repository inside and what has something else in its place are left alone', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.txt': 'a\n', 'd/one': '1\n', 'ig.txt': 'i\n', '.gitignore': '' });
  gitIn(repo, 'init', '-q', 'inner');
  write(repo, 'inner/x', 'x\n');
  fs.rmSync(path.join(repo, 'a.txt'));
  write(repo, 'a.txt/mine', 'mine\n');         // a folder where the file was
  fs.rmSync(path.join(repo, 'd'), { recursive: true });
  write(repo, 'd', 'a file now\n');            // a file where its folder was
  gitIn(repo, 'rm', '-q', '--cached', 'ig.txt'); // staged as deleted, and there as an ignored file
  write(repo, '.gitignore', 'ig.txt\n');
  write(repo, 'ig.txt', 'private\n');
  const before = codes(repo);
  const seen = await seenIn(repo);
  const wanted = seen.filter((change) => ['inner/', 'a.txt', 'd/one', 'ig.txt'].includes(change.path));
  assert.equal(wanted.length, 4);
  const { left } = await run(repo, wanted);
  assert.equal(left.length, 4, JSON.stringify(left));
  assert.deepEqual(codes(repo), before);
  assert.deepEqual([read(repo, 'a.txt/mine'), read(repo, 'd'), read(repo, 'ig.txt')], ['mine\n', 'a file now\n', 'private\n']);
  assert.deepEqual(binned(repo), {});
  await assert.rejects(run(repo, ['a.txt']), /not a list/);
  assert.deepEqual((await run(repo, [{ path: '../x', code: '??' }, { path: '.git/config', code: ' M' }])).left, []);
});

test('a conflict stays', needsGit, async (t) => {
  const repo = makeRepo(t);
  const { gitWith } = require('../test-support/git-repo');
  const id = gitIn(repo, 'rev-parse', 'HEAD:a.txt');
  gitWith(`0 ${'0'.repeat(40)}\ta.txt\n${[1, 2, 3].map((n) => `100644 ${id} ${n}\ta.txt`).join('\n')}\n`, repo, 'update-index', '--index-info');
  assert.match(leftOf(await run(repo, await seenIn(repo)))['a.txt'], /has a conflict/);
  assert.equal(codes(repo)['a.txt'], 'UU');
});

test('a link is taken back as a link, and nothing is written through it', needsAnyName, async (t) => {
  const repo = makeRepo(t);
  write(repo, '../outside', 'outside\n');
  fs.rmSync(path.join(repo, 'a.txt'));
  fs.symlinkSync('../outside', path.join(repo, 'a.txt'));
  const { left, bin } = await run(repo, await seenIn(repo));
  assert.deepEqual(left, []);
  assert.deepEqual([read(repo, 'a.txt'), fs.lstatSync(path.join(repo, 'a.txt')).isFile(), read(repo, '../outside')], ['a\n', true, 'outside\n']);
  assert.equal(fs.readlinkSync(path.join(binOf(repo), bin)), '../outside');
});

test('names that look like an option or a pattern are one file each', needsAnyName, async (t) => {
  const repo = makeRepo(t, { '*.txt': 'star\n', 'a.txt': 'a\n', '-f': 'f\n', 'two\nlines': 'l\n' });
  for (const name of ['*.txt', 'a.txt', '-f', 'two\nlines']) write(repo, name, 'x\n');
  assert.deepEqual((await run(repo, await seenIn(repo, '*.txt', '-f', 'two\nlines'))).left, []);
  assert.deepEqual(codes(repo), { 'a.txt': ' M' });
});

test('no program of the repository runs: a file that needs its filter stays, others are taken back', needsGit, async (t) => {
  const repo = makeRepo(t, { 'a.nb': 'a\n', 'b.txt': 'b\n', '.gitattributes': '*.nb filter=own\n' });
  const ran = path.join(repo, '.git', 'ran');
  // Only what a checkout runs: the look at the files does not know it.
  configure(repo, { 'filter.own.smudge': `touch '${slash(ran)}'; cat`, 'core.hooksPath': slash(path.join(repo, 'hooks')) });
  write(repo, '.git/hooks/post-checkout', '#!/bin/sh\ntouch .git/ran\n');
  write(repo, 'a.nb', 'A\n');
  write(repo, 'b.txt', 'B\n');
  const answer = await run(repo, await seenIn(repo));
  assert.match(leftOf(answer)['a.nb'], /filter that only this repository sets up/);
  assert.deepEqual([read(repo, 'a.nb'), read(repo, 'b.txt'), fs.existsSync(ran)], ['A\n', 'b\n', false]);
});

test('before the first commit, and while another git has the index', needsGit, async (t) => {
  const repo = makeRepo(t);
  const lock = path.join(repo, '.git', 'index.lock');
  write(repo, 'a.txt', 'A\n');
  gitIn(repo, 'add', 'a.txt');
  fs.writeFileSync(lock, 'theirs');
  await assert.rejects(run(repo, await seenIn(repo), { waitMs: 40, lookMs: 10 }), /Another Git command.*nothing was discarded/);
  assert.deepEqual([read(repo, 'a.txt'), fs.readFileSync(lock, 'utf8'), binned(repo)], ['A\n', 'theirs', {}]);
  fs.rmSync(lock);
  gitIn(repo, 'update-ref', '-d', 'HEAD');
  assert.deepEqual((await run(repo, await seenIn(repo, 'a.txt'))).left, []);
  assert.deepEqual([codes(repo), binned(repo)], [{ 'b.txt': 'A ' }, { 'a.txt': 'A\n' }]);
});

});
