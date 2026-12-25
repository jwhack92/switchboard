'use strict';
// The sidebar draws a Claude worktree inside its project, on Windows too, and
// never loses one whose project is not drawn.

const test = require('node:test');
const assert = require('node:assert/strict');

const { nestWorktrees, worktreeName, repositoryOf, hiddenTest } = require('../public/worktree-groups');
const { projectsFolder } = require('../test-support/projects-folder');
const { cut, load } = require('../test-support/source-cut');

const project = (projectPath, ...ids) => ({
  projectPath, sessions: ids.map((sessionId) => ({ sessionId, modified: new Date().toISOString() })),
});
/** nestWorktrees over paths, as { parent path: [worktree paths] }. */
const nest = (...paths) => Object.fromEntries([...nestWorktrees(paths.map((p) => project(p)))]
  .map(([parent, list]) => [parent.projectPath, list.map((p) => p.projectPath)]));

test('nestWorktrees: Windows and other paths', () => {
  assert.deepEqual(nest('C:\\w\\shop\\.claude\\worktrees\\fix-1', 'C:\\w\\shop'), { 'C:\\w\\shop': ['C:\\w\\shop\\.claude\\worktrees\\fix-1'] });
  assert.deepEqual(nest('/w/shop', '/w/shop/.claude/worktrees/a', '/w/shop/.claude/worktrees/b/'),
    { '/w/shop': ['/w/shop/.claude/worktrees/a', '/w/shop/.claude/worktrees/b/'] });
  assert.deepEqual(nest('C:\\W\\Shop', 'c:/w/shop/.claude/worktrees/a'), { 'C:\\W\\Shop': ['c:/w/shop/.claude/worktrees/a'] });
  assert.deepEqual(nest('/w/Shop', '/w/shop/.claude/worktrees/a'), {}, 'case counts elsewhere');
});

test('nestWorktrees: without its project a worktree is left where it is', () => {
  assert.deepEqual(nest('C:\\w\\shop\\.claude\\worktrees\\fix-1', 'C:\\w\\other'), {});
  // A worktree of a worktree: only one level is drawn, so it stays at the top.
  assert.deepEqual(nest('/w/a', '/w/a/.claude/worktrees/x', '/w/a/.claude/worktrees/x/.claude/worktrees/y'),
    { '/w/a': ['/w/a/.claude/worktrees/x'] });
  assert.deepEqual(nest('/w/a', '/w/a/.claude/worktrees', '/w/a/.claude/worktrees/x/src'), {});
});

test('worktreeName', () => {
  assert.equal(worktreeName('C:\\w\\shop\\.claude\\worktrees\\fix-1'), 'fix-1');
  assert.equal(worktreeName('/w/shop/.claude/worktrees/fix-1/'), 'fix-1');
  assert.equal(worktreeName('C:\\w\\shop'), 'shop');
});

test('a worktree that the app itself made beside the repository stands under it', () => {
  assert.deepEqual(nest('/w/shop', '/w/shop-worktrees/fix-1', '/w/shop-worktrees/fix-2/'), { '/w/shop': ['/w/shop-worktrees/fix-1', '/w/shop-worktrees/fix-2/'] });
  assert.deepEqual(nest('C:\\w\\Shop', 'c:/w/shop-worktrees/fix'), { 'C:\\w\\Shop': ['c:/w/shop-worktrees/fix'] });
  assert.equal(worktreeName('/w/shop-worktrees/fix-1'), 'fix-1');
  assert.equal(repositoryOf('/w/shop-worktrees/a/.claude/worktrees/b'), '/w/shop');
  assert.equal(repositoryOf('/w/shop/.claude-worktrees/a'), '/w/shop');
  // The folder that holds them, one deeper in it, and one that only has such a name are none.
  for (const path of ['/w/shop-worktrees', '/w/shop-worktrees/fix/src', '/w/-worktrees/x', '/w/worktrees/x']) assert.equal(repositoryOf(path), path);
  assert.equal(hiddenTest(['/w/shop'])('/w/shop-worktrees/fix-1'), true);
});

test('repositoryOf: a worktree, one made in another, and any other folder', () => {
  assert.equal(repositoryOf('C:\\w\\shop\\.claude\\worktrees\\fix-1'), 'C:\\w\\shop');
  assert.equal(repositoryOf('/w/a/.claude/worktrees/x/.claude/worktrees/y'), '/w/a');
  assert.equal(repositoryOf('/w/a/src'), '/w/a/src');
});

test('hiddenTest: a hidden project takes its worktrees with it', () => {
  const isHidden = hiddenTest(['C:\\w\\shop', '/w/a', '/w/b/.claude/worktrees/x']);
  for (const p of ['C:\\w\\shop', 'c:/w/Shop/.claude/worktrees/fix-1', '/w/a/.claude/worktrees/x',
    '/w/a/.claude/worktrees/x/.claude/worktrees/y', '/w/b/.claude/worktrees/x']) assert.equal(isHidden(p), true, p);
  // The same folder in another spelling is hidden too; a folder inside one is a project of its own.
  for (const p of ['c:\\w\\Shop', 'C:/w/shop']) assert.equal(isHidden(p), true, p);
  for (const p of ['/w/A', '/w/a/src', '/w/b', '/w/b/.claude/worktrees/z', '/w/A/.claude/worktrees/x']) assert.equal(isHidden(p), false, p);
  assert.equal(hiddenTest(undefined)('/w/a'), false);
});

test('the project list: the worktrees of a hidden project do not come up as projects', (t) => {
  const p = projectsFolder(t);
  p.session('-w-shop', 's1', '/w/shop');
  p.session('-w-shop--claude-worktrees-fix-1', 's2', '/w/shop/.claude/worktrees/fix-1');
  p.append('-w-shop--claude-worktrees-new', 's3', { type: 'project-seed', cwd: '/w/shop/.claude/worktrees/new' });
  p.session('-w-other--claude-worktrees-x', 's4', '/w/other/.claude/worktrees/x');
  assert.equal(Object.keys(p.list()).length, 4);
  p.db.settings.global = { hiddenProjects: ['/w/shop'] };
  assert.deepEqual(p.list(), { '/w/other/.claude/worktrees/x': ['s4'] });
});

// --- renderProjects itself, on a page that only remembers its elements ---

class El {
  constructor() { this.className = ''; this.children = []; this.style = {}; this.dataset = {}; this.html = ''; }
  get classList() { return { add: (c) => { this.className += ' ' + c; }, contains: (c) => this.className.split(' ').includes(c) }; }
  appendChild(el) { this.children.push(el); return el; }
  append(...els) { this.children.push(...els); }
  after() {}
  before() {}
  setAttribute() {}
  set innerHTML(html) { this.html = html; }
  get firstElementChild() { return new El(); }
  get lastElementChild() { return new El(); }
  querySelectorAll() { return []; }
  querySelector() { return new El(); }
}

/** What the sidebar shows: [{ path, worktrees: [name, ...rows], rows: [session ids] }]. closed: a header alone. */
function render(projects, globals = {}) {
  let page;
  const context = load(cut('public/sidebar.js', 'let shownView = null;', '/**\n * What the two "archive all" buttons ask.'), {
    file: 'public/sidebar.js',
    globals: {
      document: { createElement: () => new El(), activeElement: null },
      sortedOrder: [], searchMatchIds: null, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false, showScheduledOnly: false, showArchived: false,
      projectOrder: [], isScratchFolder: () => false, activeSessionId: null, activePtyIds: new Set(), sidebarContent: { dataset: {}, classList: { toggle() {} } }, sessionSignals: new Map(),
      isSessionRunning: () => false, isListedAbove: () => true, stateForSession: () => ({ state: '' }),
      escapeHtml: (s) => s, stampHtml: (el, html) => { el.innerHTML = html; }, shortProjectPath: (p) => p, folderDisplayName: (p) => p, listedFolderName: (p) => p, folderId: (p) => p,
      buildSessionItem: (s) => Object.assign(new El(), { id: 'si-' + s.sessionId, row: s.sessionId }),
      buildCountLine: () => new El(), buildRollup: () => new El(), buildRowlessGroup: () => null, buildOlderFold: () => null, openedHere: () => new Map(), addHeaderButtons() {},
      ProjectStars: { has: () => false, first: (list) => list },
      SidebarModel: require('../public/sidebar-model'), SidebarMotion: { isHeld: () => false, drawn() {} }, window: {},
      ListViews: { now: () => ({ group: 'folder', order: 'used' }), sorted: (_group, sessions) => sessions, refold() {} }, SidebarDetails: { refresh() {} },
      SidebarKeys: { remember: () => () => false, dress() {}, sync() {} },
      morphdom: (_from, to) => { page = to; }, rebindSidebarEvents() {}, layoutSidebar() {},
      FolderGroupsView: { folderBlocks: (placed, draw) => placed.map(draw), seat() {} },
      nestWorktrees, worktreeName, repositoryOf, isOlderFoldOpen: () => false, ListStays: require('../test-support/no-list-stays'), ...globals,
    },
  });
  context.renderProjects(projects, true);
  const all = (el, cls) => [...(el.classList.contains(cls) ? [el] : []), ...el.children.flatMap((c) => all(c, cls))];
  const rows = (el) => [...(el.row ? [el.row] : []), ...el.children.filter((c) => !c.classList.contains('worktree-group')).flatMap(rows)];
  return all(page, 'project-group').map((group) => ({
    path: group.id,
    ...(group.classList.contains('closed') ? { closed: true } : {}),
    rows: rows(group),
    worktrees: all(group, 'worktree-group').map((wt) => [/worktree-name">([^<]*)/.exec(wt.children[0].html)[1], ...rows(wt)]),
  }));
}

const SHOP = 'C:\\w\\shop';
const TREE = SHOP + '\\.claude\\worktrees\\fix-1';

test('sidebar on Windows: a worktree is a group inside its project', () => {
  assert.deepEqual(render([project(TREE, 's2'), project(SHOP, 's1')]),
    [{ path: SHOP, rows: ['s1'], worktrees: [['fix-1', 's2']] }]);
});

test('sidebar: a worktree whose project is not drawn is drawn by itself', () => {
  const alone = [{ path: TREE, rows: ['s2'], worktrees: [] }];
  assert.deepEqual(render([project(TREE, 's2')]), alone, 'the project is not in the list');
  // The project is in the list, but the filter leaves none of its sessions.
  assert.deepEqual(render([project(SHOP, 's1'), project(TREE, 's2')], { showRunningOnly: true, activePtyIds: new Set(['s2']) }), alone);
  assert.deepEqual(render([project(SHOP, 's1'), project(TREE, 's2')], { showRunningOnly: true, activePtyIds: new Set(['s1']) }),
    [{ path: SHOP, rows: ['s1'], worktrees: [] }]);
});

test('sidebar: a filter that is turned round leaves the others where they are, above the Older fold or in it', () => {
  const now = new Date().toISOString();
  const sessions = [{ sessionId: 'runs' }, { sessionId: 'planned', scheduleId: 'n' }, { sessionId: 'pin', starred: 1 }, { sessionId: 'old' }].map((s) => ({ modified: now, ...s }));
  const left = (globals) => {
    let older = [];
    const [group] = render([{ projectPath: SHOP, sessions }], { activePtyIds: new Set(['runs']), isListedAbove: (s) => s.sessionId !== 'old',
      buildOlderFold: (folders) => { older = folders.flatMap((folder) => folder.sessions.map((s) => s.sessionId)); return null; }, ...globals });
    return JSON.parse(JSON.stringify([group?.rows ?? null, older]));
  };
  assert.deepEqual(left({ showRunningOnly: 'not' }), [['planned', 'pin'], ['old']]);
  assert.deepEqual(left({ showScheduledOnly: 'not' }), [['runs', 'pin'], ['old']]);
  assert.deepEqual(left({ showScheduledOnly: true }), [['planned'], []]);
  assert.deepEqual(left({ showStarredOnly: true, showRunningOnly: 'not' }), [['pin'], []]);
  assert.deepEqual(left({ showTodayOnly: 'not' }), [null, []]);
});

test('sidebar: with a filter on, also one that is turned round, a group of attempts it leaves nothing of is not shown', () => {
  const asked = (globals) => {
    const told = [];
    render([project(SHOP, 's1')], { window: { Attempts: { holds: () => false, takeOut: (_drawn, { filtered }) => { told.push(filtered); return []; } } }, ...globals });
    return told;
  };
  assert.deepEqual(asked({}), [false]);
  assert.deepEqual(asked({ showStarredOnly: true }), [true]);
  assert.deepEqual(asked({ showRunningOnly: 'not' }), [true]);
});

test('sidebar: a project with nothing open is a header alone, but not when something in a worktree inside it is', () => {
  const isListedAbove = (session) => session.sessionId === 's2';
  assert.deepEqual(render([project(SHOP, 's1')], { isListedAbove }), [{ path: SHOP, closed: true, rows: [], worktrees: [] }]);
  assert.deepEqual(render([project(SHOP, 's1'), project(TREE, 's2')], { isListedAbove }), [{ path: SHOP, rows: [], worktrees: [['fix-1', 's2']] }]);
});

test('sidebar: the times of 500 sessions are read once, however often the list is drawn', () => {
  let reads = 0;
  // Read as a time when it is asked for one, as a text is, and it says so.
  const time = (ms) => ({ [Symbol.toPrimitive]() { reads += 1; return new Date(ms).toISOString(); } });
  const sessions = Array.from({ length: 500 }, (_, i) => ({ sessionId: `s${i}`, modified: time((i * 7919 % 500) * 60000) }));
  const draw = () => render([{ projectPath: '/w/a', sessions }]);
  const drawn = draw();
  assert.equal(reads, 500);
  assert.deepEqual(draw(), drawn);
  assert.equal(reads, 500, 'nothing is read again');
  sessions[3].modified = time(9e8);
  draw();
  assert.equal(reads, 501, 'but a new time is');
  const { olderFold } = require('../public/sidebar-model');
  olderFold([{ sessions }], { visibleSessionCount: 5, sessionMaxAgeDays: 3, nowMs: 9e8 });
  assert.equal(reads, 501, 'also for the Older fold');
});
