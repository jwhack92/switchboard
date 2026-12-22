'use strict';
// The editor on the Projects > Files tab. Every projects-changed event renders
// the page again, and typed text has to live through that. The Files tab part of
// public/projects-view.js, cut out, on the page of test-support/viewer-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { cut } = require('../test-support/source-cut');
const { viewerPage, type, undoIn, notice } = require('../test-support/viewer-page');

const ROOT = 'C:\\projects\\proj';
const real = (rel) => `${ROOT}\\${rel}`;

function filesTab() {
  const project = { id: 'p1', name: 'Proj', root: ROOT };
  const other = { id: 'p2', name: 'Other', root: 'C:\\projects\\other' };
  const page = viewerPage({
    disk: new Map([[real('plan.md'), 'one\n'], [real('CLAUDE.md'), '# brief\n'], ['C:\\projects\\other\\plan.md', 'other\n']]),
    globals: {
      projectsUi: { files: new Map() },
      PICONS: new Proxy({}, { get: () => () => '' }),
      escapeHtml: String,
      bindFileEntryMenu() {},
      renderPlanMeta() {},
      fileKey: (p, name) => `${p.id}:${name}`,
      findTreeProject: (id) => [project, other].find((p) => p.id === id),
    },
  });
  page.project = project;
  page.other = other;
  page.selected = project;
  page.opened = [];
  page.window.selectedProject = () => page.selected;
  page.window.projectViewer = page.body.appendChild(new page.El());
  page.api.listProjectDirectory = async () => ({ ok: true, entries: [] });
  // Main answers with the real path of the file: backslashes on Windows.
  page.api.readProjectFile = async (root, rel) => {
    page.opened.push(rel);
    const filePath = `${root}\\${rel}`;
    return page.disk.has(filePath) ? { ok: true, filePath, previewType: 'text', content: page.disk.get(filePath) } : { ok: false, error: 'ENOENT' };
  };
  const run = (block) => vm.runInContext(block, page.window, { filename: 'projects-view.js' });
  run(cut('public/projects-view.js', '// --- Files tab: the project folder', '/** True when plan.md holds more'));
  run(cut('public/projects-view.js', 'function editingInPage() {', '/** The session ids and states a track card'));
  page.render = async () => {
    const body = new page.El();
    page.window.projectViewer.replaceChildren(body);
    await page.window.renderFilesTab(page.selected, body);
    await page.settle();
  };
  page.open = async (rel, opts) => { await page.window.openFileInProjectEditor(page.selected, rel, opts); await page.settle(); };
  page.editor = () => page.eval('projectEditor');
  return page;
}

test('rendering the page again keeps the typed text and does not read the file', async () => {
  const page = filesTab();
  await page.render();
  await page.open('plan.md');
  type(page.editor().panel, 'TYPED');
  await page.render();
  await page.render();
  assert.equal(page.editor().panel.getContent(), 'one\nTYPED');
  assert.deepEqual(page.opened, ['plan.md']);
  assert.equal(page.editor().host.isConnected, true, 'and the editor is on the page');
  undoIn(page.editor().panel);
  assert.equal(page.editor().panel.getContent(), 'one\n', 'with its undo history');
});

test('a click on a preview that is open reads it again, a render does not', async () => {
  const page = filesTab();
  const read = page.api.readProjectFile;
  page.api.readProjectFile = async (...args) => ({ ...await read(...args), ok: true, previewType: 'image', mimeType: 'image/png', base64: 'AAAA', content: undefined });
  await page.render();
  const click = { allowExternal: true };
  await page.open('chart.png', click);
  await page.render();
  assert.deepEqual(page.opened, ['chart.png']);
  await page.open('chart.png', click);
  assert.deepEqual(page.opened, ['chart.png', 'chart.png']);

  page.api.readProjectFile = read;
  await page.open('plan.md', click);
  type(page.editor().panel, 'TYPED');
  await page.open('plan.md', click);
  assert.equal(page.editor().panel.getContent(), 'one\nTYPED');
  assert.deepEqual(page.opened, ['chart.png', 'chart.png', 'plan.md']);
});

test('another file and another project are read', async () => {
  const page = filesTab();
  await page.render();
  await page.open('plan.md');
  await page.open('CLAUDE.md');
  assert.equal(page.editor().panel.getContent(), '# brief\n');
  await page.open('plan.md');
  assert.equal(page.editor().panel.getContent(), 'one\n');
  page.selected = page.other;
  await page.render();
  await page.open('plan.md');
  assert.equal(page.editor().panel.getContent(), 'other\n');
  assert.deepEqual(page.opened, ['plan.md', 'CLAUDE.md', 'plan.md', 'plan.md']);
});

test('nothing rebuilds the page while the user is in the editor', async () => {
  const page = filesTab();
  await page.render();
  await page.open('plan.md');
  const editing = () => page.eval('editingInPage()');
  assert.equal(editing(), false);
  page.window.document.activeElement = page.editor().panel.editorEl.querySelector('.cm-editor');
  assert.equal(editing(), true);
  page.window.document.activeElement = page.editor().panel.toolbar.saveBtn;
  assert.equal(editing(), false, 'a button in its toolbar is not typing');
});

test('a refused save is said in the editor, not in a box, and keeps the text', async () => {
  const page = filesTab();
  page.window.alert = () => assert.fail('no box');
  page.api.saveProjectBrief = async () => ({ error: 'Could not write the brief: EACCES' });
  await page.render();
  await page.open('CLAUDE.md');
  const { panel } = page.editor();
  type(panel, 'x');
  await panel._save();
  assert.equal(notice(panel), 'failed');
  assert.match(panel.notice.el.textContent, /EACCES/);
  assert.equal(panel.getContent(), '# brief\nx');
});

test('the brief comes back with its folder block, and the editor shows it', async () => {
  const page = filesTab();
  page.api.saveProjectBrief = async (_id, content) => ({ ok: true, content: 'block\n' + content });
  await page.render();
  await page.open('CLAUDE.md');
  const { panel } = page.editor();
  type(panel, 'x');
  await panel._save();
  assert.equal(panel.getContent(), 'block\n# brief\nx');
  assert.equal(panel.isDirty(), false);
  assert.equal(page.window.projectsUi.files.get('p1:CLAUDE.md').content, 'block\n# brief\nx');
});

test('a brief that was saved in one file only says so, until the next save', async () => {
  const page = filesTab();
  let note = 'AGENTS.md has different text and was left as it is.';
  page.api.saveProjectBrief = async (_id, content) => ({ ok: true, content, note });
  await page.render();
  await page.open('CLAUDE.md');
  const { panel } = page.editor();
  type(panel, 'x');
  await panel._save();
  assert.equal(notice(panel), 'saved');
  assert.equal(panel.notice.el.textContent, 'Saved. ' + note);
  assert.equal(panel.isDirty(), false);
  note = undefined;
  type(panel, 'y');
  await panel._save();
  assert.equal(notice(panel), null);
});

test('a save says which file it was and what it started from', async () => {
  const page = filesTab();
  const briefs = [];
  page.api.saveProjectBrief = async (...args) => { briefs.push(args); return { ok: true, content: args[1] }; };
  await page.render();
  await page.open('CLAUDE.md');
  type(page.editor().panel, 'x');
  await page.editor().panel._save();
  assert.equal(JSON.stringify(briefs), JSON.stringify([['p1', '# brief\nx', { file: 'CLAUDE.md', base: '# brief\n' }]]));
  await page.open('plan.md');
  type(page.editor().panel, 'x');
  await page.editor().panel._save();
  assert.deepEqual(page.saves, [{ filePath: real('plan.md'), content: 'one\nx', base: 'one\n' }]);
});
