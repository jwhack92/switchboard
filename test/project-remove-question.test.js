'use strict';
// The question before a project is removed names what goes with it
// (public/projects-view.js removeProjectFlow).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const VIEW = 'public/projects-view.js';

async function asked({ schedules = [], tracks = [], folders = [], panel = null, openIn = 'p1' }) {
  let question = null;
  const page = load([
    cut(VIEW, 'function pathBasename(p) {', '/**\n * Label for a Folder'),
    cut(VIEW, 'const pausesText = (count)', '/**\n * Asks before a project'),
    cut(VIEW, '/** Files of this project with text typed', '// --- "Sessions start in" select'),
  ].join('\n'), {
    file: VIEW,
    globals: {
      samePathKey: require('../public/worktree-groups').samePathKey,
      projectEditor: panel && { panel, projectId: openIn }, schedulesForProject: () => schedules,
      window: { api: { deleteProject: async () => ({ ok: true, undo: 'u' }) } }, projectsUi: { navigationByProject: new Map() }, loadProjects() {}, noteRemoved: (text, undo) => { question = [text, undo]; },
      confirmDialog: async (text) => { question = text; return false; },
    },
  });
  await page.removeProjectFlow({ id: 'p1', name: 'Harbor', root: 'C:\\sw\\harbor', tracks, folders });
  return question;
}
const panel = (filePath, dirty, drafts = []) => ({ filePath, isDirty: () => dirty, _drafts: new Map(drafts.map((d) => [d, {}])) });

test('unsaved text and scheduled tasks are named', async () => {
  const question = await asked({ schedules: [{}, {}], panel: panel('C:\\sw\\harbor\\plan.md', true, ['C:\\sw\\harbor\\todos.md', 'C:\\sw\\other\\notes.md']) });
  assert.match(question, /Unsaved text in todos\.md, plan\.md is lost\./);
  assert.match(question, /Its 2 scheduled tasks are deleted\./);
});

test('tracks are named, and each on a line of its own', async () => {
  assert.match(await asked({ schedules: [{}], tracks: [{}, {}] }), /Its scheduled task is deleted\.\nIts 2 tracks are deleted\./);
});

test('nothing is asked when nothing is lost, or it is of another project: it has Undo', async () => {
  const done = ['Removed “Harbor” from Switchboard. Its folder and sessions stay', 'u'];
  assert.deepEqual(await asked({}), done);
  assert.deepEqual(await asked({ panel: panel('C:\\sw\\harbor\\plan.md', false) }), done);
  assert.deepEqual(await asked({ panel: panel('C:\\sw\\other\\plan.md', true), openIn: 'p2' }), done);
});

test('the folders attached to it are named: that list is nowhere else', async () => {
  assert.match(await asked({ folders: [{}] }), /Its attached folder is detached\./);
  assert.match(await asked({ folders: [{}, {}] }), /Its 2 attached folders are detached\./);
});
