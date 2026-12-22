'use strict';
// The folder name of a new project: public/project-slug.js, and createProject in
// projects.js, which picks one that is free. Real folders, a fake db.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const projects = require('../projects');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-project-slug-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

/** An empty projects root. `rows` are the projects the database holds. */
function boot() {
  const root = fs.mkdtempSync(path.join(dir, 'root-'));
  const rows = [];
  projects.init({
    db: {
      getSetting: () => ({ projectsRoot: root }),
      getProjectBySlug: (slug) => rows.find((r) => r.slug === slug) || null,
      getProject: (id) => rows.find((r) => r.id === id) || null,
      insertProject: (row) => rows.push(row),
      listProjectFolders: () => [],
      listTracks: () => [],
      listSchedulesByProject: () => [],
    },
    log: {},
  });
  const create = async (name) => {
    const answer = await projects.createProject({ name });
    return answer.error || path.basename(answer.project.root);
  };
  // Removing a project keeps its folder.
  return { root, rows, create, removeAll: () => { rows.length = 0; } };
}

test('a name in letters a folder name cannot have does not block the next one', async () => {
  const p = boot();
  assert.equal(await p.create('設計'), 'project');
  p.removeAll();
  assert.equal(await p.create('テスト'), 'project-2');
  assert.equal(await p.create('Проект'), 'project-3');
  p.removeAll();
  assert.equal(await p.create('🚀'), 'project-4');
  assert.equal(await p.create('Проект A'), 'a');
  p.removeAll();
  assert.equal(await p.create('Задача A'), 'a-2', 'only a part of the name was left');
});

test('a folder with the name the user typed is still said, not stepped over', async () => {
  const p = boot();
  assert.equal(await p.create('Website'), 'website');
  p.removeAll();
  assert.match(await p.create('Website'), /^A folder named "website" already exists in /);
  assert.deepEqual(fs.readdirSync(p.root), ['website']);
});

test('a number put after the name is one no folder has', async () => {
  const p = boot();
  await p.create('Website');
  fs.mkdirSync(path.join(p.root, 'website-2'));
  assert.equal(await p.create('Website'), 'website-3');
});

test('a name Windows keeps for a device gives a folder a process can start in', async () => {
  const p = boot();
  for (const name of ['Con', 'AUX', 'nul', 'Prn', 'Lpt1', 'com0']) {
    const folder = await p.create(name);
    assert.equal(folder, `${name.toLowerCase()}-project`);
    const run = spawnSync(process.execPath, ['-e', 'process.stdout.write("ok")'], { cwd: path.join(p.root, folder), encoding: 'utf8' });
    assert.equal(run.stdout, 'ok', String(run.error));
  }
  assert.equal(await p.create('Console'), 'console');
  assert.equal(await p.create('com10'), 'com10');
});

test('the New project dialog shows the folder main makes', () => {
  const view = load(cut('public/projects-view.js', 'function slugifyClient(name) {', 'async function showNewProjectDialog('), {
    file: 'public/projects-view.js', globals: { window: { ProjectSlug: require('../public/project-slug') } },
  });
  for (const name of ['Con', 'Website redesign', ' --A & B-- ', '設計', '', 'x'.repeat(80)]) {
    assert.equal(view.slugifyClient(name), projects.slugify(name) || 'project', name);
  }
});
