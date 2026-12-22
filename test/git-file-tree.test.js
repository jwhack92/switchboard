'use strict';
// The changed files as a tree of folders (public/git-file-tree.js), as data.

const test = require('node:test');
const assert = require('node:assert/strict');
const { gitFileTree, gitTreeOrder, gitFolderHiding } = require('../public/git-file-tree');

const changes = (...paths) => paths.map((path) => ({ path }));
/** The tree as text: folders as "name(count)[…]". */
const drawn = (nodes) => nodes.map((node) => (node.change ? node.name : `${node.name}(${node.count})[${drawn(node.children)}]`)).join(' ');

test('folders come first, numbers count as numbers, and a folder says how many files it has', () => {
  const tree = gitFileTree(changes('z.js', 'src/a10.js', 'src/a2.js', 'src/deep/x.js', 'a.js'));
  assert.equal(drawn(tree), 'src(3)[deep(1)[x.js] a2.js a10.js] a.js z.js');
  assert.deepEqual(gitTreeOrder(tree).map((change) => change.path), ['src/deep/x.js', 'src/a2.js', 'src/a10.js', 'a.js', 'z.js']);
});

test('a folder with nothing but a folder in it stands in one line with it', () => {
  const tree = gitFileTree(changes('a/b/c/x.js', 'a/b/c/d/y.js', 'one/two/z.js'));
  assert.equal(drawn(tree), 'a/b/c(2)[d(1)[y.js] x.js] one/two(1)[z.js]');
  assert.deepEqual(tree.map((node) => node.folder), ['a/b/c', 'one/two']);
  assert.equal(tree[0].children[0].folder, 'a/b/c/d');
  assert.equal(drawn(gitFileTree(changes('a/x.js', 'a/b/y.js'))), 'a(2)[b(1)[y.js] x.js]', 'not when a file is in it');
});

test('a file that became a folder, a repository inside this one, and names like those of an object', () => {
  assert.equal(drawn(gitFileTree(changes('a', 'a/b'))), 'a(1)[b] a');
  assert.equal(drawn(gitFileTree(changes('lib/inner/', 'lib/x.js'))), 'lib(2)[inner/ x.js]');
  assert.equal(drawn(gitFileTree(changes('__proto__/x', 'constructor/y'))), '__proto__(1)[x] constructor(1)[y]');
});

test('the closed folder a file is in is the outermost one', () => {
  const closed = new Set(['src/app', 'src/app/main']);
  assert.equal(gitFolderHiding('src/app/main/x.js', closed), 'src/app');
  assert.equal(gitFolderHiding('src/apple/x.js', closed), null);
  assert.equal(gitFolderHiding('x.js', closed), null);
});

test('5,000 files make a tree in no time', () => {
  const many = changes(...Array.from({ length: 5000 }, (_, i) => `src/part${i % 50}/of${i % 7}/file${i}.js`));
  const from = process.hrtime.bigint();
  assert.equal(gitTreeOrder(gitFileTree(many)).length, 5000);
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 500);
});
