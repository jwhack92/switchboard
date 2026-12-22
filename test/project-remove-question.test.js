'use strict';
// The question before a project is removed names what goes with it
// (public/projects-view.js removeProjectFlow).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const VIEW = 'public/projects-view.js';

async function asked({ schedules = [], panel = null, openIn = 'p1' }) {
  let question;
  const page = load([
    cut(VIEW, 'function pathBasename(p) {', '/**\n * Label for a Folder'),
    cut(VIEW, '/** Files of this project with text typed', '// --- "Sessions start in" select'),
  ].join('\n'), {
    file: VIEW,
    globals: {
      projectEditor: panel && { panel, projectId: openIn }, schedulesForProject: () => schedules,
      confirmDialog: async (text) => { question = text; return false; },
    },
  });
  await page.removeProjectFlow({ id: 'p1', name: 'Harbor', root: 'C:\\sw\\harbor' });
  return question;
}
const panel = (filePath, dirty, drafts = []) => ({ filePath, isDirty: () => dirty, _drafts: new Map(drafts.map((d) => [d, {}])) });

test('unsaved text and scheduled tasks are named', async () => {
  const question = await asked({ schedules: [{}, {}], panel: panel('C:\\sw\\harbor\\plan.md', true, ['C:\\sw\\harbor\\todos.md', 'C:\\sw\\other\\notes.md']) });
  assert.match(question, /Unsaved text in todos\.md, plan\.md is lost\./);
  assert.match(question, /Its 2 scheduled tasks are deleted\./);
});

test('nothing more is said when nothing goes, or it is of another project', async () => {
  const plain = 'Remove Harbor from Switchboard?\n\nThe folder C:\\sw\\harbor and all sessions stay on disk.';
  assert.equal(await asked({}), plain);
  assert.equal(await asked({ panel: panel('C:\\sw\\harbor\\plan.md', false) }), plain);
  assert.equal(await asked({ panel: panel('C:\\sw\\other\\plan.md', true), openIn: 'p2' }), plain);
});
