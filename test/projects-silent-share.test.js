'use strict';
// projects.js, what it does itself about a share that does not answer. The rest is asked in main.js
// (main-share-guards.test.js). Nothing here may look at the share.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const folderAccess = require('../folder-access');
const projects = require('../projects');
const { cut, load } = require('../test-support/source-cut');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-silent-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const share = path.join(dir, 'share');
const here = path.join(dir, 'here');
fs.mkdirSync(here);

function boot(t, { projectsRoot = here, root = here, folders = [] } = {}) {
  const onShare = (p) => typeof p === 'string' && p.startsWith(share);
  t.mock.method(folderAccess, 'mustAnswer', async (...paths) => { if (paths.some(onShare)) throw new Error('share cannot be reached'); });
  t.mock.method(folderAccess, 'answers', async (p) => !onShare(p));
  t.mock.method(folderAccess, 'mayLook', (p) => !onShare(p));
  t.mock.method(folderAccess, 'realPath', (p) => p);
  const looks = ['existsSync', 'realpathSync', 'statSync', 'lstatSync', 'readdirSync', 'mkdirSync', 'writeFileSync'].map((name) => t.mock.method(fs, name));
  const watched = t.mock.method(fs, 'watch', () => ({ on() {}, close() {} }));
  const removed = [];
  const schedules = { folder: { id: 'folder', name: 'F', cwd: share }, track: { id: 'track', name: 'T', projectId: 'p1', trackId: 't1' }, root: { id: 'root', name: 'R', projectId: 'p1' } };
  projects.init({ log: {}, db: {
    getSetting: () => ({ projectsRoot }), getProjectBySlug: () => null,
    getProject: (id) => (id === 'p1' ? { id, name: 'P', slug: 'p', root } : null), updateProject() {},
    listProjects: () => [{ id: 'p1', name: 'P', slug: 'p', root }], listAllProjectFolders: () => [], listAllTracks: () => [], listSchedules: () => [], getAllMeta: () => new Map(),
    listProjectFolders: () => folders, deleteProjectFolder: (_id, p) => removed.push(p),
    listTracks: () => [], getTrack: () => ({ id: 't1', projectId: 'p1', cwd: share }), listSchedulesByProject: () => [], getSchedule: (id) => schedules[id] || null,
  } });
  return { removed, watched: () => watched.mock.callCount(), looked: () => looks.flatMap((m) => m.mock.calls.map((c) => String(c.arguments[0]))).filter(onShare) };
}

test('a new project is not started when the folder of the projects does not answer', async (t) => {
  const { looked } = boot(t, { projectsRoot: share });
  await assert.rejects(projects.createProject({ name: 'New' }), /cannot be reached/);
  assert.deepEqual(looked(), []);
});

test('a worktree is not made in, or from, a folder that does not answer', async (t) => {
  const { looked } = boot(t, { root: share });
  assert.deepEqual(await projects.attachFolder('p1', { path: here, mode: 'worktree' }), { error: 'share cannot be reached' });
  assert.deepEqual(looked(), []);
});

test('a worktree whose repository does not answer is not removed, and stays attached; without removing it, it can be detached', async (t) => {
  const { removed, looked } = boot(t, { folders: [{ path: path.join(here, 'repos', 'a'), sourcePath: path.join(share, 'a'), mode: 'worktree' }] });
  await assert.rejects(projects.detachFolder('p1', path.join(here, 'repos', 'a'), { removeWorktree: true }), /cannot be reached/);
  assert.deepEqual(removed, []);
  assert.equal((await projects.detachFolder('p1', path.join(here, 'repos', 'a'))).ok, true);
  assert.deepEqual(looked(), []);
});

test('the lists of projects are built, and their plans watched, without a look at the share', (t) => {
  const { looked, watched } = boot(t, { root: share });
  const trees = projects.buildProjectTrees([[], []]);
  assert.deepEqual(trees.map((tree) => tree.projects.map((p) => p.addedFiles)), [[[]], [[]]]);
  const heard = t.mock.method(folderAccess, 'onAnswer', () => {});
  projects.initPlanWatch({ activeSessions: new Map() });
  t.after(() => projects.stopPlanWatchers());
  assert.deepEqual([looked(), watched()], [[], 0]);
  t.mock.method(folderAccess, 'mayLook', () => true);
  fs.mkdirSync(share);
  t.after(() => fs.rmdirSync(share));
  heard.mock.calls[0].arguments[0]();
  assert.equal(watched(), 1, 'once it answers');
});

test('a folder that is only picked, on a share that does not answer: no git is started', async (t) => {
  boot(t);
  const asked = t.mock.method(require('../git'), 'isGitRepo', async () => true);
  t.mock.method(require('../git'), 'currentBranch', async () => 'main');
  assert.deepEqual(await projects.folderGitBranch(share), { git: false });
  assert.equal(asked.mock.callCount(), 0);
  assert.deepEqual(await projects.folderGitBranch(here), { git: true, branch: 'main' });
});

test('the folder a schedule starts in is known without a look at it', (t) => {
  const { looked } = boot(t);
  assert.deepEqual(['folder', 'track', 'root', 'gone'].map(projects.scheduleFolder), [share, share, here, null]);
  assert.deepEqual(looked(), []);
});

test('the page keeps what it showed while the share does not answer, and reads again at the next turn', async () => {
  let up = true;
  const asked = [];
  const answer = (name, value) => { asked.push(name); return up ? { ok: true, ...value } : { error: 'share cannot be reached' }; };
  const context = load([
    cut('public/projects-view.js', 'function fileKey(project, name) {', '// parsePlan and parseTodos come from'),
    cut('public/projects-view.js', 'const recentFilesByProject = new Map();', 'function recentFilesHtml(project) {'),
  ].join('\n'), { file: 'projects-view.js', globals: {
    FILES_LIST_TTL_MS: 10000, projectsUi: { files: new Map() },
    window: { api: {
      readProjectSideFile: async (_id, name) => answer(name, { content: `text of ${name}` }),
      listRecentProjectFiles: async () => answer('recent', { files: [] }),
    } },
  } });
  const project = { id: 'p1' };
  await context.loadProjectFiles(project);
  up = false;
  await context.loadProjectFiles(project, { force: true });
  assert.equal(context.fileContent(project, 'plan.md'), 'text of plan.md');
  assert.equal((await context.loadRecentFiles(project)).error, 'share cannot be reached');
  up = true;
  asked.length = 0;
  await context.loadProjectFiles(project);
  assert.equal((await context.loadRecentFiles(project)).error, null);
  assert.deepEqual(asked, ['CLAUDE.md', 'plan.md', 'plan-tracker.md', 'todos.md', 'recent']);
});

test('a share that goes away between the question and the look is not called gone, and nobody is told to turn a task off', async (t) => {
  boot(t, { root: share });
  t.mock.method(folderAccess, 'noAnswer', () => 'share cannot be reached');
  assert.deepEqual(projects.listRecentProjectFiles('p1'), { error: 'share cannot be reached' });
  assert.deepEqual(projects.resolveScheduleLaunch('folder'), { name: 'F', error: 'share cannot be reached' });
  t.mock.method(folderAccess, 'noAnswer', () => null);
  assert.match(projects.resolveScheduleLaunch('folder').error, /^Its folder is not there: /);
});

test('the Git state of a folder whose share was silent is read as soon as it is back, not half a minute later', async (t) => {
  boot(t);
  t.mock.method(require('../git'), 'isGitRepo', async () => true);
  t.mock.method(require('../git'), 'status', async () => ({ branch: 'main' }));
  const asked = t.mock.method(folderAccess, 'mustAnswer', async () => { throw Object.assign(new Error('silent'), { code: 'NOT_REACHABLE' }); });
  const folder = path.join(here, 'back');
  fs.mkdirSync(folder);
  assert.deepEqual(await projects.folderGitInfo(folder), { git: false });
  asked.mock.mockImplementation(async () => {});
  assert.deepEqual(await projects.folderGitInfo(folder), { git: true, branch: 'main' });
});
