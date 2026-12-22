'use strict';
// What a cut leaves behind, and the next start (unfinished.js, own-temp.js). The cut is
// played: a child process ends itself in the middle, or the files are put there as it leaves them.
// scripts/kill-at-any-moment.js does it with the real app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const unfinished = require('../unfinished');
const { tidyOwnTemp } = require('../own-temp');

const log = { info() {}, warn() {} };
const root = path.join(__dirname, '..');

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unfinished-'));
  const notes = path.join(dir, 'notes');
  unfinished.useFolder(notes);
  t.after(() => { unfinished.useFolder(null); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  return { dir, notes, at: (...parts) => path.join(dir, ...parts), left: () => fs.readdirSync(notes) };
}

/** Runs the code in a process that ends when it calls cut(). */
function cutOff(dir, code) {
  const text = `const fs = require('fs'); const path = require('path'); const cut = () => process.kill(process.pid, 'SIGKILL');
    const dir = ${JSON.stringify(dir)}; require('./unfinished').useFolder(path.join(dir, 'notes')); ${code}`;
  const { error, status, stderr } = spawnSync(process.execPath, ['-e', text], { cwd: root, encoding: 'utf8', timeout: 60000 });
  assert.equal(error, undefined);
  assert.notEqual(status, 0, 'it was not cut off');
  assert.equal(stderr, '');
}

for (const [what, old, next, writes] of [
  ['the new text is longer', 'a'.repeat(3000), 'b'.repeat(9000), [1, 2]],
  ['the new text is shorter', 'a'.repeat(9000), 'b'.repeat(3000), [1]],
]) {
  test(`an edit that is cut off gets the rest of its text at the next start: ${what}`, async (t) => {
    for (const n of writes) {
      const { dir, at, left } = rig(t);
      fs.writeFileSync(at('page.md'), old);
      // The n-th write to the file does only a part of it, as one that a kill meets.
      cutOff(dir, `const file = path.join(dir, 'page.md'); const { openSync, writeSync } = fs; let own = null; let n = 0;
        fs.openSync = (name, ...rest) => { const fd = openSync(name, ...rest); if (name === file) own = fd; return fd; };
        fs.writeSync = (fd, bytes, from, length, to) => { if (fd !== own || ++n < ${n}) return writeSync(fd, bytes, from, length, to); writeSync(fd, bytes, from, 1000, to); cut(); };
        require('./text-file').saveTextFile(file, ${JSON.stringify(next)}, ${JSON.stringify(old)});`);
      const cut = fs.readFileSync(at('page.md'), 'utf8');
      assert.ok(cut.includes('a') && cut.includes('b'), 'the cut left no mix');
      await unfinished.tidy({ log });
      assert.equal(fs.readFileSync(at('page.md'), 'utf8') === next, true);
      assert.deepEqual(left(), []);
    }
  });
}

test('a file that somebody else has written since, or that is whole, stays as it is', async (t) => {
  const { at, left } = rig(t);
  const [old, next] = [Buffer.from('aaaaaa'), Buffer.from('bbbbbbbbb')];
  for (const [name, text] of [['theirs', 'aaXbbb'], ['old', 'aaaaaa'], ['new', 'bbbbbbbbb'], ['longer', 'bbbbbbbbbb']]) {
    fs.writeFileSync(at(name), text);
    unfinished.beginSave(at(name), old, next);
  }
  unfinished.beginSave(at('gone'), old, next);
  fs.writeFileSync(at('later'), 'bbaaaa');
  unfinished.beginSave(at('later'), old, next);
  fs.utimesSync(at('later'), new Date(), new Date(Date.now() + 3600000));
  await unfinished.tidy({ log });
  assert.deepEqual(['theirs', 'old', 'new', 'longer', 'later'].map((name) => fs.readFileSync(at(name), 'utf8')), ['aaXbbb', 'aaaaaa', 'bbbbbbbbb', 'bbbbbbbbbb', 'bbaaaa']);
  assert.equal(fs.existsSync(at('gone')), false);
  assert.deepEqual(left(), []);
});

test('a save that went through leaves no note, and neither does one that failed', (t) => {
  const { at, left } = rig(t);
  const { saveTextFile } = require('../text-file');
  fs.writeFileSync(at('page.md'), 'one');
  assert.deepEqual(saveTextFile(at('page.md'), 'two and more', 'one'), { ok: true });
  assert.deepEqual(left(), []);
  t.mock.method(fs, 'ftruncateSync', () => { throw Object.assign(new Error('no'), { code: 'EIO' }); });
  assert.throws(() => saveTextFile(at('page.md'), 'three', 'two and more'), /no/);
  assert.deepEqual(left(), []);
});

test('a data folder that takes no note does not stop a save', (t) => {
  const { at } = rig(t);
  fs.writeFileSync(at('notes'), 'a file where the folder should be');
  fs.writeFileSync(at('page.md'), 'one');
  assert.deepEqual(require('../text-file').saveTextFile(at('page.md'), 'two', 'one'), { ok: true });
  assert.equal(fs.readFileSync(at('page.md'), 'utf8'), 'two');
});

test('what was there only for a moment goes at the next start, and nothing with another name', async (t) => {
  const { at, left } = rig(t);
  const passing = ['.page.md.12-3.tmp', '.0123456789ab.part', 'carried.json.77.tmp'].map((name) => at(name));
  const own = [at('page.md'), at('notes.tmp')];
  for (const file of [...passing, ...own]) fs.writeFileSync(file, 'x');
  fs.mkdirSync(at('switchboard-discarded', 'copy-1a', 'deep'), { recursive: true });
  unfinished.begin([...passing, ...own, at('switchboard-discarded', 'copy-1a'), 'relative.1.tmp']);
  await unfinished.tidy({ log });
  assert.deepEqual(fs.readdirSync(at()).sort(), ['notes', 'notes.tmp', 'page.md']);
  assert.deepEqual(left(), []);
});

test('a note that was cut off itself is no reason to touch anything', async (t) => {
  const { at, notes, left } = rig(t);
  fs.mkdirSync(notes);
  fs.writeFileSync(at('.a.1-2.tmp'), 'x');
  fs.writeFileSync(path.join(notes, 'one.remove.part'), JSON.stringify([at('.a.1-2.tmp')]));
  fs.writeFileSync(path.join(notes, 'two.save'), '{"file":');
  await unfinished.tidy({ log });
  assert.equal(fs.existsSync(at('.a.1-2.tmp')), true);
  assert.deepEqual(left(), []);
});

test('writers of files in folders of the user leave nothing when they are cut off', async (t) => {
  for (const [what, code] of [
    ['replace in files', `const disk = require('./replace-in-files-disk'); fs.writeFileSync(path.join(dir, 'page.md'), 'one'); const was = disk.readForReplace(dir, 'page.md', 1000);
      require('./unfinished').begin([disk.madeFor(was.full, 'mark')]); fs.renameSync = cut; disk.writeOver(was, 'two', 'mark');`],
    ['a file of the app', `fs.writeFileSync(path.join(dir, 'page.md'), 'one'); const { renameSync } = fs; fs.renameSync = (from, to) => (to.endsWith('page.md') ? cut() : renameSync(from, to)); require('./write-whole').writeWhole(path.join(dir, 'page.md'), 'two');`],
    ['an export of settings', `fs.writeFileSync(path.join(dir, 'page.md'), 'one'); fs.promises.rename = cut; require('./settings-carry').writeText(path.join(dir, 'page.md'), 'two').then(() => {});`],
  ]) {
    const { dir, at, left } = rig(t);
    cutOff(dir, code);
    assert.equal(fs.readdirSync(dir).length, 3, `${what}: nothing was cut`);
    await unfinished.tidy({ log });
    assert.deepEqual([fs.readdirSync(dir).sort(), fs.readFileSync(at('page.md'), 'utf8'), left()], [['notes', 'page.md'], 'one', []], what);
  }
});

test('of the folders in the temporary one only those go whose app has ended', async (t) => {
  const { at } = rig(t);
  const made = ['switchboard-lfs-11-abcdef', 'switchboard-merge-11-ABC123', 'switchboard-lfs-12-abcdef', 'switchboard-lfs-abcdef', 'switchboard-lfs-ghijkl', 'switchboard-smoke-abcdef', 'other'];
  for (const name of made) fs.mkdirSync(at('temp', name, 'objects'), { recursive: true });
  const old = new Date(Date.now() - 2 * 24 * 3600000);
  fs.utimesSync(at('temp', 'switchboard-lfs-ghijkl'), old, old);
  await tidyOwnTemp({ dir: at('temp'), alive: (pid) => pid === 12 });
  assert.deepEqual(fs.readdirSync(at('temp')).sort(), ['other', 'switchboard-lfs-12-abcdef', 'switchboard-lfs-abcdef', 'switchboard-smoke-abcdef']);
});

test('a discard that cannot make its copy leaves no note', async (t) => {
  const { at, left } = rig(t);
  const { repoWith } = require('../test-support/git-repo');
  const repo = repoWith({ 'a.txt': 'one\n' }, at('repo'));
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  fs.writeFileSync(path.join(repo, '.git', 'switchboard-discarded'), 'a file where the folder should be');
  const { changes } = await require('../git').changedFiles(repo);
  await assert.rejects(require('../git-discard').discard(repo, changes, { trash: async () => {} }), /nothing was discarded/);
  assert.deepEqual(left(), []);
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'two\n');
});

test('of the lock files for Claude Code only our own go, and only of a process that has ended', async (t) => {
  const { dir, at } = rig(t);
  const ide = at('.claude', 'ide');
  fs.mkdirSync(ide, { recursive: true });
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  const lock = (name, value) => fs.writeFileSync(path.join(ide, name), typeof value === 'string' ? value : JSON.stringify(value));
  lock('1.lock', { pid: dead, ideName: 'Switchboard' });
  lock('2.lock', { pid: process.pid, ideName: 'Switchboard' });
  lock('3.lock', { pid: dead, ideName: 'Another editor' });
  lock('4.lock', '{"pid":');
  const { status, stderr } = spawnSync(process.execPath, ['-e', "require('./mcp-bridge').removeDeadLocks()"], { cwd: root, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  assert.deepEqual([status, stderr], [0, '']);
  assert.deepEqual(fs.readdirSync(ide).sort(), ['2.lock', '3.lock', '4.lock']);
});
