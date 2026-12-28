'use strict';
// The panel beside the terminal (public/file-panel.js) has one viewer for the
// tabs of all sessions. What a switch, a close, a diff and a rename do to a file
// that was edited in it. Runs the shipped files on the page of
// test-support/viewer-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { viewerPage, type, notice } = require('../test-support/viewer-page');

const FILE = 'C:\\w\\a.txt';
const OTHER = 'C:\\w\\b.txt';

/** The panel with two sessions, s1 on screen with FILE open. */
async function panelPage() {
  const page = viewerPage({
    disk: new Map([[FILE, 'v1\n'], [OTHER, 'other\n']]),
    globals: { sessionMap: new Map(), openSessions: new Map() },
  });
  for (const id of ['terminal-area', 'terminal-header-controls']) page.body.appendChild(Object.assign(new page.El(), { id }));
  page.body.querySelector('#terminal-area').appendChild(Object.assign(new page.El(), { id: 'terminals' }));
  page.mcp = {};
  // What Claude opens is only said, and shown with the button beside it.
  page.window.showStatusNote = (note) => { page.note = note; };
  page.claudeOpens = (sessionId, data) => { page.note = null; page.mcp.onMcpOpenFile(sessionId, data); page.note?.action.run(); };
  for (const name of ['onMcpOpenDiff', 'onMcpOpenFile', 'onMcpCloseAllDiffs', 'onMcpCloseTab', 'onMcpLost']) page.api[name] = (cb) => { page.mcp[name] = cb; };
  // The right side of the diff is an editor too; `b` is where file-panel.js looks for it.
  page.window.createMergeViewer = (parent, _old, text) => {
    const view = page.window.createEditableViewer(parent, text);
    return { dom: view.dom, b: view, destroy() {} };
  };
  page.window.createUnifiedMergeViewer = (parent, _old, text) => page.window.createEditableViewer(parent, text);
  page.api.onProjectEntryRenamed = (cb) => { page.renamed = cb; };
  page.told = 0;   // how often the Files tab, which is not on this page, was told of a rename
  page.window.applyProjectFileAction = async () => { page.told++; };
  page.api.onFindInFiles = () => {};
  page.eval('var messageAllList = []'); // link-again.js
  page.run('file-actions.js', 'diff-draft.js', 'diff-follow.js', 'file-renames.js', 'panel-tabs.js', 'find-matches.js', 'file-browser.js', 'folder-path.js', 'panel-by-hand.js', 'find-in-files.js', 'recent-files.js', 'link-again.js', 'file-panel.js');
  page.eval('initFilePanel()');
  page.viewer = page.eval('fpViewerPanel');
  page.go = async (id) => { page.eval(`switchPanel(${JSON.stringify(id)})`); await page.settle(); };
  page.openIn = async (id, filePath) => { await page.eval(`openFileInPanel(${JSON.stringify(id)}, ${JSON.stringify(filePath)})`); await page.settle(); };
  page.shown = () => page.body.querySelector('#file-panel-viewer').style.display !== 'none';
  page.isOpen = () => page.body.querySelector('#file-panel').classList.contains('open');
  page.close = async () => { page.eval("closeTab(getSessionState('s1').tabs.active)"); await page.settle(); };
  page.asked = [];
  page.answer = true;   // what the user says to a question
  page.window.confirmDialog = async (message, { title }) => { page.asked.push(title); return page.answer; };
  page.answers = [];
  page.api.mcpDiffResponse = (...args) => page.answers.push(args);
  await page.go('s1');
  await page.openIn('s1', FILE);
  return page;
}

for (const other of ['no file', 'a file']) {
  test(`saved, other session with ${other}, back: the saved text is there, and the next save keeps it`, async () => {
    const page = await panelPage();
    if (other === 'a file') await page.openIn('s2', OTHER);
    type(page.viewer, 'v2\n');
    await page.viewer._save();
    await page.go('s2');
    await page.go('s1');
    assert.equal(page.viewer.getContent(), 'v1\nv2\n');
    type(page.viewer, 'v3\n');
    await page.viewer._save();
    assert.equal(page.disk.get(FILE), 'v1\nv2\nv3\n');
  });

  test(`unsaved text is still there after a look at another session with ${other}`, async () => {
    const page = await panelPage();
    if (other === 'a file') await page.openIn('s2', OTHER);
    type(page.viewer, 'typed');
    await page.go('s2');
    if (other === 'a file') assert.equal(page.viewer.getContent(), 'other\n');
    await page.go('s1');
    assert.equal(page.viewer.getContent(), 'v1\ntyped');
    assert.equal(notice(page.viewer), null, 'the tab was never closed: nothing to say');
  });
}

test('a click on the session that is open keeps the text and reads nothing', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  const reads = page.reads.length;
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(page.reads.length, reads);
});

test('a file written while another session was shown appears on return', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  await page.go('s2');
  page.disk.set(FILE, 'agent\n');
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'agent\n');
  assert.equal(page.shown(), true);
});

test('written and typed meanwhile: the user is asked on return', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  type(page.viewer, 'typed');
  await page.go('s2');
  page.disk.set(FILE, 'agent\n');
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(notice(page.viewer), 'changed');
});

test('a file that is gone on return shows the text it last had', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  type(page.viewer, 'v2\n');
  await page.viewer._save();
  await page.go('s2');
  page.disk.delete(FILE);
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'v1\nv2\n');
});

test('a switch away during the read shows the other session, not the late answer', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  await page.go('s2');
  page.eval("switchPanel('s1')");
  assert.equal(page.viewer.filePath, FILE, 'not the other session’s file');
  await page.go('s2');
  assert.equal(page.viewer.filePath, OTHER);
  assert.equal(page.shown(), true);
});

test('a file opened in a background session leaves the one on screen alone', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  type(page.viewer, 'typed');
  page.claudeOpens('s2', { filePath: OTHER, content: 'other\n' });
  await page.settle();
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.go('s2');
  assert.equal(page.viewer.getContent(), 'other\n');
});

test('a file opened in a background session and written since is shown as it is now', async () => {
  const page = await panelPage();
  page.claudeOpens('s2', { filePath: OTHER, content: 'other\n' });
  page.disk.set(OTHER, 'agent\n');
  await page.go('s2');
  assert.equal(page.isOpen(), false, 'nobody asked for the panel');
  page.eval('handleFilesButton()');
  await page.settle();
  assert.equal(page.viewer.getContent(), 'agent\n');
  type(page.viewer, 'typed');
  await page.viewer._save();
  assert.equal(page.disk.get(OTHER), 'agent\ntyped');
});

test('a picture drawn again while its tab was away is the new one', async () => {
  const page = await panelPage();
  const P = 'C:\\w\\chart.png';
  let base64 = 'AAAA';
  const read = page.api.readFileForPanel;
  page.api.readFileForPanel = async (filePath) => (filePath === P
    ? { ok: true, filePath, previewType: 'image', mimeType: 'image/png', base64 } : read(filePath));
  const src = () => page.viewer.mediaEl.all().find((e) => e.tagName === 'IMG').src;
  await page.openIn('s2', P);
  base64 = 'BBBB';
  await page.go('s2');
  assert.equal(src(), 'data:image/png;base64,BBBB', 'opened in the background');
  await page.openIn('s1', FILE);
  await page.go('s1');
  base64 = 'CCCC';
  await page.go('s2');
  assert.equal(src(), 'data:image/png;base64,CCCC', 'shown before');

  // Claude's openFile knows text only. The panel shows the picture all the same.
  page.claudeOpens('s1', { filePath: P, content: '\uFFFDPNG', notUtf8: true });
  await page.go('s1');
  page.eval("activateTab(getSessionState('s1').tabs.tabs.at(-1))");
  await page.settle();
  assert.equal(src(), 'data:image/png;base64,CCCC');
});

test('typed text outlives its tab, and says so when the file is opened again', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  await page.close();
  await page.openIn('s1', FILE);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(notice(page.viewer), 'restored');
});

test('typed text outlives its tab and its file', async () => {
  const page = await panelPage();
  type(page.viewer, 'mine\n');
  await page.close();
  page.disk.delete(FILE);
  await page.openIn('s1', FILE);
  assert.equal(page.shown(), true);
  assert.equal(page.viewer.getContent(), 'v1\nmine\n');
  assert.equal(notice(page.viewer), 'goneTyped');
  assert.equal(page.eval("getSessionState('s1').tabs.active.dirty"), true);
  await page.go('s2');
  await page.go('s1');
  assert.deepEqual([page.viewer.getContent(), notice(page.viewer)], ['v1\nmine\n', 'goneTyped']);
  page.viewer._throwAway();
  await page.settle();
  assert.equal(page.shown(), false);
  assert.match(page.body.querySelector('#file-panel-message').textContent, /does not exist any more/);
});

test('closing a tab asks when there is unsaved text, and only then', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  page.answer = false;
  await page.close();
  assert.equal(page.asked.length, 1);
  assert.match(page.asked[0], /a\.txt/);
  assert.equal(page.isOpen(), true);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.viewer._save();
  await page.close();
  assert.equal(page.asked.length, 1);
  assert.equal(page.isOpen(), false);
});

test('a diff that comes in while the question is open is not closed by the answer', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  let say;
  page.window.confirmDialog = () => new Promise((r) => { say = r; });
  page.eval("closeTab(getSessionState('s1').tabs.active)");
  page.mcp.onMcpOpenDiff('s1', 'd1', DIFF);
  say(true);
  await page.settle();
  assert.deepEqual(page.answers, []);
  assert.equal(page.isOpen(), true);
});

// --- Something is opened over a file with unsaved text ---

const DIFF = { oldFilePath: OTHER, oldContent: 'other\n', newContent: 'new\n' };
const WAYS = {
  'Claude closes it': (page) => page.mcp.onMcpCloseTab('s1', 'd1'),
  'Claude closes all': (page) => page.mcp.onMcpCloseAllDiffs('s1'),
  'the user closes it': (page) => page.close(),
};
for (const [way, close] of Object.entries(WAYS)) {
  test(`a diff over a file with unsaved text: the file is back when ${way}`, async () => {
    const page = await panelPage();
    type(page.viewer, 'typed');
    page.mcp.onMcpOpenDiff('s1', 'd1', DIFF);
    assert.equal(page.shown(), false);
    close(page);
    await page.settle();
    assert.equal(page.isOpen(), true);
    assert.equal(page.shown(), true);
    assert.equal(page.viewer.getContent(), 'v1\ntyped');
    assert.deepEqual(page.asked, []);
  });

  test(`a diff over a file with nothing typed: the file is back too when ${way}`, async () => {
    const page = await panelPage();
    page.mcp.onMcpOpenDiff('s1', 'd1', DIFF);
    close(page);
    await page.settle();
    assert.equal(page.isOpen(), true);
    assert.equal(page.viewer.getContent(), 'v1\n');
  });
}

test('the diff was of the file itself and is written: the user is asked which text to keep', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  page.mcp.onMcpOpenDiff('s1', 'd1', { ...DIFF, oldFilePath: FILE });
  page.disk.set(FILE, 'new\n');
  page.mcp.onMcpCloseTab('s1', 'd1');
  await page.settle();
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(notice(page.viewer), 'changed');
});

test('a diff in a background session: its file waits there, the one on screen stays', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  type(page.viewer, 'typed');
  await page.go('s2');
  page.mcp.onMcpOpenDiff('s1', 'd1', DIFF);
  page.mcp.onMcpCloseTab('s1', 'd1');
  await page.settle();
  assert.equal(page.viewer.getContent(), 'other\n');
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
});

test('files Claude opens one over the other come back in turn, each only once', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  page.claudeOpens('s1', { filePath: OTHER, content: 'other\n' });
  await page.settle();
  type(page.viewer, 'typed too');
  page.mcp.onMcpOpenDiff('s1', 'd1', DIFF);
  page.mcp.onMcpCloseTab('s1', 'd1');
  await page.settle();
  assert.equal(page.viewer.getContent(), 'other\ntyped too');
  await page.openIn('s1', FILE);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.close();
  assert.equal(page.viewer.getContent(), 'other\ntyped too');
  await page.close();
  assert.equal(page.isOpen(), false);
  assert.equal(page.asked.length, 2);
});

test('the file list over a file with unsaved text: closing the list shows the file', async () => {
  const page = await panelPage();
  page.window.sessionMap.set('s1', { projectPath: 'C:\\w' });
  page.api.listProjectDirectory = async () => ({ ok: true, entries: [] });
  type(page.viewer, 'typed');
  page.eval("openFileBrowser('s1')");
  await page.settle();
  assert.equal(page.shown(), false);
  await page.close();
  assert.equal(page.shown(), true);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
});

// --- The Save button of a diff ---

/** A diff of FILE from 'v1' to 'new' in s1; `answer` is what the user says to the question. */
async function diffPage(answer) {
  const page = await panelPage();
  page.answer = answer;
  page.said = [];
  page.api.mcpDiffDraft = () => {};
  page.window.alert = (message) => page.said.push(message);
  page.mcp.onMcpOpenDiff('s1', 'd1', { oldFilePath: FILE, oldContent: 'v1\n', newContent: 'new\r\n' });
  page.save = () => page.eval('handleDiffSave()');
  return page;
}

test('saving a diff twice asks nothing', async () => {
  const page = await diffPage();
  await page.save();
  await page.save();
  assert.equal(page.disk.get(FILE), 'new\n');
  assert.deepEqual([page.asked, page.said], [[], []]);
});

test('the file changed after the diff came in: ask first', async () => {
  for (const answer of [false, true]) {
    const page = await diffPage(answer);
    page.disk.set(FILE, 'agent\n');
    await page.save();
    assert.equal(page.asked.length, 1);
    assert.equal(page.disk.get(FILE), answer ? 'new\n' : 'agent\n');
  }
});

const pressIn = (page, label) => page.eval('diffFollow').el.all().find((c) => c.tagName === 'BUTTON' && c.textContent === label).click();
const barOf = (page) => { const { el } = page.eval('diffFollow'); return el.style.display === 'none' ? '' : el.textContent; };
const diffOf = (page) => page.eval("getSessionState('s1').tabs.active");

test('the session writes the file of an open diff: the bar says so, and compares it with the file as it is now', async () => {
  const page = await diffPage();
  await page.settle();
  assert.equal(barOf(page), '');
  type({ editorView: diffOf(page).editorView.b }, 'typed');
  await page.write(FILE, 'agent\n');
  assert.match(barOf(page), /changed on disk after this diff was made/);
  pressIn(page, 'Compare with the file now');
  await page.settle();
  const tab = diffOf(page);
  assert.deepEqual([barOf(page), tab.oldContent, tab.editorView.b.state.doc.toString()], ['', 'agent\n', 'new\ntyped']);
  await page.save();
  assert.deepEqual([page.asked, page.disk.get(FILE)], [[], 'new\ntyped'], 'the two were seen side by side: no question');
});

test('Keep this diff: nothing asks about that text any more, and the next one is told of again', async () => {
  const page = await diffPage();
  await page.write(FILE, 'agent\n');
  pressIn(page, 'Keep this diff');
  await page.write(FILE, 'agent\n');
  assert.equal(barOf(page), '');
  await page.write(FILE, 'agent again\n');
  assert.match(barOf(page), /changed on disk/);
  await page.write(FILE, 'v1\n');
  assert.equal(barOf(page), '', 'it is again what the diff was made of');
  await page.write(FILE, 'agent\n');
  await page.save();
  assert.deepEqual([page.asked, page.disk.get(FILE)], [[], 'new\n']);
});

test('Accept over a newer file asks: No answers nothing, Compare first shows it, Replace accepts', async () => {
  for (const [answer, answers, left] of [[false, 0, 'v1\n'], ['other', 0, 'agent\n'], [true, 1, 'v1\n']]) {
    const page = await diffPage(answer);
    page.disk.set(FILE, 'agent\n'); // nobody has told the page yet
    await page.eval('handleDiffAction')(diffOf(page), 'accept');
    await page.settle();
    assert.deepEqual([page.asked.length, page.answers.length, diffOf(page).oldContent], [1, answers, left], String(answer));
  }
  const page = await diffPage(false);
  page.disk.set(FILE, 'agent\n');
  await page.eval('handleDiffAction')(diffOf(page), 'reject');
  assert.deepEqual([page.asked.length, page.answers.length], [0, 1]);
});

test('a hidden window asks nothing until it is seen, and a diff that is not on screen is not watched', async () => {
  const page = await diffPage();
  await page.settle();
  const before = page.reads.length;
  await page.hide(true);
  await page.write(FILE, 'agent\n');
  assert.equal(page.reads.length, before);
  await page.hide(false);
  assert.match(barOf(page), /changed on disk/);
  const left = [];
  page.api.unwatchFile = async (filePath) => { left.push(filePath); };
  await page.go('s2');
  assert.deepEqual(left, [FILE]);
});

test('a diff that cannot be saved says so', async () => {
  const page = await diffPage();
  page.disk.delete(FILE);
  await page.save();
  assert.deepEqual(page.said, ['Not saved. Your text is still here. File does not exist']);
});

test('a diff that is closed while Accept looks at its file still gets an answer: the CLI waits for one', async () => {
  const page = await diffPage(false);
  const diff = diffOf(page);
  page.disk.set(FILE, 'agent\n');
  const accepting = page.eval('handleDiffAction')(diff, 'accept');
  await page.eval('closeTab')(diff);
  await accepting;
  assert.deepEqual(page.answers, [['s1', 'd1', 'reject', null]]);
});

test('accepting a CRLF diff nobody edited is not an edit; an edited one keeps CRLF', async () => {
  let page = await diffPage();
  page.eval("handleDiffAction(getSessionState('s1').tabs.active, 'accept')");
  await page.settle();
  assert.deepEqual(page.answers, [['s1', 'd1', 'accept', null]]);
  page = await diffPage();
  type({ editorView: page.eval("getSessionState('s1').tabs.active.editorView.b") }, 'x\n');
  page.eval("handleDiffAction(getSessionState('s1').tabs.active, 'accept')");
  await page.settle();
  assert.deepEqual(page.answers, [['s1', 'd1', 'accept-edited', 'new\r\nx\r\n']]);
});

test('a diff the user emptied is accepted empty, not as Claude wrote it', async () => {
  const page = await diffPage();
  const diff = page.eval("getSessionState('s1').tabs.active");
  const { b } = diff.editorView;
  b.dispatch({ changes: { from: 0, to: b.state.doc.length } });
  await page.eval('handleDiffAction')(diff, 'accept');
  assert.deepEqual(page.answers, [['s1', 'd1', 'accept-edited', '']]);
});

test('a rename in another window: the open file and the files under it keep their text and can be saved', async () => {
  const page = await panelPage();
  page.window.memoryPanel = page.panel();
  page.window.memoryPanel.open('a.txt', FILE, 'v1\n');
  type(page.window.memoryPanel, 'memory');
  type(page.viewer, 'typed');
  await page.openIn('s2', OTHER);
  await page.go('s2');
  type(page.viewer, 'typed 2');

  const at = (file) => file.replace('C:\\w', 'C:\\x');
  for (const file of [FILE, OTHER]) { page.disk.set(at(file), page.disk.get(file)); page.disk.delete(file); }
  await page.renamed({ action: 'rename', projectPath: 'C:\\', relativePath: 'w', filePath: 'C:\\w', newRelativePath: 'x', newFilePath: 'C:\\x' });
  assert.equal(page.told, 1, 'the Files tab of this window follows as well');
  assert.equal(page.window.memoryPanel.filePath, at(FILE));
  assert.equal(page.window.memoryPanel.getContent(), 'v1\nmemory');

  assert.equal(page.viewer.getContent(), 'other\ntyped 2');
  await page.viewer._save();
  assert.equal(page.disk.get(at(OTHER)), 'other\ntyped 2');
  await page.go('s1');
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.viewer._save();
  assert.equal(page.disk.get(at(FILE)), 'v1\ntyped');
  assert.deepEqual([...page.disk.keys()], [at(FILE), at(OTHER)]);
});

test('a renamed file has its new name in the panel, a diff of it is saved there', async () => {
  const page = await panelPage();
  page.mcp.onMcpOpenDiff('s1', 'd1', { oldFilePath: FILE, oldContent: 'v1\n', newContent: 'v2\n', tabName: 'Claude: a.txt' });
  page.disk.set('C:\\w\\c.txt', page.disk.get(FILE));
  page.disk.delete(FILE);
  await page.renamed({ action: 'rename', projectPath: 'C:\\w', relativePath: 'a.txt', filePath: FILE, newRelativePath: 'c.txt', newFilePath: 'C:\\w\\c.txt' });
  await page.eval('handleDiffSave()');
  assert.equal(page.disk.get('C:\\w\\c.txt'), 'v2\n');
  await page.openIn('s1', 'C:\\w\\c.txt');
  await page.renamed({ action: 'rename', projectPath: 'C:\\w', relativePath: 'c.txt', filePath: 'C:\\w\\c.txt', newRelativePath: 'd.txt', newFilePath: 'C:\\w\\d.txt' });
  assert.equal(page.viewer.toolbar.titleEl.textContent, 'd.txt');
});

test('a session that gets a new id while it is on screen keeps its panel open, with the text typed in it', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  await page.go('s1-new');   // onSessionForked in app.js: the active session first, then the panel's state
  page.eval('rekeyFilePanelState("s1", "s1-new")');
  await page.settle();
  assert.equal(page.isOpen(), true);
  assert.equal(page.shown(), true);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.go('s2');
  page.eval('rekeyFilePanelState("s1-new", "s1-newer")');
  await page.settle();
  assert.equal(page.isOpen(), false, 'one in the background does not open it');
});

/** The change main reports for a file of C:\\w that was renamed; the disk follows. */
function renameFile(page, from, to) {
  const at = (name) => 'C:\\w\\' + name;
  page.disk.set(at(to), page.disk.get(at(from)));
  page.disk.delete(at(from));
  return page.renamed({ action: 'rename', projectPath: 'C:\\w', relativePath: from, filePath: at(from), newRelativePath: to, newFilePath: at(to) });
}

test('a rename draws the panel again only when it shows something that moved', async () => {
  const page = await diffPage();
  let drawn = 0;
  const render = page.window.renderPanel;
  page.window.renderPanel = () => { drawn++; render(); };
  page.disk.set('C:\\w\\other.txt', '');
  await renameFile(page, 'other.txt', 'else.txt');
  assert.equal(drawn, 0);
  await page.openIn('s2', OTHER);
  await renameFile(page, 'b.txt', 'c.txt');
  assert.equal(drawn, 0, 'a tab of another session moved');
  await renameFile(page, 'a.txt', 'd.txt');
  assert.equal(drawn, 1);
});

test('a folder is renamed above the one in the list: the list and Back go to its new name', async () => {
  const page = await panelPage();
  const listed = [];
  page.api.listProjectDirectory = async (root, folder) => { listed.push([root, folder]); return { ok: true, entries: [] }; };
  page.window.sessionMap.set('s1', { projectPath: 'C:\\w' });
  page.eval('openFileBrowser')('s1', 'old/sub');
  await page.settle();
  await page.renamed({ action: 'rename', projectPath: 'C:\\w', relativePath: 'old', filePath: 'C:\\w\\old', newRelativePath: 'new', newFilePath: 'C:\\w\\new' });
  await page.settle();
  assert.deepEqual(listed, [['C:\\w', 'old/sub'], ['C:\\w', 'new/sub']]);
  await page.openIn('s1', FILE);
  page.eval("navigate('back')");
  await page.settle();
  assert.deepEqual(listed.at(-1), ['C:\\w', 'new/sub']);

  // A file in the listed folder: no tab moved, but its row has the old name.
  await page.renamed({ action: 'rename', projectPath: 'C:\\w', relativePath: 'new\\sub\\x', filePath: 'C:\\w\\new\\sub\\x', newRelativePath: 'new\\sub\\y', newFilePath: 'C:\\w\\new\\sub\\y' });
  await page.settle();
  assert.equal(listed.length, 4);
});

test('a rename reaches the tabs that are not on screen, and Back goes to the new name', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  await page.openIn('s1', OTHER);
  await renameFile(page, 'a.txt', 'c.txt');
  assert.equal(page.viewer.filePath, OTHER);
  page.eval("navigate('back')");
  await page.settle();
  assert.equal(page.viewer.filePath, 'C:\\w\\c.txt');
  assert.equal(page.viewer.toolbar.titleEl.textContent, 'c.txt');
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.viewer._save();
  assert.equal(page.disk.get('C:\\w\\c.txt'), 'v1\ntyped');
  assert.equal(page.eval("getSessionState('s1').tabs.tabs.length"), 2);
});

test('a file renamed to the name of a deleted one that has a tab: one tab stays, and no text is lost', async () => {
  for (const deletedOnScreen of [true, false]) {
    const page = await panelPage();
    type(page.viewer, 'typed');
    await page.openIn('s1', OTHER);
    type(page.viewer, 'typed too');
    if (deletedOnScreen) await page.openIn('s1', FILE);
    page.disk.delete(FILE);
    await renameFile(page, 'b.txt', 'a.txt');
    await page.settle();
    assert.equal(page.eval("getSessionState('s1').tabs.tabs.length"), 1);
    assert.equal(page.viewer.filePath, FILE);
    const texts = [page.viewer.getContent()];
    page.viewer.destroy({ discard: true });
    page.viewer.open('a.txt', FILE, 'other\n');
    texts.push(page.viewer.getContent());
    assert.deepEqual(texts, deletedOnScreen ? ['v1\ntyped', 'other\ntyped too'] : ['other\ntyped too', 'v1\ntyped']);
  }
});

test('a save that ends after its tab was left: the tab is not edited any more, and nothing asks', async () => {
  const page = await panelPage();
  let write;
  const save = page.api.saveFileForPanel;
  page.api.saveFileForPanel = (...args) => new Promise((resolve) => { write = () => resolve(save(...args)); });
  type(page.viewer, 'typed');
  const saving = page.viewer._save();
  await page.openIn('s1', OTHER);
  write();
  await saving;
  await page.openIn('s1', FILE);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(page.viewer.isDirty(), false);
  assert.equal(notice(page.viewer), null);
  await page.close();
  assert.deepEqual(page.asked, []);
});

test('what was changed in a diff is still there after a look at another tab, and main knows it', async () => {
  const page = await diffPage();
  const drafts = [];
  page.api.mcpDiffDraft = (...args) => drafts.push(args);
  const diff = page.eval("getSessionState('s1').tabs.active");
  type({ editorView: diff.editorView.b }, 'x\n');
  await page.openIn('s1', OTHER);
  assert.deepEqual(page.answers, [], 'it still waits');
  page.eval('activateTab')(diff);
  assert.equal(diff.editorView.b.state.doc.toString(), 'new\nx\n');
  page.eval('setDiffMode')('inline');
  assert.deepEqual(drafts, [['s1', 'd1', 'new\nx\n']]);
  await page.eval('handleDiffAction')(diff, 'accept');
  assert.deepEqual(page.answers, [['s1', 'd1', 'accept-edited', 'new\r\nx\r\n']]);
});
