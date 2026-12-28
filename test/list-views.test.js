'use strict';
// How the Sessions list is grouped and ordered (public/list-views.js), and the order
// made by hand (public/list-hand.js). What needs a page is in the stand-in scenario
// views (scripts/standin/scenarios.js) and in the smoke check of the views.

const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../public/list-views.js');
const H = require('../public/list-hand.js');
const { initials, heldSigns } = require('../public/sidebar-strip.js');

test('stateGroupOf: every state of a session has its group', () => {
  const group = (state, more) => V.stateGroupOf({ state, ...more });
  assert.deepEqual(['error', 'attention', 'long', 'running', 'ready', 'idle', 'aside', ''].map((state) => group(state)),
    ['calls', 'calls', 'works', 'works', 'unread', 'quiet', 'aside', 'closed']);
  assert.equal(group('', { unopened: true }), 'calls', 'its terminal did not start: that is for the user to settle');
  // In another program it runs, though this app has no state for it.
  assert.deepEqual(['waiting', 'busy', ''].map((elsewhere) => group('', { elsewhere })), ['calls', 'works', 'quiet']);
  const keys = V.STATE_GROUPS.map(({ key }) => key);
  assert.deepEqual(keys, ['calls', 'works', 'unread', 'quiet', 'aside', 'closed']);
});

test('choiceFrom: what is kept, and as ever for anything else', () => {
  assert.deepEqual(V.choiceFrom('{"group":"state","order":"name"}'), { group: 'state', order: 'name' });
  for (const wrong of [null, '', '{', '7', 'null', '{"group":"toString","order":"constructor"}']) {
    assert.deepEqual(V.choiceFrom(wrong), { group: 'folder', order: 'used' }, String(wrong));
  }
});

const row = (id, usedMs, more) => ({ id, usedMs, pri: 0, name: id, ...more });
const order = (rows, options) => V.orderRows(rows, options).map(({ id }) => id).join('');

test('last used: running and pinned ones first; between two re-sorts the rows stay and a new one goes on top', () => {
  const rows = [row('a', 1), row('b', 3), row('c', 2, { pri: 2 })];
  assert.equal(order(rows, { order: 'used' }), 'cba');
  assert.equal(order(rows, { order: 'used', prevIds: ['a', 'b', 'c'] }), 'abc');
  assert.equal(order([...rows, row('n', 0), row('m', 9)], { order: 'used', prevIds: ['a', 'gone', 'b', 'c'] }), 'mnabc');
  assert.equal(order([...rows, row('n', 0), row('o', 8), row('p', 9)], { order: 'used', prevIds: ['a', 'b', 'c'], wasOlder: (id) => 'op'.includes(id) }), 'nabcpo', 'out of the Older fold');
});

test('by name: as people read numbers and capitals, with the last used first among the same', () => {
  const rows = [row('1', 1, { name: 'Pier 10' }), row('2', 1, { name: 'pier 9' }), row('3', 1, { name: 'Ärger' }), row('4', 1, { name: 'boat' }), row('5', 2, { name: 'Boat' })];
  assert.equal(order(rows, { order: 'name', prevIds: ['1', '2'] }), '35421');
});

test('by hand: where each was put; one never moved goes on top', () => {
  const places = { a: 2, b: 0 };
  assert.equal(order([row('a', 9), row('b', 1), row('n', 5), row('m', 7)], { order: 'hand', prevIds: ['a'], placeOf: (id) => places[id] }), 'mnba');
});

test('rows with the same name, and those never moved by hand, stay as they were drawn when one of them is used', () => {
  const prevIds = ['a', 'b', 'c'];
  const rows = [row('a', 1, { name: 'same' }), row('b', 2, { name: 'Same' }), row('c', 9, { name: 'same', pri: 2 })];
  assert.equal(order(rows, { order: 'name', prevIds }), 'abc');
  assert.equal(order(rows, { order: 'hand', prevIds }), 'abc');
  assert.equal(order([...rows, row('n', 0, { name: 'same' })], { order: 'hand', prevIds, placeOf: (id) => ({ a: 0 })[id] }), 'nbca', 'a new one goes on top');
  assert.equal(order(rows, { order: 'name' }), 'cba', 'sorted anew');
});

test('orderFolders: by name, and a group of folders at its own name with its folders in it', () => {
  const names = { 1: 'web/shop', 2: 'apps/zoo', 3: 'libs/log 10', 4: 'libs/log 9' };
  const by = (groups) => V.orderFolders([1, 2, 3, 4], (n) => names[n], groups && ((n) => groups[n])).join('');
  assert.equal(by(), '2431');
  assert.equal(by({ 1: 'Build', 3: 'Build' }), '2314');
});

test('shortLabels: the last part of a folder, and all of it where two end the same', () => {
  const labels = new Map([['/1', 'apps/shop'], ['/2', 'tools/site'], ['/3', 'work/site'], ['/4', 'Scratch']]);
  assert.deepEqual([...V.shortLabels(labels).values()], ['shop', 'tools/site', 'work/site', 'Scratch']);
});

test('withShown: a session the order does not hold comes first, one with a new id goes to its old place', () => {
  assert.deepEqual(H.withShown([], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(H.withShown(['a', 'x', 'b'], ['n', 'b', 'a']), ['n', 'a', 'x', 'b'], 'x is not on screen, and keeps its place');
  assert.deepEqual(H.withShown(['a', 'old', 'b'], ['a', 'new', 'b'], (id) => (id === 'new' ? ['older', 'old'] : [])), ['a', 'new', 'old', 'b']);
  assert.deepEqual(H.withShown(['a', 'old', 'b'], ['a', 'new', 'old', 'b'], (id) => (id === 'new' ? ['old'] : [])), ['a', 'new', 'old', 'b'], 'both on screen, as in Today');
});

test('moved: before or after another one; nothing happens for one that is not there', () => {
  const abc = ['a', 'b', 'c'];
  assert.deepEqual(H.moved(abc, 'c', 'a', false), ['c', 'a', 'b']);
  assert.deepEqual(H.moved(abc, 'a', 'b', true), ['b', 'a', 'c']);
  assert.deepEqual(H.moved(abc, 'a', 'c', true), ['b', 'c', 'a']);
  for (const [id, over] of [['a', 'a'], ['x', 'a'], ['a', 'x']]) assert.equal(H.moved(abc, id, over, true), abc);
});

test('between two cards the nearest one counts, and over the first and under the last these', () => {
  const cards = [{ top: 10, bottom: 50 }, { top: 55, bottom: 90 }];
  assert.deepEqual([0, 30, 51, 52.5, 54, 70, 200].map((y) => H.nearest(cards, y)), [0, 0, 0, 0, 1, 1, 1]);
});

test('trimmed: what is in the list stays, the ones that are gone go first', () => {
  const worth = (id) => ({ g: 0, o: 1, l: 2 })[id[0]];
  const ids = ['l1', 'g1', 'o1', 'g2', 'o2', 'l2'];
  assert.equal(H.trimmed(ids, 6, worth), ids);
  assert.deepEqual(H.trimmed(ids, 5, worth), ['l1', 'g1', 'o1', 'o2', 'l2'], 'from the end');
  assert.deepEqual(H.trimmed(ids, 3, worth), ['l1', 'o1', 'l2']);
  assert.deepEqual(H.trimmed(ids, 1, worth), ['l1', 'l2']);
});

test('heldSigns: under the pointer the signs stay, and a new one goes to the end', () => {
  const nowOf = (id) => ({ old: 'new' })[id];
  assert.deepEqual(heldSigns(['a', 'b', 'c'], ['n', 'c', 'a'], nowOf), ['a', 'b', 'c', 'n']);
  assert.deepEqual(heldSigns(['a', 'old', 'c'], ['a', 'new', 'c'], nowOf), ['a', 'new', 'c'], 'after a /clear');
  assert.deepEqual(heldSigns(['new', 'old'], ['new'], nowOf), ['new', 'old']);
});

test('the letters of a sign in the strip', () => {
  assert.deepEqual(['Fix the checkout', 'deploy', '/clear', '  «Über» 2 Dinge', 'x', '', '…'].map(initials), ['FT', 'DE', 'CL', 'Ü2', 'X', '?', '?']);
});

test('a row that names its folder has the color of the project, once that has one', () => {
  const { cut, load } = require('../test-support/source-cut');
  const hues = { '/w/a': 3 };
  const make = () => ({ dataset: {}, classList: { add() {} }, querySelector: () => ({ after() {} }) });
  const { rowWithFolder } = load(cut('public/list-views.js', '  function rowWithFolder(', '  function buildStateGroup('), {
    file: 'public/list-views.js', globals: { window: { ActiveTop: { dye: (el, path) => { if (hues[path]) el.dataset.hue = String(hues[path]); } } }, document: { createElement: make }, buildSessionItem: make } });
  assert.deepEqual([rowWithFolder({}, 'a', '/w/a').dataset.hue, rowWithFolder({}, 'b', '/w/b').dataset.hue], ['3', undefined]);
});
