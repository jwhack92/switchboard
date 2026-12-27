'use strict';
// A star keeps a folder and its project at the top (project-stars.js, and
// public/project-stars.js for the lists of a window).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load, ROOT } = require('../test-support/source-cut');
const { createProjectStars } = require('../project-stars');
const { samePathKey, nestWorktrees, worktreeName } = require('../public/worktree-groups');
const SidebarModel = require('../public/sidebar-model');

function store(platform) {
  const rows = {}; const sent = [];
  return { rows, sent, stars: createProjectStars({ platform, getSetting: (key) => rows[key], setSetting: (key, value) => { rows[key] = value; }, broadcast: (...args) => sent.push(args) }) };
}

test('main keeps the stars and tells the windows, once for a change', () => {
  const { rows, sent, stars } = store('linux');
  assert.deepEqual(stars.set('/w/a', true), ['/w/a']);
  assert.deepEqual(stars.set('/w/a/', true), ['/w/a']);
  assert.deepEqual(stars.set('/w/A', true), ['/w/a', '/w/A']);
  assert.deepEqual(stars.set('/w/a', false), ['/w/A']);
  assert.deepEqual(rows, { starredProjects: ['/w/A'] });
  assert.equal(sent.length, 3);
  rows.starredProjects = 'broken';
  assert.deepEqual(stars.get(), []);
  assert.deepEqual(stars.set(null, true), []);
});

test('on Windows one folder has one star, however it is written', () => {
  const { stars } = store('win32');
  stars.set('C:\\Work\\Harbor', true);
  assert.deepEqual(stars.set('c:/work/harbor', false), []);
});

async function pageStars(folders, globals = { projectsLoadedOnce: true }) {
  const calls = [];
  const context = load(fs.readFileSync(path.join(ROOT, 'public/project-stars.js'), 'utf8'), {
    file: 'public/project-stars.js',
    globals: {
      window: { api: { getProjectStars: async () => folders, setProjectStar: async (...args) => { calls.push(args); return args[1] ? [...folders, args[0]] : []; } } },
      samePathKey, ICONS: { star: () => '' }, SidebarMotion: { letGo() {} }, ...globals, refreshSidebar: () => calls.push('sidebar'), renderProjectList: () => calls.push('projects'),
    },
  });
  await new Promise(setImmediate);
  return { calls, stars: context.window.ProjectStars };
}

test('the menu says what a click does, and both lists are drawn again', async () => {
  const { calls, stars } = await pageStars(['C:\\w\\a']);
  assert.equal(stars.item('c:/w/a').label, 'Remove star');
  const item = stars.item('C:\\w\\b');
  assert.equal(item.label, 'Star: keep at the top');
  calls.length = 0;
  await item.onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['C:\\w\\b', true], 'sidebar', 'projects']);
  assert.equal(stars.has('C:\\w\\b'), true);
});

test('a folder with a star that nobody used for a year has its header above an open one', () => {
  const groups = [
    { path: 'open', hasAboveFold: true, lastUsedMs: 0 }, { path: 'star', starred: true, hasAboveFold: false, lastUsedMs: 0 }, { path: 'old', hasAboveFold: false, lastUsedMs: 0 }];
  assert.deepEqual(SidebarModel.classifyGroups(groups, 1e13), { open: ['open'], recent: ['star'], rest: ['old'] });
  const body = cut('public/sidebar.js', '  function placeGroups(groups, ', '  function buildProjectGroup(');
  const context = load(`${body}\nthis.placeGroups = placeGroups;`, { file: 'public/sidebar.js', globals: {
    SidebarModel, window: {}, anyFilterActive: false, opened: new Map(), ListStays: require('../test-support/no-list-stays'), ProjectStars: { has: (folder) => folder === 'star' }, nestWorktrees, worktreeName } });
  const group = (name, visible) => ({ project: { projectPath: name }, visible, lastUsedMs: 0 });
  const placed = context.placeGroups([group('open', [1]), group('star', []), group('old', []), group('open2', [1])]);
  assert.deepEqual(Array.from(placed, ({ project, closed }) => [project.projectPath, closed]), [['star', true], ['open', false], ['open2', false]]);
});

test('stars that are there before the first list, or before app.js has run, draw nothing', async () => {
  for (const globals of [{}, { projectsLoadedOnce: false }]) {
    const { calls, stars } = await pageStars(['/w/a'], globals);
    assert.deepEqual(calls, []);
    assert.equal(stars.has('/w/a'), true, 'the first list has them');
  }
});
