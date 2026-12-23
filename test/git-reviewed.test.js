'use strict';
// git-reviewed.js and git-stamps.js: the marks "Reviewed" and when a file may
// have changed again. And that names and texts of a repository stay text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const reviewed = require('../git-reviewed');
const { stampChanges } = require('../git-stamps');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const mark = { hash: 'h', key: 'k' };

test('a mark stays while its file is in the list, and goes with it', () => {
  reviewed.set('/r', 'a', mark);
  reviewed.set('/r', '__proto__', mark);
  assert.deepEqual(reviewed.of('/r', [{ path: 'a' }, { path: '__proto__' }]), [['a', mark], ['__proto__', mark]]);
  assert.deepEqual(reviewed.of('/other', [{ path: 'a' }]), []);
  assert.deepEqual(reviewed.of('/r', [{ path: '__proto__' }]), [['__proto__', mark]]);
  assert.deepEqual(reviewed.of('/r', [{ path: 'a' }]), [], 'it does not come back');
  reviewed.set('/r', 'a', mark);
  reviewed.set('/r', 'a', null);
  assert.deepEqual(reviewed.of('/r', [{ path: 'a' }]), []);
});

test('what is no mark is refused', () => {
  assert.throws(() => reviewed.set('/r', '', mark));
  assert.throws(() => reviewed.set('/r', {}, mark));
  assert.throws(() => reviewed.set('/r', 'a', { hash: 5 }));
});

test('a stamp is another one after a write; a folder has none, a missing file says so', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-stamps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a'), 'one');
  fs.mkdirSync(path.join(dir, 'sub'));
  const stamps = async (options) => {
    const changes = ['a', 'sub', 'no'].map(name => ({ path: name }));
    await stampChanges(dir, changes, options);
    return changes.map(change => change.stamp);
  };
  const first = await stamps();
  assert.equal(typeof first[0], 'string');
  assert.deepEqual(first.slice(1), [null, 'gone']);
  assert.deepEqual(await stamps(), first);
  await new Promise(resolve => setTimeout(resolve, 20));
  fs.writeFileSync(path.join(dir, 'a'), 'two'); // as long as before
  assert.notEqual((await stamps())[0], first[0]);
  assert.deepEqual(await stamps({ maxFiles: 0 }), [null, null, null]);
});

test('main.js and preload.js offer the call, and index.html loads the files after what they use', () => {
  assert.match(read('main.js'), /ipcMain\.handle\('set-project-git-reviewed', folderTold\.after\(guarded\(/);
  assert.match(read('preload.js'), /setProjectGitReviewed: \(id, folderPath, filePath, mark\) => ipcRenderer\.invoke\('set-project-git-reviewed', id, folderPath, filePath, mark\)/);
  const html = read('public/index.html');
  const order = ['editor-load.js', 'viewer-panel.js', 'project-git-view.js', 'git-diff-model.js', 'git-changes-view.js', 'git-file-viewer.js', 'app.js'].map(name => html.indexOf(`<script defer src="${name}">`));
  assert.ok(order.every((at, i) => at > (i ? order[i - 1] : 0)), String(order));
});

test('the diffs are written as text only', () => {
  for (const file of ['public/git-changes-view.js', 'public/git-file-viewer.js', 'public/diff-colors-setup.js']) {
    assert.doesNotMatch(read(file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, file);
  }
});

test('colors and marked words cut a line into pieces that are the line again', () => {
  const ctx = vm.createContext({});
  vm.runInContext(read('public/git-changes-view.js'), ctx);
  const pieces = ctx.gitPieces('if (<b>)', [[0, 2, 'tok-keyword'], [4, 7, 'tok-string']], [[1, 5]]);
  assert.deepEqual(JSON.parse(JSON.stringify(pieces)), [['i', 'tok-keyword'], ['f', 'tok-keyword gd-word'], [' (', 'gd-word'], ['<', 'tok-string gd-word'], ['b>', 'tok-string'], [')', '']]);
  assert.equal(ctx.gitPieces('ab', [[-3, 1, 'x'], [1, 9, 'y']], []).map(p => p[0]).join(''), 'ab', 'a color may go on in the next line');
});
