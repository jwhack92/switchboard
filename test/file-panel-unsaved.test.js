'use strict';
// The panel beside the terminal (public/file-panel.js) has one viewer for all
// sessions. What a session switch does to a file that was edited in it. Runs the
// shipped files on the page of test-support/viewer-page.js.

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
  for (const name of ['onMcpOpenDiff', 'onMcpOpenFile', 'onMcpCloseAllDiffs', 'onMcpCloseTab']) page.api[name] = (cb) => { page.mcp[name] = cb; };
  page.run('file-panel.js');
  page.eval('initFilePanel()');
  page.viewer = page.eval('fpViewerPanel');
  page.go = async (id) => { page.eval(`switchPanel(${JSON.stringify(id)})`); await page.settle(); };
  page.openIn = async (id, filePath) => { await page.eval(`openFileInPanel(${JSON.stringify(id)}, ${JSON.stringify(filePath)})`); await page.settle(); };
  page.shown = () => page.body.querySelector('#file-panel-viewer').style.display !== 'none';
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
  assert.equal(page.shown(), false, 'not the other session’s file');
  await page.go('s2');
  assert.equal(page.viewer.filePath, OTHER);
  assert.equal(page.shown(), true);
});

test('a file opened in a background session leaves the one on screen alone', async () => {
  const page = await panelPage();
  await page.openIn('s2', OTHER);
  type(page.viewer, 'typed');
  page.mcp.onMcpOpenFile('s2', { filePath: OTHER, content: 'other\n' });
  await page.settle();
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  await page.go('s2');
  assert.equal(page.viewer.getContent(), 'other\n');
});

test('typed text outlives the close button, and says so when the file is opened again', async () => {
  const page = await panelPage();
  type(page.viewer, 'typed');
  page.eval('handleClose()');
  await page.openIn('s1', FILE);
  assert.equal(page.viewer.getContent(), 'v1\ntyped');
  assert.equal(notice(page.viewer), 'restored');
});
