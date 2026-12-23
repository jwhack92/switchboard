'use strict';
// Text that was typed and not saved when the page is loaded again
// (public/unsaved-reload.js): it comes back with its file. Two pages with one
// session storage, on the page of test-support/viewer-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { viewerPage, type, notice } = require('../test-support/viewer-page');

const { createTypedDrafts } = require('../public/typed-drafts');
const { pageStore } = require('../test-support/page-store');

const A = 'C:\\w\\a.md';
const B = 'C:\\w\\b.md';
const C = 'C:\\w\\c.md';

function storage(full = false) {
  const kept = new Map();
  return { kept, getItem: (k) => kept.get(k) ?? null, removeItem: (k) => kept.delete(k), setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); kept.set(k, v); } };
}

function boot(sessionStorage, disk, { tabs = [], drafts } = {}) {
  const heard = {};
  const notes = [];
  const page = viewerPage({ disk, globals: {
    sessionStorage, addEventListener: (event, fn) => { heard[event] = fn; }, showStatusNote: (note) => notes.push(note.text),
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
  const store = storage();
  const disk = new Map([[A, 'a\n'], [B, 'b\n'], [C, 'c\n']]);
  const tabs = [];
  const page = boot(store, disk, { tabs });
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

  const next = boot(store, disk);
  assert.equal(store.kept.size, 0);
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
  const store = storage();
  const disk = new Map([[A, 'a\n']]);
  const page = boot(store, disk);
  const panel = page.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  page.reload();
  boot(store, disk).reload();
  disk.set(A, 'theirs\n');
  const last = boot(store, disk);
  const viewer = last.panel();
  viewer.open('a.md', A, 'theirs\n');
  assert.equal(viewer.getContent(), 'a\nmine');
  assert.equal(notice(viewer), 'changed');
  await viewer._save();
  assert.equal(disk.get(A), 'theirs\n');
});

test('nothing unsaved leaves nothing, and a storage that is full does not hold up the reload', () => {
  const store = storage();
  const page = boot(store, new Map([[A, 'a\n']]));
  page.panel().open('a.md', A, 'a\n');
  page.reload();
  assert.equal(store.kept.size, 0);
  const full = boot(storage(true), new Map([[A, 'a\n']]));
  full.window.console = { warn() {} };
  const panel = full.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'x');
  full.reload();
});

// --- Over the end of the window and of the app ---

/** Windows of one computer: the drafts of each, with its own session storage. */
function windowsOf(open) {
  const store = pageStore();
  return (own) => createTypedDrafts({ disk: store, here: pageStore(), windows: () => ({ own, open }), later: () => {} });
}

test('text typed a second ago is there after the app was killed; once it is saved, nothing is left', async () => {
  const open = ['w1'];
  const draftsOf = windowsOf(open);
  const disk = new Map([[A, 'a\n']]);
  const page = boot(storage(), disk, { drafts: draftsOf('w1') });
  const panel = page.panel();
  panel.open('a.md', A, 'a\n');
  type(panel, 'mine');
  page.soon(); // and no pagehide

  open[0] = 'w2';
  const drafts = draftsOf('w2');
  const next = boot(storage(), disk, { drafts });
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
  const first = boot(storage(), disk, { drafts: draftsOf('w1') });
  const second = boot(storage(), disk, { drafts: draftsOf('w2') });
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
  const store = storage();
  const env = 'C:\\w\\.env';
  const disk = new Map([[env, 'A=1\n'], [B, 'b\n']]);
  const page = boot(store, disk, { drafts });
  const panel = page.panel();
  panel.open('.env', env, 'A=1\n');
  type(panel, 'B=2');
  panel.open('b.md', B, 'b\n');
  type(panel, 'x'.repeat(600000));
  page.soon();
  assert.equal(store.kept.size, 0, 'not while the user types');
  page.reload();
  assert.deepEqual(drafts.places('file:'), []);
  assert.equal(page.window.isTextKept(env), false);
  assert.deepEqual(JSON.parse(store.kept.get('unsavedText')).map((one) => one.filePath).sort(), [env, B]);
});
