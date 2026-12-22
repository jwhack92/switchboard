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
  assert.match(panel.notice.el.textContent, /Not saved: File does not exist/);
  assert.equal(panel.getContent(), 'one\nv2');
  assert.equal(panel.isDirty(), true);

  panel.opts.onSave = async () => { throw new Error('no answer'); };
  await panel._save();
  assert.match(panel.notice.el.textContent, /Not saved: no answer/);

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
