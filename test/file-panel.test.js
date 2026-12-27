'use strict';
// public/file-panel.js with the shipped tabs, viewer and toolbar, run together
// in a context of their own. The page, the editors and main are fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { Element, fakeEditor, watchList } = require('../test-support/fake-page');

const source = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

const PNG = { previewType: 'image', mimeType: 'image/png', base64: 'AA==' };

function panelPage({ files = {}, storage = {}, splitWidth = 1400 } = {}) {
  const page = {
    files, reads: [], saves: [], responses: [], questions: [], answer: true, held: new Map(),
    watched: watchList(), saveAnswer: { ok: true }, listings: { '': [] }, mcp: {}, keys: [],
    roots: [], menus: [], copied: [], alerts: [], outside: [], opens: false, finds: [], searched: [], drafts: [],
    disk: null, looks: [], managed: [], said: [],
  };
  const byId = new Map();
  const make = (tag, id) => { const el = new Element(tag); if (id) { el.id = id; byId.set(id, el); } return el; };
  const root = make('body');
  const terminalArea = root.appendChild(make('div', 'terminal-area'));
  terminalArea.appendChild(make('div', 'terminals'));
  root.appendChild(make('div', 'terminal-header-controls')).appendChild(make('button', 'terminal-stop-btn'));

  const answerRead = (filePath, options) => {
    const file = page.files[filePath];
    // A page or a picture that is text, or a text too large for a preview.
    if (options?.asText && file?.source) return { ok: true, filePath, previewType: 'text', content: file.source };
    if (file === undefined) return { ok: false, error: `ENOENT: no such file, open '${filePath}'` };
    return typeof file === 'string' ? { ok: true, filePath, previewType: 'text', content: file } : { ok: true, filePath, ...file };
  };
  const window = {
    createEditableViewer: (parent, content, filename, options) => fakeEditor(parent, content, { ...options, filename }),
    createPlanEditor: (parent, content, options) => fakeEditor(parent, content, { ...options, plan: true }),
    createMergeViewer: (parent, _old, content) => {
      const b = fakeEditor(null, content, {});
      const dom = parent.appendChild(new Element());
      return { dom, b, destroy() { b.destroy(); parent.removeChild(dom); } };
    },
    createUnifiedMergeViewer: (parent, _old, content) => {
      const view = fakeEditor(null, content, {});
      parent.appendChild(view.dom);
      return view;
    },
    CMEditorView: { lineWrapping: 'wrap', scrollIntoView: (position, options) => ({ position, ...options }) },
    JsonReader: null,
    api: {
      platform: 'win32',
      getSessionFileRoots: async () => page.roots,
      canOpenInDefaultProgram: async () => page.opens,
      openInDefaultProgram: async filePath => { page.outside.push(['open', filePath]); return { ok: false, error: 'No program is set.' }; },
      listEditors: async () => page.editors || { editors: [], chosen: null },
      openInEditor: async wanted => { page.outside.push(['editor', wanted]); return { ok: true }; },
      showFileInFolder: async filePath => { page.outside.push(['show', filePath]); return { ok: true }; },
      openPath: async folder => { page.outside.push(['folder', folder]); return { ok: true }; },
      readFileForPanel: (filePath, options) => {
        page.reads.push(filePath);
        const held = page.held.get(filePath);
        if (!held) return Promise.resolve(answerRead(filePath, options));
        return new Promise(resolve => held.push(() => resolve(answerRead(filePath, options))));
      },
      readProjectFile: async (projectPath, relativePath) => {
        page.reads.push(`${projectPath}|${relativePath}`);
        return answerRead(`${projectPath}\\${relativePath.replace(/\//g, '\\')}`);
      },
      findInFiles: request => page.finds.push(request),
      stopFindInFiles: id => page.finds.push(id),
      onFindInFiles: fn => { page.found = fn; },
      listProjectDirectory: async (projectPath, relativePath) => {
        if (!page.disk) return { ok: true, entries: page.listings[relativePath] || [] };
        const at = relativePath ? `${projectPath.replace(/\\$/, '')}\\${relativePath.replace(/\//g, '\\')}` : projectPath;
        const entries = page.disk[at];
        if (entries === 'file') return { ok: false, code: 'NOT_A_FOLDER', error: 'This is not a folder' };
        return entries ? { ok: true, entries: entries.map(entry => ({ ...entry, relativePath: relativePath ? `${relativePath.replace(/\//g, '\\')}\\${entry.name}` : entry.name })) }
          : { ok: false, code: 'ENOENT', error: `ENOENT: no such file or directory, lstat '${at}'` };
      },
      folderOnScreen: folder => page.looks.push(folder),
      onFolderOnScreenChanged: fn => { page.diskChanged = fn; },
      manageProjectEntry: async (...args) => { page.managed.push(args); return page.manage(...args); },
      saveFileForPanel: async (filePath, content) => {
        page.saves.push({ filePath, content });
        if (page.saveAnswer.ok) page.files[filePath] = content;
        return page.saveAnswer;
      },
      watchFile: filePath => page.watched.add(filePath),
      unwatchFile: filePath => page.watched.delete(filePath),
      onFileChanged: fn => { const before = page.changed; page.changed = (...args) => { before?.(...args); fn(...args); }; },
      mcpDiffDraft: (sessionId, diffId, text) => page.drafts.push([sessionId, diffId, text]),
      mcpDiffResponse: (sessionId, diffId, action, content) => page.responses.push([sessionId, diffId, action, content]),
      onMcpOpenDiff: fn => { page.mcp.openDiff = fn; },
      onMcpOpenFile: fn => { page.mcp.openFile = fn; },
      onMcpCloseAllDiffs: fn => { page.mcp.closeAllDiffs = fn; },
      onMcpCloseTab: fn => { page.mcp.closeTab = fn; },
      onMcpLost: fn => { page.mcp.lost = fn; },
    },
  };
  const stored = new Map(Object.entries(storage));
  const context = vm.createContext({
    AppKeys: require('../public/app-keys').createAppKeys(), KeyTitles: require('../test-support/key-titles').keyTitles(),
    window,
    document: {
      body: root,
      // An element that left the page takes the focus with it.
      get activeElement() { return root.contains(page.focused) ? page.focused : root; },
      set activeElement(element) { page.focused = element; },
      createElement: tag => {
        const el = new Element(tag);
        el.focus = () => { page.focused = el; };
        return el;
      },
      getElementById: id => byId.get(id) || root.querySelector('#' + id),
      addEventListener: (type, fn) => {
        if (type === 'keydown') page.keys.push(fn);
        if (type !== 'visibilitychange') return;
        const { seen } = page;
        page.seen = hidden => { seen?.(hidden); context.document.hidden = hidden; fn(); };
      },
      createTextNode: text => Object.assign(new Element(), { textContent: text }),
      hidden: false,
      removeEventListener() {},
    },
    samePathKey: require('../public/worktree-groups').samePathKey,
    navigator: { platform: 'Win32', clipboard: { writeText() {} } },
    localStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)) },
    renderMarkdownSafe: text => `<p>${text}</p>`,
    requestAnimationFrame: fn => fn(),
    // At once, but for the time limit of an answer of main (file-menu.js).
    setTimeout: (fn, ms) => { if (ms !== 400) fn(); },
    clearTimeout() {},
    ignoreHeldKey() {},
    sessionMap: new Map([['A', { projectPath: 'C:\\work\\app' }], ['B', { projectPath: 'C:\\work\\other' }]]),
    confirmDialog: async (message, options) => { page.questions.push({ message, ...options }); return page.answer; },
    URL, Blob, atob,
    CustomEvent: class {},
    copyText: async text => { page.copied.push(text); return true; },
    alertDialog: async message => { page.alerts.push(message); },
    // The shared menu, as far as the panel reaches into it.
    showContextMenu: items => {
      const menu = new Element();
      for (const item of items.filter(one => one && !one.head && !one.sep)) {
        const row = menu.appendChild(new Element());
        row.className = 'ctx-item';
        row.pick = item.onClick;
        for (const name of ['ctx-label', 'ctx-hint']) row.appendChild(new Element()).className = name;
      }
      page.menus.push({ items, menu });
      return menu;
    },
  });
  window.cmOpenSearch = view => page.searched.push(view);
  const run = name => vm.runInContext(source(name), context);
  run('editor-load.js');
  Object.assign(context, { needEditor: window.needEditor, readWithEditor: window.readWithEditor });
  run('icons.js');
  context.ICONS = window.ICONS;
  run('viewer-toolbar.js');
  window.ViewMenu = require('../public/view-menu');
  context.toggleMarkdownPreview = window.toggleMarkdownPreview;
  run('text-base.js');
  run('text-changes.js');
  run('viewer-follow.js');
  run('viewer-notice.js');
  context.TextBase = window.TextBase;
  run('viewer-panel.js');
  context.ViewerPanel = window.ViewerPanel;
  run('diff-draft.js');
  context.DiffDraft = window.DiffDraft;
  run('diff-follow.js');
  run('panel-tabs.js');
  run('find-matches.js');
  run('file-browser.js');
  run('folder-path.js');
  run('file-names.js');
  run('panel-by-hand.js');
  run('find-in-files.js');
  run('file-menu.js');
  run('file-to-prompt.js');
  run('file-sessions.js');
  run('recent-files.js');
  context.messageAllList = [];
  run('link-again.js');
  run('file-panel.js');
  context.initFilePanel();

  const get = expression => vm.runInContext(expression, context);
  const split = root.querySelector('#terminal-split');
  split.clientWidth = splitWidth;
  page.context = context;
  page.storage = stored;
  page.split = split;
  page.panel = root.querySelector('#file-panel');
  page.handle = root.querySelector('#file-panel-resize-handle');
  page.viewer = get('fpViewerPanel');
  page.show = id => context.switchPanel(id);
  // What Claude opens is only said, and shown with the button beside it.
  context.showStatusNote = (note) => { page.note = note; };
  context.clearStatusNote = (key) => { const was = page.note?.key === key; if (was) page.note = null; return was; };
  page.claudeOpens = (sessionId, data) => { page.note = null; page.mcp.openFile(sessionId, data); page.note?.action.run(); };
  page.open = async (sessionId, filePath, target) => { await context.openFileInPanel(sessionId, filePath, target); await tick(); };
  page.state = id => get('filePanelState').get(id);
  page.tabs = id => page.state(id).tabs.tabs;
  page.visible = () => page.panel.classList.contains('open');
  page.strip = () => root.querySelector('#file-panel-tabs');
  page.stripTabs = () => (page.strip().style.display === 'none' ? [] : page.strip().all('.fp-tab'));
  page.stripNames = () => page.stripTabs().map(tab => tab.all('.fp-tab-name')[0].textContent
    + (tab.all('.fp-tab-dir')[0] ? ` (${tab.all('.fp-tab-dir')[0].textContent})` : '')
    + (tab.all('.fp-tab-dot')[0] ? ' *' : ''));
  page.shown = id => get(`document.getElementById('${id}')`).style.display !== 'none';
  page.message = () => root.querySelector('#file-panel-message');
  page.messageText = () => page.message().all('.fp-message-line').map(line => line.textContent);
  page.type = text => page.viewer.editorView.dispatch({ changes: { from: 0, to: 0, insert: text } });
  page.text = () => page.viewer.getContent();
  page.closePanel = () => page.viewer.toolbar.closeBtn.click();
  page.filesButton = () => root.querySelector('.fp-files-btn').click();
  page.diff = (sessionId, diffId, file = 'C:\\work\\app\\d.js') =>
    page.mcp.openDiff(sessionId, diffId, { oldFilePath: file, oldContent: 'old', newContent: 'new', tabName: diffId });
  page.diffButton = name => root.querySelector(`.file-panel-${name}-btn`);
  return page;
}

const A = 'C:\\work\\app\\a.md';
const B = 'C:\\work\\app\\b.js';

test('a file shows at once as loading, then as text', async () => {
  const page = panelPage({ files: { [A]: 'one' } });
  page.held.set(A, []);
  page.show('A');
  const opened = page.context.openFileInPanel('A', A);
  assert.equal(page.visible(), true);
  assert.equal(page.shown('file-panel-viewer'), false);
  assert.deepEqual(page.messageText(), ['Loading…', A]);
  page.held.get(A).shift()();
  await opened;
  assert.equal(page.shown('file-panel-viewer'), true);
  assert.equal(page.shown('file-panel-message'), false);
  assert.equal(page.text(), 'one');
  assert.deepEqual(page.stripTabs(), [], 'no strip for one tab');
});

test('a file that cannot be read gets an error tab, and Try again reads it again', async () => {
  const page = panelPage();
  page.show('A');
  await page.open('A', A);
  assert.equal(page.visible(), true);
  assert.equal(page.shown('file-panel-viewer'), false);
  assert.equal(page.messageText()[0], 'This file does not exist any more.');
  const retry = page.message().querySelector('.fp-message-retry');
  assert.equal(retry.textContent, 'Try again');

  page.files[A] = 'now it is there';
  retry.click();
  await tick();
  assert.equal(page.text(), 'now it is there');
});

test('two fast clicks: the second file is shown although the first answers last', async () => {
  const page = panelPage({ files: { [A]: 'first', [B]: 'second' } });
  page.held.set(A, []);
  page.show('A');
  const first = page.context.openFileInPanel('A', A);
  await page.open('A', B);
  page.held.get(A).shift()();
  await first;
  assert.equal(page.text(), 'second');
  assert.equal(page.viewer.filePath, B);
});

test('edits stay with their session and their tab', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  page.type('mine ');
  page.viewer.editorView.scrollDOM.scrollTop = 40;
  page.show('B');
  assert.equal(page.visible(), false);
  assert.equal(page.watched.size, 0);
  page.show('A');
  await tick();
  assert.equal(page.text(), 'mine alpha');
  assert.equal(page.viewer.isDirty(), true);
  assert.equal(page.viewer.editorView.scrollDOM.scrollTop, 40);
  page.type('more ');
  page.show('B');
  page.show('A');
  await tick();
  assert.equal(page.text(), 'more mine alpha', 'what was typed after coming back is there too');

  await page.open('A', B);
  assert.equal(page.text(), 'beta');
  assert.equal(page.viewer.editorView.options.filename, B, 'an editor of its own');
  await page.open('A', A);
  assert.equal(page.text(), 'more mine alpha');

  await page.viewer._save();
  page.show('B');
  page.show('A');
  await tick();
  assert.equal(page.text(), 'more mine alpha');
  assert.equal(page.viewer.isDirty(), false);
  assert.equal(page.viewer.notice.el.style.display, 'none');
});

test('on return a changed file is reloaded; with edits they stay and the notice asks', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  await page.open('A', B);
  page.files[A] = 'alpha two';
  await page.open('A', A);
  assert.equal(page.text(), 'alpha two');
  assert.equal(page.viewer.notice.el.style.display, 'none');

  page.type('mine ');
  await page.open('A', B);
  page.files[A] = 'alpha three';
  await page.open('A', A);
  assert.equal(page.text(), 'mine alpha two');
  assert.match(page.viewer.notice.el.textContent, /changed on disk/);
  assert.deepEqual(page.viewer.notice.el.all('.viewer-notice-action').map(b => b.textContent), ['Load the file', 'Keep my text']);
});

test('a refused save says why and the tab stays edited', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.saveAnswer = { ok: false, error: 'Switchboard did not open this file' };
  page.show('A');
  await page.open('A', A);
  await page.open('A', B);
  await page.open('A', A);
  page.type('x');
  assert.deepEqual(page.stripNames(), ['a.md *', 'b.js']);
  await page.viewer._save();
  assert.equal(page.viewer.notice.el.textContent, 'Not saved. Your text is still here. Switchboard did not open this file');
  assert.equal(page.viewer.isDirty(), true);
  assert.equal(page.viewer.toolbar.saveBtn.style.color, undefined, 'no green flash');
  assert.deepEqual(page.stripNames(), ['a.md *', 'b.js']);

  page.saveAnswer = { ok: true };
  await page.viewer._save();
  assert.equal(page.viewer.notice.el.style.display, 'none');
  assert.deepEqual(page.stripNames(), ['a.md', 'b.js']);
});

test('mcp-open-file reads the path itself and selects the start text', async () => {
  const image = 'C:\\work\\app\\p.png';
  const page = panelPage({ files: { [A]: 'one\ntwo three', [image]: PNG } });
  page.show('A');
  page.claudeOpens('A', { filePath: A, content: '', startText: 'two', endText: '' });
  await tick();
  assert.equal(page.text(), 'one\ntwo three');
  assert.deepEqual({ ...page.viewer.editorView.state.selection }, { anchor: 4, head: 7 });

  page.claudeOpens('A', { filePath: image, content: 'PNG as text', startText: '' });
  await tick();
  assert.equal(page.viewer.mediaEl.querySelector('.viewer-panel-image').src, 'data:image/png;base64,AA==');
  assert.equal(page.viewer.toolbar.saveBtn.style.display, 'none');

  const reads = page.reads.length;
  await page.open('A', A);
  await page.open('A', image);
  assert.equal(page.reads.length, reads + 2, 'the text is read again, and so is the image, which only keeps its path');
});

const PAGE = 'C:\\work\\app\\page.html';
const LOG = 'C:\\work\\app\\big.txt';
const sourceFiles = () => ({
  [A]: 'one',
  [PAGE]: { previewType: 'html', previewUrl: 'switchboard-preview://x', content: '<p>', source: '<p>' },
  [LOG]: { ok: false, code: 'PREVIEW_UNAVAILABLE', error: 'File is too large to preview', source: 'long' },
});

test('an HTML page or a large text that Claude opens can be edited and saved, also after a reload and a tab switch', async () => {
  for (const [file, text] of [[PAGE, '<p>'], [LOG, 'long']]) {
    const page = panelPage({ files: sourceFiles() });
    page.show('A');
    page.claudeOpens('A', { filePath: file, content: text, startText: '' });
    await tick();
    assert.equal(page.text(), text);
    assert.equal(page.viewer.toolbar.saveBtn.style.display, '');

    page.files[file].source = text + ' new';
    page.changed(file);
    await tick();
    assert.equal(page.text(), text + ' new', 'a change on disk is read the same way');

    page.context.releaseFilePanel('A');
    await page.open('A', A);
    page.context.activateTab(page.tabs('A')[0]);
    await tick();
    assert.equal(page.text(), text + ' new', 'and so is a tab that kept only its path');
    page.type('my ');
    await page.viewer._save();
    assert.deepEqual(page.saves, [{ filePath: file, content: 'my ' + text + ' new' }]);
  }
});

test('a page the user opened is a page, and its source when Claude opens it then', async () => {
  const page = panelPage({ files: sourceFiles() });
  page.show('A');
  await page.open('A', PAGE);
  assert.ok(page.viewer.mediaEl.querySelector('.viewer-frame-html'));
  page.claudeOpens('A', { filePath: PAGE, content: '<p>', startText: 'p' });
  await tick();
  assert.equal(page.text(), '<p>');
  assert.deepEqual({ ...page.viewer.editorView.state.selection }, { anchor: 1, head: 2 });
  assert.equal(page.tabs('A').length, 1);

  // Also while the page is still being read.
  page.context.closeTab(page.tabs('A')[0]);
  const held = [];
  page.held.set(PAGE, held);
  page.open('A', PAGE);
  page.claudeOpens('A', { filePath: PAGE, content: '<p>', startText: '' });
  for (const answer of held) answer();
  await tick();
  assert.equal(page.text(), '<p>');
});

test('a file Claude opens does not open the panel, and takes no place in it', async () => {
  const page = panelPage({ files: { [A]: 'one', [B]: 'two' } });
  const told = (file) => page.mcp.openFile('A', { filePath: file, content: '', startText: '' });
  const isOpen = () => page.state('A').tabs.visible;
  page.show('A');
  told(A);
  await tick();
  assert.equal(isOpen(), false, 'the terminal keeps its width');
  assert.deepEqual([page.note.text, page.note.action.label, page.note.ms > 0], [`Claude opened ${A.split('\\').pop()}`, 'Show', true]);
  assert.equal(page.tabs('A').length, 1, 'Files shows it, also when the line is gone');
  page.note.action.run();
  await tick();
  assert.deepEqual([isOpen(), page.text()], [true, 'one']);

  told(B);
  await tick();
  assert.equal(page.text(), 'one', 'what is read stays');
  assert.equal(page.tabs('A').length, 2);
  page.note = null;
  page.mcp.openFile('other', { filePath: A, content: '', startText: '' });
  assert.equal(page.note, null, 'a session that is not on screen says nothing');
});

const claudeOpensQuietly = (page, sessionId, filePath, startText = '') => page.mcp.openFile(sessionId, { filePath, content: '', startText });

test('the line about a file goes in behind a line whose button would be gone', () => {
  const page = panelPage({ files: { [A]: 'one' } });
  page.show('A');
  claudeOpensQuietly(page, 'A', A);
  assert.equal(page.note.behind, true);
});

test('the line about a file goes with its session, and is there again when the user is back', async () => {
  const page = panelPage({ files: { [A]: 'one' } });
  page.show('A');
  claudeOpensQuietly(page, 'A', A);
  page.show('B');
  assert.equal(page.note, null, 'it would not say which session it means');
  page.show('A');
  assert.equal(page.note?.text, 'Claude opened a.md');

  // A new id: the line stays with the session, and Show still shows its file.
  page.context.rekeyFilePanelState('A', 'A2');
  page.note.action.run();
  await tick();
  assert.deepEqual([page.state('A2').tabs.visible, page.text()], [true, 'one']);
});

test('the same when the new id is the one on screen before the panel hears of it, as app.js does it', async () => {
  const page = panelPage({ files: { [A]: 'one' } });
  page.show('A');
  claudeOpensQuietly(page, 'A', A);
  page.show('A2');
  page.context.rekeyFilePanelState('A', 'A2');
  assert.equal(page.note?.text, 'Claude opened a.md');
  page.note.action.run();
  await tick();
  assert.deepEqual([page.state('A2').tabs.visible, page.text()], [true, 'one']);
});

test('a file of a session that is not on screen, or of a hidden window, is said when it can be read', () => {
  const page = panelPage({ files: { [A]: 'one', [B]: 'two' } });
  page.show('B');
  claudeOpensQuietly(page, 'A', A);
  assert.equal(page.note ?? null, null);
  page.show('A');
  assert.equal(page.note?.text, 'Claude opened a.md');

  page.note = null; // its time was up, and the user saw it
  page.show('B');
  page.show('A');
  assert.equal(page.note, null, 'said once');

  page.seen(true);
  claudeOpensQuietly(page, 'A', B);
  assert.equal(page.note, null, 'nobody sees it, and its time would run');
  page.seen(false);
  assert.equal(page.note?.text, 'Claude opened b.js');

  page.seen(true);
  assert.equal(page.note, null, 'one that is up when the window goes is kept too');
  page.seen(false);
  assert.equal(page.note?.text, 'Claude opened b.js');
});

test('a file that was looked at or closed in the meantime is not said again', async () => {
  const page = panelPage({ files: { [A]: 'one', [B]: 'two' } });
  page.show('A');
  claudeOpensQuietly(page, 'A', A);
  page.filesButton(); // shows the tab that waits
  await tick();
  page.show('B');
  page.show('A');
  assert.equal(page.note, null, 'the file has been on screen');

  claudeOpensQuietly(page, 'B', B);
  page.context.forgetFilePanel('B');
  claudeOpensQuietly(page, 'C', B);
  page.state('C').tabs.close(page.tabs('C')[0]); // closed, without having been on screen
  page.show('C');
  assert.equal(page.note, null);
});

test('Show takes away the page that covers the terminal, and touches nothing when there is none', async () => {
  const page = panelPage({ files: { [A]: 'one' } });
  const done = [];
  page.context.showTerminalArea = (id) => done.push(id);
  page.show('A');
  const panel = page.context.document.getElementById('file-panel');
  for (const parent of [{}, null]) {
    claudeOpensQuietly(page, 'A', A);
    panel.offsetParent = parent;
    page.note.action.run();
    await tick();
    assert.equal(page.text(), 'one');
    assert.deepEqual(done, parent ? [] : ['A']);
    page.state('A').tabs.hide();
  }
});

test('the passage Claude pointed at is selected however the tab is opened', async () => {
  const page = panelPage({ files: { [A]: 'one\ntwo three' } });
  page.show('A');
  claudeOpensQuietly(page, 'A', A, 'three');
  page.filesButton();
  await tick();
  assert.deepEqual({ ...page.viewer.editorView.state.selection }, { anchor: 8, head: 13 });
});

test('the list does not mark a file that was never on screen', async () => {
  const page = panelPage({ files: { [A]: 'one', [B]: 'two' } });
  const marked = () => page.context.lastShownFile();
  page.show('A');
  await page.open('A', B);
  claudeOpensQuietly(page, 'A', A);
  assert.equal(marked(), B);
  page.context.activateTab(page.tabs('A')[1]);
  await tick();
  assert.equal(marked(), A);
});

test('a file Claude opens does not take the keyboard; one the user opens at a line does', async () => {
  const page = panelPage({ files: { [A]: 'one\ntwo three' } });
  let focused = 0;
  const create = page.context.window.createEditableViewer;
  page.context.window.createEditableViewer = (...args) => Object.assign(create(...args), { focus: () => { focused++; } });
  page.show('A');
  const push = async startText => { page.claudeOpens('A', { filePath: A, content: '', startText }); await tick(); };
  await push('two');
  await push('three');
  assert.equal(focused, 0);
  const editor = page.viewer.editorView;
  assert.deepEqual({ ...editor.state.selection }, { anchor: 8, head: 13 });

  // The user types in this very file: the next key must not replace a selection.
  editor.hasFocus = true;
  await push('one');
  assert.deepEqual({ ...editor.state.selection }, { anchor: 8, head: 13 });
  assert.equal(editor.dispatched.at(-1).effects.position, 0, 'it is scrolled to all the same');

  await page.open('A', A, { line: 1 });
  assert.equal(focused, 1);
});

test('a diff that is on screen is not put in again when another one closes', () => {
  const page = panelPage();
  page.show('A');
  page.diff('A', 'd1');
  page.diff('A', 'd2');
  const body = page.panel.querySelector('#file-panel-body');
  const [editor] = body.children;
  let added = 0;
  const append = body.appendChild;
  body.appendChild = child => { added++; return append.call(body, child); };
  body._cmSearchBar = 'open';
  page.mcp.closeTab('A', 'd1');
  assert.equal(added, 0);
  assert.deepEqual([body.children.length, body.children[0] === editor, body._cmSearchBar], [1, true, 'open']);

  page.diff('A', 'd3');
  page.mcp.closeTab('A', 'd3');
  assert.deepEqual([body.children.length, body.children[0] === editor, body._cmSearchBar], [1, true, undefined], 'one that was away is');
});

test('the tab strip shows from two tabs on, and equal names show their folder', async () => {
  const other = 'C:\\work\\app\\docs\\a.md';
  const page = panelPage({ files: { [A]: 'alpha', [other]: 'other' } });
  page.show('A');
  await page.open('A', A);
  assert.equal(page.strip().style.display, 'none');
  await page.open('A', other);
  assert.deepEqual(page.stripNames(), ['a.md (app)', 'a.md (docs)']);
  assert.equal(page.stripTabs()[1].classList.contains('active'), true);
  assert.equal(page.stripTabs()[1].title, other);
  page.stripTabs()[0].click();
  await tick();
  assert.equal(page.text(), 'alpha');
});

const rowsOf = page => Array.from(page.menus.at(-1).items).filter(item => item && !item.sep);
const labelsOf = page => rowsOf(page).map(item => item.label);
/** Behind "More". */
const rareOf = page => Array.from(rowsOf(page).find(item => item.label === 'More').submenu, item => item.label);
const choose = async (page, label) => { rowsOf(page).find(item => item.label === label).onClick(); await tick(); await tick(); };

test('the menu of the toolbar: outside the app only what main allows, and both ways to copy the path', async () => {
  const file = 'C:\\work\\app\\docs\\a.md';
  const page = panelPage({ files: { [file]: 'alpha', 'D:\\else\\x.bin': 'x' } });
  page.show('A');
  await page.open('A', file);
  const more = async () => { page.viewer.toolbar.moreBtn.click(); await tick(); await tick(); };
  await more();
  assert.deepEqual(labelsOf(page), ['Find', 'Headings', 'Show in folder', 'Sessions that changed it…', 'More', 'Copy path', 'Copy relative path']);
  assert.deepEqual(rareOf(page), ['Go to symbol', 'Go to line', 'Do not wrap lines', 'Recent files…']);
  await choose(page, 'Copy relative path');
  await choose(page, 'Copy path');
  assert.deepEqual(page.copied, ['docs\\a.md', file]);
  await choose(page, 'Show in folder');
  page.opens = true;
  await more();
  await choose(page, 'Open in its usual program');
  assert.deepEqual(page.outside, [['show', file], ['open', file]]);
  assert.deepEqual(page.alerts, ['No program is set.'], 'only the one that failed is said');

  await page.open('A', 'D:\\else\\x.bin');
  await more();
  assert.equal(labelsOf(page).includes('Copy relative path'), false, 'outside the folders of the session');
});

test('Open… beside a file: its usual program, its folder, and the editor used last by its name', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  const press = async () => { page.context.window.FileMenu.showOpenMenu(A, page.viewer.toolbar.moreBtn, page.viewer.lineInView()); await tick(); await tick(); };
  await press();
  assert.deepEqual(rowsOf(page).map(row => [row.label, !!row.disabled]), [['In its usual program', true], ['Show in folder', false], ['In an editor', true]]);

  page.opens = true;
  page.editors = { editors: [{ id: 'vscode', name: 'VS Code' }, { id: 'cursor', name: 'Cursor' }], chosen: null };
  await press();
  assert.deepEqual(rowsOf(page).at(-1).submenu.map(row => row.label), ['VS Code', 'Cursor']);
  assert.equal(rowsOf(page)[0].disabled, false);

  page.editors.chosen = 'cursor';
  await press();
  assert.deepEqual(labelsOf(page), ['In its usual program', 'Show in folder', 'In Cursor', 'In another editor']);
  page.viewer.lineInView = () => 41;
  await press();
  await choose(page, 'In Cursor');
  assert.equal(JSON.stringify(page.outside), JSON.stringify([['editor', { filePath: A, line: 41, editor: 'cursor' }]]));
});

test('the line in view: the one of the cursor, else the first that is whole', () => {
  const { lineInView } = require('../public/file-menu.js');
  const row = 20;
  const view = (scrollTop, cursorLine) => ({
    documentTop: 100 - scrollTop, scrollDOM: { getBoundingClientRect: () => ({ top: 100, height: 200 }) },
    state: { selection: { main: { head: cursorLine - 1 } }, doc: { length: 500, lineAt: at => ({ number: at + 1 }) } }, // one character a line
    lineBlockAt: at => ({ from: at, to: at, top: at * row, bottom: (at + 1) * row }),
    lineBlockAtHeight(y) { return this.lineBlockAt(Math.floor(y / row)); },
  });
  assert.equal(lineInView(view(0, 1)), 1);
  assert.equal(lineInView(view(410, 1)), 22);
  assert.equal(lineInView(view(400, 25)), 25);
  assert.equal(lineInView(null), null);
});

test('the file and the folder can go to the prompt of the terminal beside them, the selected lines only of a text that is saved', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  const asked = [];
  page.context.window.FileToPrompt = { items: (...args) => { asked.push(args); return [{ label: 'Put at the prompt' }]; } };
  const more = async () => { page.viewer.toolbar.moreBtn.click(); await tick(); await tick(); };
  await page.open('A', A);
  await more();
  assert.deepEqual(labelsOf(page).slice(-5), ['Put at the prompt', 'Sessions that changed it…', 'More', 'Copy path', 'Copy relative path']);
  page.type('mine ');
  await more();
  await page.open('A', B);
  page.stripTabs()[0].emit('contextmenu', { clientX: 5, clientY: 5, preventDefault() {} });
  await tick(); await tick();
  await page.open('A', 'C:\\work\\app\\src', { directory: true });
  page.context.document.getElementById('file-panel-browser').querySelector('.viewer-more-btn').click();
  await tick();
  assert.deepEqual(asked.map(([id, path, panel]) => [id, path, !!panel]), [['A', A, true], ['A', A, false], ['A', A, false], ['A', 'C:\\work\\app\\src', false]]);
});

test('the menu of a tab closes it, or the others that lose nothing', async () => {
  const C = 'C:\\work\\app\\c.js';
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta', [C]: 'gamma' } });
  page.show('A');
  await page.open('A', A);
  page.type('mine ');
  await page.open('A', B);
  await page.open('A', C);
  const menuOf = async index => { page.stripTabs()[index].emit('contextmenu', { clientX: 5, clientY: 5, preventDefault() {} }); await tick(); await tick(); };
  await menuOf(2);
  assert.deepEqual(labelsOf(page).slice(-2), ['Close', 'Close the others']);
  await choose(page, 'Close the others');
  assert.deepEqual(page.stripNames(), ['a.md *', 'c.js']);
  assert.deepEqual(page.questions, []);
  await menuOf(1);
  await choose(page, 'Close');
  assert.deepEqual(Array.from(page.tabs('A'), tab => tab.filePath), [A]);
});

test('files are remembered for the list once they are shown, and follow a rename and a new id', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  const recent = id => Array.from(JSON.parse(page.storage.get('recentFiles') || '[]').find(one => one.id === id)?.files || []);
  page.show('A');
  await page.open('A', A);
  await page.open('A', B);
  await page.open('A', 'C:\\work\\app\\missing.js');
  assert.deepEqual(recent('A'), [B, A], 'one that could not be read is not in it');
  page.stripTabs()[0].click();
  await tick();
  assert.deepEqual(recent('A'), [A, B]);
  page.context.moveTabs(filePath => (filePath === B ? 'C:\\work\\app\\c.js' : filePath));
  assert.deepEqual(recent('A'), [A, 'C:\\work\\app\\c.js']);
  page.context.rekeyFilePanelState('A', 'A2');
  assert.deepEqual([recent('A'), recent('A2').length], [[], 2]);
});

test('the menu of a folder opens and copies that folder', async () => {
  const page = panelPage();
  page.show('A');
  await page.open('A', 'C:\\work\\app\\src\\lib', { directory: true });
  page.context.document.getElementById('file-panel-browser').querySelector('.viewer-more-btn').click();
  await tick();
  await choose(page, 'Open folder');
  await choose(page, 'Copy relative path');
  assert.deepEqual(page.outside, [['folder', 'C:\\work\\app\\src\\lib']]);
  assert.deepEqual(page.copied, ['src\\lib']);
});

test('closing a tab with edits asks first; the close button and the middle click close', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  page.type('x');
  await page.open('A', B);

  page.answer = false;
  page.stripTabs()[0].querySelector('.fp-tab-close').click();
  await tick();
  assert.equal(page.tabs('A').length, 2);
  assert.equal(page.questions[0].confirm, 'Close the file');
  assert.match(page.questions[0].title, /a\.md/);

  page.answer = true;
  page.stripTabs()[0].emit('auxclick', { button: 1 });
  await tick();
  assert.equal(page.tabs('A').length, 1);
  assert.equal(page.text(), 'beta');

  await page.open('A', A);
  assert.equal(page.text(), 'xalpha', 'the text waited for the file');
  page.viewer.notice.el.all('.viewer-notice-action').find(button => button.textContent === 'Load the file').click();
  page.stripTabs()[1].querySelector('.fp-tab-close').click();
  await tick();
  assert.equal(page.questions.length, 2, 'a clean tab closes without a question');
  assert.equal(page.tabs('A').length, 1);
});

test('closing the panel hides it and keeps the files; Files brings it back as it was', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  page.type('x');
  page.closePanel();
  assert.equal(page.visible(), false);
  page.filesButton();
  await tick();
  assert.equal(page.visible(), true);
  assert.equal(page.text(), 'xalpha');
  page.filesButton();
  assert.equal(page.visible(), false, 'pressed again it hides');
});

test('with nothing open, Files lists the launch folder; a file from it opens in a tab of its own', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.listings = {
    '': [{ name: 'docs', relativePath: 'docs', type: 'directory' }, { name: 'a.md', relativePath: 'a.md', type: 'file', viewable: true, size: 5 }],
    docs: [],
  };
  page.show('A');
  page.filesButton();
  await tick();
  const rows = () => page.panel.all('.file-browser-row');
  const list = page.panel.querySelector('.file-browser-list');
  assert.equal(page.shown('file-panel-browser'), true);
  assert.equal(rows().length, 3, 'with the way up');
  list.emit('click', { target: rows()[1] });
  await tick();
  page.viewer.opts.history.back();
  await tick();
  assert.equal(page.tabs('A')[0].path, '', 'back walks folders');
  list.emit('click', { target: rows()[2] });
  await tick();
  await tick();
  assert.equal(page.reads.at(-1), 'C:\\work\\app|a.md', 'the contained read, as before');
  assert.equal(page.text(), 'alpha');
  assert.equal(page.viewer.filePath, A);
  assert.equal(page.tabs('A').length, 2);
});

test('a reference to a folder lists it, below the session folder or on its own', async () => {
  const page = panelPage();
  page.show('A');
  await page.open('A', 'C:\\work\\app\\src\\lib', { directory: true });
  const folder = () => { const { type, root, path } = page.state('A').tabs.active; return { type, root, path }; };
  assert.deepEqual(folder(), { type: 'folder', root: 'C:\\work\\app', path: 'src/lib' });
  await page.open('A', 'C:\\work\\app', { directory: true });
  assert.deepEqual(folder(), { type: 'folder', root: 'C:\\work\\app', path: '' });
  await page.open('A', 'D:\\else', { directory: true });
  assert.deepEqual(folder(), { type: 'folder', root: 'D:\\else', path: '' });
});

test('a workbook named in a terminal goes to its own program, and no tab is made for it', async () => {
  const page = panelPage();
  page.show('A');
  await page.open('A', 'C:\\work\\app\\Counts by store.xlsx');
  assert.deepEqual(page.outside, [['open', 'C:\\work\\app\\Counts by store.xlsx']]);
  assert.equal(page.state('A')?.tabs.tabs.length || 0, 0);
});

test('the folder button opens the folder of the file on screen', async () => {
  const deep = 'C:\\work\\app\\src\\x\\y.js';
  const page = panelPage({ files: { [deep]: 'y', 'C:\\elsewhere\\z.js': 'z' } });
  page.show('A');
  await page.open('A', deep);
  page.viewer.toolbar.folderBtn.click();
  await tick();
  assert.equal(page.tabs('A').at(-1).path, 'src/x');
  await page.open('A', 'C:\\elsewhere\\z.js');
  page.viewer.toolbar.folderBtn.click();
  await tick();
  assert.equal(page.tabs('A').find(tab => tab.type === 'folder').path, '', 'outside the project: the launch folder');
});

test('Alt+Left and Alt+Right and the side buttons walk the history, only over or in the panel', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  await page.open('A', B);
  const press = key => {
    const event = { key, altKey: true, prevented: false, preventDefault() { event.prevented = true; }, stopPropagation() {} };
    for (const fn of page.keys) fn(event);
    return event.prevented;
  };
  assert.equal(press('ArrowLeft'), false, 'the terminal keeps the key');
  assert.equal(page.text(), 'beta');
  page.panel.hovered = true;
  assert.equal(press('ArrowLeft'), true);
  await tick();
  assert.equal(page.text(), 'alpha');
  press('ArrowRight');
  await tick();
  assert.equal(page.text(), 'beta');
  page.panel.hovered = false;
  page.context.document.activeElement = page.viewer.editorEl;
  press('ArrowLeft');
  await tick();
  assert.equal(page.text(), 'alpha');
  page.panel.emit('mouseup', { button: 4 });
  await tick();
  assert.equal(page.text(), 'beta');
  page.panel.emit('mouseup', { button: 3 });
  await tick();
  assert.equal(page.text(), 'alpha');
  assert.equal(page.viewer.toolbar.backBtn.disabled, true);
  assert.equal(page.viewer.toolbar.forwardBtn.disabled, false);
});

// ── Diffs ───────────────────────────────────────────────────────────

test('the panel X rejects every unanswered diff, once each', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  page.diff('A', 'd1');
  page.diff('A', 'd2');
  await page.open('A', A);
  page.closePanel();
  assert.deepEqual(page.responses.map(r => r.slice(0, 3)), [['A', 'd1', 'reject'], ['A', 'd2', 'reject']]);
  page.filesButton();
  page.closePanel();
  assert.equal(page.responses.length, 2);
  assert.equal(page.tabs('A').length, 1, 'the file stays');
});

test('a diff the CLI closes sends no answer; an accepted one is answered once', async () => {
  const page = panelPage();
  page.show('A');
  page.diff('A', 'd1');
  assert.equal(page.shown('file-panel-diff'), true);
  page.mcp.closeTab('A', 'd1');
  assert.equal(page.visible(), false);
  page.diff('A', 'd2');
  page.mcp.closeAllDiffs('A');
  assert.equal(page.visible(), false);
  assert.deepEqual(page.responses, []);

  page.diff('A', 'd3');
  page.diffButton('accept').click();
  page.panel.querySelector('#file-panel-diff').querySelector('.fp-close-btn').click();
  await tick();
  assert.deepEqual(page.responses, [['A', 'd3', 'accept', null]]);
});

test('a diff over a file with edits returns to the file, edits and all', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  page.type('x');
  page.diff('A', 'd1');
  assert.equal(page.shown('file-panel-viewer'), false);
  page.mcp.closeTab('A', 'd1');
  await tick();
  assert.equal(page.shown('file-panel-viewer'), true);
  assert.equal(page.text(), 'xalpha');
});

test('a file that comes while the user types somewhere else leaves the keyboard there', async () => {
  for (const typed of [false, true]) {
    const page = panelPage({ files: { [A]: 'alpha' } });
    page.show('A');
    let arrives;
    page.context.readWithEditor = async (read) => { await new Promise(resolve => { arrives = resolve; }); return read; };
    page.context.openFileInPanel('A', A, { line: 1 });
    const terminal = { closest: () => ({}) };
    const press = (more) => { for (const fn of page.keys) fn({ key: 'x', ctrlKey: false, altKey: false, metaKey: false, target: terminal, ...more }); };
    press({ key: 'Shift' });
    press({ ctrlKey: true });
    press({ target: { closest: () => null } });
    if (typed) press();
    let focused = 0;
    const make = page.context.window.createEditableViewer;
    page.context.window.createEditableViewer = (...args) => { const view = make(...args); view.focus = () => { focused += 1; }; return view; };
    arrives();
    await tick();
    assert.deepEqual([page.text(), focused], ['alpha', typed ? 0 : 1]);
  }
});

test('a diff that comes before the editor waits for it, and says why when there is none', async () => {
  const page = panelPage();
  const { createMergeViewer } = page.context.window;
  delete page.context.window.createMergeViewer;
  const asked = [];
  page.context.needEditor = () => new Promise(resolve => { asked.push(resolve); });
  page.show('A');
  page.diff('A', 'd1');
  assert.equal(page.shown('file-panel-message'), true);
  asked[0]('It is not there.');
  await tick();
  const retry = page.message().querySelector('.fp-message-retry');
  assert.ok(retry, 'the reason has a Retry');
  retry.click();
  page.context.window.createMergeViewer = createMergeViewer;
  asked[1]('');
  await tick();
  assert.equal(page.shown('file-panel-diff'), true);
  assert.ok(page.diffButton('accept'));
});

test('switching the diff layout keeps what was edited in it', async () => {
  const page = panelPage();
  page.show('A');
  page.diff('A', 'd1');
  const tab = page.tabs('A')[0];
  tab.editorView.b.dispatch({ changes: { from: 0, to: 0, insert: 'my ' } });
  page.panel.querySelector('#file-panel-diff').querySelector('.viewer-more-btn').click();
  await tick(); await tick();
  assert.deepEqual(rowsOf(page).slice(0, 3).map((row) => [row.label, row.checked]), [['Inline', false], ['Side by side', true], ['Save changes', undefined]]);
  await choose(page, 'Inline');
  assert.equal(tab.editorView.state.doc.toString(), 'my new');
  page.diffButton('accept').click();
  await tick();
  assert.deepEqual(page.responses, [['A', 'd1', 'accept-edited', 'my new']]);
});

test('closing an unanswered diff from the strip rejects it', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  page.diff('A', 'd1');
  page.stripTabs()[1].querySelector('.fp-tab-close').click();
  await tick();
  assert.deepEqual(page.responses.map(r => r.slice(1, 3)), [['d1', 'reject']]);
  assert.equal(page.text(), 'alpha');
});

test('Files never hides a diff that still waits for an answer, however often it is pressed', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  page.diff('A', 'd1');
  page.diff('A', 'd2');
  page.stripTabs()[1].click();
  for (const view of ['file-panel-browser', 'file-panel-diff', 'file-panel-browser', 'file-panel-diff']) {
    page.filesButton();
    await tick();
    assert.equal(page.shown(view), true, view);
    assert.equal(page.visible(), true);
  }
  assert.equal(page.state('A').tabs.active.diffId, 'd1', 'back to the one that was looked at last');
  assert.deepEqual(page.responses, []);

  page.diffButton('accept').click();
  page.filesButton();
  page.mcp.closeTab('A', 'd2');
  await tick();
  page.filesButton();
  assert.equal(page.visible(), false, 'nothing waits, so Files hides again');
});

// ── Width and session ids ───────────────────────────────────────────

test('one width for all sessions, held within what the split leaves', async () => {
  const page = panelPage({ files: { [A]: 'alpha' }, storage: { filePanelWidth: '900' }, splitWidth: 700 });
  page.show('A');
  await page.open('A', A);
  assert.equal(page.panel.style.width, '496px');
  page.split.clientWidth = 1400;
  page.show('A');
  assert.equal(page.panel.style.width, '900px');

  page.handle.emit('dblclick');
  assert.equal(page.panel.style.width, '450px');
  await page.open('B', A);
  page.show('B');
  assert.equal(page.panel.style.width, '450px');
  page.storage.set('filePanelWidth', '100');
  page.show('B');
  assert.equal(page.panel.style.width, '280px');
});

test('a session id change keeps tabs and edits, in the order app.js calls', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', B);
  await page.open('A', A);
  page.type('x');
  page.show('A2');
  page.context.rekeyFilePanelState('A', 'A2');
  await tick();
  assert.equal(page.visible(), true);
  assert.equal(page.text(), 'xalpha');
  assert.equal(page.tabs('A2').length, 2);
  assert.equal(page.state('A'), undefined);
});

test('a link in the panel opens a tab, and edits stay in theirs', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'one\ntwo' } });
  page.show('A');
  await page.open('A', A);
  page.type('x');
  await page.viewer.opts.openTarget({ filePath: B, line: 2 });
  await tick();
  assert.equal(page.viewer.filePath, B);
  assert.equal(page.viewer.editorView.state.selection.anchor, 4);
  page.viewer.toolbar.backBtn.click();
  await tick();
  assert.equal(page.text(), 'xalpha');
});

// The window's scripts share one global scope, and a later declaration of a
// name silently replaces an earlier one. The pages above load only a few of them.
test('no other script declares a global name of the panel scripts', () => {
  const scripts = [...fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8')
    .matchAll(/<script defer src="([\w.-]+\.js)"/g)].map(match => match[1])
    .filter(name => !name.endsWith('-bundle.js') && fs.existsSync(path.join(__dirname, '..', 'public', name)));
  const declared = name => [...source(name).matchAll(/^(?:async )?(?:function\*? |const |let |var |class )([A-Za-z_$][\w$]*)/gm)]
    .map(match => match[1]);
  const clashes = [];
  for (const own of ['panel-tabs.js', 'file-panel.js', 'viewer-panel.js', 'file-browser.js', 'find-matches.js', 'find-in-view.js']) {
    assert.ok(scripts.includes(own), own);
    const names = new Set(declared(own));
    for (const other of scripts.filter(name => name !== own)) {
      clashes.push(...declared(other).filter(name => names.has(name)).map(name => `${own} and ${other}: ${name}`));
    }
  }
  assert.deepEqual(clashes, []);
});

// ── Breadcrumb, folder list and find ────────────────────────────────

const crumbsOf = toolbar => toolbar.pathEl.all('.crumb')
  .filter(crumb => !crumb.classList.contains('crumb-more')).map(crumb => crumb.textContent);

test('a file in the session folders shows a breadcrumb, and a folder in it opens the list there', async () => {
  const deep = 'C:\\work\\app\\src\\x\\y.js';
  const page = panelPage({ files: { [deep]: 'y', 'C:\\elsewhere\\z.js': 'z' } });
  page.show('A');
  await page.open('A', deep);
  const { toolbar } = page.viewer;
  assert.deepEqual(crumbsOf(toolbar), ['app', 'src', 'x', 'y.js']);
  toolbar.pathEl.all('.crumb').find(crumb => crumb.textContent === 'src').click();
  await tick();
  assert.equal(page.shown('file-panel-browser'), true);
  const folder = page.tabs('A').find(tab => tab.type === 'folder');
  assert.deepEqual([folder.root, folder.path], ['C:\\work\\app', 'src']);
  const listToolbar = page.panel.querySelector('#file-panel-browser').querySelector('.viewer-toolbar-path');
  assert.deepEqual(crumbsOf({ pathEl: listToolbar }), ['C:', 'work', 'app', 'src'], 'the list has every folder from the drive on');

  await page.open('A', 'C:\\elsewhere\\z.js');
  assert.equal(toolbar.pathEl.textContent, 'C:\\elsewhere\\z.js', 'outside every root: plain text');
  assert.deepEqual(toolbar.pathEl.all('.crumb'), []);
  assert.equal(toolbar.el.classList.contains('has-crumbs'), false);
});

test("main's folders join the launch folder: the deepest wins and the root is a menu", async () => {
  const outer = 'C:\\work\\lib\\a.js';
  const page = panelPage({ files: { [outer]: 'a' } });
  page.roots = [{ path: 'C:\\work\\app', label: 'Launch folder' }, { path: 'C:\\work', label: 'Repository root' }];
  page.show('A');
  await page.open('A', outer);
  const { toolbar } = page.viewer;
  assert.deepEqual(crumbsOf(toolbar), ['work', 'lib', 'a.js']);
  const root = toolbar.pathEl.all('.crumb-root')[0];
  assert.equal(root.classList.contains('has-menu'), true);
  root.click();
  const [{ items, menu }] = page.menus;
  assert.equal(items.every(item => !String(item.label || '').includes('work')), true, 'paths are not markup');
  assert.deepEqual(menu.all('.ctx-label').map(label => label.children[0].textContent), ['C:\\work\\app', 'C:\\work']);
  assert.equal(menu.classList.contains('file-choice-menu'), true);
  menu.all('.ctx-item')[1].pick();
  await tick();
  let folder = page.tabs('A').find(tab => tab.type === 'folder');
  assert.deepEqual([folder.root, folder.path], ['C:\\work', '']);

  await page.open('A', outer);
  toolbar.folderBtn.click();
  await tick();
  folder = page.tabs('A').find(tab => tab.type === 'folder');
  assert.deepEqual([folder.root, folder.path], ['C:\\work', 'lib']);
  // Files hides and shows: the list comes back at the same root.
  page.filesButton();
  page.filesButton();
  await tick();
  assert.deepEqual([folder.root, folder.path], ['C:\\work', 'lib']);
});

test('the list marks the file last shown', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.listings = { '': [{ name: 'a.md', relativePath: 'a.md', type: 'file', viewable: true, size: 5 }] };
  page.show('A');
  await page.open('A', A);
  page.viewer.toolbar.folderBtn.click();
  await tick();
  assert.deepEqual(page.panel.all('.fb-open').length, 1);
});

test('Ctrl+F finds in whatever text is on screen, and not in an image', async () => {
  const image = 'C:\\work\\app\\p.png';
  const page = panelPage({ files: { [A]: 'alpha', [image]: PNG } });
  page.show('A');
  await page.open('A', A);
  const press = target => target.emit('keydown', { key: 'f', ctrlKey: true });
  assert.equal(press(page.panel).defaultPrevented, true, 'the panel itself has the keyboard');
  press(page.viewer.container);
  assert.equal(page.searched.length, 2, 'once each, not again on the way up');
  assert.equal(page.searched[0], page.viewer.editorView);
  page.viewer.toolbar.findBtn.click();
  assert.equal(page.searched.length, 3);
  page.viewer.editorEl.emit('keydown', { key: 'f', ctrlKey: true, defaultPrevented: true });
  assert.equal(page.searched.length, 3, 'the editor has its own binding');

  await page.open('A', image);
  assert.equal(page.viewer.toolbar.findBtn.style.display, 'none');
  press(page.panel);
  press(page.viewer.container);
  assert.equal(page.searched.length, 3);

  page.diff('A', 'd1');
  press(page.panel);
  assert.equal(page.searched.length, 4);
  assert.equal(page.searched[3], page.tabs('A').at(-1).editorView.b, 'the side that can be edited');
});

// ── The tab strip and the keyboard ──────────────────────────────────

test('a tab picked or closed from the strip keeps the keyboard in the panel', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  await page.open('A', B);
  const { document } = page.context;
  page.stripTabs()[0].focus();
  page.stripTabs()[0].emit('keydown', { key: 'Enter' });
  await tick();
  assert.equal(page.text(), 'alpha');
  assert.equal(document.activeElement, page.stripTabs()[0], 'the same tab, drawn again');
  document.activeElement.emit('keydown', { key: 'f', ctrlKey: true });
  assert.equal(page.searched.length, 1);

  const close = page.stripTabs()[0].querySelector('.fp-tab-close');
  close.focus = undefined;
  page.focused = close;
  close.click();
  await tick();
  assert.equal(page.text(), 'beta');
  assert.equal(document.activeElement, page.panel, 'one tab shows no strip');

  await page.open('A', A);
  page.focused = page.viewer.editorEl;
  page.type('x');
  assert.equal(document.activeElement, page.viewer.editorEl, 'the edit mark does not take the focus');
});

test('a panel that closes because its session left the window lets go of the keyboard', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  const { document } = page.context;
  page.focused = page.viewer.editorEl;
  page.focused.blur = () => { page.focused = null; };
  page.show(null);
  assert.equal(page.visible(), false);
  assert.equal(document.activeElement, document.body);
});

test('the wheel scrolls the strip sideways, and a faded end says where more tabs are', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  const strip = page.strip();
  Object.assign(strip, { clientWidth: 200, scrollWidth: 200 });
  assert.equal(strip.emit('wheel', { deltaX: 0, deltaY: 50 }).defaultPrevented, false, 'nothing to scroll to');
  strip.scrollWidth = 500;
  await page.open('A', B);
  const ends = () => ['more-left', 'more-right'].filter(name => strip.classList.contains(name));
  strip.scrollLeft = 0;
  strip.emit('scroll');
  assert.deepEqual(ends(), ['more-right']);
  assert.equal(strip.emit('wheel', { deltaX: 0, deltaY: 100 }).defaultPrevented, true);
  assert.equal(strip.scrollLeft, 100);
  strip.emit('scroll');
  assert.deepEqual(ends(), ['more-left', 'more-right']);
  strip.emit('wheel', { deltaX: 0, deltaY: 10, deltaMode: 1 });
  assert.ok(strip.scrollLeft >= 300, 'a wheel that counts in lines');
  strip.scrollLeft = 300;
  strip.emit('scroll');
  assert.deepEqual(ends(), ['more-left']);
  assert.equal(strip.emit('wheel', { deltaX: 40, deltaY: 1 }).defaultPrevented, false, 'a touchpad scrolls sideways on its own');
  assert.equal(strip.emit('wheel', { deltaX: 0, deltaY: 40, ctrlKey: true }).defaultPrevented, false, 'zoom');
});

test('when the session is gone its unedited files keep only their path', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta', 'C:\\work\\app\\c.js': 'c' } });
  page.show('A');
  await page.open('A', A);
  page.type('mine ');
  await page.open('A', B);
  await page.open('A', 'C:\\work\\app\\c.js');
  const snapshots = () => [...page.tabs('A')].map(tab => !!tab.snapshot);
  assert.deepEqual(snapshots(), [true, true, false]);
  page.context.releaseFilePanel('A');
  page.show('B');
  assert.deepEqual(snapshots(), [true, false, false], 'the one on screen is not kept either');
  page.show('A');
  await tick();
  assert.equal(page.text(), 'c');
  await page.open('A', A);
  assert.equal(page.text(), 'mine alpha');
  page.show('B');
  await page.open('A', B);
  page.show('A');
  await tick();
  page.show('B');
  assert.deepEqual(snapshots(), [true, true, true], 'open again, they are kept as before');
  page.context.releaseFilePanel('unknown');
  assert.match(source('terminal-manager.js'), /releaseFilePanel\(sessionId\)/);
});

test('an error names its path once', async () => {
  const page = panelPage({ files: { [A]: { ok: false, error: `EACCES: permission denied, open '${A}'` } } });
  page.show('A');
  await page.open('A', A);
  assert.deepEqual(page.messageText(), ['EACCES: permission denied', A]);
});

test('Escape in the folder list goes to what the window shows of the session: the terminal, or the panel over one that did not open', async () => {
  const page = panelPage();
  const at = [];
  vm.runInContext(source('open-failure.js'), page.context);
  const entry = { terminal: { focus: () => at.push('terminal') } };
  page.context.openSessions = new Map([['A', entry]]);
  page.show('A');
  page.context.focusTerminal();
  entry.openFailure = { panel: { contains: () => false, focus: () => at.push('open failure') } };
  page.context.focusTerminal();
  page.show('B');
  page.context.focusTerminal();
  assert.deepEqual(at, ['terminal', 'open failure']);
});

test('closing the panel from inside it gives the keyboard to the terminal, or it stays on a button nobody sees', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  const at = [];
  vm.runInContext(source('open-failure.js'), page.context);
  page.context.openSessions = new Map([['A', { terminal: { focus: () => at.push('terminal') } }]]);
  page.show('A');
  await page.open('A', A);
  page.focused = page.viewer.toolbar.closeBtn;
  page.viewer.toolbar.closeBtn.click();
  assert.deepEqual(at, ['terminal']);
  await page.open('A', A);
  page.focused = page.viewer.editorEl;
  await page.context.closeTab(page.tabs('A')[0]);
  assert.deepEqual(at, ['terminal', 'terminal'], 'the last file of the panel');
  await page.open('A', A);
  page.focused = null;
  await page.context.closeTab(page.tabs('A')[0]);
  assert.equal(at.length, 2, 'the keyboard was somewhere else, and stays there');
});

test('the unsaved text beside a session that is gone comes back with the file; the rest of its tabs goes', async () => {
  const page = panelPage({ files: { [A]: 'alpha', [B]: 'beta' } });
  page.show('A');
  await page.open('A', A);
  page.type('mine ');
  await page.open('A', B);
  page.diff('A', 'd1');
  page.show('B');
  const tabs = [...page.tabs('A')];
  page.context.forgetFilePanel('A');
  assert.equal(page.state('A'), undefined);
  assert.equal(tabs.every(tab => tab.closed && !tab.editorView), true);
  await page.open('B', A);
  assert.equal(page.text(), 'mine alpha');
  await page.open('B', B);
  assert.equal(page.text(), 'beta');
  page.context.forgetFilePanel('unknown');
});

// ── Find in the files of the folder ─────────────────────────────────

const found = { path: 'src/deep.js', lines: [{ line: 2, column: 5, length: 6, text: 'the needle', marks: [[4, 10]] }] };

/** The folder list of session A, with `needle` typed in its field and found. */
async function searched(options) {
  const page = panelPage({ files: { 'C:\\work\\app\\src\\deep.js': 'one\nthe needle\n', [A]: 'alpha' }, ...options });
  page.show('A');
  page.filesButton();
  await tick();
  page.field = page.panel.all('.ff-input')[0];
  page.finder = page.state('A').finder;
  page.field.value = 'needle';
  page.field.emit('input');
  page.found({ type: 'lines', id: page.finds.at(-1).id, files: [found] });
  page.found({ type: 'done', id: page.finds.at(-1).id });
  return page;
}

test('Ctrl+F in the folder list goes to its field, which searches the folder of the list', async () => {
  const page = panelPage({ files: {} });
  page.show('A');
  page.filesButton();
  await tick();
  const event = page.panel.all('.file-browser-list')[0].emit('keydown', { key: 'f', ctrlKey: true });
  assert.equal(event.defaultPrevented, true);
  const [field] = page.panel.all('.ff-input');
  assert.equal(page.focused, field);
  field.value = 'x';
  field.emit('input');
  assert.equal(page.finds[0].root, 'C:\\work\\app');
});

test('a line that was found opens with the match marked, and the list and the keyboard stay above it', async () => {
  const page = await searched();
  page.field.focus();
  page.field.emit('keydown', { key: 'Enter' });
  await tick();
  assert.equal(page.shown('file-panel-viewer'), true);
  const { selection } = page.viewer.editorView.state;
  assert.equal(page.text().slice(selection.anchor, selection.head), 'needle');
  assert.equal(page.finder.el.parentElement.id, 'file-panel-content');
  assert.equal(page.focused, page.field);
  // Another file has no list above it; back at the found one it is there again.
  await page.open('A', A);
  assert.equal(page.finder.el.parentElement, null);
  page.context.navigate('back');
  assert.equal(page.finder.el.parentElement.id, 'file-panel-content');
  page.field.emit('keydown', { key: 'Escape' });
  assert.equal(page.finder.el.parentElement, null, 'put away, the file gets the height');
  assert.equal(page.shown('file-panel-viewer'), true);
});

test('back and forward keep the keyboard in the panel when the button that was pressed goes with its view', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  page.filesButton();
  await page.open('A', A);
  page.context.navigate('back');
  const button = page.panel.all('.viewer-forward-btn').at(-1);
  page.focused = button;
  button.getClientRects = () => []; // the folder's toolbar is not shown over a file
  page.context.navigate('forward');
  assert.equal(page.shown('file-panel-viewer'), true);
  assert.equal(page.focused, page.panel);
});

test('a folder shown while a search covers its list gives the keyboard to the field of the search', async () => {
  const page = await searched();
  page.focused = null;
  page.context.openFileBrowser('A', 'src', { focus: true });
  assert.equal(page.focused, page.field);
  page.filesButton();
  page.focused = null;
  page.filesButton();
  assert.equal(page.focused, page.field, 'and with the Files button');
});

test('a line in a page or a picture opens as source, a name as the page', async () => {
  const page = await searched();
  const asked = [];
  page.context.window.api.readProjectFile = async (root, rel, options) => { asked.push([rel, options.asText]); return { ok: true, filePath: `${root}\\${rel}`, previewType: 'text', content: 'one\nthe needle\n' }; };
  page.context.openFound(page.state('A'), 'page.html', null);
  await tick();
  page.context.openFound(page.state('A'), 'page.html', { line: 2, column: 5, length: 6 });
  await tick();
  assert.deepEqual(asked.at(0), ['page.html', false]);
  assert.equal(page.tabs('A').at(-1).asText, true);
});

test('another session, a closed panel and a session that is gone end the search', async () => {
  const page = await searched();
  const search = () => { page.field.value += 'x'; page.field.emit('input'); return page.finds.at(-1).id; };
  let id = search();
  page.show('B');
  assert.equal(page.finds.at(-1), id, 'stopped');
  page.show('A');
  assert.equal(page.finds.at(-1).words, 'needlex', 'and made again on return');
  id = page.finds.at(-1).id;
  page.filesButton();
  assert.equal(page.finds.at(-1), id);
  page.show('B');
  page.context.releaseFilePanel('A');
  assert.equal(page.state('A').finder, null);
});

test('the Files button takes the panel away again and gives the keyboard back to the terminal', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.context.openSessions = new Map([['A', { name: 'the terminal of A' }]]);
  const given = [];
  page.context.focusSessionView = (entry) => given.push(entry.name);
  page.show('A');
  await page.open('A', A);
  page.filesButton();
  assert.equal(page.visible(), false);
  assert.deepEqual(given, ['the terminal of A']);
});

test('the X says that it rejects a change that waits, also from another tab', async () => {
  const page = panelPage({ files: { [A]: 'alpha' } });
  page.show('A');
  await page.open('A', A);
  const closes = () => [...new Set(page.panel.all('.fp-close-btn').map(button => button.title))];
  const tabs = () => page.strip().all('.fp-tab-close').map(button => button.title);
  assert.deepEqual(closes(), ['Close panel']);
  page.diff('A', 'd1');
  assert.deepEqual(closes(), ['Close panel and reject the change']);
  assert.deepEqual(tabs(), ['Close tab', 'Close tab and reject the change']);
  await page.open('A', A);
  assert.deepEqual(closes(), ['Close panel and reject the change']);
  page.mcp.closeAllDiffs('A');
  assert.deepEqual(closes(), ['Close panel']);
});

test('a link in a terminal shows its line and leaves the keyboard where it is, a folder too', async () => {
  const page = panelPage({ files: { [B]: 'one\ntwo\nthree' } });
  page.show('A');
  const terminal = page.context.document.body.appendChild(page.context.document.createElement('textarea'));
  terminal.focus();
  // What public/terminal-manager.js hands on for a click.
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'terminal-manager.js'), 'utf8');
  const openFile = vm.runInContext(`(${/openFile: (\(sessionId.*),\n/.exec(source)[1]})`, page.context);
  const editor = () => page.viewer.editorView;
  await openFile('A', B, { line: 2, column: 1 });
  await tick();
  assert.equal(editor().state.selection.anchor, 4);
  assert.equal(page.focused, terminal);
  await openFile('A', 'C:\\work\\app\\src', { directory: true });
  await tick();
  assert.equal(page.focused, terminal);
});

test('a lost link belongs to the terminal: it goes along to another conversation, and stays with none that has left', () => {
  const page = panelPage();
  const lost = (id) => !!page.state(id)?.mcpLost;
  for (const id of ['A', 'B', 'C']) { page.show(id); page.context.setSessionMcpActive(id, true); page.state(id).mcpLost = true; }
  // It goes to another window, which hears whether it is lost. Main says nothing to one that gets it back connected.
  page.context.releaseFilePanel('A');
  assert.equal(lost('A'), false);
  page.context.setSessionMcpActive('other', true, 'B'); // /resume in the terminal of B
  assert.deepEqual([lost('B'), lost('other')], [false, true]);
  page.context.setSessionMcpActive('C', true);
  assert.equal(lost('C'), true);
});

// ── The folder list: up, a typed path, by hand ──────────────────────

const inFolder = (names) => names.map(name => (name.includes('.') ? { name, type: 'file', viewable: true, size: 1 } : { name, type: 'directory', size: 0 }));

/** The panel with its list open, on a disk of some folders. */
async function listed(disk = {}, options = {}) {
  const page = panelPage(options);
  page.disk = Object.fromEntries(Object.entries({
    'C:\\': ['work'], 'C:\\work': ['app', 'other', 'notes.txt'], 'C:\\work\\app': ['src', 'a.md'], 'C:\\work\\app\\src': ['m.js'], ...disk,
  }).map(([folder, names]) => [folder, Array.isArray(names) ? inFolder(names) : names]));
  const { context } = page;
  Object.assign(context, {
    openSessions: new Map(options.open || []), applyProjectFileAction: async change => page.said.push(['followed', change.action]),
    applyBrowserFileAction: async () => {}, launchInView: fn => fn(), resolveDefaultSessionOptions: async () => ({}),
    launchNewSession: async target => { page.started = target.projectPath; },
  });
  context.document.hasFocus = () => true;
  const { showStatusNote } = context;
  context.showStatusNote = note => { showStatusNote(note); page.said.push(note.text); };
  context.window.FilesByHand = { binQuestion: (name, found) => ({ title: name, text: `${found.files} files` }) };
  page.browser = page.panel.querySelector('#file-panel-browser');
  page.list = page.browser.querySelector('.file-browser-list');
  page.names = () => page.list.all('.file-browser-row').map(row => row.all('.file-browser-name')[0].textContent);
  page.chosen = () => page.list.all('.fb-selected')[0]?.all('.file-browser-name')[0].textContent;
  page.at = () => { const { root, path } = page.state('A').tabs.active; return `${root}|${path}`; };
  page.settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
  page.press = async (selector, fields) => { page.browser.querySelector(selector).emit('click', fields); await page.settle(); };
  page.typed = async (key, fields = {}) => { const event = (fields.on || page.list).emit('keydown', { key, ...fields }); await page.settle(); return event; };
  page.show('A');
  page.filesButton();
  await page.settle();
  return page;
}

test('Up goes above the folder of the session and marks where it came from; one button leads back', async () => {
  const page = await listed();
  const home = () => page.browser.querySelector('.viewer-home-btn').style.display !== 'none';
  assert.equal(home(), false);
  await page.press('.viewer-up-btn', { detail: 1 });
  assert.equal(page.at(), 'C:\\work|');
  assert.equal(page.chosen(), 'app');
  assert.equal(page.focused, page.list);
  assert.equal(home(), true);
  assert.equal((await page.typed('ArrowUp', { altKey: true })).defaultPrevented, true);
  assert.equal(page.at(), 'C:\\|');
  assert.equal(page.browser.querySelector('.viewer-up-btn').disabled, true);
  await page.typed('Enter');
  await page.typed('Enter');
  assert.equal(page.at(), 'C:\\work\\app|', 'coming down again it is the folder of the session');
  assert.equal(home(), false);
  await page.press('.viewer-back-btn');
  assert.equal(page.at(), 'C:\\work|', 'each step is in the history');
  await page.press('.viewer-home-btn');
  assert.equal(page.at(), 'C:\\work\\app|');
});

test('Up with the keyboard on the button leaves it there', async () => {
  const page = await listed();
  const up = page.browser.querySelector('.viewer-up-btn');
  page.focused = up;
  await page.press('.viewer-up-btn', { detail: 0 });
  assert.equal(page.focused, up);
});

test('a path is typed over the list: a folder, a file, and one that is not there', async () => {
  const page = await listed({ 'C:\\work\\notes.txt': 'file' }, { files: { 'C:\\work\\notes.txt': 'words' } });
  const field = () => page.browser.querySelector('.folder-path-field');
  const note = page.browser.querySelector('.folder-path-note');
  const enter = async text => { field().value = text; field().emit('input'); await page.typed('Enter', { on: field() }); };
  await page.typed('l', { ctrlKey: true });
  assert.equal(page.focused, field());
  assert.equal(field().value, 'C:\\work\\app');
  await enter('C:\\nowhere');
  assert.equal(note.textContent, 'There is no folder or file with this path.');
  assert.ok(field(), 'the field stays, to put it right');
  await enter('src');
  assert.equal(page.at(), 'C:\\work\\app|src');
  assert.equal(field(), null);
  assert.equal(note.style.display, 'none');
  await page.typed('l', { ctrlKey: true });
  await enter('C:\\work\\app\\src');
  assert.equal(field(), null, 'also when it is the folder on screen');
  page.browser.querySelector('.viewer-toolbar-path').click();
  await page.typed('Escape', { on: field() });
  assert.equal(field(), null);
  assert.equal(page.focused, page.list);
  page.browser.querySelector('.viewer-toolbar-path').click();
  await enter('"C:\\work\\notes.txt"');
  assert.equal(page.state('A').tabs.active.filePath, 'C:\\work\\notes.txt');
});

test('main is asked to look at the folder on screen only, and what it says is read again', async () => {
  const page = await listed();
  assert.deepEqual(page.looks, ['C:\\work\\app']);
  page.disk['C:\\work\\app'].push(...inFolder(['new.md']));
  page.diskChanged('C:\\else');
  await page.settle();
  assert.equal(page.names().includes('new.md'), false);
  page.diskChanged('C:\\work\\app');
  await page.settle();
  assert.equal(page.names().includes('new.md'), true);
  await page.press('.viewer-up-btn', { detail: 1 });
  page.seen(true);
  page.seen(false);
  await page.open('A', 'C:\\work\\notes.txt');
  assert.deepEqual(page.looks.slice(1), ['C:\\work', null, 'C:\\work', null]);
});

test('F2 renames in the row; the name goes to main with the folder it is in, and Ctrl+Z takes it back', async () => {
  const page = await listed();
  page.manage = (_root, rel, action, value) => {
    if (action === 'rename' && value === 'taken.md') return { ok: false, code: 'taken', error: '“taken.md” is already there.' };
    page.disk['C:\\work\\app'][1].name = action === 'rename' ? value : 'a.md';
    return { ok: true, action, projectPath: 'C:\\work\\app', relativePath: rel, newRelativePath: action === 'rename' ? value : 'a.md', id: '7' };
  };
  await page.typed('End');
  await page.typed('F2');
  const field = () => page.list.querySelector('.fh-name');
  const problem = () => page.list.querySelector('.fh-problem').textContent;
  assert.equal(page.focused, field());
  field().value = 'a?.md';
  field().emit('input');
  assert.match(problem(), /Windows does not allow/);
  field().value = 'taken.md';
  field().emit('input');
  await page.typed('Enter', { on: field() });
  assert.match(problem(), /already there/);
  // Something else changes meanwhile: the field stays.
  page.disk['C:\\work\\app'].push(...inFolder(['z.md']));
  page.diskChanged('C:\\work\\app');
  await page.settle();
  assert.ok(field());
  field().value = 'b.md';
  await page.typed('Enter', { on: field() });
  assert.deepEqual(page.managed.at(-1), ['C:\\work\\app', 'a.md', 'rename', 'b.md']);
  assert.equal(field(), null);
  assert.deepEqual([page.chosen(), page.focused === page.list], ['b.md', true]);
  assert.deepEqual(page.said, [['followed', 'rename'], 'Renamed “a.md” to “b.md”.']);
  await page.typed('z', { ctrlKey: true });
  const [, from, action, { to, id }] = page.managed.at(-1);
  assert.deepEqual([from, action, to, id], ['b.md', 'put-back', 'a.md', '7']);
  assert.equal(page.chosen(), 'a.md');
  await page.typed('z', { ctrlKey: true });
  assert.equal(page.said.at(-1), 'There is no rename to take back.');
});

test('a new file is named in the list and opened; Escape makes nothing', async () => {
  const page = await listed({}, { files: { 'C:\\work\\app\\src\\n.js': '' } });
  page.manage = (projectPath, relativePath, action, name) => {
    page.disk['C:\\work\\app\\src'].push(...inFolder([name]));
    return { ok: true, action, projectPath, relativePath: `src\\${name}` };
  };
  await page.open('A', 'C:\\work\\app\\src', { directory: true });
  await page.settle();
  const make = async label => { page.browser.querySelector('.viewer-more-btn').click(); await page.settle(); await choose(page, label); };
  const field = () => page.list.querySelector('.fh-name');
  await make('New folder');
  field().value = 'x';
  await page.typed('Escape', { on: field() });
  assert.deepEqual([page.managed, field()], [[], null]);
  await make('New file');
  field().value = 'n.js';
  await page.typed('Enter', { on: field() });
  assert.deepEqual(page.managed, [['C:\\work\\app', 'src', 'create-file', 'n.js']]);
  assert.equal(page.state('A').tabs.active.filePath, 'C:\\work\\app\\src\\n.js');
});

test('Delete asks first and moves what was asked about; a folder that a session works in is left alone', async () => {
  const page = await listed({}, { open: [['B', { session: { projectPath: 'C:\\work\\other\\deep' } }], ['C', { closed: true, session: { projectPath: 'C:\\work\\old' } }]] });
  page.manage = (projectPath, relativePath, action) => ({ ok: true, action, projectPath, relativePath, files: 4, id: '9' });
  page.answer = false;
  await page.typed('Delete');
  assert.deepEqual(page.questions.map(one => [one.title, one.message, one.danger]), [['src', '4 files', true]]);
  assert.deepEqual(page.managed.map(([, , action]) => action), ['look']);
  page.answer = true;
  await page.typed('Delete');
  assert.deepEqual(page.managed.at(-1), ['C:\\work\\app', 'src', 'trash', '9']);
  assert.match(page.said.at(-1), /^Moved “src” to the Recycle Bin/);

  page.disk['C:\\work'].push(...inFolder(['old']));
  await page.press('.viewer-up-btn', { detail: 1 });
  const before = page.managed.length;
  for (const name of ['app', 'other']) {
    assert.equal(page.chosen(), name);
    await page.typed('Delete');
    await page.typed('F2');
    assert.match(page.said.at(-1), /stays as it is/);
    await page.typed('ArrowDown');
  }
  assert.equal(page.managed.length, before);
  assert.equal(page.list.querySelector('.fh-name'), null);
  assert.equal(page.chosen(), 'old');
  await page.typed('Delete');
  assert.equal(page.managed.length, before + 2, 'the session there is closed');
});

test('the menu of a row: what opens it, where it goes, a session in a folder', async () => {
  const page = await listed();
  const menu = async at => { page.list.emit('contextmenu', { target: page.list.all('.file-browser-row')[at], clientX: 1, clientY: 2 }); await page.settle(); return rowsOf(page).map(item => item.label); };
  const folder = await menu(1);
  for (const label of ['Open', 'Open in Explorer', 'New session here', 'Copy path', 'New', 'Rename', 'Move to Recycle Bin…']) assert.ok(folder.includes(label), label);
  await choose(page, 'New session here');
  assert.equal(page.started, 'C:\\work\\app\\src');
  const file = await menu(2);
  for (const label of ['Open', 'Show in folder', 'Sessions that changed it…', 'Copy path', 'Rename']) assert.ok(file.includes(label), label);
  await choose(page, 'Copy path');
  assert.deepEqual(page.copied, ['C:\\work\\app\\a.md']);
  assert.ok((await menu(0)).includes('Sort by'), 'on ".." it is the menu of the folder');
  const event = await page.typed('F10', { shiftKey: true });
  assert.equal(event.defaultPrevented, true);
});
