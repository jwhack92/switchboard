'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fullPath, fileKey } = require('../file-identity');

const win = { platform: 'win32', home: 'C:\\Users\\me' };
const noDisk = () => { throw new Error('ENOENT'); };

test('a path is made whole: slashes, dots, a folder to start from, the ways Git Bash and ~ write it', () => {
  for (const [raw, cwd, full] of [
    ['C:/work/a.js', null, 'C:\\work\\a.js'], ['C:\\work\\x\\..\\a.js', null, 'C:\\work\\a.js'], ['/c/work/a.js', null, 'c:\\work\\a.js'],
    ['src\\a.js', 'C:\\work', 'C:\\work\\src\\a.js'], ['~/a.js', null, 'C:\\Users\\me\\a.js'],
  ]) assert.equal(fullPath(raw, cwd, win), full, raw);
  assert.equal(fullPath('./src//a.js', '/work', { platform: 'linux' }), '/work/src/a.js');
  for (const raw of ['', null, 7, {}, 'a.js', 'a\0b', 'x'.repeat(5000)]) assert.equal(fullPath(raw, undefined, { platform: 'linux' }), null);
});

test('on Windows and a Mac upper and lower case are one file, on Linux two', () => {
  const key = (full, platform) => fileKey(full, { platform, realpath: noDisk });
  assert.equal(key('C:\\Work\\App.js', 'win32'), key('c:\\work\\app.js', 'win32'));
  assert.equal(key('/Work/App.js', 'darwin'), key('/work/app.js', 'darwin'));
  assert.notEqual(key('/Work/App.js', 'linux'), key('/work/app.js', 'linux'));
});

test('a network path is never looked up: a transcript could name any server', () => {
  const asked = [];
  const realpath = (p) => { asked.push(p); return p; };
  assert.equal(fileKey('\\\\server\\Share\\a.js', { platform: 'win32', realpath }), '\\\\server\\share\\a.js');
  assert.equal(fileKey(fullPath('//server/share/a.js', null, win), { platform: 'win32', realpath }), '\\\\server\\share\\a.js');
  assert.deepEqual(asked, []);
});

test('links lead to one file, also to one that is gone, and two worktrees have two', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-key-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['repo/src', 'repo/.claude/worktrees/one/src']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'a.js'), '');
  }
  fs.symlinkSync(path.join(root, 'repo'), path.join(root, 'link'), 'junction');
  const key = (...parts) => fileKey(path.join(root, ...parts));
  assert.equal(key('link', 'src', 'a.js'), key('repo', 'src', 'a.js'));
  assert.equal(key('link', 'src', 'gone', 'b.js'), key('repo', 'src', 'gone', 'b.js'));
  assert.notEqual(key('repo', 'src', 'a.js'), key('repo', '.claude', 'worktrees', 'one', 'src', 'a.js'));
});
