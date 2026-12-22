'use strict';
// Projects on disk when something goes wrong or is done outside the app
// (projects.js). Real folders and repositories, a fake db.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const projects = require('../projects');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };

/** The functions projects.js wants of db.js, on arrays. */
function setUp(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-projects-disk-')));
  t.after(() => { projects.stopPlanWatchers(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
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
  projects.init({ db, log: {} });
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
  assert.match((await projects.createProject({ name: 'Harbor' })).error, /already exists/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});
