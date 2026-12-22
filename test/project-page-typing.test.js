'use strict';
// What is typed on a project's page (public/projects-view.js) while the page is
// drawn again: a name on the Settings tab, a new todo, an edit in place.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { El } = require('../test-support/viewer-page');

const VIEW = 'public/projects-view.js';
const settled = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** An input the user is in, inside an element of this class. */
function field(within, props) {
  const box = Object.assign(new El(), { className: within });
  const input = Object.assign(new El('input'), props);
  box.appendChild(input);
  return { box, input };
}

test('a name typed on the Settings tab keeps the page from being drawn again, an untouched field does not', () => {
  const { box, input } = field('ws-settings', { type: 'text', defaultValue: 'Harbor', value: 'Harb' });
  const document = { activeElement: input };
  const page = load(cut(VIEW, 'function editingInPage() {', '/** What a track card is currently showing of it'), { file: VIEW, globals: { document, projectViewer: box } });
  assert.equal(page.editingInPage(), true);
  input.value = 'Harbor';
  assert.equal(page.editingInPage(), false);
  Object.assign(input, { type: 'checkbox', value: 'on', defaultValue: '' });
  assert.equal(page.editingInPage(), false, 'a switch holds nothing that is typed');
});

test('a session that writes the todos leaves the Settings, Files and Git tab as they are', async () => {
  const drawn = [];
  let tab;
  let changed;
  const project = { id: 'p1' };
  load(cut(VIEW, 'window.api.onProjectPlanChanged?.(', '// --- Files tab: the project folder'), {
    file: VIEW,
    globals: {
      window: { api: { onProjectPlanChanged: (fn) => { changed = fn; } } },
      findTreeProject: () => project, selectedProject: () => project, loadProjectFiles: async () => {},
      activeTab: 'projects', projectsUi: { working: false }, editingInPage: () => false, projectTab: () => tab,
      projectViewer: { style: {}, querySelector: () => null },
      renderOverview: () => drawn.push(`${tab}: page`), renderPlanTab: () => drawn.push(`${tab}: plan`), renderPlanMeta: () => drawn.push(`${tab}: count`),
    },
  });
  for (tab of ['overview', 'plan', 'settings', 'files', 'git']) { changed('p1'); await settled(); }
  assert.deepEqual(drawn, ['overview: page', 'plan: plan', 'settings: count', 'files: count', 'git: count']);
});
