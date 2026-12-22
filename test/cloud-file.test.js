'use strict';
// OneDrive keeps some files only online: a read fetches them. A list must not do that.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { listProjectDirectory, readProjectFile } = require('../project-files');
const git = require('../git');

function folder(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cloud-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['online.md', 'here.md', 'data.txt']) fs.writeFileSync(path.join(dir, name), 'line\n'.repeat(4000));
  fs.writeFileSync(path.join(dir, 'data.txt'), Buffer.alloc(20000));
  return dir;
}
/** What the disk says of an online-only file: its size, and no space taken. */
const online = (stat) => Object.assign(stat, { blocks: 0 });

test('the file list does not read a file that is only online; opening it does, and still refuses a binary one', (t) => {
  const dir = folder(t);
  const real = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (p, ...rest) => { const stat = real(p, ...rest); return /online|data/.test(p) ? online(stat) : stat; });
  const opened = t.mock.method(fs, 'openSync');
  const list = Object.fromEntries(listProjectDirectory(dir).map((e) => [e.name, e.viewable]));
  assert.deepEqual(list, { 'data.txt': true, 'here.md': true, 'online.md': true });
  assert.deepEqual(opened.mock.calls.map((c) => path.basename(String(c.arguments[0]))), ['here.md']);

  assert.match(readProjectFile(dir, 'online.md').content, /^line/);
  assert.throws(() => readProjectFile(dir, 'data.txt'), { code: 'PREVIEW_UNAVAILABLE' });
});

test('the line count of the Git tab leaves out new files that are only online', async (t) => {
  const dir = folder(t);
  if (spawnSync('git', ['init', '-q'], { cwd: dir }).status !== 0) { t.skip('git not installed'); return; }
  const real = fsp.stat;
  t.mock.method(fsp, 'stat', async (p, ...rest) => { const stat = await real(p, ...rest); return /online/.test(p) ? online(stat) : stat; });
  const read = t.mock.method(fsp, 'readFile');
  assert.equal((await git.snapshot(dir)).stats.insertions, 4000);
  assert.deepEqual(read.mock.calls.map((c) => String(c.arguments[0])).filter((file) => !file.includes('.git')).map((file) => path.basename(file)).sort(), ['data.txt', 'here.md']);
});
