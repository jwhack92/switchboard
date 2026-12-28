'use strict';
// Unsaved text in a viewer (public/viewer-panel.js): what a change on disk, a
// save and another file do to it. The page is test-support/viewer-page.js: the
// shipped files with a real CodeMirror state and undo history, on a fake DOM.
//
// What this cannot show, and the app has to: how the bar looks, that the
// watcher reports a change (test/file-watch.test.js), and what main answers to
// a save (test/text-file.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { diskChange } = require('../public/text-base');
const { cut, load } = require('../test-support/source-cut');
const { viewerPage, type, undoIn, notice, press } = require('../test-support/viewer-page');

const A = 'C:\\w\\a.md';

function opened(text = 'one\n', opts) {
  const page = viewerPage({ disk: new Map([[A, text]]) });
  const panel = page.panel(opts);
  panel.open('a.md', A, text);
  return { page, panel };
}

test('diskChange: the four answers', () => {
  assert.equal(diskChange({ base: 'a', current: 'a', disk: 'a' }), 'same');
  assert.equal(diskChange({ base: 'a', current: 'b', disk: 'a' }), 'same');
  assert.equal(diskChange({ base: 'a', current: 'b', disk: 'b' }), 'known');
  assert.equal(diskChange({ base: 'a', current: 'a', disk: 'b' }), 'load');
  assert.equal(diskChange({ base: 'a', current: 'c', disk: 'b' }), 'conflict');
});

// --- The file changes while it is open ---

test('nothing typed: the new text is shown, without a notice', async () => {
  const { page, panel } = opened();
  await page.write(A, 'agent\n');
  assert.equal(panel.getContent(), 'agent\n');
  assert.equal(notice(panel), null);
});

test('a deleted file keeps its text on screen and says so, until it is back', async () => {
  const { page, panel } = opened();
  await page.gone(A);
  assert.equal(panel.getContent(), 'one\n');
  assert.equal(notice(panel), 'gone');
  await page.write(A, 'back\n');
  assert.equal(panel.getContent(), 'back\n');
  assert.equal(notice(panel), null);
});

test('the end of a long file: said, not edited, and followed', async () => {
  const { page, panel } = opened();
  const read = page.api.readFileForPanel;
  let size = 3e6;
  page.api.readFileForPanel = async (filePath) => ({ ...await read(filePath), tail: { size } });
  await page.write(A, 'the end\n');
  assert.equal(panel.getContent(), 'the end\n');
  assert.equal(notice(panel), 'tail');
  type(panel, 'MINE');
  assert.equal(panel.isDirty(), false);
  await panel._save();
  assert.deepEqual(page.saves, []);
  panel.reveal({ line: 12 });
  assert.match(panel.notice.el.textContent, /Line 12 is not looked for/);
  size = 4e6;
  await page.write(A, 'the end\nmore\n');
  assert.equal(panel.getContent(), 'the end\nmore\n');
  assert.match(panel.notice.el.textContent, /4000000|3\.8 MB/);
  await page.gone(A);
  assert.equal(notice(panel), 'gone');
  await page.write(A, 'the end\n');
  assert.equal(notice(panel), 'tail');
});

test('typed text is not compared with the end of a file that grew too long', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  const read = page.api.readFileForPanel;
  page.api.readFileForPanel = async (filePath) => ({ ...await read(filePath), tail: { size: 3e6 } });
  await page.write(A, 'the end\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(panel._doc.base, 'one\n', 'a save is still refused by main');
  assert.match(panel.notice.el.textContent, /too long/);
});

test('a hidden window reads a changed file once, when it is looked at again', async () => {
  const { page, panel } = opened();
  await page.hide(true);
  page.reads.length = 0;
  await page.write(A, 'agent\n');
  await page.write(A, 'agent 2\n');
  assert.equal(page.reads.length, 0);
  await page.hide(false);
  assert.equal(page.reads.length, 1);
  assert.equal(panel.getContent(), 'agent 2\n');
  await page.hide(true);
  await page.hide(false);
  assert.equal(page.reads.length, 1, 'nothing changed meanwhile');
});

test('something typed: the text stays, and the notice says the file changed', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(notice(panel), 'changed');
});

test('Load the file shows the disk text, and undo brings the typed text back', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  press(panel, 'Load the file');
  assert.equal(panel.getContent(), 'agent\n');
  assert.equal(notice(panel), null);
  undoIn(panel);
  assert.equal(panel.getContent(), 'one\nMINE');
});

test('Keep my text: the next change on disk is news again, the known one is not', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  press(panel, 'Keep my text');
  assert.equal(notice(panel), null);
  await page.write(A, 'agent\n');
  assert.equal(notice(panel), null);
  await page.write(A, 'agent 2\n');
  assert.equal(notice(panel), 'changed');
  assert.equal(panel.getContent(), 'one\nMINE');
});

test('the notice goes away when the file goes back to what it was', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  await page.write(A, 'one\n');
  assert.equal(notice(panel), null);
  assert.equal(panel.getContent(), 'one\nMINE');
});

test('a file with CRLF line ends is not seen as changed when it is not', async () => {
  const { page, panel } = opened('one\r\ntwo\r\n');
  type(panel, 'MINE');
  await page.write(A, 'one\r\ntwo\r\n');
  assert.equal(notice(panel), null);
  assert.equal(panel.getContent(), 'one\ntwo\nMINE');
});

// --- Saving ---

test('the own save is not news, also when the user types on', async () => {
  const { page, panel } = opened();
  type(panel, 'v2');
  await panel._save();
  type(panel, ' and more');
  await page.write(A, page.disk.get(A));
  assert.equal(panel.getContent(), 'one\nv2 and more');
  assert.equal(notice(panel), null);
});

test('a read that started before a save does not bring the old text back', async () => {
  const { page, panel } = opened();
  let answer;
  const real = page.api.readFileForPanel;
  page.api.readFileForPanel = () => { page.api.readFileForPanel = real; return new Promise((r) => { answer = r; }); };
  const reload = panel._reloadFromDisk();
  await page.settle();
  type(panel, 'v2');
  await panel._save();
  answer({ ok: true, content: 'one\n' });
  await reload;
  assert.equal(panel.getContent(), 'one\nv2');
  assert.equal(page.disk.get(A), 'one\nv2');
});

test('an answer for the file before does not land in the file after', async () => {
  const { page, panel } = opened();
  let answer;
  page.api.readFileForPanel = () => new Promise((r) => { answer = r; });
  const reload = panel._reloadFromDisk();
  await page.settle();
  panel.open('b.md', 'C:\\w\\b.md', 'two\n');
  answer({ ok: true, content: 'changed\n' });
  await reload;
  assert.equal(panel.getContent(), 'two\n');
});

test('a save that failed says so and keeps the text', async () => {
  const { page, panel } = opened();
  type(panel, 'v2');
  page.disk.delete(A);
  await panel._save();
  assert.equal(notice(panel), 'failed');
  assert.match(panel.notice.el.textContent, /Not saved\. Your text is still here\. File does not exist/);
  assert.equal(panel.getContent(), 'one\nv2');
  assert.equal(panel.isDirty(), true);

  panel.opts.onSave = async () => { throw new Error('no answer'); };
  await panel._save();
  assert.match(panel.notice.el.textContent, /Not saved\. Your text is still here\. no answer/);

  page.disk.set(A, 'one\n');
  panel.opts.onSave = page.api.saveFileForPanel;
  await panel._save();
  assert.equal(notice(panel), null);
  assert.equal(panel.isDirty(), false);
});

test('a save that wrote something else shows it, and asks when the user typed on', async () => {
  const { panel } = opened('one\n', { onSave: async (_path, content) => ({ ok: true, content: 'block\n' + content }) });
  await panel._save();
  assert.equal(panel.getContent(), 'block\none\n');
  assert.equal(panel.isDirty(), false);

  const saving = panel._save();
  type(panel, 'more');
  await saving;
  assert.equal(panel.getContent(), 'block\none\nmore');
  assert.equal(notice(panel), 'changed');
});

// --- The file is newer and nobody told the viewer ---

test('a save over a newer file is refused; the user can load it', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  page.disk.set(A, 'agent\n');
  await panel._save();
  assert.equal(page.disk.get(A), 'agent\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(notice(panel), 'refused');
  await page.write(A, 'agent\n');
  assert.equal(notice(panel), 'refused', 'the watcher’s late news does not take "Not saved" away');
  press(panel, 'Load the file');
  assert.equal(panel.getContent(), 'agent\n');
});

test('or save over it, unless it changed once more', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  page.disk.set(A, 'agent\n');
  await panel._save();
  page.disk.set(A, 'agent 2\n');
  press(panel, 'Save my text');
  await page.settle();
  assert.equal(page.disk.get(A), 'agent 2\n');
  assert.equal(notice(panel), 'refused');
  press(panel, 'Save my text');
  await page.settle();
  assert.equal(page.disk.get(A), 'one\nMINE');
  assert.equal(notice(panel), null);
});

test('Keep my text and then a save replaces the file', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  press(panel, 'Keep my text');
  await panel._save();
  assert.equal(page.disk.get(A), 'one\nMINE');
});

test('Ctrl+S with nothing typed shows the newer file and asks nothing', async () => {
  const { page, panel } = opened();
  page.disk.set(A, 'agent\n');
  await panel._save();
  assert.equal(panel.getContent(), 'agent\n');
  assert.equal(page.disk.get(A), 'agent\n');
  assert.equal(notice(panel), null);
});

test('two quick saves: the second starts from what the first wrote', async () => {
  const { page, panel } = opened();
  type(panel, 'a');
  const first = panel._save();
  type(panel, 'b');
  await Promise.all([first, panel._save()]);
  assert.equal(page.disk.get(A), 'one\nab');
  assert.equal(notice(panel), null);
});

// --- Another file in the same viewer ---

const B = 'C:\\w\\b.md';
/** Click one file and then another, the way the Plans list does. */
const openBoth = () => {
  const { page, panel } = opened('# plan A\n', { language: 'markdown' });
  page.disk.set(B, '# plan B\n');
  panel.open('b.md', B, '# plan B\n');
  return { page, panel };
};

test('undo after another file was opened does not bring the first one back', async () => {
  const { page, panel } = openBoth();
  for (let i = 0; i < 3; i++) undoIn(panel);
  assert.equal(panel.getContent(), '# plan B\n');
  await panel._save();
  assert.equal(page.disk.get(B), '# plan B\n');
});

test('undo in the first file does not empty it, and undoes what was typed', () => {
  const { panel } = opened('# plan A\n', { language: 'markdown' });
  undoIn(panel);
  assert.equal(panel.getContent(), '# plan A\n');
  type(panel, 'x');
  undoIn(panel);
  assert.equal(panel.getContent(), '# plan A\n');
});

test('the search bar of the first file is not left for the second', () => {
  const { page, panel } = opened();
  panel.editorEl._cmSearchBar = { close() {} };
  panel.editorEl.appendChild(new page.El());
  panel.open('b.md', B, 'two');
  assert.equal(panel.editorEl._cmSearchBar, undefined);
  assert.deepEqual(panel.editorEl.children.map((e) => e.className), ['cm-editor']);
});

test('text typed in a file that was left comes back with it, and can be given up', () => {
  const { panel } = opened();
  type(panel, 'MINE');
  panel.open('b.md', B, 'two\n');
  assert.equal(panel.getContent(), 'two\n');
  assert.equal(notice(panel), null);
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(notice(panel), 'restored');
  press(panel, 'Load the file');
  assert.equal(panel.getContent(), 'one\n');
  panel.open('b.md', B, 'two\n');
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\n', 'given up is given up');
});

test('the file changed while its typed text was away: the notice asks', () => {
  const { panel } = opened();
  type(panel, 'MINE');
  panel.open('b.md', B, 'two\n');
  panel.open('a.md', A, 'agent\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(notice(panel), 'changed');
  press(panel, 'Load the file');
  assert.equal(panel.getContent(), 'agent\n');
});

test('the same file opened again keeps the typed text without a word', () => {
  const { panel } = opened();
  type(panel, 'MINE');
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(notice(panel), null);
});

test('typed text outlives an image in between, and a closed panel', () => {
  const { panel } = opened();
  type(panel, 'MINE');
  panel.open('p.png', 'C:\\w\\p.png', undefined, { previewType: 'image', mimeType: 'image/png', base64: '' });
  panel.destroy();
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\nMINE');
  panel.destroy({ discard: true });
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\n', 'moved to the trash with it');
});

test('a save that ends after the file was left: saved text does not come back as unsaved', async () => {
  const { page, panel } = opened();
  type(panel, 'v2');
  const saving = panel._save();
  panel.open('b.md', B, 'two\n');
  await saving;
  panel.open('a.md', A, page.disk.get(A));
  assert.equal(panel.getContent(), 'one\nv2');
  assert.equal(notice(panel), null);
  assert.equal(panel.isDirty(), false);
});

test('a save that fails after the file was left: the text is not lost', async () => {
  const { page, panel } = opened();
  page.disk.delete(A);
  type(panel, 'v2');
  const saving = panel._save();
  panel.open('b.md', B, 'two\n');
  await saving;
  assert.equal(notice(panel), null, 'nothing about a.md over b.md');
  panel.open('a.md', A, 'one\n');
  assert.equal(panel.getContent(), 'one\nv2');
  assert.match(panel.notice.el.textContent, /Not saved\. Your text is still here\. File does not exist/, 'said when it is back');
  panel.open('b.md', B, 'two\n');
  panel.open('a.md', A, 'one\n');
  assert.equal(notice(panel), 'restored', 'said once');
});

test('a save that fails when its file is back on screen says so there', async () => {
  const { panel } = opened();
  let answer;
  panel.opts.onSave = () => new Promise((r) => { answer = r; });
  type(panel, 'v2');
  const saving = panel._save();
  panel.open('b.md', B, 'two\n');
  panel.open('a.md', A, 'one\n');
  assert.equal(notice(panel), 'restored');
  answer({ ok: false, error: 'EBUSY' });
  await saving;
  assert.match(panel.notice.el.textContent, /Not saved\. Your text is still here\. EBUSY/);
});

test('a failed save does not hide that the file changed meanwhile', async () => {
  const { panel } = opened('one\n', { onSave: async () => ({ ok: false, error: 'EBUSY' }) });
  type(panel, 'v2');
  const saving = panel._save();
  panel.open('b.md', B, 'two\n');
  await saving;
  panel.open('a.md', A, 'agent\n');
  assert.equal(notice(panel), 'changed');
});

// --- Previews: an image, a PDF, an HTML page ---

test('an image that is written again is shown again, and its watch ends with it', async () => {
  const { page, panel } = opened();
  const P = 'C:\\w\\p.png';
  const watched = [];
  page.api.watchFile = (filePath) => watched.push(filePath);
  page.api.unwatchFile = (filePath) => watched.splice(watched.indexOf(filePath), 1);
  page.api.readFileForPanel = async () => ({ ok: true, filePath: P, previewType: 'image', mimeType: 'image/png', base64: 'BBBB' });
  const src = () => panel.mediaEl.all().filter((e) => e.tagName === 'IMG').map((e) => e.src);
  panel.open('p.png', P, undefined, { previewType: 'image', mimeType: 'image/png', base64: 'AAAA' });
  assert.deepEqual(watched, [P]);
  await page.write(P, '');
  assert.deepEqual(src(), ['data:image/png;base64,BBBB']);
  assert.deepEqual(watched, [P]);
  page.api.readFileForPanel = async () => ({ ok: false, error: 'EBUSY' });
  await page.write(P, '');
  assert.deepEqual(src(), ['data:image/png;base64,BBBB'], 'no new one to show: the old one stays');
  panel.destroy();
  assert.deepEqual(watched, []);
  panel.open('x.bin', 'x.bin', undefined, { unavailable: 'File type cannot be previewed' });
  assert.deepEqual(watched, [], 'nothing on screen that could change');
});

test('an HTML page that is written again is loaded anew from the address it was opened with', async () => {
  const { page, panel } = opened();
  const P = 'C:\\w\\out\\r.html';
  // The address read-file-for-panel makes is for the file's own folder only; the
  // one from the project's file list lets the page use the project's files too.
  page.api.readFileForPanel = async () => ({ ok: true, filePath: P, previewType: 'html', previewUrl: 'preview://folder/r.html', content: '<p>2' });
  panel.open('r.html', P, '<p>1', { previewType: 'html', previewUrl: 'preview://project/out/r.html' });
  const before = panel.mediaEl.children[0];
  await page.write(P, '<p>2');
  const [after] = panel.mediaEl.children;
  assert.notEqual(after, before);
  assert.equal(after.src, 'preview://project/out/r.html');
  assert.equal(after.attributes.sandbox, '');
});

test('Ctrl+S over an image writes nothing', async () => {
  const { page, panel } = opened();
  panel.open('p.png', 'C:\\w\\p.png', undefined, { previewType: 'image', mimeType: 'image/png', base64: '' });
  await panel._save();
  assert.deepEqual(page.saves, []);
});

test('the plan editor starts with the text it is given', () => {
  let config;
  const context = load(cut('public/codemirror-setup.js', 'function createPlanEditor(', '// ── Language Detection'), {
    file: 'public/codemirror-setup.js',
    globals: {
      EditorState: { create: (c) => { config = c; return {}; }, readOnly: { of: (on) => ({ readOnly: on }) } },
      EditorView: class { static lineWrapping = {}; },
      Compartment: class { of() {} },
      ...Object.fromEntries(['lineNumbers', 'highlightActiveLineGutter', 'highlightSpecialChars', 'history', 'foldGutter',
        'drawSelection', 'indentOnInput', 'bracketMatching', 'highlightActiveLine', 'highlightSelectionMatches',
        'cmFloatingSearch', 'markdown', 'syntaxHighlighting'].map((name) => [name, () => {}])),
      editorKeys: () => [], cmFindKeymap: {}, cmGotoLineKeymap: {}, cmSaveKeymap: {}, markdownLanguage: {}, languages: [],
      editorColors: {}, appThemePatch: {}, cmChangeListener: {}, diskMarksField: {},
    },
  });
  context.createPlanEditor({}, '# plan A');
  assert.equal(config.doc, '# plan A');
  assert.ok(config.extensions.some((e) => e?.readOnly === false));
  context.createPlanEditor({}, '', { readOnly: true });
  assert.ok(config.extensions.some((e) => e?.readOnly === true));
});

// --- The Save button ---

test('Save is there exactly while there is something to save, also for kept text of a file that changed meanwhile', async () => {
  const { page, panel } = opened();
  page.disk.set(B, 'two\n');
  const isThere = () => !panel.toolbar.saveBtn.classList.contains('nothing-to-save');
  assert.equal(isThere(), false);
  type(panel, 'MINE');
  assert.equal(isThere(), true);
  panel.open('b.md', B, 'two\n');
  assert.equal(isThere(), false, 'another file, with nothing typed');
  page.disk.set(A, 'agent\n');
  panel.open('a.md', A, 'agent\n');
  assert.ok(panel.getContent().includes('MINE'));
  assert.equal(notice(panel), 'changed');
  assert.equal(isThere(), true, 'the text that was kept');
  panel.open('b.md', B, 'two\n');
  type(panel, 'x');
  await panel._save();
  assert.equal(isThere(), false, 'saved');
});

// --- A file that is not UTF-8 ---

test('a file that is not UTF-8 is shown, and can be neither edited nor saved', async () => {
  for (const language of ['markdown', 'auto']) {
    const { page, panel } = opened('one\n', { language });
    panel.open('a.md', A, 'F\uFFFD\n', { notUtf8: true });
    assert.equal(notice(panel), 'readOnly');
    assert.equal(panel.toolbar.saveBtn.style.display, 'none');
    type(panel, 'x');
    assert.equal(panel.getContent(), 'F\uFFFD\n');
    await panel._save();
    assert.deepEqual(page.saves, []);

    panel.open('b.md', B, 'two\n');
    assert.equal(notice(panel), null);
    assert.equal(panel.toolbar.saveBtn.style.display, '');
    type(panel, 'x');
    assert.equal(panel.getContent(), 'two\nx');
  }
});

test('the Plans and the Memory tab hand on that a file is not UTF-8', async () => {
  const { page, panel } = opened();
  const view = () => ({ style: {}, querySelector: () => null, querySelectorAll: () => [] });
  Object.assign(page.window, {
    CSS: { escape: String }, planPanel: panel, memoryPanel: panel, hideAllViewers() {}, takeViewTurn: () => () => true,
    holdsFile: () => false, noteReader: null,
    ...Object.fromEntries(['memoryContent', 'placeholder', 'terminalArea', 'planViewer', 'statsViewer', 'settingsViewer', 'memoryViewer'].map((name) => [name, view()])),
  });
  const source = 'public/plans-memory-view.js';
  page.eval(cut(source, 'async function openPlan(', 'function hideAllViewers('));
  page.eval(cut(source, 'async function openMemory('));
  page.api.readPlan = async () => ({ content: 'F\uFFFD\n', notUtf8: true, filePath: A });
  page.api.readMemory = async () => ({ content: 'F\uFFFD\n', notUtf8: true });
  for (const open of ["openPlan({ filename: 'a.md', title: 'a' })", "openMemory({ filename: 'a.md', filePath: 'C:/w/m.md' })"]) {
    panel.open('b.md', B, 'two\n');
    await page.eval(open);
    assert.equal(notice(panel), 'readOnly', open);
    assert.equal(panel.getContent(), 'F\uFFFD\n');
  }
});

test('the file becomes UTF-8 while it is open: it can be edited then', async () => {
  const { page, panel } = opened();
  panel.open('a.md', A, 'F\uFFFD\n', { notUtf8: true });
  await page.write(A, 'F\u00fc\n');
  assert.equal(notice(panel), null);
  type(panel, 'x');
  assert.equal(panel.getContent(), 'F\u00fc\nx');
});

// --- The file is renamed ---

const TEXT = 'C:\\w\\b.txt';
const toText = (p) => (p === A ? TEXT : p);

test('a rename keeps the notice and the watch, and the next change on disk is heard', async () => {
  const { page, panel } = opened();
  const watched = [A];
  page.api.watchFile = (filePath) => watched.push(filePath);
  page.api.unwatchFile = (filePath) => watched.splice(watched.indexOf(filePath), 1);
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  panel.relocate(toText);
  assert.equal(notice(panel), 'changed');
  assert.deepEqual(watched, [TEXT]);
  press(panel, 'Keep my text');
  await page.write(TEXT, 'agent 2\n');
  assert.equal(notice(panel), 'changed');
});

test('a save that runs while the file is renamed is still known as saved', async () => {
  const { page, panel } = opened();
  let answer;
  panel.opts.onSave = () => new Promise((r) => { answer = r; });
  type(panel, 'v2');
  panel._save();
  const moved = panel.saveDone().then(() => panel.relocate(toText));
  answer({ ok: true });
  await moved;
  await page.settle();
  assert.equal(panel.filePath, TEXT);
  assert.equal(panel.isDirty(), false);
});

test('a markdown preview does not cover the text when the file is no markdown any more', () => {
  const { page, panel } = opened('one\n', { storageKey: 'preview' });
  panel._togglePreview();
  type(panel, 'MINE');
  panel.relocate(toText);
  assert.equal(panel.previewMode, false);
  assert.equal(panel.editorEl.style.display, '');
  assert.equal(panel.previewEl.style.display, 'none');
  assert.equal(panel.toolbar.previewBtn.style.display, 'none');
  assert.equal(panel.getContent(), 'one\nMINE');
  assert.equal(page.window.localStorage.getItem('preview'), 'true', 'what the user chose for markdown stays');
  panel.relocate((p) => (p === TEXT ? A : p));
  assert.equal(panel.toolbar.previewBtn.style.display, '');
});

test('an HTML page that was renamed is shown from its new address when it changes', async () => {
  const page = viewerPage();
  const panel = page.panel();
  panel.open('a.html', 'C:\\w\\a.html', undefined, { previewType: 'html', previewUrl: 'preview://t/a.html' });
  panel.relocate((p) => p.replace('a.html', 'b.html'));
  page.api.readFileForPanel = async (filePath) => ({ ok: true, filePath, previewType: 'html', content: 'x', previewUrl: 'preview://t/b.html' });
  await page.write('C:\\w\\b.html', 'x');
  assert.equal(panel.mediaEl.children[0].src, 'preview://t/b.html');
});

// Another file had the new name before, with unsaved text, and was deleted.

const OLD = 'C:\\w\\old.txt';

/** old.txt was left with unsaved text and then deleted; a.md is on screen. */
function withDeletedDraft() {
  const page = viewerPage({ disk: new Map([[A, 'new\n']]) });
  const panel = page.panel();
  panel.open('old.txt', OLD, 'old\n');
  type(panel, 'OLD DRAFT');
  panel.open('a.md', A, 'new\n');
  return { page, panel };
}
/** a.md gets the name of the deleted file. */
function renameToOld(page, panel) {
  page.disk.set(OLD, page.disk.get(A));
  page.disk.delete(A);
  panel.relocate((p) => (p === A ? OLD : p));
}

test('a file renamed to the name of a deleted one is not saved over with the old unsaved text', async () => {
  const { page, panel } = withDeletedDraft();
  renameToOld(page, panel);
  type(panel, 'MORE');
  await panel._save();
  assert.equal(page.disk.get(OLD), 'new\nMORE');
  panel.open('b.md', B, 'two\n');
  panel.open('old.txt', OLD, page.disk.get(OLD));
  assert.equal(panel.getContent(), 'old\nOLD DRAFT', 'the old text is offered');
  assert.equal(notice(panel), 'changed', 'as a question');
  await panel._save();
  assert.equal(notice(panel), 'refused');
  assert.equal(page.disk.get(OLD), 'new\nMORE');
  press(panel, 'Load the file');
  assert.equal(panel.getContent(), 'new\nMORE');
  panel.open('b.md', B, 'two\n');
  panel.open('old.txt', OLD, page.disk.get(OLD));
  assert.equal(panel.getContent(), 'new\nMORE', 'offered once');
  assert.equal(notice(panel), null);
});

test('both unsaved texts live on when the renamed file has one too', async () => {
  for (const onScreen of [true, false]) {
    const { page, panel } = withDeletedDraft();
    type(panel, 'MINE');
    if (!onScreen) panel.open('b.md', B, 'two\n');
    renameToOld(page, panel);
    if (onScreen) panel.open('b.md', B, 'two\n');
    panel.open('old.txt', OLD, 'new\n');
    assert.equal(panel.getContent(), 'new\nMINE', 'its own text comes first');
    assert.equal(notice(panel), 'restored');
    await panel._save();
    panel.open('old.txt', OLD, page.disk.get(OLD));
    assert.equal(panel.getContent(), 'new\nMINE', 'the file did not leave the screen');
    panel.open('b.md', B, 'two\n');
    panel.relocate((p) => p.replace('old.txt', 'now.txt'));
    panel.open('now.txt', 'C:\\w\\now.txt', 'new\nMINE');
    assert.equal(panel.getContent(), 'old\nOLD DRAFT', 'and the other one follows the next rename');
    assert.equal(notice(panel), 'changed');
  }
});

test('the old text is never put on screen without a word', () => {
  const { page, panel } = withDeletedDraft();
  renameToOld(page, panel);
  panel.open('b.md', B, 'two\n');
  panel.open('old.txt', OLD, 'old\n');
  assert.equal(panel.getContent(), 'old\nOLD DRAFT');
  assert.equal(notice(panel), 'restored');
});

test('unsaved text that is renamed to the deleted file on screen waits its turn', async () => {
  const { page, panel } = withDeletedDraft();
  type(panel, 'MINE');
  panel.open('old.txt', OLD, 'old\n');   // on screen, with its own unsaved text
  renameToOld(page, panel);
  await page.write(OLD, 'new\n');
  assert.equal(panel.getContent(), 'old\nOLD DRAFT');
  assert.equal(notice(panel), 'changed');
  press(panel, 'Keep my text');
  await panel._save();
  assert.equal(page.disk.get(OLD), 'old\nOLD DRAFT');
  panel.open('b.md', B, 'two\n');
  panel.open('old.txt', OLD, 'old\nOLD DRAFT');
  assert.equal(panel.getContent(), 'new\nMINE');
  assert.equal(notice(panel), 'changed');
});

// --- Beside the text before: the editor of a diff in the Git tab ---

test('an editor beside the text before is as safe as the other one, and keeps that text', async () => {
  const page = viewerPage({ disk: new Map([[A, 'two\n']]) });
  const panel = page.panel();
  const against = { text: 'one\n', split: true };
  panel.open('a.md', A, 'two\n', { against });
  assert.deepEqual([panel.editorView.original, panel.editorView.split], ['one\n', true]);
  type(panel, 'MINE');
  await page.write(A, 'agent\n');
  assert.equal(notice(panel), 'changed');
  await panel._save();
  assert.equal(page.disk.get(A), 'agent\n');
  assert.equal(notice(panel), 'refused');
  // It is left, and opened again without the text before: the typed text is back.
  panel.destroy();
  panel.open('a.md', A, 'agent\n');
  assert.equal(panel.editorView.original, undefined);
  assert.equal(panel.getContent(), 'two\nMINE');
  press(panel, 'Load the file');
  // A link is followed from its preview, and Back shows both again.
  panel.open('a.md', A, 'agent\n', { against });
  type(panel, 'AGAIN');
  const snapshot = panel.snapshot();
  panel._closeText({ discard: true });
  await panel.restore(snapshot);
  assert.equal(panel.editorView.original, 'one\n');
  assert.equal(panel.getContent(), 'agent\nAGAIN');
  assert.equal(panel.isDirty(), true);
});

// --- Text that is added from a terminal ---

test('added text goes behind what is on the disk now, and can be saved', async () => {
  const { page, panel } = opened('one');
  page.disk.set(A, 'one\nof another window\n');    // no word of the watcher: another file was on screen
  assert.equal(await panel.addAtEnd('Cents.'), true);
  assert.equal(panel.getContent(), 'one\nof another window\n\nCents.\n');
  assert.deepEqual([notice(panel), panel.isDirty()], [null, true]);
  assert.equal(await panel.addAtEnd('Metres.'), true);
  assert.equal(panel.getContent(), 'one\nof another window\n\nCents.\n\nMetres.\n', 'the first is not saved yet');
});

test('added text is shown from its beginning, and never lands in the file that is opened meanwhile', async () => {
  const { page, panel } = opened('one\n');
  const places = [];
  page.window.CMEditorView.scrollIntoView = (at) => { places.push(at); return []; };
  await panel.addAtEnd('Cents.\n'.repeat(80).trim());
  assert.equal(places.at(-1), 'one\n\n'.length);
  const adding = panel.addAtEnd('Late.');
  panel.open('b.md', 'C:\\w\\b.md', 'b\n');
  assert.equal(await adding, false);
  assert.equal(panel.getContent(), 'b\n');
});

// --- Typed text of a file that is gone ---

const labels = (panel) => panel.notice.el.all().filter((el) => el.tagName === 'BUTTON').map((el) => el.textContent);
const THROW = 'Throw my text away\u2026';

test('a file that is deleted under typed text: nothing is offered that would empty it', async () => {
  const { page, panel } = opened();
  type(panel, 'MINE');
  await page.gone(A);
  assert.match(panel.notice.el.textContent, /deleted or moved\. Your unsaved text is still here/);
  assert.deepEqual(labels(panel), [THROW]);
  await page.write(A, 'one\n');
  assert.equal(notice(panel), null, 'it is back as it was');
  await page.write(A, 'agent\n');
  assert.deepEqual(labels(panel), ['Load the file', 'Keep my text']);
  await page.write(A, ''); // a program that empties a file before it deletes it
  await page.gone(A);
  assert.deepEqual([labels(panel), panel.getContent()], [[THROW], 'one\nMINE'], 'what could be loaded is gone too');
});

test('openKept: the typed text of a file that is not there, also when the file was empty', () => {
  for (const before of ['one\n', '']) {
    const { panel } = opened(before);
    type(panel, 'MINE');
    const view = panel.editorView;
    panel.openKept('a.md', A);
    assert.equal(panel.editorView, view, 'it is on screen, with its undo');
    assert.deepEqual(labels(panel), [THROW]);
    panel.open('b.md', 'C:\\w\\b.md', 'b');
    assert.equal(panel.holdsUnsaved(A), true);
    panel.openKept('a.md', A);
    assert.deepEqual([panel.getContent(), panel.isDirty(), labels(panel)], [before + 'MINE', true, [THROW]]);
    undoIn(panel);
    assert.equal(panel.getContent(), before + 'MINE', 'there is no empty text before it');
  }
});

test('typed after the file was deleted, or after a save that failed: the notice says what can be done', async () => {
  const { page, panel } = opened();
  await page.gone(A);
  assert.deepEqual([notice(panel), labels(panel)], ['gone', []]);
  type(panel, 'MINE');
  assert.deepEqual([notice(panel), labels(panel)], ['goneTyped', [THROW]]);
  panel.notice.show('failed', 'It is not there.');
  panel.openKept('a.md', A);
  assert.deepEqual([notice(panel), labels(panel), panel.getContent()], ['goneTyped', [THROW], 'one\nMINE']);
});

test('a file that came back unheard is not thrown away as gone, and its notice goes when it is opened again', async () => {
  for (const act of ['press', 'open']) {
    const { page, panel } = opened();
    let asked = 0;
    page.window.confirmDialog = async () => { asked += 1; return true; };
    type(panel, 'MINE');
    await page.gone(A);
    page.disk.set(A, 'one\n'); // and nobody is told
    if (act === 'press') press(panel, THROW); else panel.isThere();
    await page.settle();
    assert.deepEqual([asked, panel.getContent(), panel.isDirty(), notice(panel)], [0, 'one\nMINE', true, null], act);
  }
});

test('text that was saved after its file was left is not unsaved', async () => {
  const { page, panel } = opened();
  let done;
  page.api.saveFileForPanel = () => new Promise((resolve) => { done = () => resolve({ ok: true }); });
  type(panel, 'MINE');
  const saving = panel._save();
  panel.open('b.md', 'C:\\w\\b.md', 'b');
  assert.equal(panel.holdsUnsaved(A), true);
  done();
  await saving;
  assert.equal(panel.holdsUnsaved(A), false);
});

test('typed text of a file that is gone is thrown away only after a question', async () => {
  const thrown = [];
  const { page, panel } = opened('one\n', { onThrownAway: (filePath) => thrown.push(filePath) });
  let answer = false;
  const asked = [];
  page.window.confirmDialog = async (message, { title }) => { asked.push(title); return answer; };
  type(panel, 'MINE');
  await page.gone(A);
  press(panel, THROW);
  await page.settle();
  assert.deepEqual([asked, panel.getContent(), thrown], [['Throw away your text in \u201ca.md\u201d?'], 'one\nMINE', []]);
  page.window.confirmDialog = async () => { await page.write(A, 'one\n'); return true; };
  press(panel, THROW);
  await page.settle();
  await page.settle(); // the question waited for one itself
  assert.deepEqual([panel.getContent(), thrown], ['one\nMINE', []], 'the file came back while the question stood there');
  await page.gone(A);
  page.window.confirmDialog = async () => answer;
  answer = true;
  press(panel, THROW);
  await page.settle();
  assert.deepEqual([thrown, panel.holdsUnsaved(A), panel.filePath], [[A], false, '']);
});
