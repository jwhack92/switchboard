'use strict';
// Groups of folders: what main keeps of them (folder-groups.js), and what the
// page works out from that (public/folder-groups.js). How they are drawn is in the
// stand-in scenario `groups`.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFolderGroups, cleanGroups } = require('../folder-groups');
const { createProjectOrder } = require('../project-order');

function store(order = ['a', 'b', 'c', 'd', 'e']) {
  const rows = new Map([['sidebarProjectOrder', { v: 1, order }]]);
  const sent = [];
  const parts = { getSetting: (key) => structuredClone(rows.get(key)), setSetting: (key, value) => rows.set(key, structuredClone(value)), broadcast: (...args) => sent.push(args) };
  const projectOrder = createProjectOrder(parts);
  let n = 0;
  const groups = createFolderGroups({ ...parts, projectOrder, newId: () => 'g' + ++n });
  const put = (folders, group, next) => groups.change({ type: 'place', folders, group, next });
  return { rows, sent, groups, put, projectOrder, change: groups.change,
    order: () => projectOrder.get().join(''),
    has: () => groups.get().map(({ name, folders }) => `${name}: ${[...folders].sort().join('')}`).join(', ') };
}

test('one folder dropped on another makes a group at the place of the other', () => {
  const s = store();
  const { groups, order } = s.put(['d', 'a'], { name: ' My   shop ' });
  assert.deepEqual(groups, [{ id: 'g1', name: 'My shop', folders: ['d', 'a'], folded: false }]);
  assert.equal(order.join(''), 'bcdae');
  assert.deepEqual(s.sent.map(([channel]) => channel), ['project-order', 'folder-groups']);
});

test('main says what stood there before, for Undo: the window that asks can be behind', () => {
  const s = store();
  const { before, order } = s.change({ type: 'order', path: 'd', before: 'a' });
  assert.deepEqual([before, order.join('')], [{ groups: [], order: ['a', 'b', 'c', 'd', 'e'] }, 'dabce']);
  const next = s.put(['e'], { name: 'Shop' });
  assert.deepEqual([next.before.order.join(''), next.before.groups, s.has()], ['dabce', [], 'Shop: e']);
  assert.equal(s.change({ type: 'order', path: 'gone', before: 'a' }).order.join(''), next.order.join(''), 'one that is not in the order moves nothing');
});

test('a move is undone with the groups and the order, but not once something else was moved', () => {
  const s = store();
  s.put(['a', 'b'], { name: 'Shop' });
  const state = () => ({ groups: s.groups.get(), order: s.projectOrder.get() });
  for (const move of [() => s.put(['b'], null, { path: 'e', after: true }), () => s.put(['a', 'e'], { name: 'Two' }), () => s.projectOrder.move('d', 'a')]) {
    const before = state();
    move();
    const after = state();
    assert.notDeepEqual(after, before);
    s.projectOrder.sync(['new', ...after.order]);    // a folder that came since stays in front
    s.change({ type: 'fold', ids: ['g1'], folded: true });
    assert.equal(s.change({ type: 'back', before, after }).stale, false);
    assert.deepEqual([s.projectOrder.get(), s.has()], [['new', ...before.order], 'Shop: ab']);
    assert.equal(s.groups.get()[0].folded, true, 'folded meanwhile');
    s.change({ type: 'fold', ids: ['g1'], folded: false });
    s.projectOrder.set(before.order);
  }
  const before = state();
  s.projectOrder.move('d', 'a');
  const after = state();
  s.projectOrder.move('e', 'c');
  const now = state();
  assert.equal(s.change({ type: 'back', before, after }).stale, true);
  assert.deepEqual(state(), now);
  s.change({ type: 'back' });
  s.change({ type: 'back', before: { order: 'x', groups: 3 }, after: null });
  assert.deepEqual(state(), now, 'nonsense from the page changes nothing');
});

test('a folder joins at the end of a group, or beside one of it; a name that is there is that group', () => {
  const s = store();
  s.put(['a'], { name: 'Shop' });
  s.put(['d'], { name: 'shop' });
  assert.equal(s.has(), 'Shop: ad');
  assert.equal(s.order(), 'adbce');
  s.put(['e'], { id: 'g1' }, { path: 'd', after: false });
  assert.equal(s.order(), 'aedbc');
  assert.equal(s.has(), 'Shop: ade');
});

test('a folder that leaves goes behind the group, or where it was dropped; the last one takes the group with it', () => {
  const s = store();
  s.put(['a', 'b', 'c'], { name: 'Shop' });
  s.put(['a'], null);
  assert.equal(s.order(), 'bcade');
  s.put(['b'], null, { path: 'e', after: true });
  assert.equal(s.order(), 'cadeb');
  s.put(['c'], null);
  assert.deepEqual(s.groups.get(), []);
  assert.equal(s.order(), 'cadeb');
});

test('a folder is in one group: it leaves the other', () => {
  const s = store();
  s.put(['a', 'b'], { name: 'Shop' });
  s.put(['c'], { name: 'Tools' });
  s.put(['b'], { name: 'Tools' });
  assert.equal(s.has(), 'Shop: a, Tools: bc');
  assert.equal(s.order(), 'acbde');
});

test('a group moves whole, beside a folder or beside another group, and never into it', () => {
  const s = store();
  s.put(['a', 'b'], { name: 'Shop' });
  s.put(['d', 'e'], { name: 'Tools' });
  s.change({ type: 'move', id: 'g1', next: { path: 'c', after: true } });
  assert.equal(s.order(), 'cabde');
  s.change({ type: 'move', id: 'g1', next: { group: 'g2', after: true } });
  assert.equal(s.order(), 'cdeab');
  s.change({ type: 'move', id: 'g1', next: { group: 'g2', after: false } });
  assert.equal(s.order(), 'cabde');
  s.put(['c'], null, { group: 'g1', after: true });
  assert.equal(s.order(), 'abcde');
  // Beside something that is gone by now, and a group that is: nothing moves.
  s.change({ type: 'move', id: 'g9', next: { path: 'c' } });
  s.put(['c'], { id: 'g9' });
  assert.equal(s.order(), 'abcde');
  assert.equal(s.has(), 'Shop: ab, Tools: de');
});

test('dissolved, the folders stay where they are, and Undo brings back all that is not in another group by now', () => {
  const s = store();
  s.put(['a', 'b', 'c'], { name: 'Shop' });
  s.change({ type: 'fold', ids: ['g1'], folded: true });
  const [before] = s.groups.get();
  s.change({ type: 'dissolve', id: 'g1' });
  assert.deepEqual(s.groups.get(), []);
  assert.equal(s.order(), 'abcde');
  s.change({ type: 'restore', group: before });
  assert.deepEqual(s.groups.get(), [before]);
  s.change({ type: 'dissolve', id: 'g1' });
  s.put(['b'], { name: 'Tools' });
  s.change({ type: 'restore', group: before });
  assert.equal(s.has(), 'Tools: b, Shop: ac');
});

test('a group is renamed, but not to the name of another one or to nothing', () => {
  const s = store();
  s.put(['a'], { name: 'Shop' });
  s.put(['b'], { name: 'Tools' });
  s.change({ type: 'rename', id: 'g1', name: 'Store' });
  assert.equal(s.change({ type: 'rename', id: 'g1', name: 'TOOLS' }).taken, true);
  s.change({ type: 'rename', id: 'g1', name: '  ' });
  assert.equal(s.has(), 'Store: a, Tools: b');
  s.change({ type: 'rename', id: 'g1', name: 'STORE' });
  assert.equal(s.has(), 'STORE: a, Tools: b');
  assert.equal(s.groups.change({ type: 'rename', id: 'g1', name: 'x'.repeat(200) }).groups[0].name.length, 60);
});

test('what changes nothing is neither saved nor told, and what comes damaged is left out', () => {
  const s = store();
  s.put(['a', 'b'], { name: 'Shop' });
  s.sent.length = 0;
  s.put(['b'], { id: 'g1' });
  s.change({ type: 'fold', ids: ['g1'], folded: false });
  for (const action of [null, {}, { type: 'place' }, { type: 'place', folders: ['a'], group: { name: ' ' } }, { type: 'restore' }, { type: 'dissolve', id: 'x' }, { type: 'fold' }, { type: 'fold', ids: ['x'], folded: true }]) s.change(action);
  assert.deepEqual(s.sent, []);
  for (const stored of [null, [], { v: 2, groups: [] }, { v: 1, groups: 'x' }, { v: 1, groups: [null, {}, { id: 'a b', name: 'x', folders: ['a'] }, { id: 'g', name: 'x', folders: [3] }] }]) {
    assert.deepEqual(cleanGroups(stored), []);
  }
  const twice = cleanGroups({ v: 1, groups: [{ id: 'g', name: 'x', folders: ['C:\\w\\a', 'c:/w/A'] }, { id: 'h', name: 'y', folders: ['C:/w/a', 'b'] }] });
  assert.deepEqual(twice.map((group) => group.folders), [['C:\\w\\a'], ['b']]);
});

test('all groups fold in one go, and the windows are told once', () => {
  const s = store();
  s.put(['a'], { name: 'Shop' });
  s.put(['c'], { name: 'Tools' });
  s.sent.length = 0;
  s.change({ type: 'fold', ids: ['g1', 'g2'], folded: true });
  assert.deepEqual(s.groups.get().map(({ folded }) => folded), [true, true]);
  assert.deepEqual(s.sent.map(([channel]) => channel), ['folder-groups']);
});

test('Undo after the name was given to another group: the folders join that one, and no name is there twice', () => {
  const s = store();
  s.put(['a', 'b', 'd'], { name: 'Shop' });
  const [before] = s.groups.get();
  s.change({ type: 'dissolve', id: 'g1' });
  s.put(['c'], { name: 'shop' });
  s.put(['d'], { name: 'Tools' });
  s.change({ type: 'restore', group: before });
  assert.equal(s.has(), 'shop: abc, Tools: d');
});

test('folders of a group that were moved apart, after dissolving it or in an older version of the app, stand together again', () => {
  const s = store([...'abcdef']);
  s.put(['a', 'b'], { name: 'Shop' });
  const [before] = s.groups.get();
  s.change({ type: 'dissolve', id: 'g1' });
  s.projectOrder.move('b', null);
  s.change({ type: 'restore', group: before });
  assert.equal(s.order(), 'abcdef');
  // An older version moves each folder by itself. What is dropped behind the group then lands right behind it.
  s.projectOrder.move('b', null);
  assert.equal(s.order(), 'acdefb');
  s.put(['e'], null, { group: 'g1', after: true });
  assert.equal(s.order(), 'abecdf');
});

test('beside what is not of the group, a worktree with a place of its own or a folder that joined another group meanwhile, no group is torn', () => {
  const s = store(['w', 'a', 'b', 'c', 'd', 'e']);
  s.put(['c', 'd'], { name: 'Shop' });
  s.put(['a'], { id: 'g1' }, { path: 'w', after: true });
  assert.equal(s.order(), 'wbcdae');
  s.put(['b'], null, { path: 'd', after: false });
  assert.equal(s.order(), 'wbcdae');
  s.put(['e'], null, { path: 'c', after: true });
  assert.equal(s.order(), 'wbcdae');
  assert.equal(s.has(), 'Shop: acd');
});

test('a worktree whose repository is not in the list lands where it is dropped, and goes where its group goes', () => {
  const [repo, tree] = ['/r', '/r/.claude/worktrees/w'];
  const s = store([tree, 'a', repo, 'b', 'c']);
  s.put([tree], { name: 'Shop' }, { path: 'b', after: true });
  assert.deepEqual(s.groups.get()[0].folders, [repo]);
  assert.deepEqual(s.projectOrder.get(), ['a', 'b', tree, repo, 'c']);
  s.change({ type: 'move', id: 'g1', next: { path: 'a', after: false } });
  assert.deepEqual(s.projectOrder.get(), [tree, repo, 'a', 'b', 'c']);
  s.put([tree], null, { path: 'c', after: false });
  assert.deepEqual(s.projectOrder.get(), ['a', 'b', tree, repo, 'c']);
  assert.deepEqual(s.groups.get(), []);
});

test('a name is cut between two characters and has something to see, and the same letters are the same name', () => {
  const s = store();
  const name = (text) => s.put(['a'], { name: text }).groups[0]?.name;
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
  assert.equal(name('x'.repeat(59) + family), 'x'.repeat(59));
  assert.equal(name(family), family);
  for (const unseen of ['\u200B', '\u202E \u2069', '\uFEFF', '\u3164']) assert.equal(name(unseen), family);
  s.put(['b'], { name: 'Caf\u00E9' });
  s.put(['c'], { name: 'Cafe\u0301' });
  assert.equal(s.groups.get().at(-1).folders.join(''), 'bc');
});

test('whatever is done, the folders of a group stand together and each folder is in the order once', () => {
  let seed = 7;
  const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const all = [...'abcdefghijkl'];
  const s = store(all);
  for (let i = 0; i < 600; i++) {
    const groups = s.groups.get();
    const id = groups.length ? groups[pick(groups.length)].id : 'g0';
    const next = [undefined, { path: all[pick(12)], after: !!pick(2) }, { group: id, after: !!pick(2) }][pick(3)];
    // As the page asks: beside a folder means into the group of that folder.
    const over = next?.path && groups.find((group) => group.folders.includes(next.path));
    const kind = pick(6);
    if (kind === 0) s.change({ type: 'dissolve', id });
    else if (kind === 1 && !over) s.change({ type: 'move', id, next: next?.group === id ? undefined : next });
    else if (kind > 1) s.put([all[pick(12)]], next?.path ? over && { id: over.id } : [null, { name: 'n' + pick(4) }][pick(2)], next?.path ? next : undefined);
    const order = s.order();
    assert.equal([...order].sort().join(''), all.join(''));
    for (const { name, folders } of s.groups.get()) {
      const at = folders.map((path) => order.indexOf(path)).sort((a, b) => a - b);
      assert.equal(at.at(-1) - at[0], at.length - 1, `${name} (${folders}) in ${order} after step ${i}`);
    }
  }
});

// --- The page's part, which has main's groups and no page ---

Object.assign(globalThis, require('../public/worktree-groups'));
const Page = require('../public/folder-groups');
const drawn = (paths, closed = []) => Page.arrange(paths.map((path) => ({ path, closed: closed.includes(path) })), ({ path }) => path)
  .map(({ item, group, items }) => (item ? item.path : `${group.name}(${items.map(({ path }) => path).join(' ')})`)).join(' ');

test('a group stands where its first folder does; a worktree goes with its repository, drawn or not', () => {
  Page.take([]);
  assert.equal(drawn(['/a', '/b']), '/a /b');
  Page.take([{ id: 'g', name: 'Shop', folders: ['/b', '/d'], folded: false }, { id: 'h', name: 'Gone', folders: ['/x'], folded: false }]);
  assert.equal(drawn(['/a', '/b', '/c', '/d']), '/a Shop(/b /d) /c');
  assert.equal(drawn(['/b/.claude/worktrees/w', '/a', '/d']), '/a Shop(/b/.claude/worktrees/w /d)', 'the worktree has a place of its own in the order');
  assert.equal(drawn(['/b/.claude/worktrees/w', '/a', '/d'], ['/d']), 'Shop(/b/.claude/worktrees/w /d) /a', 'open ones stand above the closed ones');
  Page.take([{ id: 'g', name: 'Shop', folders: ['C:\\W\\Shop'], folded: false }]);
  assert.equal(Page.nameOf('c:/w/shop/.claude/worktrees/x'), 'Shop');
  assert.equal(Page.nameOf(undefined), '');
});

test('a group with a folder that has a star stands with those, its other folders behind it', () => {
  Page.take([{ id: 'g', name: 'Shop', folders: ['/b', '/d', '/e'], folded: false }]);
  // As sidebar.js puts them: the ones with a star, the open ones, the closed ones.
  const withStar = (paths, closed, starred) => Page.arrange(paths.map((path) => ({ path, closed: closed.includes(path) })), ({ path }) => path, ({ path }) => starred.includes(path))
    .map(({ item, items }) => item?.path || items.map(({ path }) => path).join('')).join(' ');
  assert.equal(withStar(['/d', '/a', '/b', '/e'], ['/d', '/e'], ['/d']), '/d/b/e /a', 'also when that one is closed');
  assert.equal(withStar(['/c', '/d', '/a', '/b'], [], ['/c', '/d']), '/c /d/b /a');
  assert.equal(withStar(['/c', '/a', '/b', '/d'], ['/d'], ['/c']), '/c /a /b/d');
});

test('a drop: the middle of a header puts it in, the rest beside it, and the list says where nothing can go', () => {
  const mark = (y, more) => Page.dropMark({ y, height: 100, headHeight: 25, over: 'folder', moves: 'folder', ...more });
  assert.deepEqual([2, 12, 22, 40, 60].map((y) => mark(y)), ['before', 'into', 'before', 'before', 'after']);
  assert.deepEqual([2, 12, 22].map((y) => mark(y, { height: 25 })), ['before', 'into', 'after']);
  assert.equal(mark(12, { together: true }), 'before');
  assert.deepEqual([2, 12, 60].map((y) => mark(y, { sameKind: false })), [null, 'into', null]);
  assert.deepEqual([2, 12, 22].map((y) => mark(y, { over: 'group' })), ['before', 'into', 'into']);
  assert.equal(mark(22, { over: 'group', folded: true }), 'after');
  assert.equal(mark(12, { over: 'group', together: true }), null);
  assert.deepEqual([12, 60].map((y) => mark(y, { moves: 'group' })), ['before', 'after'], 'a group goes into nothing');
});

test('the name offered for two folders is what theirs have in common', () => {
  for (const [a, b, name] of [['web/shop-api', 'web/shop-web', 'shop'], ['Shop.Api', 'shop.web', 'Shop'], ['shop', 'shop-api', 'shop'], ['shopping', 'shop', ''], ['x/one', 'x/two', '']]) {
    assert.equal(Page.suggestName(a, b), name);
  }
});
