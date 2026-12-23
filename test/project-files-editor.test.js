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
      pressable: (el) => el, rememberFocus: () => () => {}, // public/press-keys.js, tested in press-keys.test.js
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
  page.finds = [];
  page.api.findInFiles = (request) => page.finds.push(request);
  page.api.stopFindInFiles = (id) => page.finds.push(id);
  page.api.onFindInFiles = (fn) => { page.found = fn; };
  page.api.listProjectDirectory = async () => ({ ok: true, entries: [] });
  // Main answers with the real path of the file: backslashes on Windows.
  page.api.readProjectFile = async (root, rel) => {
    page.opened.push(rel);
    const filePath = `${root}\\${rel}`;
    return page.disk.has(filePath) ? { ok: true, filePath, previewType: 'text', content: page.disk.get(filePath) } : { ok: false, error: 'ENOENT' };
  };
  page.run('file-actions.js', 'file-renames.js', 'find-in-files.js');
  page.window.moveTabs = page.window.renderPanel = () => {};   // the panel beside the terminal is not on this page
  const run = (block) => vm.runInContext(block, page.window, { filename: 'projects-view.js' });
  run(cut('public/projects-view.js', '// --- Files tab: the project folder', '/** True when plan.md holds more'));
  run(cut('public/projects-view.js', 'function editingInPage() {', '/** What a track card is currently showing of it'));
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

// --- A rename in the file list ---

/** Rename on disk, and give the page what main answers then. */
async function rename(page, relativePath, newRelativePath) {
  for (const [file, text] of [...page.disk]) {
    if (file !== real(relativePath) && !file.startsWith(real(relativePath) + '\\')) continue;
    page.disk.delete(file);
    page.disk.set(real(newRelativePath) + file.slice(real(relativePath).length), text);
  }
  await page.window.applyProjectFileAction({
    action: 'rename', projectPath: ROOT, relativePath, filePath: real(relativePath), newRelativePath, newFilePath: real(newRelativePath),
  });
  await page.settle();
}

test('typed text, its undo and its save follow a rename of the file and of a folder far above it', async () => {
  const page = filesTab();
  page.disk.set(real('one\\two\\a.txt'), 'one\n');
  await page.render();
  await page.open('one\\two\\a.txt');
  const { panel } = page.editor();
  type(panel, 'TYPED');
  await rename(page, 'one\\two\\a.txt', 'one\\two\\b.txt');
  await rename(page, 'one', 'uno');

  const now = 'uno\\two\\b.txt';
  assert.equal(panel.filePath, real(now));
  await page.window.applyBrowserFileAction({ projectPath: ROOT, relativePath: 'one', filePath: real('one'), newRelativePath: 'uno', newFilePath: real('uno') });
  assert.equal(panel.toolbar.titleEl.textContent, `Proj \u00b7 ${now}`);
  assert.equal(panel.toolbar.pathEl.textContent, real(now));
  assert.equal(panel.getContent(), 'one\nTYPED');
  await page.open(now);
  await page.render();
  assert.deepEqual(page.opened, ['one\\two\\a.txt'], 'it is the file that is open: nothing is read again');
  undoIn(panel);
  assert.equal(panel.getContent(), 'one\n');
  type(panel, 'v2');
  await panel._save();
  assert.equal(notice(panel), null);
  assert.equal(page.disk.get(real(now)), 'one\nv2');
});

test('unsaved text of a file that is not on screen follows too', async () => {
  const page = filesTab();
  page.disk.set(real('one\\a.txt'), 'one\n');
  await page.render();
  await page.open('one\\a.txt');
  type(page.editor().panel, 'TYPED');
  await page.open('plan.md');
  await rename(page, 'one', 'uno');
  assert.equal(page.editor().panel.filePath, real('plan.md'));
  await page.open('uno\\a.txt');
  assert.equal(page.editor().panel.getContent(), 'one\nTYPED');
});

test('a file that was the brief is saved as the file it is now', async () => {
  const page = filesTab();
  page.api.saveProjectBrief = async () => assert.fail('not a brief any more');
  await page.render();
  await page.open('CLAUDE.md');
  await rename(page, 'CLAUDE.md', 'notes.md');
  type(page.editor().panel, 'x');
  await page.editor().panel._save();
  assert.equal(page.disk.get(real('notes.md')), '# brief\nx');
});

test('the text stays when the project is not in the tree at that moment', async () => {
  const page = filesTab();
  await page.render();
  await page.open('plan.md');
  type(page.editor().panel, 'TYPED');
  page.window.findTreeProject = () => null;
  await rename(page, 'plan.md', 'old.md');
  assert.equal(page.editor().panel.getContent(), 'one\nTYPED');
  assert.equal(page.editor().panel.filePath, real('old.md'));
});

test('the trash still empties the editor', async () => {
  const page = filesTab();
  await page.render();
  await page.open('plan.md');
  type(page.editor().panel, 'TYPED');
  await page.window.applyProjectFileAction({ action: 'trash', projectPath: ROOT, relativePath: 'plan.md', filePath: real('plan.md') });
  assert.equal(page.editor().panel.filePath, '');
  await page.open('plan.md');
  assert.equal(page.editor().panel.getContent(), 'one\n', 'the text is given up');
});

// --- The list of files ---

/** The Files tab over these folders: { [relative path]: what main answers }. */
async function fileList(folders) {
  const page = filesTab();
  page.api.listProjectDirectory = async (_root, rel) => folders[rel];
  page.window.filesState(page.project).expanded.add('data');
  await page.render();
  page.list = () => page.window.projectViewer.querySelector('#ws-files-list');
  return page;
}
const entry = (relativePath, type = 'file') => ({ name: relativePath, relativePath, type, viewable: type === 'file' });
const data = entry('data', 'directory');

test('a folder that main lists only in part, or cannot read, says so', async () => {
  const page = await fileList({
    '': { ok: true, entries: [data], total: 20001, truncated: true },
    data: { ok: false, error: 'EACCES: permission denied' },
  });
  const notes = page.list().children.filter((row) => !row.classList.contains('ws-file-row')).map((row) => row.textContent);
  assert.deepEqual(notes, ['EACCES: permission denied', `${(20000).toLocaleString()} more are not shown`]);
});

test('a click on a link opens the file it leads to', async () => {
  const page = await fileList({ '': { ok: true, entries: [entry('plan.md', 'other')] }, data: { ok: true, entries: [] } });
  page.list().children[0].onclick();
  await page.settle();
  assert.deepEqual(page.opened, ['plan.md']);
  assert.equal(page.editor().panel.getContent(), 'one\n');
});

test('the rows stay while the files are the same, and are drawn again when one comes or is chosen', async () => {
  const folders = { '': { ok: true, entries: [data, entry('plan.md')] }, data: { ok: true, entries: [] } };
  const page = await fileList(folders);
  const state = page.window.filesState(page.project);
  const again = async () => {
    const before = page.list().children[0];
    state.cache.clear();
    await page.window.renderFileTree(page.project, page.list(), state);
    return page.list().children[0] === before;
  };
  assert.equal(await again(), true);
  folders.data = { ok: true, entries: [entry('new.txt')] };
  assert.equal(await again(), false);
  assert.equal(await again(), true);
  state.selected = 'plan.md';
  assert.equal(await again(), false);
});

test('the field finds in the project folder, opens a line beside the list, and lives through a render', async () => {
  const page = filesTab();
  page.disk.set(real('src\\a.js'), 'one\nthe needle\n');
  await page.render();
  const field = () => page.window.projectViewer.querySelectorAll('.ff-input')[0];
  field().value = 'needle';
  field().fire('input');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual([page.finds[0].root, page.finds[0].words], [ROOT, 'needle']);
  page.found({ type: 'lines', id: page.finds[0].id, files: [{ path: 'src/a.js', lines: [{ line: 2, column: 5, length: 6, text: 'the needle', marks: [] }] }] });
  field().fire('keydown', { key: 'Enter' });
  await page.settle();
  assert.deepEqual(page.opened, ['src\\a.js'], 'as Windows writes it');
  const { selection } = page.editor().panel.editorView.state;
  assert.deepEqual([selection.main.from, selection.main.to], [8, 14]);
  await page.render();
  assert.equal(field().value, 'needle');
  assert.equal(page.window.projectViewer.querySelectorAll('.ff-line').length, 1);
  page.selected = page.other;
  await page.render();
  assert.equal(field().value, '', 'another project has a field of its own');
});

test('a file of the project is not opened without the editor, says why, and opens at the next click', async () => {
  const page = filesTab();
  await page.render();
  page.disk.delete(real('todos.md'));
  page.api.createProjectFile = async (_id, rel) => { page.disk.set(real(rel), '# todos\n'); return { ok: true }; };
  const { createEditableViewer } = page.window;
  delete page.window.createEditableViewer;
  let there = false;
  page.window.document.head = { append: (script) => setImmediate(() => {
    if (there) page.window.createEditableViewer = createEditableViewer;
    script.fire(there ? 'load' : 'error');
  }) };
  page.window.addEventListener = page.window.removeEventListener = () => {};
  await page.open('todos.md');
  assert.match(page.window.projectViewer.querySelector('#ws-editor').innerHTML, /could not be loaded/);
  there = true;
  await page.open('todos.md');
  assert.equal(page.editor().panel.getContent(), '# todos\n');
});

test('a click on a file that cannot be shown says so in its place, not in a box; drawing the tab again opens nothing', async () => {
  const page = filesTab();
  page.window.alert = () => assert.fail('no box');
  await page.render();
  await page.open('plan.md');
  type(page.editor().panel, 'TYPED');
  const { readProjectFile } = page.api;
  page.api.readProjectFile = async (root, rel) => (rel === 'a.zip' ? { ok: false, code: 'PREVIEW_UNAVAILABLE', error: 'No preview' } : readProjectFile(root, rel));
  await page.open('a.zip');
  assert.equal(page.editor().rel, 'plan.md', 'without a click the editor stays');
  await page.open('a.zip', { allowExternal: true });
  assert.equal(page.editor().rel, 'a.zip');
  assert.match(page.editor().panel.mediaEl.textContent, /^No preview/);
  await page.open('plan.md', { allowExternal: true });
  assert.equal(page.editor().panel.getContent(), 'one\nTYPED', 'what was typed in the file before is still there');
});

test('a page that is drawn again keeps the rows of the list until the folders are read, and a folder still opens', async () => {
  const page = filesTab();
  const file = (relativePath, type = 'file') => ({ name: relativePath.split('\\').pop(), relativePath, type, viewable: true });
  let folders = { '': [file('docs', 'directory'), file('a.md')], docs: [file('docs\\b.md')] };
  let waiting = null;
  page.api.listProjectDirectory = async (root, rel) => { await waiting; return { ok: true, entries: folders[rel] || [] }; };
  const rows = () => [...page.window.projectViewer.querySelectorAll('.ws-file-row')].map((row) => row.dataset.rel);
  await page.render();
  assert.deepEqual(rows(), ['docs', 'a.md']);

  // A copy or a session changed something: what is known of the folders is old.
  const old = () => page.eval('filesState(selectedProject()).cache.clear()');
  /** As page.render(), and does not wait for the folders. */
  const draw = () => {
    const body = new page.El();
    page.window.projectViewer.replaceChildren(body);
    page.window.renderFilesTab(page.selected, body);
  };
  let go;
  waiting = new Promise((resolve) => { go = resolve; });
  old();
  draw();
  assert.deepEqual(rows(), ['docs', 'a.md'], 'the keyboard has its row');
  page.window.projectViewer.querySelector('.ws-file-row').onclick();
  folders = { ...folders, '': [file('docs', 'directory'), file('new.md')] };
  go();
  await page.settle();
  assert.deepEqual(rows(), ['docs', 'docs\\b.md', 'new.md']);

  page.selected = page.other;
  draw();
  assert.deepEqual(rows(), [], 'the rows of one project are not shown in another');
});
