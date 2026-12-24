'use strict';
// public/viewer-panel.js and the toolbar it builds, run together in a context
// of their own. The page, the editor and main are fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { cut, load } = require('../test-support/source-cut');
const { Element, fakeEditor, watchList } = require('../test-support/fake-page');

const source = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function viewerPage({ files = {}, fileRefs = true } = {}) {
  const page = { copied: [], copyWorks: true, files, reads: [], saves: [], editors: [], watched: watchList(), refs: [], refreshed: 0, headings: 0,
    images: [], anchors: [], opened: [] };
  const storage = new Map();
  const view = (parent, content, options) => {
    const made = fakeEditor(parent, content, options);
    page.editors.push(made);
    return made;
  };
  const window = {
    createEditableViewer: (parent, content, filename, options) => view(parent, content, { ...options, filename }),
    createPlanEditor: (parent, content, options) => view(parent, content, { ...options, plan: true }),
    CMEditorView: { lineWrapping: 'wrap', scrollIntoView: (position, options) => ({ position, ...options }) },
    JsonReader: null,
    api: {
      readFileForPanel: async (filePath, options) => {
        page.reads.push({ filePath, options });
        const file = page.files[filePath];
        if (file === undefined) return { ok: false, error: 'ENOENT' };
        return typeof file === 'string' ? { ok: true, filePath, previewType: 'text', content: file } : { ok: true, filePath, ...file };
      },
      watchFile: filePath => page.watched.add(filePath),
      unwatchFile: filePath => page.watched.delete(filePath),
      onFileChanged: fn => { page.changed = fn; },
    },
  };
  if (fileRefs) {
    window.FileRefs = {
      attach: (container, options) => { page.refs.push({ container, options }); return { refresh: () => { page.refreshed++; }, dispose() {} }; },
      markHeadings: () => { page.headings++; },
      localImages: (_container, context) => { page.images.push({ ...context }); },
      scrollToAnchor: (_container, slug) => { page.anchors.push(slug); },
    };
  }
  const context = vm.createContext({
    window, KeyTitles: require('../test-support/key-titles').keyTitles(),
    document: page.document = { createElement: tag => new Element(tag), addEventListener() {}, activeElement: null },
    navigator: { platform: 'Win32' },
    samePathKey: require('../public/worktree-groups').samePathKey,
    copyText: async (text) => { page.copied.push(text); return page.copyWorks; },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    renderMarkdownDocument: text => `<p>${text}</p>`,
    setTimeout: fn => fn(),
    clearTimeout() {},
    URL, Blob, atob,
    CustomEvent: class {},
  });
  vm.runInContext(source('editor-load.js'), context);
  Object.assign(context, { needEditor: window.needEditor, readWithEditor: window.readWithEditor });
  vm.runInContext(source('icons.js'), context);
  context.ICONS = window.ICONS;
  vm.runInContext(source('viewer-toolbar.js'), context);
  context.toggleMarkdownPreview = window.toggleMarkdownPreview;
  for (const name of ['text-base.js', 'text-changes.js', 'viewer-follow.js', 'viewer-notice.js', 'viewer-panel.js']) vm.runInContext(source(name), context);
  page.storage = storage;
  page.window = window;
  page.panel = (opts = {}) => {
    const container = new Element();
    const panel = new window.ViewerPanel(container, {
      language: 'markdown',
      // Main refuses when the file is not what the edit started from.
      onSave: async (filePath, content, base) => {
        const disk = page.files[filePath];
        if (typeof disk === 'string' && disk !== base) return { ok: false, code: 'CONFLICT', disk };
        page.saves.push({ filePath, content });
        if (typeof disk === 'string') page.files[filePath] = content;
        return { ok: true };
      },
      ...opts,
    });
    panel.pressSave = async () => {
      panel.toolbar.saveBtn.click();
      container.emit('cm-save');
      await tick();
    };
    panel.type = text => panel.editorView.dispatch({ changes: { from: 0, to: 0, insert: text } });
    return panel;
  };
  return page;
}

test('a read-only file cannot be saved, by the button or by Ctrl+S', async () => {
  const page = viewerPage();
  const panel = page.panel();
  panel.open('a', '/work/a.js', 'one', { readOnly: true });
  assert.equal(panel.toolbar.saveBtn.style.display, 'none');
  assert.equal(panel.editorView.options.readOnly, true);
  assert.equal(panel.editorView.options.filename, '/work/a.js', 'the language of that file');
  await panel.pressSave();
  assert.deepEqual(page.saves, []);

  panel.open('b', '/work/b.md', 'two');
  assert.equal(page.editors[0].destroyed, true, 'the read-only editor is not reused');
  assert.equal(panel.toolbar.saveBtn.style.display, '');
  await panel.pressSave();
  assert.deepEqual(page.saves.map(save => save.filePath), ['/work/b.md', '/work/b.md']);
});

test('a save records what is on disk; typing afterwards is an edit', async () => {
  const page = viewerPage();
  const panel = page.panel();
  panel.open('a', '/work/a.md', 'one\r\ntwo');
  assert.equal(panel.isDirty(), false, 'line endings are not an edit');
  panel.type('x');
  assert.equal(panel.isDirty(), true);
  await panel.pressSave();
  assert.equal(panel.isDirty(), false);
});

test('opening a linked file and going back restores text, edit, scroll and preview choice', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'first', '/work/b.js': 'second' } });
  const panel = page.panel({ storageKey: 'mode' });
  panel.open('A', '/work/a.md', 'first');
  panel.type('edit ');
  panel.editorView.scrollDOM.scrollTop = 70;
  const state = panel.editorView.state;
  assert.equal(panel.toolbar.backBtn.style.display, 'none');

  await panel.openLinked({ filePath: '/work/b.js' });
  assert.deepEqual([page.reads.at(-1).filePath, { ...page.reads.at(-1).options }], ['/work/b.js', { view: true }]);
  assert.equal(panel.filePath, '/work/b.js');
  assert.equal(panel.getContent(), 'second');
  assert.equal(panel.editorView.options.readOnly, true);
  assert.equal(panel.toolbar.backBtn.style.display, '');
  assert.equal(panel.viewingLink(), true);

  panel.toolbar.backBtn.click();
  await tick();
  assert.equal(panel.filePath, '/work/a.md');
  assert.equal(panel.toolbar.titleEl.textContent, 'A');
  assert.equal(panel.editorView.state, state, 'the state itself, undo history and all');
  assert.equal(panel.getContent(), 'edit first');
  assert.equal(panel.isDirty(), true);
  assert.equal(panel.editorView.scrollDOM.scrollTop, 70);
  assert.equal(panel.previewMode, false);
  assert.equal(panel.toolbar.backBtn.style.display, 'none');
  assert.equal(panel.toolbar.saveBtn.style.display, '');
  assert.deepEqual([...page.watched], ['/work/a.md']);
  assert.equal(page.reads.length, 2, 'the file is read again');
  assert.equal(panel.notice.el.style.display, 'none', 'it did not change, so nothing is asked');
});

test('back to a preview shows the preview where it was, with the disk text when there were no edits', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'first', '/work/b.md': 'second' } });
  const panel = page.panel({ storageKey: 'mode' });
  panel.open('A', '/work/a.md', 'first');
  panel.toolbar.previewBtn.click();
  panel.previewEl.scrollTop = 33;

  await panel.openLinked({ filePath: '/work/b.md' });
  assert.equal(panel.previewMode, true, 'a link followed from a preview opens as one');
  panel.previewEl.scrollTop = 0;
  page.files['/work/a.md'] = 'changed on disk';
  panel.back();
  await tick();
  assert.equal(panel.previewMode, true);
  assert.equal(page.storage.get('mode'), 'true');
  assert.equal(panel.previewEl.scrollTop, 33);
  assert.equal(panel.getContent(), 'changed on disk');
  assert.equal(panel.isDirty(), false);
});

test('back goes one file at a time; backToStart goes all the way', async () => {
  const page = viewerPage({ files: { '/work/b.md': 'b', '/work/c.md': 'c' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'a');
  await panel.openLinked({ filePath: '/work/b.md' });
  await panel.openLinked({ filePath: '/work/c.md' });
  panel.back();
  assert.equal(panel.filePath, '/work/b.md');
  assert.equal(panel.editorView.options.readOnly, true);
  await panel.openLinked({ filePath: '/work/c.md' });
  panel.backToStart();
  assert.equal(panel.filePath, '/work/a.md');
  assert.equal(panel.viewingLink(), false);
});

test('an image comes back from its snapshot, and a file that cannot be read says why', async () => {
  const page = viewerPage({ files: { '/work/p.png': { previewType: 'image', mimeType: 'image/png', base64: 'AA==' } } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'a');
  await panel.openLinked({ filePath: '/work/nope.md' });
  assert.equal(panel.filePath, '/work/a.md');
  assert.equal(panel.notice.el.textContent, '/work/nope.md was not opened. ENOENT');
  assert.equal(panel.notice.el.attributes.role, 'status');
  assert.equal(panel.viewingLink(), false);

  await panel.openLinked({ filePath: '/work/p.png' });
  assert.equal(panel.notice.el.textContent, '');
  assert.equal(panel.mediaEl.querySelector('.viewer-panel-image').src, 'data:image/png;base64,AA==');
  assert.equal(panel.toolbar.saveBtn.style.display, 'none');
  panel.back();
  assert.equal(panel.filePath, '/work/a.md');
  assert.equal(panel.editorEl.style.display, '');
});

test('a read that answers after the panel moved on is dropped', async () => {
  const page = viewerPage({ files: { '/work/b.md': 'b' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'a');
  const linked = panel.openLinked({ filePath: '/work/b.md' });
  panel.open('C', '/work/c.md', 'c');
  await linked;
  assert.equal(panel.filePath, '/work/c.md');

  page.files['/work/c.md'] = 'c changed';
  page.changed('/work/c.md');
  panel.open('D', '/work/d.md', 'd');
  await tick();
  assert.equal(panel.getContent(), 'd', 'the reload of the old file does not land in the new one');

  const again = panel.openLinked({ filePath: '/work/b.md' });
  panel.destroy();
  await again;
  assert.equal(panel.filePath, '');
  assert.equal(panel.viewingLink(), false);
});

test('both places that set the preview run the headings, images and references', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'new' } });
  const panel = page.panel({ linkContext: () => ({ sessionId: 's1' }) });
  panel.open('A', '/work/a.md', 'old');
  assert.equal(page.headings, 0);
  panel.toolbar.previewBtn.click();
  assert.deepEqual([page.headings, page.refreshed, page.images.length], [1, 1, 1]);
  page.changed('/work/a.md');
  await tick();
  assert.equal(panel.previewEl.innerHTML, '<p>new</p>');
  assert.deepEqual([page.headings, page.refreshed, page.images.length], [2, 2, 2]);
  assert.deepEqual(page.images[0], { sessionId: 's1', fromFile: '/work/a.md' });
  assert.equal(page.refs[0].container, panel.previewEl);
  assert.deepEqual({ ...page.refs[0].options.getContext() }, { sessionId: 's1', fromFile: '/work/a.md' });
});

test('a followed reference goes to openTarget, or opens linked', async () => {
  const page = viewerPage({ files: { '/work/b.md': 'b' } });
  const own = page.panel({ openTarget: target => page.opened.push(target) });
  own.open('A', '/work/a.md', 'a');
  page.refs[0].options.open({ filePath: '/work/b.md' });
  assert.deepEqual(page.opened, [{ filePath: '/work/b.md' }]);

  const plain = page.panel();
  plain.open('A', '/work/a.md', 'a');
  page.refs[1].options.open({ filePath: '/work/b.md' });
  await tick();
  assert.equal(plain.filePath, '/work/b.md');
  page.refs[1].options.notice('No longer there: x');
  assert.equal(plain.notice.el.textContent, 'No longer there: x');
});

test('a jump centers the line, a range is selected, a heading shows the preview', () => {
  const page = viewerPage();
  const panel = page.panel({ language: 'auto' });
  panel.open('A', '/work/a.js', 'one\ntwo\nthree\nfour', { target: { line: 2, endLine: 3 } });
  assert.deepEqual({ ...panel.editorView.state.selection }, { anchor: 4, head: 13 });
  assert.deepEqual({ ...panel.editorView.dispatched.at(-1).effects }, { position: 4, y: 'center' });
  panel.goTo(2, 2, 99);
  assert.deepEqual({ ...panel.editorView.state.selection }, { anchor: 4, head: 18 });
  panel.goTo(3, 2);
  assert.deepEqual({ ...panel.editorView.state.selection }, { anchor: 9, head: 9 });

  panel.open('B', '/work/b.md', '# x', { target: { anchor: 'x' } });
  assert.equal(panel.previewMode, true);
  assert.deepEqual(page.anchors, ['x']);
});

test('without FileRefs the preview still works', () => {
  const page = viewerPage({ fileRefs: false });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'a', { target: { anchor: 'x' } });
  assert.equal(panel.previewMode, true);
});

test('the editors can be made read-only', () => {
  const setup = source('codemirror-setup.js');
  assert.match(setup, /function createEditableViewer\(parent, content, filename, \{ wrap = false, readOnly = false \} = \{\}\)/);
  assert.match(setup, /EditorState\.readOnly\.of\(readOnly\)/);
});

// ── Where a followed link opens ─────────────────────────────────────

test('in the side panel a link opens as a terminal link does', () => {
  const calls = [];
  const context = load(cut('public/file-panel.js', 'function openLinkInPanel(', '// ── Handlers'), {
    file: 'public/file-panel.js',
    globals: {
      currentPanelSessionId: 's1',
      openFileInPanel: (sessionId, filePath, target) => calls.push([sessionId, filePath, target.line]),
    },
  });
  context.openLinkInPanel({ filePath: '/work/b.md', line: 3 });
  assert.deepEqual(calls, [['s1', '/work/b.md', 3]]);
});

test('in the Files tab a link inside the project opens in its editor, anything else read-only', () => {
  const calls = [];
  const panel = { isDirty: () => false, viewingLink: () => false, openLinked: target => calls.push(['linked', target.filePath]) };
  const context = load(cut('public/projects-view.js', 'function projectRelative(', 'async function openFileInProjectEditor('), {
    file: 'public/projects-view.js',
    globals: {
      window: { api: { platform: 'win32' } },
      projectEditor: { panel, projectId: 'p1' },
      findTreeProject: () => ({ id: 'p1', root: 'C:\\work\\app' }),
      openFileInProjectEditor: (project, rel, options) => calls.push([project.id, rel, options.target.line]),
    },
  });
  context.openProjectLink({ filePath: 'c:\\work\\app\\docs\\x.md', line: 2 });
  context.openProjectLink({ filePath: 'C:\\work\\app2\\x.md' });
  panel.isDirty = () => true;
  context.openProjectLink({ filePath: 'C:\\work\\app\\y.md' });
  panel.isDirty = () => false;
  panel.viewingLink = () => true;
  context.openProjectLink({ filePath: 'C:\\work\\app\\y.md' });
  assert.deepEqual(calls, [['p1', 'docs\\x.md', 2], ['linked', 'C:\\work\\app2\\x.md'],
    ['linked', 'C:\\work\\app\\y.md'], ['linked', 'C:\\work\\app\\y.md']]);
});

test('a re-render of the Files tab keeps the followed link on screen; a tree click goes back', async () => {
  let backs = 0;
  const host = { replaceChildren() {} };
  const context = load(cut('public/projects-view.js', 'async function openFileInProjectEditor(', 'async function listProjectDir('), {
    file: 'public/projects-view.js',
    globals: {
      filesState: () => ({}),
      projectViewer: { querySelector: () => host, querySelectorAll: () => [] },
      ensureProjectEditor: () => ({ projectId: 'p1', rel: 'a.md', requestedPath: '/work/app/a.md', host: {},
        panel: { filePath: '/work/other.md', viewingLink: () => true, backToStart: () => backs++, reveal() {} } }),
      window: { api: { readProjectFile: async () => { throw new Error('read again'); } } },
    },
  });
  const project = { id: 'p1', root: '/work/app' };
  await context.openFileInProjectEditor(project, 'a.md');
  assert.equal(backs, 0);
  await context.openFileInProjectEditor(project, 'a.md', { allowExternal: true });
  assert.equal(backs, 1);
});

// ── Edits, the disk and saving ──────────────────────────────────────

const actions = panel => panel.notice.el.all('.viewer-notice-action');

test('a button of the notice gives the keyboard to the text: it goes with the notice', async () => {
  for (const which of [0, 1]) {
    const page = viewerPage({ files: { '/work/a.md': 'one' } });
    const panel = page.panel();
    panel.open('A', '/work/a.md', 'one');
    const focused = [];
    panel.editorView.focus = () => { focused.push('text'); page.document.activeElement = panel.editorView.dom; };
    const change = async (text) => { panel.type('mine '); page.files['/work/a.md'] = text; page.changed('/work/a.md'); await tick(); };
    await change('two');
    page.document.activeElement = actions(panel)[which];
    page.document.activeElement.click();
    assert.deepEqual(focused, ['text'], page.document.activeElement.textContent);
    await change('three');
    page.document.activeElement = new Element('textarea');
    actions(panel)[which].click();
    assert.deepEqual(focused, ['text'], 'who types elsewhere goes on there');
  }
});

test('a disk change with edits keeps them; Load takes the new text, and undo still has the edits', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'one' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'one');
  page.files['/work/a.md'] = 'two';
  page.changed('/work/a.md');
  await tick();
  assert.equal(panel.getContent(), 'two', 'without edits it just reloads');

  panel.type('mine ');
  page.files['/work/a.md'] = 'three';
  page.changed('/work/a.md');
  await tick();
  assert.equal(panel.getContent(), 'mine two');
  assert.match(panel.notice.el.textContent, /changed on disk/);
  assert.deepEqual(actions(panel).map(button => button.textContent), ['Load the file', 'Keep my text']);

  await panel.pressSave();
  assert.deepEqual(page.saves, [], 'no save until the question is answered');
  assert.match(panel.notice.el.textContent, /^Not saved/);

  actions(panel)[0].click();
  assert.equal(panel.getContent(), 'three');
  assert.equal(panel.isDirty(), false);
  assert.equal(panel.notice.el.style.display, 'none');
  assert.equal(panel.editorView.state.history.at(-1), 'mine two');
});

test('after Keep my text a save goes through, and the same disk text is not asked about again', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'two' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'one');
  panel.type('mine ');
  page.changed('/work/a.md');
  await tick();
  actions(panel)[1].click();
  assert.equal(panel.notice.el.style.display, 'none');
  assert.equal(panel.isDirty(), true);
  page.changed('/work/a.md');
  await tick();
  assert.equal(panel.notice.el.style.display, 'none');
  await panel.pressSave();
  assert.equal(page.saves[0].content, 'mine one');
  assert.equal(panel.isDirty(), false);
});

test('a disk that goes back to what was loaded takes the question away', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'two' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'one');
  panel.type('mine ');
  page.changed('/work/a.md');
  await tick();
  page.files['/work/a.md'] = 'one';
  page.changed('/work/a.md');
  await tick();
  assert.equal(panel.notice.el.style.display, 'none');
  assert.equal(panel.getContent(), 'mine one');
});

test('a file that is gone on return says so and keeps the text', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'one' } });
  const panel = page.panel();
  panel.open('A', '/work/a.md', 'one');
  const snapshot = panel.snapshot();
  panel.destroy();
  delete page.files['/work/a.md'];
  await panel.restore(snapshot);
  assert.equal(panel.getContent(), 'one');
  assert.equal(panel.notice.el.textContent, 'This file could not be read again. What you see is what it held before. ENOENT');
});

test('a save that fails shows the reason, also when it throws', async () => {
  const page = viewerPage();
  let fail = () => ({ ok: false, error: 'file does not exist' });
  const changes = [];
  const panel = page.panel({ onSave: async () => fail(), onDirtyChange: dirty => changes.push(dirty) });
  panel.open('A', '/work/a.md', 'one');
  panel.type('x');
  await panel.pressSave();
  assert.equal(panel.notice.el.textContent, 'Not saved. Your text is still here. file does not exist');
  assert.equal(panel.isDirty(), true);
  assert.notEqual(panel.toolbar.saveBtn.style.color, '#3ecf5a');
  fail = () => { throw new Error('IPC gone'); };
  await panel.pressSave();
  assert.equal(panel.notice.el.textContent, 'Not saved. Your text is still here. IPC gone');
  assert.equal(changes.at(-1), true);
});

test('the scroll position is remembered per file, and a target wins', () => {
  const page = viewerPage();
  const panel = page.panel({ language: 'auto' });
  panel.open('A', '/work/a.js', 'one');
  panel.editorView.scrollDOM.scrollTop = 70;
  panel.open('B', '/work/b.js', 'two');
  assert.equal(panel.editorView.scrollDOM.scrollTop, 0);
  panel.destroy();
  panel.open('A', '/work/a.js', 'one');
  assert.equal(panel.editorView.scrollDOM.scrollTop, 70);
  panel.open('B', '/work/b.js', 'two');
  panel.destroy();
  panel.open('A', '/work/a.js', 'one', { target: { line: 1 } });
  assert.equal(panel.editorView.scrollDOM.scrollTop, 0);
});

test('200 places are kept', () => {
  const page = viewerPage();
  const panel = page.panel({ language: 'auto' });
  const open = n => panel.open('f', `/work/${n}.js`, 'x');
  for (let n = 0; n <= 201; n++) { open(n); panel.destroy(); open(n); panel.editorView.scrollDOM.scrollTop = 5; panel.destroy(); }
  open(0);
  assert.equal(panel.editorView.scrollDOM.scrollTop, 0);
  panel.destroy();
  open(201);
  assert.equal(panel.editorView.scrollDOM.scrollTop, 5);
});

test('relocate keeps text and edits, and saves and watches at the new path', async () => {
  const page = viewerPage({ files: { '/work/new.md': 'one' } });
  const panel = page.panel();
  panel.open('A', '/work/old.md', 'one');
  panel.type('mine ');
  panel.relocate(() => '/work/new.md', 'B');
  assert.equal(panel.getContent(), 'mine one');
  assert.equal(panel.isDirty(), true);
  assert.equal(panel.notice.el.style.display, 'none');
  assert.equal(panel.toolbar.titleEl.textContent, 'B');
  assert.deepEqual([...page.watched], ['/work/new.md']);
  await panel.pressSave();
  assert.deepEqual(page.saves.map(save => save.filePath), ['/work/new.md', '/work/new.md']);
});

test('the editors raise cm-change for the edit marks', () => {
  const setup = source('codemirror-setup.js');
  assert.match(setup, /docChanged\) update\.view\.dom\.dispatchEvent\(new CustomEvent\('cm-change', \{ bubbles: true \}\)\)/);
  assert.equal(setup.split('cmChangeListener,').length - 1, 2, 'the plan editor and the file editor');
});

test('a re-render of the Files tab keeps the editor although main resolved the path', async () => {
  const revealed = [];
  const host = { replaceChildren() {} };
  const context = load(cut('public/projects-view.js', 'async function openFileInProjectEditor(', 'async function listProjectDir('), {
    file: 'public/projects-view.js',
    globals: {
      filesState: () => ({}),
      projectViewer: { querySelector: () => host, querySelectorAll: () => [] },
      ensureProjectEditor: () => ({ projectId: 'p1', rel: 'docs/a.md', requestedPath: 'C:\\work\\app/docs/a.md', host: {},
        panel: { filePath: 'C:\\work\\app\\docs\\a.md', viewingLink: () => false, reveal: target => revealed.push(target) } }),
      window: { api: { readProjectFile: async () => { throw new Error('read again'); } } },
    },
  });
  await context.openFileInProjectEditor({ id: 'p1', root: 'C:\\work\\app' }, 'docs/a.md');
  assert.equal(revealed.length, 1);
});

// ── Find ────────────────────────────────────────────────────────────

test('find opens the bar of the view on screen, and another view or file closes it', async () => {
  const page = viewerPage({ files: {} });
  const calls = [];
  page.window.FindInView = { create: target => ({
    target,
    open: () => calls.push('open'),
    close: options => calls.push(`close ${options.focus}`),
    refresh: () => calls.push('refresh'),
  }) };
  const searched = [];
  page.window.cmOpenSearch = view => searched.push(view);
  const panel = new page.window.ViewerPanel(new Element(), { language: 'auto', showPath: (toolbar, filePath) => toolbar.setPath(`<${filePath}>`) });
  panel.open('a.md', '/w/a.md', 'alpha');
  assert.equal(panel.toolbar.pathEl.textContent, '</w/a.md>', 'the owner draws the path');
  panel.find();
  assert.deepEqual(searched, [panel.editorView]);
  const closed = [];
  panel.editorEl._cmSearchBar = { close: options => closed.push(options.focus) };
  panel.toolbar.previewBtn.click();
  assert.deepEqual(closed, [false], 'the editor\'s bar goes with the editor, without taking the keyboard');
  assert.equal(panel.previewEl.tabIndex, -1);
  panel.find();
  assert.deepEqual(calls, ['open']);
  assert.equal(searched.length, 1);
  panel.open('b.md', '/w/b.md', 'beta');
  assert.equal(calls.includes('close false'), true);
});

test('a search is not kept with a file that is left', async () => {
  const page = viewerPage({ files: { '/work/b.js': 'b' } });
  const panel = page.panel({ language: 'auto' });
  panel.open('A', '/work/a.js', 'one');
  const marked = panel.editorView.state;
  const clean = { ...marked };
  panel.editorEl._cmSearchBar = { close: () => { page.editors[0].state = clean; } };
  assert.equal(panel.snapshot().state, clean, 'the bar goes first, and its marks with it');
});

test('two viewers of one file: closing one leaves the other its watch', () => {
  const page = viewerPage();
  const side = page.panel();
  const drawer = page.panel();
  side.open('A', '/work/a.md', 'one');
  drawer.open('A', '/work/a.md', 'one', { readOnly: true });
  drawer.destroy();
  assert.deepEqual([...page.watched], ['/work/a.md']);
  side.open('A', '/work/a.md', 'two');
  assert.deepEqual([...page.watched], ['/work/a.md']);
  side.destroy();
  assert.deepEqual([...page.watched], []);
  side.destroy();
  drawer.open('A', '/work/a.md', 'one');
  drawer.open('B', '/work/b.md', 'two');
  assert.deepEqual([...page.watched], ['/work/b.md']);
});

test('a disk put back to what was once saved is still a change', async () => {
  const page = viewerPage();
  const panel = page.panel();
  const disk = async text => { page.files['/work/a.md'] = text; page.changed('/work/a.md'); await tick(); };
  panel.open('A', '/work/a.md', 'one');
  panel.type('S ');
  await panel.pressSave();
  await disk('someone else');
  panel.type('mine ');
  await disk('S one');
  assert.match(panel.notice.el.textContent, /changed on disk/);
});

test('a save that ends after the file was left is not taken for a change by someone else', async () => {
  const page = viewerPage();
  let finish;
  const panel = page.panel({ onSave: (filePath, content) => new Promise(resolve => {
    finish = () => { page.files[filePath] = content; resolve({ ok: true }); };
  }) });
  panel.open('A', '/work/a.md', 'one');
  panel.type('S ');
  const saving = panel._save();
  panel.type('more ');
  const left = panel.snapshot();
  panel.open('B', '/work/b.md', 'two');
  finish();
  await saving;
  await panel.restore(left);
  assert.equal(panel.notice.el.style.display, 'none');
  assert.equal(panel.getContent(), 'more S one');
  assert.equal(panel.isDirty(), true);

  // Seen once, it counts as any other text.
  page.files['/work/a.md'] = 'someone else';
  await panel._reloadFromDisk();
  actions(panel)[1].click();
  page.files['/work/a.md'] = 'S one';
  await panel._reloadFromDisk();
  assert.match(panel.notice.el.textContent, /changed on disk/);
});

// ── Renames and the trash, with a link on screen ────────────────────

test('trashing a followed file goes back to the one with the edits', async () => {
  const page = viewerPage({ files: { '/work/a.md': 'one', '/work/b.md': 'b', '/work/c.md': 'c' } });
  const panel = page.panel();
  panel.open('App · a.md', '/work/a.md', 'one');
  panel.type('mine ');
  await panel.openLinked({ filePath: '/work/b.md' });
  assert.equal(await panel.followMoves(file => (file === '/work/b.md' ? null : file), 'App · a.md'), true);
  assert.equal(panel.filePath, '/work/a.md');
  assert.equal(panel.getContent(), 'mine one');
  assert.equal(panel.viewingLink(), false);

  await panel.openLinked({ filePath: '/work/b.md' });
  await panel.openLinked({ filePath: '/work/c.md' });
  await panel.followMoves(file => (file === '/work/b.md' ? null : file), 'App · a.md');
  assert.equal(panel.filePath, '/work/c.md', 'the one on screen stays');
  panel.back();
  assert.equal(panel.filePath, '/work/a.md', 'and Back passes the one that is gone');

  assert.equal(await panel.followMoves(() => null, null), false);
  assert.equal(panel.filePath, '');
});

test('a rename is followed behind a link and on screen, each with its own title', async () => {
  const page = viewerPage({ files: { '/new/a.md': 'one', '/new/b.md': 'b' } });
  page.files['/work/b.md'] = 'b';
  const panel = page.panel();
  panel.open('App · a.md', '/work/a.md', 'one');
  panel.type('mine ');
  await panel.openLinked({ filePath: '/work/b.md' });
  await panel.followMoves(file => file.replace('/work/', '/new/'), 'App · new/a.md');
  assert.deepEqual([panel.filePath, panel.toolbar.titleEl.textContent], ['/new/b.md', 'b.md']);
  assert.equal(page.reads.at(-1).options.view, true, 'still only viewed');
  panel.back();
  await tick();
  assert.deepEqual([panel.filePath, panel.toolbar.titleEl.textContent], ['/new/a.md', 'App · new/a.md']);
  assert.equal(panel.getContent(), 'mine one');
  assert.equal(panel.notice.el.style.display, 'none');
});

test('the Files tab follows renames and the trash through the editor', async () => {
  const moves = [];
  let shown = true;
  const editor = { projectId: 'p1', rel: 'a.md', host: {}, panel: { filePath: '/app/b.md', saveDone: async () => {},
    followMoves: async (map, title) => { moves.push([map('/app/a.md'), map('/app/b.md'), title]); return shown; } } };
  const host = { contains: () => true, innerHTML: '' };
  const context = load(cut('public/projects-view.js', 'async function applyProjectFileAction(', 'async function renderFileTree('), {
    file: 'public/projects-view.js',
    globals: {
      projectsUi: { filesByProject: {}, files: new Map() },
      projectEditor: editor,
      projectViewer: { querySelector: () => host },
      findTreeProject: id => (id === 'p1' ? { id, name: 'App', root: '/app' } : null),
      selectedProject: () => null,
      remapFileActionPath: (value, change) => (value === change.from ? change.to : value),
      remapFileActionRelative: (root, rel, change) => {
        const next = `${root}/${rel}` === change.from ? change.to : `${root}/${rel}`;
        return next && next.slice(root.length + 1);
      },
    },
  });
  await context.applyProjectFileAction({ from: '/app/a.md', to: '/app/z.md' });
  assert.deepEqual(moves, [['/app/z.md', '/app/b.md', 'App · z.md']]);
  assert.equal(editor.rel, 'z.md');
  await context.applyProjectFileAction({ from: '/app/z.md', to: null });
  assert.deepEqual([editor.projectId, editor.rel], [null, null], 'the file of the tree is gone, the link stays on screen');
  assert.equal(host.innerHTML, '');
  shown = false;
  await context.applyProjectFileAction({ from: '/app/b.md', to: null });
  assert.match(host.innerHTML, /Pick a file/);
});

test('the image switches between fitted and full size by the keyboard too', () => {
  const page = viewerPage();
  const panel = page.panel();
  panel.open('P', '/work/p.png', '', { previewType: 'image', mimeType: 'image/png', base64: 'AA==' });
  const image = panel.mediaEl.querySelector('.viewer-panel-image');
  const stage = panel.mediaEl.querySelector('.viewer-image-stage');
  assert.deepEqual([image.tabIndex, image.attributes.role, image.attributes['aria-pressed']], [0, 'button', 'false']);
  for (const [key, full] of [['Enter', true], [' ', false]]) {
    assert.equal(image.emit('keydown', { key }).defaultPrevented, true);
    assert.equal(stage.classList.contains('full'), full);
    assert.equal(image.attributes['aria-pressed'], String(full));
  }
  assert.equal(image.emit('keydown', { key: 'Tab' }).defaultPrevented, false);
  image.click();
  assert.equal(stage.classList.contains('full'), true);
});

test('the toolbar tells the two copy buttons apart, and says in full what it cuts', () => {
  const page = viewerPage();
  const panel = page.panel({ copyPath: true, copyContent: true });
  panel.open('A long title', '/work/a.md', 'one');
  const { copyPathBtn, copyContentBtn, titleEl, pathEl } = panel.toolbar;
  assert.notEqual(copyPathBtn.innerHTML.replace(/\d+/g, ''), copyContentBtn.innerHTML.replace(/\d+/g, ''));
  assert.deepEqual([titleEl.title, pathEl.title], ['A long title', '/work/a.md']);
});

test('the copy buttons go through copyText, and only say Copied when it is true', async () => {
  const page = viewerPage();
  const panel = page.panel({ copyPath: true, copyContent: true });
  panel.open('a.md', '/work/a.md', 'one');
  const flashes = [];
  panel.toolbar.flashCopyPath = () => flashes.push('path');
  panel.toolbar.flashCopyContent = () => flashes.push('content');
  const { copyPathBtn, copyContentBtn } = panel.toolbar;
  const both = async () => { copyPathBtn.click(); copyContentBtn.click(); await null; await null; };
  await both();
  assert.deepEqual([page.copied, flashes], [['/work/a.md', 'one'], ['path', 'content']]);
  page.copyWorks = false;
  await both();
  assert.deepEqual([page.copied.length, flashes.length], [4, 2]);
});

test('a file that was opened as C:/w/a.js hears of its changes, which main tells as C:\\w\\a.js', async () => {
  const page = viewerPage({ files: { 'C:/w/a.js': 'new' } });
  const panel = page.panel();
  panel.open('A', 'C:/w/a.js', 'old');
  page.changed('C:\\w\\a.js');
  await tick();
  assert.equal(panel.getContent(), 'new');
});

test('a link to a line shows the text once; how files open is only the button\'s to change', async () => {
  const page = viewerPage();
  const panel = page.panel({ storageKey: 'mode' });
  page.storage.set('mode', 'true');
  panel.open('a.md', '/a.md', 'one\ntwo\n');
  assert.equal(panel.previewMode, true);
  panel.reveal({ line: 2 });
  assert.equal(panel.previewMode, false);
  assert.equal(page.storage.get('mode'), 'true', 'the next file opens as a preview again');
  panel.toolbar.previewBtn.click();
  panel.toolbar.previewBtn.click();
  assert.equal(page.storage.get('mode'), 'false');
});
