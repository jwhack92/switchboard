'use strict';
// The one read behind the sidebar: how often the projects folder is checked and the lists are
// built when windows ask (project-lists.js), what one build reads and answers (session-cache.js
// buildProjectLists, projects.js buildProjectTrees), and what makes a new build necessary (listStamp).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { createProjectLists } = require('../project-lists');
const sessionCache = require('../session-cache');
const projects = require('../projects');

function boot(over = {}) {
  const h = { ms: 0, checkedAt: -Infinity, stamp: 'a', watching: true, indexed: true, calls: [], errors: [], fail: null };
  const note = (name, answer) => (...args) => {
    h.calls.push(name);
    if (h.fail === name) throw new Error(name);
    return answer?.(...args);
  };
  const lists = createProjectLists({
    now: () => h.ms, indexed: () => h.indexed, watching: () => h.watching, stamp: () => h.stamp,
    checkedAt: () => h.checkedAt, populate: note('populate'),
    reconcile: note('reconcile', async () => { h.checkedAt = h.ms; }), recheck: note('recheck', () => { h.checkedAt = h.ms; }),
    buildLists: note('lists', () => ({ projects: [h.stamp], allProjects: [h.stamp, 'archived'] })),
    buildTrees: note('trees', (all) => all.map((list) => ({ projects: list }))),
    log: { error: (...args) => h.errors.push(args) },
    ...over,
  });
  h.read = () => { h.calls.length = 0; return lists.read(); };
  return h;
}

test('windows that ask after the same change share one check and one build', async () => {
  const h = boot();
  const first = await h.read();
  assert.deepEqual(h.calls, ['reconcile', 'lists', 'trees']);
  assert.deepEqual(first, { projects: ['a'], allProjects: ['a', 'archived'], tree: { projects: ['a'] }, treeAll: { projects: ['a', 'archived'] } });
  h.ms = 300;
  assert.equal(await h.read(), first);
  assert.deepEqual(h.calls, []);
});

test('after a change the lists are built again, and the folder is not checked again: the watcher did that', async () => {
  const h = boot();
  await h.read();
  h.stamp = 'b';
  assert.deepEqual((await h.read()).projects, ['b']);
  assert.deepEqual(h.calls, ['lists', 'trees']);
});

test('an old answer is not used again, and the folder is checked every 30 s', async () => {
  const h = boot();
  await h.read();
  h.ms = 2000;
  await h.read();
  assert.deepEqual(h.calls, ['lists', 'trees']);
  h.ms = 30000;
  await h.read();
  assert.deepEqual(h.calls, ['recheck', 'lists', 'trees'], 'in the background: this answer does not wait for it');
});

test('while the watcher does not run every read checks the folder, windows together once', async () => {
  const h = boot();
  h.watching = false;
  await h.read();
  h.ms = 500;
  await h.read();
  assert.deepEqual(h.calls, []);
  h.ms = 2500;
  await h.read();
  assert.deepEqual(h.calls, ['reconcile', 'lists', 'trees']);
});

test('what a build or a check writes itself does not make the next read build again', async () => {
  const h = boot({ buildLists: () => { h.calls.push('lists'); h.stamp += '+'; return { projects: [], allProjects: [] }; } });
  await h.read();
  await h.read();
  assert.deepEqual(h.calls, []);
});

test('nothing indexed yet: the index is filled and the lists are empty', async () => {
  const h = boot();
  h.indexed = false;
  assert.deepEqual(await h.read(), { projects: [], allProjects: [], tree: { projects: [] }, treeAll: { projects: [] } });
  assert.deepEqual(h.calls, ['populate']);
});

test('a tree that fails leaves the lists, a list build that fails leaves the last answer', async () => {
  const h = boot();
  h.fail = 'trees';
  const first = await h.read();
  assert.deepEqual([first.projects, first.tree, first.treeAll], [['a'], { projects: [] }, { projects: [] }]);
  h.fail = 'lists';
  h.stamp = 'b';
  assert.equal(await h.read(), first);
  assert.equal(h.errors.length, 2);
});

test('a check made at the start of the app or by the scan is not made again', async () => {
  const h = boot();
  h.checkedAt = 0;
  h.ms = 1000;
  await h.read();
  assert.deepEqual(h.calls, ['lists', 'trees']);
});

test('a first check that fails leaves the last answer, and the next read checks again', async () => {
  const h = boot({ reconcile: async () => { h.calls.push('reconcile'); throw new Error('no disk'); } });
  assert.deepEqual((await h.read()).projects, []);
  assert.equal(h.errors.length, 1);
  await h.read();
  assert.deepEqual(h.calls, ['reconcile']);
});

test('a first check that does not end shows what the index holds, and nobody waits for it again', async () => {
  const h = boot({ waitMs: 20, reconcile: () => { h.calls.push('reconcile'); return new Promise(() => {}); } });
  assert.deepEqual((await h.read()).projects, ['a']);
  assert.deepEqual(h.calls, ['reconcile', 'recheck', 'lists', 'trees'], 'the check goes on, and tells when it finds something');
  h.checkedAt = -Infinity;
  h.stamp = 'b';
  assert.deepEqual((await h.read()).projects, ['b']);
  assert.deepEqual(h.calls, ['recheck', 'lists', 'trees']);
});

/** session-cache.js on given rows. counts: how often each table was read. */
function cacheOf(t, { rows = [], metas = [], folders = [], hidden = [], terminals = [] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-lists-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  for (const [name] of folders) fs.mkdirSync(path.join(root, name));
  const counts = {}, sent = [];
  const h = { counts, sent, writes: 0, activeSessions: new Map(terminals) };
  const count = (name, answer) => () => { counts[name] = (counts[name] || 0) + 1; return answer(); };
  sessionCache.init({
    PROJECTS_DIR: root, activeSessions: h.activeSessions, log: { info() {} },
    broadcast: (...args) => sent.push(args),
    db: {
      getAllMeta: count('meta', () => new Map(metas.map((m) => [m.sessionId, m]))),
      getAllCached: count('cache', () => rows),
      getAllFolderMeta: count('folders', () => new Map(folders.map(([folder, projectPath]) => [folder, { folder, projectPath }]))),
      getSetting: count('settings', () => ({ hiddenProjects: hidden })),
      getWriteCount: () => h.writes,
    },
  });
  return h;
}
const row = (sessionId, projectPath, minute) => ({ sessionId, projectPath, modified: `2026-01-01T00:${minute}:00.000Z`, summary: sessionId });
const shape = (list) => list.map((p) => [p.projectPath, p.sessions.map((s) => s.sessionId)]);

test('both lists come from one read of each table, in the order the sidebar shows', (t) => {
  const h = cacheOf(t, {
    rows: [row('old', '/a', 10), row('new', '/a', 30), row('gone', '/b', 40), row('b1', '/c', 20), row('x', '/hidden', 50)],
    metas: [{ sessionId: 'gone', archived: 1 }, { sessionId: 'new', name: 'Named', starred: 1 }],
    folders: [['E', '/empty'], ['B', '/b'], ['H', '/hidden'], ['N', null]],
    hidden: ['/hidden'],
    terminals: [['t1', { isPlainTerminal: true, projectPath: '/c', _openedAt: Date.parse('2026-01-01T00:35:00Z') }],
      ['t2', { isPlainTerminal: true, exited: true, projectPath: '/c', _openedAt: 0 }], ['b1', { projectPath: '/c' }]],
  });
  const { projects: shown, allProjects: all } = sessionCache.buildProjectLists();
  assert.deepEqual(h.counts, { meta: 1, cache: 1, folders: 1, settings: 1 });
  assert.deepEqual(shape(shown), [['/c', ['t1', 'b1']], ['/a', ['new', 'old']], ['/empty', []]]);
  assert.deepEqual(shape(all), [['/b', ['gone']], ['/c', ['t1', 'b1']], ['/a', ['new', 'old']], ['/empty', []]]);
  assert.deepEqual([shown[1].sessions[0].name, shown[1].sessions[0].starred], ['Named', 1]);
  assert.equal(shown[1].sessions[0], all[2].sessions[0], 'a session is one object, which is sent once');
  assert.notEqual(shown[1], all[2]);
  assert.notEqual(shown[1].sessions, all[2].sessions);
});

test('a session that a schedule started is listed with that schedule', (t) => {
  cacheOf(t, {
    rows: [row('plain', '/a', 10), row('due', '/a', 30)],
    metas: [{ sessionId: 'due', scheduleId: 'digest', scheduledAt: '2026-01-01T00:29:00.000Z' }],
  });
  const [{ sessions: [due, plain] }] = sessionCache.buildProjectLists().projects;
  assert.deepEqual([due.scheduleId, due.scheduledAt], ['digest', '2026-01-01T00:29:00.000Z']);
  assert.equal(plain.scheduleId, null);
});

test('a session that was filed is listed with its project and track, a plain terminal too', (t) => {
  // Without them "Move to project" changed nothing on screen, and a session of an attached folder left its project.
  cacheOf(t, {
    rows: [row('plain', '/a', 10), row('filed', '/a', 30)],
    metas: [{ sessionId: 'filed', projectId: 'p1', trackId: 't1', formerTrackName: 'Old' }],
    terminals: [['t', { isPlainTerminal: true, projectPath: '/a', projectId: 'p1', trackId: null, _openedAt: Date.parse('2026-01-01T00:40:00Z') }]],
  });
  const [{ sessions }] = sessionCache.buildProjectLists().projects;
  assert.deepEqual(sessions.map((s) => [s.sessionId, s.projectId, s.trackId]), [['t', 'p1', null], ['filed', 'p1', 't1'], ['plain', null, null]]);
  assert.equal(sessions[1].formerTrackName, 'Old');
});

test('the stamp moves with a database write, an announced change and a plain terminal, and with nothing else', (t) => {
  const h = cacheOf(t, {});
  const stamps = [sessionCache.listStamp()];
  h.activeSessions.set('s1', { projectPath: '/a' });
  assert.equal(sessionCache.listStamp(), stamps[0], 'a Claude session is listed from its transcript');
  const next = (change) => { change(); stamps.push(sessionCache.listStamp()); };
  next(() => h.writes++);
  next(() => sessionCache.notifyRendererProjectsChanged());
  next(() => h.activeSessions.set('t1', { isPlainTerminal: true, projectPath: '/a', _openedAt: 1 }));
  next(() => { h.activeSessions.get('t1').exited = true; h.writes++; });
  assert.equal(new Set(stamps).size, stamps.length);
  sessionCache.notifyRendererProjectsChanged('sessions');
  assert.deepEqual(h.sent, [['projects-changed', 'project'], ['projects-changed', 'sessions']]);
});

test('both trees come from one read of the project tables and share no node', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-trees-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const counts = {};
  const table = (name, rows) => () => { counts[name] = (counts[name] || 0) + 1; return rows; };
  projects.init({ db: {
    listProjects: table('projects', [{ id: 'p1', name: 'P', root, created: '2026-01-01', modified: '2026-01-01' }]),
    listAllProjectFolders: table('folders', []), listSchedules: table('schedules', []),
    listAllTracks: table('tracks', [{ id: 't1', projectId: 'p1', name: 'T', status: 'active' }]),
  } });
  const inRoot = { ...row('s1', root, 10), projectId: 'p1', trackId: 't1' };
  const archived = row('s2', root, 20);
  const outside = row('s3', os.homedir(), 30);
  const trees = projects.buildProjectTrees([
    [{ sessions: [inRoot] }, { sessions: [outside] }],
    [{ sessions: [inRoot, archived] }, { sessions: [outside] }],
  ]);
  assert.deepEqual(counts, { projects: 1, folders: 1, tracks: 1, schedules: 1 });
  assert.deepEqual(trees.map(({ projects: [p] }) => [p.sessionCount, p.sessions.length, p.tracks[0].sessions.length]), [[1, 0, 1], [2, 1, 1]]);
  assert.equal(trees[0].projects[0].tracks[0].sessions[0], inRoot);
  assert.notEqual(trees[0].projects[0], trees[1].projects[0]);
});

test('a project on a share that does not answer is listed, and main does not look there', (t) => {
  const root = path.join(os.tmpdir(), 'sb-silent-share');
  const access = require('../folder-access');
  t.mock.method(access, 'mayLook', () => false);
  t.mock.method(access, 'realPath', (p) => p);
  const looks = ['existsSync', 'realpathSync', 'statSync', 'readdirSync'].map((name) => t.mock.method(fs, name));
  projects.init({ db: {
    listProjects: () => [{ id: 'p1', name: 'P', root, created: '2026-01-01', modified: '2026-01-01' }],
    listAllProjectFolders: () => [], listSchedules: () => [], listAllTracks: () => [],
  } });
  const [tree] = projects.buildProjectTrees([[{ sessions: [{ ...row('s1', path.join(root, 'app'), 10), projectId: 'p1' }] }]]);
  assert.deepEqual([tree.projects[0].name, tree.projects[0].sessionCount, tree.projects[0].addedFiles], ['P', 1, []]);
  assert.deepEqual(looks.flatMap((m) => m.mock.calls.map((c) => String(c.arguments[0]))).filter((p) => p.startsWith(root)), []);
});

test('while a share is asked again, a project there keeps its added files; and its plan is watched once it answers', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-asked-again-'));
  t.after(() => { projects.stopPlanWatchers(); fs.rmSync(root, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(root, 'added-files'));
  fs.writeFileSync(path.join(root, 'added-files', 'note.txt'), 'x');
  const access = require('../folder-access');
  let may = false;
  const answered = [];
  t.mock.method(access, 'mayLook', () => may);
  t.mock.method(access, 'realPath', (p) => p);
  t.mock.method(access, 'onAnswer', (fn) => answered.push(fn));
  const watched = t.mock.method(fs, 'watch', () => ({ on() {}, close() {} }));
  projects.init({ db: {
    listProjects: () => [{ id: 'p1', name: 'P', root }], listAllProjectFolders: () => [], listSchedules: () => [], listAllTracks: () => [],
  } });
  const added = () => projects.buildProjectTrees([[]])[0].projects[0].addedFiles.map((file) => file.name);
  assert.deepEqual(added(), []);
  projects.initPlanWatch({ activeSessions: new Map() });
  assert.equal(watched.mock.callCount(), 0);
  may = true;
  assert.deepEqual(added(), ['note.txt']);
  for (const fn of answered) fn(root);
  assert.equal(watched.mock.callCount(), 1);
  may = false;
  assert.deepEqual(added(), ['note.txt']);
  may = true;
  fs.rmSync(path.join(root, 'added-files', 'note.txt'));
  assert.deepEqual(added(), []);
});

test('preload hands the reason of a change on to the page', () => {
  let api = null;
  const listeners = new Map();
  const electron = {
    contextBridge: { exposeInMainWorld: (_name, value) => { api = api || value; } },
    ipcRenderer: { on: (channel, fn) => listeners.set(channel, fn), invoke: async (...args) => args, send() {} },
    webFrame: {}, webUtils: {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8'), { require: () => electron, process, console, window: {} });
  const got = [];
  api.onProjectsChanged((...args) => got.push(args));
  listeners.get('projects-changed')({}, 'sessions');
  listeners.get('projects-changed')({}, 'activity', [{ sessionId: 'a' }]);
  assert.deepEqual(got, [['sessions', undefined], ['activity', [{ sessionId: 'a' }]]]);
});

test('a session without pull requests and without a source says so: a window lays the answer over what it has', (t) => {
  cacheOf(t, { rows: [row('plain', '/a', 10), { ...row('fork', '/a', 30), pulls: '["x"]', forkedFrom: 'plain' }] });
  const [{ sessions: [fork, plain] }] = sessionCache.buildProjectLists().projects;
  assert.deepEqual([fork.pulls, fork.forkedFrom], ['["x"]', 'plain']);
  assert.deepEqual([plain.pulls, plain.forkedFrom], [null, null]);
});

test('a window that asks while the app ends gets what was there last, and the closed database is left alone', async () => {
  let isOver = false;
  const h = boot({ isOver: () => isOver, reconcile: async () => { isOver = h.closes; } });
  const first = await h.read();
  h.ms = 40000;
  h.watching = false;
  h.closes = true; // while its folders are checked
  assert.equal(await h.read(), first);
  assert.equal(await h.read(), first);
  assert.deepEqual([h.calls, h.errors], [[], []]);
});

test('the handler in main.js answers the lists as text, written once for all windows', async () => {
  const { cut, load } = require('../test-support/source-cut');
  const seen = [];
  let handler, written = 0, oneRow = true, lists = { projects: ['p'], allProjects: ['a'] };
  load(cut('main.js', 'let listsSent = null;', '// Which session goes on from which'), { file: 'main.js', globals: {
    ipcMain: { handle: (_name, run) => { handler = run; } }, isOneRow: () => oneRow, JSON: { stringify: (value) => { written++; return JSON.stringify(value); } },
    projectLists: { read: async () => { seen.push('read'); return lists; } },
    sessionCache, sessionLinks: { listsRead: (state) => seen.push(typeof state) },
  } });
  const read = async () => JSON.parse(await handler());
  assert.deepEqual(await read(), { projects: ['p'], allProjects: ['a'], oneRow: true });
  assert.deepEqual(seen, ['read', 'boolean'], 'the links are looked at after the read');
  await read();
  assert.equal(written, 1, 'the second window gets the same text');
  oneRow = false;
  assert.equal((await read()).oneRow, false, 'the setting is not the one from before');
  lists = { projects: ['q'], allProjects: [] };
  assert.deepEqual((await read()).projects, ['q']);
});
