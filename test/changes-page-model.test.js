'use strict';
// public/changes-page-model.js: the list of the page Changes, without a page.

const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../public/changes-page-model');

const file = (path, ms = 0, more = {}) => ({ path, oldPath: null, status: 'modified', ms, ...more });
const row = (path, ms, files, more = {}) => ({ id: `folder:${path}`, path, repo: path, branch: 'main', head: 'x', ms, count: files.length, files, ...more });
const paths = (rows) => rows.map((one) => one.path);

test('while the page opens the folder changed last is on top; after that nothing changes its place, and what is new comes last', () => {
  let rows = [];
  for (const one of [row('/w/harbor', 5, [file('a', 5)]), row('/w/ropes', 9, [file('a', 9)]), row('/w/clean', 0, [])]) rows = Model.withRow(rows, one, { keeps: false });
  assert.deepEqual(paths(rows), ['/w/ropes', '/w/harbor']);
  rows = Model.withRow(rows, row('/w/harbor', 20, [file('b', 20), file('a', 5)]), { keeps: true });
  assert.deepEqual(paths(rows), ['/w/ropes', '/w/harbor'], 'newer, and still in its place');
  rows = Model.withRow(rows, row('/w/pier', 1, [file('a', 1)]), { keeps: true });
  assert.deepEqual(paths(rows), ['/w/ropes', '/w/harbor', '/w/pier']);
  rows = Model.withRow(rows, row('/w/harbor', 30, [file('a', 30), file('c', 25), file('b', 20)]), { keeps: true });
  assert.deepEqual(rows[1].files.map((one) => one.path), ['a', 'b', 'c']);
});

test('a folder where all is committed goes, unless it is the one that is open; who changed what stays known', () => {
  const by = new Map([['a', 's1']]);
  const rows = [{ ...row('/w/harbor', 5, [file('a', 5)]), by }, { ...row('/w/ropes', 3, [file('a', 3)]), by: new Map() }];
  assert.deepEqual(paths(Model.withRow(rows, row('/w/harbor', 0, []), { keeps: true })), ['/w/ropes']);
  const open = Model.withRow(rows, row('/w/harbor', 0, []), { keeps: true, open: '/w/harbor' });
  assert.deepEqual([paths(open), open[0].count], [['/w/harbor', '/w/ropes'], 0]);
  assert.equal(Model.withRow(rows, row('/w/harbor', 6, [file('a', 6)]), { keeps: true })[0].by, by);
  assert.equal(rows[0].count, 1, 'the old list is as it was');
});

test('what the Changes view knows after a commit: the times that were known stay, a new file is of now', () => {
  const next = Model.rowFrom(row('/w/harbor', 5, [file('a', 5), file('b', 4)]), [{ path: 'b', status: 'modified' }, { path: 'c', status: 'untracked', oldPath: '' }], 100);
  assert.deepEqual(next.files, [file('c', 100, { status: 'untracked' }), file('b', 4)]);
  assert.deepEqual([next.count, next.ms], [2, 100]);
  assert.deepEqual([Model.rowFrom(row('/w/harbor', 5, [file('a', 5)]), [], 100).count], [0]);
});

test('two folders of one name are told apart by the folder they are in, also on Windows', () => {
  const names = Model.namesOf([row('C:\\work\\harbor', 1, []), row('C:\\work\\old\\harbor', 1, []), row('/w/ropes', 1, [])]);
  assert.deepEqual([...names.values()], ['work/harbor', 'old/harbor', 'ropes']);
  const namesOf = (...all) => [...Model.namesOf(all.map((path) => row(path, 1, []))).values()];
  assert.deepEqual(namesOf('D:/ropes/.claude/worktrees/fix', 'D:/harbor/.claude/worktrees/fix'), ['ropes/…/fix', 'harbor/…/fix'], 'the nearest folder in which they differ');
  assert.deepEqual(namesOf('/a/x/fix', '/a/y/fix', '/b/x/fix'), ['a/…/fix', 'y/fix', 'b/…/fix']);
  assert.deepEqual(namesOf('/a/m/x/fix', '/a/n/x/fix', '/b/m/x/fix'), ['a/…/fix', 'n/…/fix', 'b/…/fix']);
  assert.deepEqual(namesOf('/w/harbor', '/x/w/harbor', '/'), ['w/harbor', 'x/…/harbor', '/'], 'one path is the end of the other');
  const many = namesOf('/a/1/m/fix', '/a/2/m/fix', '/a/1/n/fix', '/b/1/m/fix', '/a/m/fix');
  assert.equal(new Set(many).size, many.length, many.join(' '));
});

test('whether an answer says anything new', () => {
  const now = row('/w/harbor', 5, [file('a', 5), file('b', 4)]);
  assert.equal(Model.isSameList(row('/w/harbor', 9, [file('b', 9), file('a', 1)]), now), true);
  assert.equal(Model.isSameList(row('/w/harbor', 5, [file('a', 5), file('b', 4, { status: 'deleted' })]), now), false);
  assert.equal(Model.isSameList(row('/w/harbor', 5, [file('a', 5)]), now), false);
  assert.equal(Model.isSameList(row('/w/harbor', 5, [file('a', 5)], { count: 2 }), now), true, 'not all of them are told');
  assert.equal(Model.isSameList(now, undefined), false);
});

test('a file is its name first, and then its folder', () => {
  assert.deepEqual(Model.placeOf('docs/plans/tide table.md'), { name: 'tide table.md', folder: 'docs/plans' });
  assert.deepEqual(Model.placeOf('a.txt'), { name: 'a.txt', folder: '' });
  assert.deepEqual(Model.placeOf('parts/inner/'), { name: 'inner/', folder: 'parts' });
});

test('a search finds folders, branches, files and sessions, every word somewhere', () => {
  const rows = [
    { ...row('C:\\work\\harbor', 5, [file('src/tide.js'), file('docs/buoys.md')], { branch: 'feat/winter' }), by: new Map([['src/tide.js', 's1']]) },
    { ...row('/w/ropes', 3, [file('src/tide.js'), file('b.js')]), by: new Map() },
  ];
  const nameOf = (id) => ({ s1: 'Mend the Gate' })[id];
  const found = (query) => Model.found(rows, query, nameOf).map((one) => [Model.placeOf(one.path).name, ...one.files.map((f) => f.path)]);
  assert.equal(Model.found(rows, '  ', nameOf), rows);
  assert.deepEqual(found('TIDE'), [['harbor', 'src/tide.js'], ['ropes', 'src/tide.js']]);
  assert.deepEqual(found('winter'), [['harbor', 'src/tide.js', 'docs/buoys.md']], 'the folder itself: all its files');
  assert.deepEqual(found('work/harbor buoys'), [['harbor', 'docs/buoys.md']]);
  assert.deepEqual(found('gate'), [['harbor', 'src/tide.js']]);
  assert.deepEqual(found('gate ropes'), []);
  assert.deepEqual([Model.found(rows, 'gate', nameOf)[0].total, Model.found(rows, 'winter', nameOf)[0].total], [2, undefined], 'it says of how many these are');
});

test('the folder that opens by itself', () => {
  const rows = [row('/a', 2, []), row('/b', 1, [])];
  assert.deepEqual([Model.firstOf(rows, '/b').path, Model.firstOf(rows, '/gone').path, Model.firstOf([], null)], ['/b', '/a', null]);
  assert.deepEqual([Model.filesText(1), Model.filesText(3)], ['1 file', '3 files']);
});
