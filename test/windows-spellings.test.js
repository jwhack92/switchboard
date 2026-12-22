'use strict';
// One folder in two spellings, as Windows has them: C:\app and c:\app, a drive and the share behind it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');
const { samePathKey } = require('../public/worktree-groups');
const { folderKey } = require('../git-worktrees');
const { isInside } = require('../projects');
const { parseTerminalFileReference } = require('../terminal-file-links');
const { createWorkFacts } = require('../work-page-facts');

test('a session on Z: is seen in the worktree git names by its share', () => {
  const host = { platform: 'win32', realpath: (name) => name.replace(/^z:/i, '\\\\NAS\\Projects') };
  const key = (name) => folderKey(name, host);
  assert.equal(key('Z:\\App'), key('//nas/projects/App'));
  assert.equal(key('\\\\NAS\\Projects\\App'), key('\\\\nas\\projects\\app'));
  assert.notEqual(key('Z:\\App2'), key('Z:\\App'));
});

test('a folder is in its project in any case, and only on Windows', { skip: process.platform === 'win32' && 'the separator is the one of this system' }, () => {
  assert.equal(isInside('/c/Work/App/x', '/C/work/app', 'win32'), true);
  assert.equal(isInside('/c/work/app2', '/c/work/app', 'win32'), false);
  assert.equal(isInside('/c/Work/App', '/c/work/app', 'linux'), false);
});

test('the page: a folder is in its project in any case', () => {
  const page = load(cut('public/projects-view.js', 'function isPathInside(', 'function projectBranchName('), {
    file: 'public/projects-view.js',
    globals: { samePathKey, cachedProjectTreeAll: { projects: [{ name: 'Shop', root: 'C:\\P\\shop', folders: [{ path: 'C:\\w\\app', mode: 'worktree' }] }] } },
  });
  assert.equal(page.isPathInside('c:\\p\\shop\\x', 'C:\\P\\shop'), true);
  assert.equal(page.isPathInside('C:\\P\\shop2', 'C:\\P\\shop'), false);
  assert.equal(page.isPathInside('/p/shop', '/P/shop'), false);
  assert.equal(page.projectRootLabel('c:\\P\\shop'), 'Shop');
  assert.equal(page.projectRootLabel('c:\\P\\shop\\api'), 'Shop \u00b7 api');
  assert.equal(page.projectFolderMode('c:\\w\\app'), 'worktree');
});

test('the work of a session names a repository once, however its files are spelled', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spellings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const session = path.join(dir, 's1');
  fs.writeFileSync(`${session}.jsonl`, '');
  const [one, other] = [path.join(dir, 'App'), path.join(dir, 'app')];
  const facts = (platform) => createWorkFacts({
    platform, exists: (name) => name === `${session}.jsonl` || [one, other].some((top) => name === path.join(top, '.git')),
    changedFiles: async () => [one, other].map((top) => ({ path: path.join(top, 'a.js'), changedMs: 1 })),
  });
  const repos = async (platform) => (await facts(platform).work({ id: 's1', dir: session, own: null })).repos;
  assert.deepEqual(await repos('win32'), [{ root: one, files: 2 }]);
  assert.equal((await repos('linux')).length, 2);
});

test('a path as Git Bash prints it is a link on Windows, and only there', () => {
  const at = (reference, platform) => parseTerminalFileReference(reference, { platform }).map(({ filePath, line }) => [filePath, line]);
  assert.deepEqual(at('/c/Users/me/a.js', 'win32'), [['c:\\Users\\me\\a.js', undefined]]);
  assert.deepEqual(at('/D/work/a.js:12', 'win32').at(-1), ['D:\\work\\a.js', 12]);
  assert.deepEqual(at('/usr/bin/a.js', 'win32'), []);
  assert.deepEqual(at('//c/share/a.js', 'win32'), []);
  assert.deepEqual(at('/c/Users/me/a.js', 'linux'), [['/c/Users/me/a.js', undefined]]);
});
