'use strict';
// A rename in a project's file list, on main's side: the handler of
// file-by-hand.js as main.js registers it, with the real file-watch.js and
// save-containment.js, on real files. The page's side is in the tests of its
// editors: project-files-editor, file-panel-unsaved and viewer-unsaved.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { registerFilesByHand } = require('../file-by-hand');
const { createFileWatchers } = require('../file-watch');
const { createPanelPathGuard } = require('../save-containment');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-file-rename-')));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const REGISTER = cut('main.js', "require('./file-by-hand').registerFilesByHand({", '// A file of the viewer in its default program');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(condition, what) {
  for (const end = Date.now() + 10_000; Date.now() < end;) { if (condition()) return; await wait(25); }
  assert.fail(`never happened: ${what}`);
}

/** Windows 1 and 2, a project with one/two/a.md, watched by both and shown by main. */
function boot(t) {
  const root = fs.mkdtempSync(path.join(dir, 'proj-'));
  const at = (...rel) => path.join(root, ...rel);
  fs.mkdirSync(at('one', 'two'), { recursive: true });
  for (const name of ['a.md', 'never-shown.md']) fs.writeFileSync(at('one', 'two', name), 'text\n');
  const changed = [];
  const sent = [];
  const diffs = [];
  const windows = [{ id: 1 }, { id: 2 }];
  const fileWatchers = createFileWatchers({ send: (...args) => changed.push(args), settleMs: 30, retryMs: 20, retries: 3 });
  t.after(() => windows.forEach((w) => fileWatchers.release(w.id)));
  const panelPaths = createPanelPathGuard();
  const memoryPaths = createPanelPathGuard();
  let handler;
  load(REGISTER, {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (_name, fn) => { handler = fn; } },
      folderAccess: { mustAnswer: async () => {} },
      require: (name) => { assert.equal(name, './file-by-hand'); return { registerFilesByHand }; },
      withoutWatches: fileWatchers.without, panelPaths, memoryPaths, folderTold: { tell() {} },
      moveDiffFiles: (...args) => diffs.push(args),
      log: { error() {}, info() {} },
      shell: { trashItem: async (p) => fs.renameSync(p, path.join(dir, `trash-${path.basename(root)}`)) },
      registry: {
        allWindows: () => windows,
        windowOf: (event) => windows.find((w) => w.id === event.sender),
        sendTo: (...args) => sent.push(args),
      },
    },
  });
  const file = at('one', 'two', 'a.md');
  panelPaths.surface(file);
  memoryPaths.surface(file);
  for (const w of windows) assert.deepEqual(fileWatchers.watch(file, w.id), { ok: true });
  return { root, at, file, changed, sent, diffs, fileWatchers, panelPaths, memoryPaths, act: (rel, action, name) => handler({ sender: 1 }, root, rel, action, name) };
}

test('a folder two levels above a file that is open can be renamed', async (t) => {
  const p = boot(t);
  const answer = await p.act('one', 'rename', 'uno');
  assert.equal(answer.ok, true, answer.error);
  const now = p.at('uno', 'two', 'a.md');
  assert.equal(fs.readFileSync(now, 'utf8'), 'text\n');

  for (const guard of [p.panelPaths, p.memoryPaths]) {
    assert.equal(guard.allows(now), true, 'it may be saved where it is now');
    assert.equal(guard.allows(p.file), false, 'and not where it was');
    assert.equal(guard.allows(p.at('uno', 'two', 'never-shown.md')), false);
  }
  assert.deepEqual(p.sent.map(([id, channel, change]) => [id, channel, change.newFilePath]), [[2, 'project-entry-renamed', p.at('uno')]],
    'the other window is told, the asking one has the answer');

  p.fileWatchers.unwatch(p.file, 1);
  p.fileWatchers.watch(now, 1);
  await wait(150);
  p.changed.length = 0;
  fs.writeFileSync(now, 'new\n');
  // Windows can tell the other window late that the old path is gone.
  const mine = () => p.changed.filter(([id]) => id === 1);
  await until(() => mine().length, 'the change of the renamed file');
  assert.deepEqual(mine()[0], [1, now]);
});

test('the same for moving it to the trash', async (t) => {
  const p = boot(t);
  const { id } = await p.act('one', 'look');
  const answer = await p.act('one', 'trash', id);
  assert.equal(answer.ok, true, answer.error);
  assert.equal(fs.existsSync(p.at('one')), false);
  assert.deepEqual(p.sent, []);
});

test('a rename that is refused changes nothing, and the file is still watched', async (t) => {
  const p = boot(t);
  fs.mkdirSync(p.at('taken'));
  assert.match((await p.act('one', 'rename', 'taken')).error, /already there/);
  assert.equal(p.panelPaths.allows(p.file), true);
  assert.deepEqual(p.sent, []);
  await wait(150);
  p.changed.length = 0;
  fs.writeFileSync(p.file, 'new\n');
  await until(() => p.changed.length === 2, 'the change in both windows');
});

test('a watch that was let go tells what changed meanwhile', async (t) => {
  const p = boot(t);
  await assert.rejects(p.fileWatchers.without(p.at('one'), async () => {
    fs.writeFileSync(p.file, 'meanwhile\n');
    await wait(60);
    throw new Error('EPERM');
  }), /EPERM/);
  await until(() => p.changed.length === 2, 'the change in both windows');
});

test('only what is below the folder moves, not a name that starts the same', () => {
  for (const platform of ['win32', 'linux']) {
    const guard = createPanelPathGuard({ platform, realpath: (p) => p });
    const [from, to] = platform === 'win32' ? ['C:\\P\\Doc', 'C:\\P\\Text'] : ['/p/doc', '/p/text'];
    const sep = platform === 'win32' ? '\\' : '/';
    for (const file of [`${from}${sep}a.md`, `${from}s${sep}a.md`]) guard.surface(file);
    guard.moved(from, to);
    assert.equal(guard.allows(`${to}${sep}a.md`), true);
    assert.equal(guard.allows(`${from}${sep}a.md`), false);
    assert.equal(guard.allows(`${from}s${sep}a.md`), true);
  }
});

test('the open diffs are told where a renamed file is now, and nothing of a rename that is refused', async (t) => {
  const p = boot(t);
  fs.mkdirSync(p.at('taken'));
  await p.act('one', 'rename', 'taken');
  assert.deepEqual(p.diffs, []);
  await p.act('one', 'rename', 'uno');
  assert.deepEqual(p.diffs, [[p.at('one'), p.at('uno')]]);
});
