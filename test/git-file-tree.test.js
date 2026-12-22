'use strict';
// The changed files as a tree of folders (public/git-file-tree.js), as data.

const test = require('node:test');
const assert = require('node:assert/strict');
const { gitFileTree, gitTreeOrder, gitFolderHiding, gitHoldList } = require('../public/git-file-tree');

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

test('files that come and go above it do not move what is in sight', (t) => {
  const PX = 20;
  const list = { scrollTop: 0, rows: [], querySelectorAll() { return this.rows; }, getBoundingClientRect: () => ({ top: 100, bottom: 200, height: 100 }) };
  const put = (...names) => {
    list.rows = names.map((name, i) => ({
      ...(name.endsWith('/') ? { _folder: name.slice(0, -1) } : { _path: name }), closest: () => null,
      getBoundingClientRect: () => ({ top: 100 + i * PX - list.scrollTop, bottom: 100 + (i + 1) * PX - list.scrollTop }),
    }));
  };
  const topOf = (name) => list.rows.find((row) => row._path === name || `${row._folder}/` === name).getBoundingClientRect().top;
  const before = globalThis.document;
  t.after(() => { globalThis.document = before; });
  globalThis.document = { activeElement: null };
  const names = (from, to) => Array.from({ length: to - from }, (_, i) => `f${from + i}`);

  put('d/', ...names(0, 40));
  list.scrollTop = 405; // f19 is cut at the top
  let hold = gitHoldList(list);
  put('d/', ...names(10, 40));
  hold();
  assert.equal(topOf('f19'), 95);
  // It is gone itself: the next one has its place.
  hold = gitHoldList(list);
  put('new', 'd/', ...names(20, 60));
  hold();
  assert.equal(topOf('f20'), 95);
  // The one with the keyboard, when it is in sight.
  [document.activeElement] = list.rows.slice(4, 5);
  hold = gitHoldList(list);
  put('d/', 'f20', 'x', 'y', ...names(21, 60));
  hold();
  assert.equal(topOf('f22'), 135);
  // At the start it stays at the start.
  list.scrollTop = 0;
  hold = gitHoldList(list);
  put('new', ...names(20, 60));
  hold();
  assert.equal(list.scrollTop, 0);
});
