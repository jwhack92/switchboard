'use strict';
// Text that was typed and not saved when the page is loaded again
// (public/unsaved-reload.js): it comes back with its file. Two pages with one
// store of typed-drafts.js, on the page of test-support/viewer-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { viewerPage, type, notice } = require('../test-support/viewer-page');

const { createTypedDrafts } = require('../public/typed-drafts');
const { pageStore } = require('../test-support/page-store');

const A = 'C:\\w\\a.md';
const B = 'C:\\w\\b.md';
const C = 'C:\\w\\c.md';

function boot(drafts, disk, { tabs = [] } = {}) {
  const heard = {};
  const notes = [];
  const page = viewerPage({ disk, globals: {
    addEventListener: (event, fn) => { heard[event] = fn; }, showStatusNote: (note) => notes.push(note.text),
    filePanelState: new Map([['s', { tabs: { tabs } }]]),
  } });
  page.window.TypedDrafts = drafts;
  const timers = [];
  page.window.setTimeout = (run) => { timers.push(run); };
  page.soon = () => { for (const run of timers.splice(0)) run(); };
  page.run('unsaved-reload.js');
  page.reload = () => heard.pagehide();
  page.notes = notes;
  return page;
}

test('unsaved text comes back with its file after a reload: on screen, waiting, and in a tab behind', async () => {
  const drafts = windowsOf(['w1'])('w1');
  const disk = new Map([[A, 'a\n'], [B, 'b\n'], [C, 'c\n']]);
  const tabs = [];
  const page = boot(drafts, disk, { tabs });
  assert.deepEqual(page.notes, [], 'nothing to say at an ordinary start');
  const panel = page.panel();
  panel.open('c.md', C, 'c\n');
  type(panel, 'in a tab');
  tabs.push({ snapshot: panel.snapshot() }, { filePath: A });
  panel.destroy({ discard: true });
  panel.open('b.md', B, 'b\n');
  type(panel, 'left');
  panel.open('a.md', A, 'a\n');
  type(panel, 'on screen');
  page.reload();

  const next = boot(drafts, disk);
  assert.equal(next.notes.length, 1);
  assert.match(next.notes[0], /a\.md, b\.md and c\.md/);
  const viewer = next.panel();
  for (const [file, text] of [[A, 'a\non screen'], [B, 'b\nleft'], [C, 'c\nin a tab']]) {
    viewer.open('x', file, disk.get(file));
    assert.equal(viewer.getContent(), text);
    assert.equal(notice(viewer), 'restored');
    assert.equal(viewer.isDirty(), true);
    await viewer._save();
    assert.equal(disk.get(file), text);
    viewer.open('x', file, disk.get(file));
    assert.equal(notice(viewer), null, 'once');
  }
});

test('a file that changed since is asked about, and text that was not looked at survives the next reload too', async () => {
  const drafts = windowsOf(['w1'])('w1');
  const disk = new Map([[A, 'a\n']]);
  const page = boot(drafts, disk);
  const panel = page.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  page.reload();
  boot(drafts, disk).reload();
  disk.set(A, 'theirs\n');
  const last = boot(drafts, disk);
  const viewer = last.panel();
  viewer.open('a.md', A, 'theirs\n');
  assert.equal(viewer.getContent(), 'a\nmine');
  assert.equal(notice(viewer), 'changed');
  await viewer._save();
  assert.equal(disk.get(A), 'theirs\n');
});

test('nothing unsaved leaves nothing, and a storage that is full does not hold up the reload', () => {
  const drafts = windowsOf(['w1'])('w1');
  const page = boot(drafts, new Map([[A, 'a\n']]));
  page.panel().open('a.md', A, 'a\n');
  page.reload();
  assert.deepEqual(drafts.adopt('file:'), []);
  const full = boot(windowsOf(['w1'], () => true)('w1'), new Map([[A, 'a\n']]));
  full.window.console = { warn() {} };
  const panel = full.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'x');
  full.reload();
});

// --- Over the end of the window and of the app ---

/** Windows of one computer: the drafts of each, and what main keeps for them. */
function windowsOf(open, isFull) {
  const [store, loose] = [pageStore({ isFull }), pageStore()];
  return (own) => createTypedDrafts({ disk: store, here: loose, windows: () => ({ own, open }), later: () => {} });
}

test('text typed a second ago is there after the app was killed; once it is saved, nothing is left', async () => {
  const open = ['w1'];
  const draftsOf = windowsOf(open);
  const disk = new Map([[A, 'a\n']]);
  const page = boot(draftsOf('w1'), disk);
  const panel = page.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  page.soon(); // and no pagehide

  open[0] = 'w2';
  const drafts = draftsOf('w2');
  const next = boot(drafts, disk);
  assert.match(next.notes[0], /Unsaved text in a\.md was kept/);
  const viewer = next.panel();
  viewer.open('a.md', A, 'a\n');
  assert.equal(viewer.getContent(), 'a\nmine');
  assert.equal(notice(viewer), 'restored');
  await viewer._save();
  next.soon();
  assert.deepEqual(drafts.places('file:'), []);
});

test('text of a window that was closed comes back in another one that opens the file, and not while the window is there', () => {
  const open = ['w1', 'w2'];
  const draftsOf = windowsOf(open);
  const disk = new Map([[A, 'a\n']]);
  const first = boot(draftsOf('w1'), disk);
  const second = boot(draftsOf('w2'), disk);
  const panel = first.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  first.reload(); // pagehide
  const viewer = second.panel();
  viewer.open('a.md', A, 'a\n');
  assert.equal(viewer.getContent(), 'a\n');
  open.shift();
  viewer.open('b.md', B, 'b\n');
  viewer.open('a.md', A, 'a\n');
  assert.equal(viewer.getContent(), 'a\nmine');
});

test('a file with keys, and one that is very long, stay in the window', () => {
  const drafts = windowsOf(['w1'])('w1');
  const env = 'C:\\w\\.env';
  const disk = new Map([[env, 'A=1\n'], [B, 'b\n']]);
  const page = boot(drafts, disk);
  const panel = page.panel();
  panel.open('.env', env, 'A=1\n');
  type(panel, 'B=2');
  panel.open('b.md', B, 'b\n');
  type(panel, 'x'.repeat(600000));
  page.soon();
  assert.deepEqual(drafts.adopt('file:'), [], 'not while the user types');
  page.reload();
  assert.deepEqual(drafts.places('file:'), [], 'never on the disk');
  assert.equal(page.window.isTextKept(env), false);
  assert.deepEqual(drafts.looseNames().sort(), ['.env', 'b.md'], 'the question before a quit has their names');
  const viewer = boot(drafts, disk).panel();
  assert.deepEqual(drafts.looseNames(), [], 'the page after it has them');
  viewer.open('.env', env, 'A=1\n');
  assert.equal(viewer.getContent(), 'A=1\nB=2');
});

// --- Of a file that was deleted meanwhile ---

test('typed text of a deleted file is there after a restart, and after its window was closed', () => {
  const open = ['w1', 'w2'];
  const draftsOf = windowsOf(open);
  const disk = new Map([[A, 'a\n'], [B, 'b\n']]);
  const second = boot(draftsOf('w2'), disk).panel();
  const other = second.holdsUnsaved.bind(second);
  const first = boot(draftsOf('w1'), disk);
  const panel = first.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  first.soon();
  assert.equal(first.panel().holdsUnsaved(A), false, 'it is in the other panel of this window, and this one would open empty');
  disk.delete(A);
  assert.equal(other(A), false, 'its window is still there');
  first.reload();
  open.shift(); // closed
  assert.equal(other(A), true);
  second.openKept('a.md', A);
  assert.deepEqual([second.getContent(), notice(second)], ['a\nmine', 'goneTyped']);
  second.destroy();
  assert.equal(other(A), true);
});

test('what a reload brought is held by whichever panel is asked', () => {
  const drafts = windowsOf(['w1'])('w1');
  const disk = new Map([[A, 'a\n']]);
  const page = boot(drafts, disk);
  const panel = page.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  page.reload();
  disk.delete(A);
  const next = boot(drafts, disk);
  const viewer = next.panel();
  assert.deepEqual([viewer.hasTyped(A), viewer.hasTyped(B)], [true, false]);
  viewer.openKept('a.md', A);
  assert.deepEqual([viewer.getContent(), notice(viewer)], ['a\nmine', 'goneTyped']);
  next.window.confirmDialog = async () => true;
  return viewer._throwAway().then(() => {
    next.soon();
    assert.deepEqual([viewer.holdsUnsaved(A), drafts.places('file:')], [false, []], 'nor on the disk');
  });
});

test('isTextLeft: also what another window had only in memory, which comes with the answer of main', () => {
  const { createTypedDrafts } = require('../public/typed-drafts');
  const store = () => { const map = new Map(); return { get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) }; };
  const disk = store();
  const [first, here] = [store(), store()];
  createTypedDrafts({ disk, here: first, windows: () => ({ own: 'w1', open: ['w1'] }) }).keepLoose('file:secret.md', 'mine');
  const drafts = createTypedDrafts({ disk, here, windows: () => { for (let i = 0; i < first.length; i++) here.setItem(first.key(i), first.getItem(first.key(i))); return { own: 'w2', open: ['w2'] }; } });
  assert.equal(drafts.isLeft('file:secret.md'), true);
});

test('isTextLeft: a window that is gone left text of this file; nothing is taken for the question', () => {
  const open = ['w1', 'w2'];
  const draftsOf = windowsOf(open);
  const disk = new Map([[A, 'a\n']]);
  const first = boot(draftsOf('w1'), disk);
  const second = boot(draftsOf('w2'), disk);
  const panel = first.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  first.soon();
  assert.equal(second.window.isTextLeft(A), false);
  open.shift();
  assert.deepEqual([second.window.isTextLeft(A), second.window.isTextLeft(B), second.window.isTextLeft(A)], [true, false, true]);
  assert.equal(second.panel().holdsUnsaved(A), true);
});
