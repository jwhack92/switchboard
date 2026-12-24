'use strict';
// Projects on disk when something goes wrong or is done outside the app
// (projects.js). Real folders and repositories, a fake db.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('node:events');
const { spawnSync } = require('child_process');
require('../test-support/patient-git'); // before git.js
require('../test-support/quick-timers').worktreesAtOnce();
const git = require('../git');
const projects = require('../projects');

const { initRepo, commitAll } = require('../test-support/git-repo');
const { goneName } = require('../test-support/folder-gone');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

/** The functions projects.js wants of db.js, on arrays. */
function setUp(t, more = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-projects-disk-')));
  t.after(() => { projects.stopPlanWatchers(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const rows = new Map();
  let folders = [];
  const links = [];
  const db = {
    links,
    getSetting: () => ({ projectsRoot: path.join(dir, 'sw') }),
    getProject: (id) => rows.get(id) || null,
    getProjectBySlug: (slug) => [...rows.values()].find((r) => r.slug === slug) || null,
    listProjects: () => [...rows.values()],
    insertProject: (row) => rows.set(row.id, { ...row }),
    updateProject: (id, patch) => Object.assign(rows.get(id), patch),
    deleteProject: (id) => { rows.delete(id); folders = folders.filter((f) => f.projectId !== id); },
    listProjectFolders: (id) => folders.filter((f) => f.projectId === id),
    listAllProjectFolders: () => folders,
    upsertProjectFolder: (row) => folders.push(row),
    deleteProjectFolder: (id, p) => { folders = folders.filter((f) => f.projectId !== id || f.path !== p); },
    listTracks: () => [], listAllTracks: () => [], listSchedules: () => [], listSchedulesByProject: () => [],
    insertPlanLink: (link) => links.push(link), listPlanLinks: (id) => links.filter((l) => l.projectId === id),
  };
  projects.init({ db, log: {}, ...more });
  return { dir, db, make: async (spec) => { const r = await projects.createProject(spec); assert.equal(r.error, undefined); return r.project; } };
}

test('a project that could not be made leaves no folder in the way of the next try', async (t) => {
  const { dir, db } = setUp(t);
  const root = path.join(dir, 'sw', 'harbor');
  const { insertProject } = db;
  db.insertProject = () => { throw new Error('disk full'); };
  assert.match((await projects.createProject({ name: 'Harbor' })).error, /disk full/);
  assert.equal(fs.existsSync(root), false);
  db.insertProject = insertProject;
  assert.equal((await projects.createProject({ name: 'Harbor' })).project.root, root);
});

test('a folder that was there before is never taken away', async (t) => {
  const { dir } = setUp(t);
  const file = path.join(dir, 'sw', 'harbor', 'mine.txt');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'mine');
  assert.match((await projects.createProject({ name: 'Harbor' })).error, /There is already a folder “harbor”/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});

test('a worktree deleted outside the app can be attached again, by its project and by a new one of that name', needsGit, async (t) => {
  const { dir, make } = setUp(t);
  const repo = initRepo(path.join(dir, 'app'));
  commitAll(repo, 'init');
  const spec = { name: 'Harbor', folders: [{ path: repo, mode: 'worktree' }] };
  const first = await make(spec);
  const checkout = first.folders[0].path;
  fs.rmSync(checkout, { recursive: true, maxRetries: 10, retryDelay: 200 });
  assert.equal((await projects.detachFolder(first.id, checkout, { removeWorktree: true })).error, undefined);
  assert.equal((await projects.attachFolder(first.id, { path: repo, mode: 'worktree' })).error, undefined);

  projects.deleteProject(first.id);
  fs.rmSync(first.root, { recursive: true, maxRetries: 10, retryDelay: 200 });
  const { errors, project } = await projects.createProject(spec);
  assert.deepEqual(errors, []);
  assert.equal(fs.existsSync(path.join(project.folders[0].path, '.git')), true);
});

test('a branch name git would refuse is not saved', async (t) => {
  const { db, make } = setUp(t);
  const { id } = await make({ name: 'Harbor' });
  assert.match(projects.updateProject(id, { branchName: 'new pier' }).error, /cannot be the name of a branch/);
  assert.equal(db.getProject(id).branchName, null);
  assert.equal(projects.updateProject(id, { branchName: 'feat/pier' }).ok, true);
  assert.equal(projects.updateProject(id, { branchName: '' }).ok, true);
});

test('an item whose text is corrected keeps the sessions that worked on it', async (t) => {
  const { db, make } = setUp(t);
  const { id, root } = await make({ name: 'Harbor' });
  fs.writeFileSync(path.join(root, 'todos.md'), '- [x] buy roep\n- [ ] sail\n');
  projects.recordPlanLink(id, 'todos', 'buy roep', 's1', 'ticked');
  projects.recordPlanLink(id, 'todos', 'sail', 's2', 'started');
  projects.recordPlanLink(id, 'plan', 'buy roep', 's3', 'started');
  projects.editPlanItem(id, 'todos', 0, 'buy rope', '- buy roep');
  assert.deepEqual(db.links.filter((l) => l.itemText === 'buy rope').map((l) => [l.file, l.sessionId, l.kind]), [['todos', 's1', 'ticked']]);
});

test('a folder full of data does not keep a new file beside it out of Recent Files', async (t) => {
  const { dir, make } = setUp(t);
  const { id, root } = await make({ name: 'Harbor' });
  fs.mkdirSync(path.join(root, 'data'));
  fs.writeFileSync(path.join(root, 'data', 'one.txt'), '');
  // The folder's list says 5200 files: to make them all takes five seconds on Windows.
  const { readdirSync } = fs;
  t.mock.method(fs, 'readdirSync', (folder, ...rest) => {
    const list = readdirSync(folder, ...rest);
    return path.basename(folder) === 'data' ? Array(5200).fill(list[0]) : list;
  });
  // Created later by the clock of the disk, which can stand still for some milliseconds. A new name
  // each time: Windows gives a file that is made again under its old name the old time as well.
  const born = (file) => { const { birthtimeMs, mtimeMs } = fs.statSync(file); return birthtimeMs || mtimeMs; };
  const one = born(path.join(root, 'data', 'one.txt'));
  for (let i = 0, now = one; now <= one; i++) {
    const clock = path.join(dir, `clock-${i}`);
    fs.writeFileSync(clock, '');
    now = born(clock);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  fs.writeFileSync(path.join(root, 'notes.md'), 'new');
  // The order a folder is listed in is the disk's: named so that it is after on most.
  assert.equal(projects.listRecentProjectFiles(id).files[0].relativePath, 'notes.md');
});

// --- The watch on plan-tracker.md and todos.md ---

/**
 * Says when the watch has dealt with all that was done so far: it has reported
 * a file made now, for events come in order, and what it waits 300 ms for is over.
 */
function listening(t) {
  const { watch } = fs;
  const { setTimeout: later, clearTimeout: clear } = globalThis;
  const names = [];
  const waiting = new Set();
  let marks = 0;
  t.mock.method(fs, 'watch', (folder, fn) => {
    const watcher = watch(folder, (type, name) => { fn(type, name); names.push(String(name)); });
    watcher.on('error', () => names.push('error'));
    return watcher;
  });
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    const timer = later(() => { waiting.delete(timer); fn(...args); }, ms);
    if (ms === 300) waiting.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => { waiting.delete(timer); clear(timer); });
  return {
    names,
    done: () => until(() => !waiting.size),
    heard: async (folder) => {
      const mark = `mark-${marks += 1}`;
      fs.writeFileSync(path.join(folder, mark), '');
      await until(() => names.includes(mark) && !waiting.size);
      assert.ok(names.includes(mark), 'the watch reports what happens in the folder');
    },
  };
}
/** For what must come: it may take longer on a busy computer. */
const until = async (check) => { for (const end = Date.now() + 15_000; !check() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 20)); };

/** A project with todos, its watch, and one running session. */
async function watched(t, todos) {
  const { db, make } = setUp(t);
  const watch = listening(t);
  const project = await make({ name: 'Harbor' });
  const file = path.join(project.root, 'todos.md');
  fs.writeFileSync(file, todos);
  const sent = [];
  projects.initPlanWatch({ activeSessions: new Map([['s1', { projectId: project.id, _openedAt: 1 }]]), send: (...args) => sent.push(args) });
  return { project, file, sent, watch, links: () => db.links.map((l) => [l.itemText, l.sessionId]) };
}

test('a tick, an edit and a new todo of one window are told to the others, and are no session\'s work', async (t) => {
  const { project, sent, links, watch } = await watched(t, '- [ ] a\n');
  projects.setPlanItem(project.id, 'todos', 0, true, '- a');
  projects.editPlanItem(project.id, 'todos', 0, 'b', '- a');
  projects.appendPlanItem(project.id, 'todos', 'c');
  assert.deepEqual(sent, Array(3).fill(['project-plan-changed', project.id]));
  await watch.heard(project.root);
  assert.equal(sent.length, 3, 'once each');
  assert.deepEqual(links(), []);
});

test('a session\'s tick is credited to it, also when the page writes right after it', async (t) => {
  const { project, file, links } = await watched(t, '- [ ] a\n- [ ] b\n');
  fs.writeFileSync(file, '- [x] a\n- [ ] b\n');
  projects.setPlanItem(project.id, 'todos', 1, true, '- b');
  await until(() => links().length);
  assert.deepEqual(links(), [['a', 's1']]);
  assert.equal(fs.readFileSync(file, 'utf8'), '- [x] a\n- [x] b\n');
});

test('a project folder deleted and made again outside the app is watched again once a page reads it', async (t) => {
  const { project, file, sent, links, watch } = await watched(t, '- [ ] a\n');
  watch.names.length = 0;
  fs.rmSync(project.root, { recursive: true, maxRetries: 10, retryDelay: 200 });
  await until(() => watch.names.length);
  await watch.done();
  assert.equal(projects.readProjectPlan(project.id).hasTodos, false);
  // On Windows the name is free a moment after the old watch has ended.
  await until(() => { try { fs.mkdirSync(project.root); return true; } catch { return false; } });
  fs.writeFileSync(file, '- [ ] a\n');
  projects.readProjectSideFile(project.id, 'todos.md');
  await watch.heard(project.root);
  sent.length = 0;
  fs.writeFileSync(file, '- [x] a\n');
  await until(() => sent.length);
  assert.equal(sent.length, 1);
  assert.deepEqual(links(), [['a', 's1']]);
});

test('the watch on a project folder that is deleted ends, and the pages are told once', async (t) => {
  const { make } = setUp(t);
  const { id, root } = await make({ name: 'Harbor' });
  const made = [];
  t.mock.method(fs, 'watch', (_folder, say) => { const one = Object.assign(new EventEmitter(), { say, closed: false, close() { one.closed = true; } }); made.push(one); return one; });
  const sent = [];
  projects.initPlanWatch({ activeSessions: new Map(), send: (...args) => sent.push(args) });
  fs.rmSync(root, { recursive: true, maxRetries: 10, retryDelay: 200 });
  for (let i = 0; i < 100; i++) made[0].say('rename', goneName(root));
  assert.equal(made[0].closed, true);
  assert.deepEqual(sent, [['project-plan-changed', id]]);
  projects.readProjectPlan(id); // what the pages do then
  assert.equal(made.length, 1, 'nothing to watch');
  fs.mkdirSync(root);
  projects.readProjectPlan(id);
  assert.deepEqual(made.map(({ closed }) => closed), [true, false]);
});

test('the lists of all projects read each folder of added files once, and no file in it', async (t) => {
  const { make } = setUp(t);
  const { root } = await make({ name: 'Harbor' });
  const added = path.join(root, 'added-files');
  fs.mkdirSync(added);
  for (const name of ['b10.txt', 'b9.txt', 'A.txt']) fs.writeFileSync(path.join(added, name), 'x');
  const seen = [];
  for (const name of ['readdirSync', 'lstatSync', 'statSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (p, ...rest) => { if (String(p).startsWith(added)) seen.push(`${name} ${path.relative(added, p)}`); return real(p, ...rest); });
  }
  const trees = projects.buildProjectTrees([[], []]);
  t.mock.restoreAll();
  assert.deepEqual(trees.map((tree) => tree.projects[0].addedFiles.map((f) => f.name)), Array(2).fill(['A.txt', 'b9.txt', 'b10.txt']));
  assert.deepEqual(seen, ['lstatSync ', 'readdirSync ']);
});

test('a project whose folder was moved away says so, and is not given an empty one', async (t) => {
  const { dir, make } = setUp(t);
  const { id, root } = await make({ name: 'Harbor' });
  const file = path.join(dir, 'map.png');
  fs.writeFileSync(file, 'x');
  fs.renameSync(root, `${root}-moved`);
  assert.match(projects.listRecentProjectFiles(id).error, /folder of the project is not there/);
  assert.match((await projects.addProjectFiles(id, [file])).error, /folder of the project is not there/);
  assert.equal(fs.existsSync(root), false);
});

test('a checkout that a program keeps half of is off the list of git, and the next try deletes the rest', needsGit, async (t) => {
  let watched = 0;
  const { dir, make } = setUp(t, { withoutWatches: (_top, act) => { watched++; return act(); } });
  const repo = initRepo(path.join(dir, 'app'));
  commitAll(repo, 'init');
  const { id, folders: [{ path: checkout }] } = await make({ name: 'Harbor', folders: [{ path: repo, mode: 'worktree' }] });
  // What git for Windows does when a terminal works in the folder: all goes but the folder.
  const { worktreeRemove } = git;
  t.mock.method(git, 'worktreeRemove', async (...args) => {
    await worktreeRemove(...args);
    fs.mkdirSync(checkout);
    throw new Error(`failed to delete '${checkout}': Permission denied`);
  });
  const { rm } = fs.promises;
  let held = true;
  t.mock.method(fs.promises, 'rm', async (...args) => { if (held) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return rm(...args); });
  assert.match((await projects.detachFolder(id, checkout, { removeWorktree: true })).error, /could not delete all of its folder/);
  held = false;
  const done = await projects.detachFolder(id, checkout, { removeWorktree: true });
  assert.deepEqual([done.error, done.worktreeRemoved, fs.existsSync(checkout), watched], [undefined, true, false, 2]);

  // Half gone once more, but its rest is deleted by hand and the repository attached again: that one is looked through.
  git.worktreeRemove.mock.restore();
  const attach = async () => assert.equal((await projects.attachFolder(id, { path: repo, mode: 'worktree' })).error, undefined);
  await attach();
  t.mock.method(git, 'worktreeRemove', async (...args) => { await worktreeRemove(...args); fs.mkdirSync(checkout); throw new Error('failed to delete'); });
  held = true;
  assert.match((await projects.detachFolder(id, checkout, { removeWorktree: true })).error, /could not delete all/);
  git.worktreeRemove.mock.restore();
  held = false;
  fs.rmdirSync(checkout);
  assert.equal((await projects.detachFolder(id, checkout, {})).error, undefined);
  await attach();
  fs.writeFileSync(path.join(checkout, 'new.txt'), 'mine');
  assert.equal((await projects.detachFolder(id, checkout, { removeWorktree: true })).dirty, true);
  assert.equal(fs.readFileSync(path.join(checkout, 'new.txt'), 'utf8'), 'mine');
});

test('a checkout with something in the way stays whole, and one git refuses gets its links back', needsGit, async (t) => {
  let answer = async () => { throw new Error('It has a link that leads out of it: node_modules.'); };
  const { dir, make } = setUp(t, { readyToGo: (...args) => answer(...args) });
  const repo = initRepo(path.join(dir, 'app'));
  commitAll(repo, 'init');
  const { id, folders: [{ path: checkout }] } = await make({ name: 'Harbor', folders: [{ path: repo, mode: 'worktree' }] });
  assert.match((await projects.detachFolder(id, checkout, { removeWorktree: true, force: true })).error, /leads out of it/);
  assert.equal(fs.existsSync(path.join(checkout, '.git')), true);
  let back = 0;
  answer = async () => async () => { back++; };
  fs.writeFileSync(path.join(checkout, 'new.txt'), 'mine');
  assert.equal((await projects.detachFolder(id, checkout, { removeWorktree: true })).dirty, true);
  assert.deepEqual([back, fs.readFileSync(path.join(checkout, 'new.txt'), 'utf8')], [1, 'mine']);
});

test('while a folder is renamed the plan in it is not watched, and is again after it', async (t) => {
  const { dir, make } = setUp(t);
  const { root } = await make({ name: 'Harbor' });
  const open = new Set();
  t.mock.method(fs, 'watch', (folder) => { const one = { folder, on() {}, close() { open.delete(one); } }; open.add(one); return one; });
  projects.initPlanWatch({ activeSessions: new Map(), send() {} });
  assert.deepEqual([...open].map(({ folder }) => folder), [root]);
  await projects.withoutPlanWatches(path.join(dir, 'sw'), () => assert.equal(open.size, 0));
  assert.deepEqual([...open].map(({ folder }) => folder), [root]);
});
