'use strict';
// A project whose sessions are all older ones: a click on its name shows them right
// under it (public/sidebar.js, openHere), and the list stays where it is.

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPage } = require('../test-support/list-page');
const { cut, load } = require('../test-support/source-cut');
const SidebarModel = require('../public/sidebar-model');
const { openHere } = SidebarModel;

const HOUR = 3600000;
const now = Date.now();
/** Sessions by their names, each used an hour before the one in front of it. */
const project = (projectPath, names, { from = 1, ...more } = {}) => ({
  projectPath, sessions: names.map((sessionId, i) => ({ sessionId, modified: new Date(now - (from + i) * HOUR).toISOString() })), ...more,
});
const LIVE = project('/w/live', ['run', 'old1', 'old2'], { from: 0 });
const SHOP = project('/w/shop', ['a', 'b', 'c', 'd', 'e'], { from: 10 });
const DOCS = project('/w/docs', ['x'], { from: 20 });
const TREE = '/w/shop/.claude/worktrees/fix';
const head = (path) => 'ph-' + folderId(path);
const folderId = (path) => 'project-' + path.replace(/[^a-zA-Z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16) + '_');
const moreOf = (path) => 'here-more-' + folderId(path);

/** Three projects: one with a session that runs, two with older ones only. */
function boot({ projects = [LIVE, SHOP, DOCS], ...more } = {}) {
  const page = listPage({ projects, activePtyIds: new Set(['run']), ...more });
  /** Whatever was done: no id twice, and with the fold open each session has one row or is behind a line that counts it. */
  page.sound = () => {
    const ids = page.ids();
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'an id that is there twice');
  };
  return page;
}
const headers = (page) => page.lines().filter((line) => /^(live|shop|docs)$/.test(line));

test('a click opens the project where it is: nothing scrolls, no project moves, and the fold stays closed', () => {
  const page = boot();
  const closed = ['live', '  run', 'shop', 'docs', 'Older · 8 sessions in 3 folders'];
  assert.deepEqual(page.lines(), closed);
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines(), ['live', '  run', 'shop', '  a', '  b', '  c', '  2 more', 'docs', 'Older · 3 sessions in 2 folders']);
  assert.equal(page.scrolls, 0);
  assert.equal(page.byId(head('/w/shop')).getAttribute('aria-expanded'), 'true');
  page.sound();
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines(), closed, 'the second click closes it');
  assert.equal(page.byId(head('/w/shop')).getAttribute('aria-expanded'), 'false');
  assert.equal(page.scrolls, 0);
});

test('the line at its end shows the rest in place too, and takes them away again', () => {
  const page = boot();
  page.click(head('/w/shop'));
  page.click(moreOf('/w/shop'));
  assert.deepEqual(page.lines(), ['live', '  run', 'shop', '  a', '  b', '  c', '  d', '  e', '  Show fewer', 'docs', 'Older · 3 sessions in 2 folders']);
  page.click(moreOf('/w/shop'));
  assert.deepEqual(page.lines().slice(2, 8), ['shop', '  a', '  b', '  c', '  2 more', 'docs']);
  page.click(moreOf('/w/shop'));
  assert.equal(page.scrolls, 0);
  page.click(head('/w/shop'));
  page.click(head('/w/shop'));
  assert.ok(page.lines().includes('  2 more'), 'opened again it begins with the newest');
});

test('a project that is opened asks for a row of it to be in view, and nothing else does', () => {
  const page = boot({ projects: [LIVE, SHOP, project('/w/few', ['f1', 'f2', 'f3'], { from: 30 })] });
  page.click(head('/w/shop'));
  assert.deepEqual(page.shownUnder, [head('/w/shop')]);
  page.click(moreOf('/w/shop'));
  page.click(moreOf('/w/shop'));
  page.click(head('/w/shop'));
  assert.deepEqual(page.shownUnder, [head('/w/shop')], 'not the line, nor the click that closes it');
  page.click(head('/w/few'));
  assert.equal(page.byId(moreOf('/w/few')), null, 'as many as the setting says: there is nothing to show or to take away');
});

test('with the Older fold open no session has two rows, and the fold goes when it is empty', () => {
  const page = boot({ projects: [SHOP, DOCS] });
  page.click(page.list.querySelector('.older-fold-head').id = 'the-fold');
  const inFold = () => page.list.querySelector('#older-fold')?.querySelectorAll('.session-item').map((row) => row.id) ?? null;
  assert.deepEqual(inFold(), ['si-a', 'si-b', 'si-c', 'si-x']);
  page.click(head('/w/shop'));
  assert.deepEqual(inFold(), ['si-x']);
  assert.match(page.list.querySelector('.older-fold-head').textContent, /Older · 1 session in 1 folder/);
  page.sound();
  page.click(head('/w/docs'));
  assert.equal(inFold(), null);
  assert.deepEqual(page.lines(), ['shop', '  a', '  b', '  c', '  2 more', 'docs', '  x']);
  page.click(head('/w/shop'));
  assert.deepEqual(inFold(), ['si-a', 'si-b', 'si-c']);
  page.sound();
});

test('under the pointer too the fold goes with its last session, and is back when the project is closed', () => {
  for (const olderFoldOpen of ['0', '1']) {
    const page = boot({ projects: [SHOP], storage: { olderFoldOpen } });
    page.over(true);
    page.click(head('/w/shop'));
    assert.deepEqual(page.lines(), ['shop', '  a', '  b', '  c', '  2 more']);
    page.click(head('/w/shop'));
    assert.deepEqual(page.lines().slice(0, 2), ['shop', 'Older · 5 sessions in 1 folder']);
    page.sound();
    const shown = page.lines();
    page.over(false);
    assert.deepEqual(page.lines(), shown);
  }
});

test('a session that runs since a moment keeps its row in the fold under the pointer', () => {
  const page = boot({ projects: [SHOP, DOCS], storage: { olderFoldOpen: '1' } });
  page.over(true);
  page.context.activePtyIds.add('x');
  page.click(head('/w/shop'));
  assert.ok(page.lines().some((line) => line.trim() === 'x'));
  page.sound();
});

test('a worktree with a star whose sessions are behind the line is closed, and a click on it shows them', () => {
  const page = boot({ projects: [SHOP, project(TREE, ['t1', 't2'], { from: 90 })], ProjectStars: { has: (path) => path === TREE, first: (paths) => paths } });
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines(), ['shop', '  a', '  b', '  c', '  fix', '  4 more']);
  assert.equal(page.byId(head(TREE)).getAttribute('aria-expanded'), 'false');
  page.click(head(TREE));
  assert.deepEqual(page.lines(), ['shop', '  a', '  b', '  c', '  d', '  e', '  fix', '    t1', '    t2', '  Show fewer']);
  assert.equal(page.byId(head(TREE)).getAttribute('aria-expanded'), 'true');
  page.sound();
});

test('what is opened in place lowers no row of the list', () => {
  const runs = project('/w/live', ['r1', 'r2', 'r3', 'r4'], { from: 0 });
  // With a star it stands over the rows that count.
  const page = boot({
    projects: [runs, SHOP, project(TREE, ['t1'], { from: 5 })], activePtyIds: new Set(['r1', 'r2', 'r3', 'r4']),
    ProjectStars: { has: (path) => path === '/w/shop', first: (paths) => paths },
  });
  const heightNow = () => {
    let px = null;
    const fold = page.list.querySelector('.older-fold-head');
    if (fold) fold.offsetHeight = 0;
    Object.assign(page.list, { clientHeight: 22 + 2 * 25 + 4 * 30, style: { getPropertyValue: () => '', setProperty: (_name, value) => { px = value; } } });
    load(cut('public/sidebar-layout.js', 'function fitRows(', '/**\n * After every render'), {
      file: 'public/sidebar-layout.js', globals: { window: {}, FOLDER_UNDER_PX: 300, UNDER_NAME_PX: 12, countLinePx: () => 22, sidebarList: page.list, SidebarModel, SidebarMotion: page.context.SidebarMotion },
    }).fitRows();
    return px;
  };
  assert.equal(heightNow(), '30px');
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines().slice(0, 6), ['shop', '  a', '  b', '  fix', '    t1', '  3 more']);
  assert.equal(heightNow(), '30px');
});

test('the order by hand has no place for a session that is opened in place', () => {
  const page = boot();
  page.click(head('/w/shop'));
  const stored = {};
  const { ListHand } = load(cut('public/list-hand.js', '(function () {'), {
    file: 'public/list-hand.js',
    globals: {
      document: page.page.document, sessionSignals: new Map(), sessionMap: new Map(),
      localStorage: { getItem: () => null, setItem: (key, value) => { stored[key] = value; } },
      window: { addEventListener() {}, ListViews: { now: () => ({ order: 'hand' }) }, SessionChains: { partsOf: () => [] } },
    },
  }).window;
  ListHand.begin();
  assert.deepEqual(JSON.parse(stored.sessionHandOrder), ['run']);
  assert.deepEqual(['si-run', 'si-a'].map((id) => ListHand.canPlace(page.byId(id))), [true, false]);
});

test('it is open after a redraw and after a reload of the window, and stored for this window only', () => {
  const page = boot();
  page.click(head('/w/shop'));
  const open = page.lines();
  page.draw();
  assert.deepEqual(page.lines(), open);
  assert.deepEqual(boot({ storage: page.storage }).lines(), open, 'the same window, loaded again');
  assert.deepEqual(boot().lines().slice(2, 4), ['shop', 'docs'], 'another window');
});

test('sessions that are only in a worktree stand under its name; all of them together are as many as the setting says', () => {
  const tree = (names, from) => project(TREE, names, { from });
  const alone = boot({ projects: [LIVE, project('/w/shop', []), tree(['t1', 't2'], 5)] });
  assert.deepEqual(headers(alone), ['live', 'shop']);
  alone.click(head('/w/shop'));
  assert.deepEqual(alone.lines(), ['live', '  run', 'shop', '  fix', '    t1', '    t2', 'Older · 2 sessions in 1 folder']);
  assert.equal(alone.scrolls, 0);
  alone.click(head(TREE));
  assert.deepEqual(alone.lines().slice(2, 4), ['shop', '  fix'], 'folded like any worktree');
  alone.draw();
  assert.deepEqual(alone.lines().slice(2, 4), ['shop', '  fix'], 'also after a redraw');

  const both = boot({ projects: [SHOP, tree(['t1', 't2'], 11)] });
  both.click(head('/w/shop'));
  assert.deepEqual(both.lines(), ['shop', '  a', '  b', '  fix', '    t1', '  4 more']);
  both.click(moreOf('/w/shop'));
  assert.deepEqual(both.lines(), ['shop', '  a', '  b', '  c', '  d', '  e', '  fix', '    t1', '    t2', '  Show fewer']);
  both.sound();
  const beyond = boot({ projects: [SHOP, tree(['t1'], 30)] });
  beyond.click(head('/w/shop'));
  assert.deepEqual(beyond.lines(), ['shop', '  a', '  b', '  c', '  3 more'], 'a worktree none of whose sessions are shown has no line');
});

test('a closed worktree in an open project opens in place too', () => {
  const page = boot({ projects: [LIVE, project('/w/live/.claude/worktrees/fix', ['t1', 't2', 't3', 't4'], { from: 5 })] });
  const tree = '/w/live/.claude/worktrees/fix';
  page.click(head(tree));
  assert.deepEqual(page.lines(), ['live', '  run', '  fix', '    t1', '    t2', '    t3', '    1 more', 'Older · 2 sessions in 1 folder']);
  page.click(moreOf(tree));
  assert.deepEqual(page.lines().slice(2, 7), ['  fix', '    t1', '    t2', '    t3', '    t4']);
  page.click(head(tree));
  assert.deepEqual(page.lines(), ['live', '  run', '  fix', 'Older · 6 sessions in 2 folders']);
  assert.equal(page.scrolls, 0);
});

test('a search shows what it finds, and after it the project is open as before', () => {
  const page = boot();
  page.click(head('/w/shop'));
  const open = page.lines();
  page.context.searchMatchIds = new Set(['a', 'd', 'x']);
  page.draw();
  assert.deepEqual(page.lines(), ['shop', '  a', '  d', 'docs', '  x']);
  page.sound();
  page.context.searchMatchIds = null;
  page.draw();
  assert.deepEqual(page.lines(), open);
  page.context.showRunningOnly = true;
  page.draw();
  assert.deepEqual(page.lines(), ['live', '  run']);
  page.context.showRunningOnly = false;
  page.draw();
  assert.deepEqual(page.lines(), open);
});

test('one of its sessions starts: the project stays where it was opened, the others under it until it is folded', () => {
  const page = boot({ projects: [SHOP, LIVE, DOCS] });
  assert.deepEqual(headers(page), ['live', 'shop', 'docs'], 'the one with a running session is first');
  page.click(head('/w/shop'));
  page.context.activePtyIds.add('b');
  page.draw();
  assert.deepEqual(page.lines(), ['live', '  run', 'shop', '  b', '  a', '  c', '  d', '  1 more', 'docs', 'Older · 3 sessions in 2 folders']);
  page.sound();
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines().slice(0, 4), ['live', '  run', 'shop', 'docs'], 'folded it does not go away either');
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines().slice(0, 5), ['live', '  run', 'shop', '  b', 'docs']);
  assert.equal(page.lines().at(-1), 'Older · 7 sessions in 3 folders');
});

test('a session was started from it and the pointer is still there: the next click folds it, the one after opens it', () => {
  const page = boot();
  page.over(true);
  page.click(head('/w/docs'));
  page.context.activePtyIds.add('x');
  page.draw();
  const isOpen = () => [page.lines().includes('  x'), page.byId(head('/w/docs')).getAttribute('aria-expanded')];
  assert.deepEqual(isOpen(), [true, 'true']);
  page.click(head('/w/docs'));
  assert.deepEqual(isOpen(), [false, 'false']);
  page.click(head('/w/docs'));
  assert.deepEqual(isOpen(), [true, 'true']);
});

test('under the pointer what was clicked shows at once, and every other project keeps its place until it leaves', () => {
  const page = boot({ storage: { olderFoldOpen: '1' } });
  page.over(true);
  page.context.activePtyIds.add('x');    // docs would go up to the open ones
  page.click(head('/w/shop'));
  assert.deepEqual(headers(page).slice(0, 3), ['live', 'shop', 'docs']);
  assert.deepEqual(page.lines().slice(2, 7), ['shop', '  a', '  b', '  c', '  2 more']);
  page.sound();
  page.click(moreOf('/w/shop'));
  assert.deepEqual(page.lines().slice(2, 8), ['shop', '  a', '  b', '  c', '  d', '  e']);
  page.context.activePtyIds.add('b');    // the one just opened from there
  page.draw();
  assert.deepEqual(page.lines().slice(2, 8), ['shop', '  a', '  b', '  c', '  d', '  e']);
  page.sound();
  page.click(head('/w/shop'));
  page.sound();
  page.over(false);
  assert.deepEqual(headers(page).slice(0, 3), ['live', 'docs', 'shop'], 'shop stays where it was opened');
  page.sound();
});

test('Enter and Right open it, Left and Enter close it, and the keyboard stays on its name', () => {
  const page = boot();
  const name = page.byId(head('/w/shop'));
  name.matches = ((matches) => (list) => list === ':focus-visible' || matches.call(name, list))(name.matches);
  const at = () => page.page.document.activeElement;
  const isOpen = () => page.lines().includes('  a');
  name.focus();
  for (const [key, open] of [['Enter', true], ['Enter', false], ['ArrowRight', true], ['ArrowLeft', false]]) {
    page.page.press(key);
    assert.equal(isOpen(), open, key);
    assert.equal(at().id || head('/w/shop'), head('/w/shop'), key);
    page.byId(head('/w/shop')).focus();
  }
  assert.equal(page.scrolls, 0);
});

test('Fold all closes it, and it counts as something to fold', () => {
  const page = boot();
  page.context.FoldAll.setGroups(true);
  assert.equal(page.context.FoldAll.groups().open, false);
  page.click(head('/w/shop'));
  assert.equal(page.context.FoldAll.groups().open, true);
  page.context.FoldAll.setGroups(true);
  assert.deepEqual(page.lines(), ['live', 'shop', 'docs', 'Older · 8 sessions in 3 folders']);
});

test('with the list by state a folder is there for its task: it opens in place with what has no header there', () => {
  const tasks = [{ run: { running: true } }];
  const page = boot({
    projects: [LIVE, { ...project('/w/shop', []), tasks }, project(TREE, ['t1', 't2'])],
    ListViews: { now: () => ({ group: 'state', order: 'used' }), sorted: (_group, sessions) => sessions, refold() {}, build: () => [] },
  });
  assert.deepEqual(headers(page), ['shop']);
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines(), ['shop', '  fix', '    t1', '    t2', 'Older · 2 sessions in 1 folder']);
});

test('a project with a star and no session says so, and does not open the fold', () => {
  const page = boot({ projects: [project('/w/shop', []), DOCS], ProjectStars: { has: (path) => path === '/w/shop', first: (paths) => paths } });
  page.click(head('/w/shop'));
  assert.deepEqual(page.lines(), ['shop', '  no sessions', 'docs', 'Older · 1 session in 1 folder']);
});

test('openHere: the newest over all folders, whatever their age, and how many are left out', () => {
  const folders = [SHOP, DOCS].map(({ projectPath: path, sessions }) => ({ path, sessions }));
  const shown = (options) => { const { rows, more } = openHere(folders, options); return [[...rows].map(([path, own]) => [path, own.map((s) => s.sessionId).join('')]), more]; };
  assert.deepEqual(shown({ visibleSessionCount: 2 }), [[['/w/shop', 'ab']], 4]);
  assert.deepEqual(shown({ visibleSessionCount: 10 }), [[['/w/shop', 'abcde'], ['/w/docs', 'x']], 0]);
  assert.deepEqual(shown({ visibleSessionCount: 1, all: true })[1], 0);
  const fewer = (options) => openHere(folders, options).fewer;
  assert.deepEqual([fewer({ visibleSessionCount: 5 }), fewer({ visibleSessionCount: 5, all: true }), fewer({ visibleSessionCount: 6, all: true })], [false, true, false]);
});
