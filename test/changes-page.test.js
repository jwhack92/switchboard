'use strict';
// The page Changes (public/changes-page.js): which folder the Changes view is shown for, and that a late answer or
// another folder never takes its place.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const ChangesPageModel = require('../public/changes-page-model');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
const file = (name, ms = 0) => ({ path: name, oldPath: null, status: 'modified', ms });
const row = (at, ms, names) => ({ id: `folder:${at}`, path: at, repo: at, branch: 'main', head: 'x', ms, count: names.length, files: names.map((name, i) => file(name, ms - i)) });

function boot() {
  const page = keyPage();
  const { document, window } = page;
  document.getElementById = (id) => document.querySelector(`#${id}`);
  const viewer = page.make('div', { id: 'changes-viewer' });
  const list = page.make('div', { id: 'changes-content' });
  viewer.style.display = 'none';
  const tab = page.make('button', { className: 'sidebar-tab' });
  tab.setAttribute('data-tab', 'changes');
  const h = { ...page, viewer, list, did: [], shown: [], answers: [], timers: [], late: [], states: {}, search: { value: '' }, git: null, isKept: false };
  Object.assign(window, {
    ChangesPageModel,
    api: {
      changedFolders: (options) => { h.did.push(['look', options?.only || 'all']); return new Promise((resolve) => h.answers.push(resolve)); },
      changedFoldersClose: async () => { h.did.push(['close']); },
      onChangedFolder: (fn) => { h.tell = fn; }, onChangedFoldersTouched: (fn) => { h.touch = fn; },
    },
  });
  const ctx = vm.createContext({
    ...page.globals, window, document, console, Date, activeTab: 'sessions', searchInput: h.search, placeholder: page.make('div'), terminalArea: page.make('div'),
    setTimeout: (fn, ms) => { (ms >= 30000 ? h.late : h.timers).push(fn); return fn; }, clearTimeout: (fn) => { h.late = h.late.filter((one) => one !== fn); }, requestAnimationFrame: (fn) => fn(), sessionFilesName: (id) => `Name ${id}`, gitChangeCode: () => 'M',
    hideAllViewers() { window.ChangesPage.hide(); }, hideProjectChrome() {}, closeNoteGraph() {}, closeCoveringViews() {}, showWindowTitle() {}, rememberFocus: () => null, viewHistory: { changed() {} },
    gitTabState: (id) => (h.states[id] ||= {}),
    /** As the real one: one view, made for one folder. */
    renderProjectGitTab: (project, host) => {
      h.shown.push(project.folders[0].path);
      ctx.gitChanges = { key: `${project.id}\n${project.folders[0].path}`, host, view: { show: (name) => { h.did.push(['show', project.id, name]); return true; } } };
    },
    readGitChangesAgain: (project) => h.did.push(['again', project.id]),
    gitChanges: null, gitFile: null, closeGitFile: async () => { h.did.push(['ask']); if (!h.isKept) ctx.gitFile = null; },
  });
  vm.runInContext(ELEMENTS + fs.readFileSync(path.join(__dirname, '../public/changes-page.js'), 'utf8'), ctx);
  tab.addEventListener('click', () => { ctx.activeTab = 'changes'; window.ChangesPage.showTab(); });
  const page_ = window.ChangesPage;
  return Object.assign(h, {
    ctx, page: page_, tab,
    names: () => list.querySelectorAll('.cp-folder-name').map((el) => el.textContent),
    files: () => list.querySelectorAll('.cp-file').map((el) => el.dataset.key.split('\n').join(' ')),
    click: async (selector, key) => { list.querySelectorAll(selector).find((el) => el.dataset.key === key).click(); await settle(); },
    answer: async (paths, unread = []) => { h.answers.pop()({ ok: true, paths, unread }); await settle(); },
    /** The page is open with two folders that have a file of the same name. */
    async two() {
      tab.click();
      h.tell({ row: row('/w/ropes', 5, ['a.txt', 'b.txt']) });
      h.tell({ row: row('/w/harbor', 9, ['a.txt']) });
      await h.answer(['/w/ropes', '/w/harbor']);
      return h;
    },
  });
}

test('the folder changed last is on top and opens by itself; one that answers later comes last and nothing changes its place', async () => {
  const h = await boot().two();
  assert.deepEqual([h.names(), h.page.folderNow(), h.shown.at(-1)], [['harbor', 'ropes'], '/w/harbor', '/w/harbor']);
  h.tell({ row: row('/w/pier', 99, ['c.txt']) });
  assert.deepEqual([h.names(), h.page.folderNow()], [['harbor', 'ropes', 'pier'], '/w/harbor']);
  assert.equal(h.page.project().id, 'folder:/w/harbor');
});

test('a file with the same name in another folder shows that folder first, and is asked of its view alone', async () => {
  const h = await boot().two();
  await h.click('.cp-file', '/w/ropes\na.txt');
  assert.deepEqual([h.page.folderNow(), h.page.project().id, h.shown.at(-1)], ['/w/ropes', 'folder:/w/ropes', '/w/ropes']);
  assert.equal(h.states['folder:/w/ropes'].pick, 'a.txt');
  assert.equal(h.states['folder:/w/harbor']?.pick, undefined);
  assert.deepEqual(h.did.filter(([what]) => what === 'show'), [], 'the view of the other folder was not asked for it');
  await h.click('.cp-file', '/w/ropes\nb.txt');
  assert.deepEqual(h.did.filter(([what]) => what === 'show'), [['show', 'folder:/w/ropes', 'b.txt']]);
});

test('what a view says of a folder that is not open any more changes nothing, but that folder is looked at again', async () => {
  const h = await boot().two();
  await h.click('.cp-folder', '/w/ropes');
  h.timers.length = 0;
  h.page.told('folder:/w/harbor', []); // a commit there that ended late
  h.page.selected('folder:/w/harbor', 'a.txt');
  assert.deepEqual(h.files(), ['/w/harbor a.txt', '/w/ropes a.txt', '/w/ropes b.txt']);
  assert.equal(h.list.querySelectorAll('.cp-file.is-open').length, 0);
  h.timers.pop()();
  assert.deepEqual(Array.from(h.did.filter(([what]) => what === 'look').at(-1)[1]), ['/w/harbor']);
  h.page.told('folder:/w/unknown', []);
  assert.equal(h.timers.length, 0);
  h.page.told('folder:/w/ropes', [{ path: 'b.txt', status: 'modified' }]);
  assert.deepEqual(h.files(), ['/w/harbor a.txt', '/w/ropes b.txt']);
  h.page.selected('folder:/w/ropes', 'b.txt');
  assert.deepEqual(h.list.querySelectorAll('.cp-file.is-open').map((el) => el.dataset.key), ['/w/ropes\nb.txt']);
});

test('a folder where all was committed stays while it is open, and goes with the next one', async () => {
  const h = await boot().two();
  h.page.told('folder:/w/harbor', []);
  assert.deepEqual([h.names(), h.page.folderNow(), h.list.querySelector('.cp-count').textContent], [['harbor', 'ropes'], '/w/harbor', 'all committed']);
  await h.click('.cp-folder', '/w/ropes');
  assert.deepEqual(h.names(), ['ropes']);
});

test('text that is not saved in an open file keeps its folder on screen', async () => {
  const h = await boot().two();
  h.ctx.gitFile = { open: true, projectId: 'folder:/w/harbor' };
  h.isKept = true;
  await h.click('.cp-folder', '/w/ropes');
  await h.click('.cp-file', '/w/ropes\na.txt');
  assert.equal(await h.page.open({ projectId: 'folder:/w/ropes', folderPath: '/w/ropes' }), false);
  assert.deepEqual([h.page.folderNow(), h.did.filter(([what]) => what === 'ask').length], ['/w/harbor', 3]);
  h.isKept = false;
  await h.click('.cp-folder', '/w/ropes');
  assert.equal(h.page.folderNow(), '/w/ropes');
});

test('"Review" opens a folder that is not in the list yet, and the look that follows leaves it open', async () => {
  const h = boot();
  assert.equal(await h.page.open({ projectId: 'folder:/w/loose', folderPath: '/w/loose' }), true);
  assert.deepEqual([h.ctx.activeTab, h.page.folderNow(), h.page.project().name], ['changes', '/w/loose', 'loose']);
  h.tell({ row: row('/w/harbor', 9, ['a.txt']) });
  h.tell({ row: row('/w/loose', 1, ['a.txt']) });
  await h.answer(['/w/harbor', '/w/loose']);
  assert.deepEqual([h.names(), h.page.folderNow()], [['harbor', 'loose'], '/w/loose']);
});

test('nothing is looked at while the page is closed; one look for many writes, and the open folder is read again with it', async () => {
  const h = await boot().two();
  const looks = () => h.did.filter(([what]) => what === 'look').map(([, which]) => which);
  assert.deepEqual(looks(), ['all']);
  h.timers.length = 0;
  h.touch({ paths: ['/w/harbor'], again: false });
  h.touch({ paths: ['/w/harbor', '/w/ropes'], again: false });
  assert.equal(h.timers.length, 1);
  h.timers.pop()();
  await settle();
  assert.deepEqual([Array.from(looks().at(-1)), h.did.filter(([what]) => what === 'again')], [['/w/harbor', '/w/ropes'], [['again', 'folder:/w/harbor']]]);
  h.ctx.activeTab = 'sessions';
  h.page.hide();
  h.page.hideTab();
  assert.ok(h.did.some(([what]) => what === 'close'), 'main is told that nobody looks');
  h.touch({ paths: ['/w/harbor'], again: true });
  h.tell({ row: row('/w/pier', 99, ['c.txt']) });
  assert.equal(looks().length, 2);
  assert.equal(h.timers.length, 0);
});

test('with nothing uncommitted there is one sentence, and what was not looked at is said below the list', async () => {
  const h = boot();
  h.tab.click();
  await h.answer([], [{ folder: 'N:/plans', why: 'Drive N: cannot be reached.\nmore' }]);
  assert.equal(h.viewer.querySelector('.cp-empty').textContent, 'Everything is committed in the folders of your sessions.');
  assert.equal(h.list.textContent, 'Not looked at: N:/plans. Drive N: cannot be reached.');
  assert.deepEqual([h.page.folderNow(), h.page.project()], [null, null]);
});

test('while the page opens the list waits a moment, and is then in order at once', async () => {
  const h = boot();
  h.tab.click();
  h.tell({ row: row('/w/ropes', 5, ['a.txt']) });
  assert.deepEqual([h.names(), h.list.textContent], [[], 'Looking at the folders of your sessions…']);
  h.tell({ row: row('/w/harbor', 9, ['a.txt']) });
  h.timers[1](); // two seconds
  assert.deepEqual(h.names(), ['harbor', 'ropes']);
  h.tell({ row: row('/w/pier', 99, ['a.txt']) });
  await h.answer(['/w/ropes', '/w/harbor', '/w/pier']);
  assert.deepEqual(h.names(), ['harbor', 'ropes', 'pier'], 'after that nothing moves');
  // Opened once more, the one changed last is on top again.
  h.tab.click();
  assert.deepEqual(h.names(), ['harbor', 'ropes', 'pier']);
  for (const [name, ms] of [['ropes', 100], ['harbor', 9], ['pier', 99]]) h.tell({ row: row(`/w/${name}`, ms, ['a.txt']) });
  await h.answer(['/w/ropes', '/w/harbor', '/w/pier']);
  assert.deepEqual(h.names(), ['ropes', 'pier', 'harbor']);
});

test('nothing goes or is pushed down under the pointer; it comes when the pointer has left', async () => {
  const h = await boot().two();
  let isOver = true;
  h.list.matches = (what) => what === ':hover' && isOver;
  const fire = (type) => h.dispatch(h.list, { type });
  fire('pointermove');
  h.tell({ row: row('/w/harbor', 20, ['new.txt', 'a.txt']) });
  h.tell({ row: row('/w/pier', 99, ['c.txt']) });
  h.page.told('folder:/w/harbor', []);
  const before = ['/w/harbor a.txt', '/w/ropes a.txt', '/w/ropes b.txt'];
  assert.deepEqual([h.names(), h.files()], [['harbor', 'ropes'], before]);
  await h.click('.cp-folder', '/w/ropes'); // harbor is all committed and goes with this, but not from above the pointer
  assert.deepEqual([h.names(), h.files(), h.page.folderNow()], [['harbor', 'ropes'], before, '/w/ropes']);
  assert.ok(h.list.querySelectorAll('.cp-folder')[1].classList.contains('is-open'));
  isOver = false;
  fire('pointerleave');
  assert.deepEqual([h.names(), h.files()], [['ropes', 'pier'], ['/w/ropes a.txt', '/w/ropes b.txt', '/w/pier c.txt']]);
});

test('a pointer that was left there does not hold the list for ever, and between press and release no row is made anew', async () => {
  const h = await boot().two();
  h.list.matches = (what) => what === ':hover';
  h.dispatch(h.list, { type: 'pointermove' });
  h.timers.length = 0;
  h.tell({ row: row('/w/pier', 99, ['c.txt']) });
  assert.deepEqual([h.names().length, h.timers.length], [2, 1]);
  const { now } = Date;
  Date.now = () => now() + 60000;
  try { h.timers.pop()(); } finally { Date.now = now; }
  assert.deepEqual(h.names(), ['harbor', 'ropes', 'pier']);

  h.list.matches = () => false;
  const [button] = h.list.querySelectorAll('.cp-file');
  h.dispatch(h.list, { type: 'pointerdown' });
  h.tell({ row: row('/w/harbor', 20, ['a.txt', 'new.txt']) });
  assert.equal(h.list.querySelectorAll('.cp-file')[0], button);
  h.dispatch(h.document.body, { type: 'pointerup' });
  h.timers.pop()();
  assert.deepEqual(h.files().slice(0, 2), ['/w/harbor a.txt', '/w/harbor new.txt']);
});

test('a look that read the files before a commit and answers after it does not put them back', async () => {
  const h = await boot().two();
  h.timers.length = 0;
  h.page.told('folder:/w/harbor', []);
  h.tell({ row: { ...row('/w/harbor', 9, ['a.txt']), readMs: Date.now() - 5000 } });
  assert.deepEqual(h.files(), ['/w/ropes a.txt', '/w/ropes b.txt']);
  assert.equal(h.timers.length, 1, 'it is looked at once more');
  h.tell({ row: { ...row('/w/harbor', 9, []), readMs: Date.now() - 5000 } });
  h.tell({ row: { ...row('/w/harbor', 9, ['c.txt']), readMs: Date.now() + 1 } });
  assert.deepEqual(h.files(), ['/w/harbor c.txt', '/w/ropes a.txt', '/w/ropes b.txt'], 'one that read after it counts');
});

test('a list that the view began to read before the folders were looked at does not take their place, and asks for nothing', async () => {
  const h = await boot().two();
  h.timers.length = 0;
  h.tell({ row: { ...row('/w/harbor', 9, ['a.txt', 'new.txt']), readMs: Date.now() } });
  h.page.told('folder:/w/harbor', [file('a.txt')], 'main', Date.now() - 5000);
  assert.deepEqual(h.files().slice(0, 2), ['/w/harbor a.txt', '/w/harbor new.txt']);
  // Read at one time, and told after the look had answered: no look follows from it, or it would never end.
  const began = Date.now();
  h.page.told('folder:/w/harbor', [file('a.txt')], 'main', began + 1);
  h.tell({ row: { ...row('/w/harbor', 9, ['b.txt']), readMs: began + 2 } });
  assert.deepEqual([h.files()[0], h.timers.length], ['/w/harbor b.txt', 0]);
});

test('another branch with the same files has its name in the list', async () => {
  const h = await boot().two();
  const branch = () => h.list.querySelector('.cp-part').querySelector('.cp-branch')?.textContent;
  assert.equal(branch(), 'main');
  h.page.told('folder:/w/harbor', [file('a.txt')], 'feat/tide');
  assert.equal(branch(), 'feat/tide');
  h.page.told('folder:/w/harbor', [file('a.txt')]);
  assert.equal(branch(), 'feat/tide', 'a view that does not say it changes nothing');
  h.page.told('folder:/w/harbor', [file('a.txt')], '');
  assert.equal(branch(), undefined, 'a commit without a branch');
});

test('with all committed, the first folder that changes opens by itself', async () => {
  const h = boot();
  h.tab.click();
  await h.answer([]);
  assert.match(h.viewer.textContent, /Everything is committed/);
  h.tell({ row: row('/w/harbor', 9, ['a.txt']) });
  assert.deepEqual([h.page.folderNow(), h.shown.at(-1), h.viewer.querySelector('.cp-empty')], ['/w/harbor', '/w/harbor', null]);
});

test('the keyboard stays at its row, and goes to the nearest one when that row goes', async () => {
  const h = await boot().two();
  const at = () => h.document.activeElement?.dataset?.key;
  h.list.querySelectorAll('.cp-file').find((el) => el.dataset.key === '/w/ropes\nb.txt').focus();
  h.tell({ row: row('/w/ropes', 6, ['b.txt']) });
  assert.equal(at(), '/w/ropes\nb.txt');
  h.tell({ row: row('/w/ropes', 6, []) });
  assert.equal(at(), '/w/harbor\na.txt');
});

test('a folder is looked at again when it has answered, and holds up no other one', async () => {
  const h = await boot().two();
  const looks = () => h.did.filter(([what]) => what === 'look').length;
  h.timers.length = 0;
  h.touch({ paths: ['/w/harbor'], again: false });
  h.timers.pop()();
  assert.equal(looks(), 2);
  const last = () => Array.from(h.did.filter(([what]) => what === 'look').at(-1)[1]);
  h.touch({ paths: ['/w/harbor'], again: false });
  assert.deepEqual([h.timers.length, looks()], [0, 2]);
  h.touch({ paths: ['/w/ropes'], again: false });
  h.timers.pop()();
  assert.deepEqual(last(), ['/w/ropes']);
  await h.answer(['/w/ropes']);
  assert.equal(h.timers.length, 0);
  await h.answer(['/w/harbor']);
  assert.equal(h.timers.length, 1);
  h.timers.pop()();
  assert.deepEqual(last(), ['/w/harbor']);
  // One that never answers: after a minute, or with "Refresh", it is asked again.
  h.touch({ paths: ['/w/harbor'], again: false });
  assert.deepEqual([h.timers.length, h.late.length], [0, 1]);
  h.late.pop()();
  h.timers.pop()();
  assert.deepEqual(last(), ['/w/harbor']);
  h.page.refresh();
  h.timers.length = 0;
  h.touch({ paths: ['/w/harbor'], again: false });
  assert.equal(h.timers.length, 1);
});

test('a folder that could not be read is named below the list, and looked at once more later', async () => {
  const h = await boot().two();
  const looks = () => h.did.filter(([what]) => what === 'look').length;
  const note = () => h.list.querySelectorAll('.cp-unread').map((el) => el.textContent);
  const ask = () => { h.timers.length = 0; h.touch({ paths: ['/w/ropes'], again: false }); h.timers.pop()(); };
  ask();
  await h.answer([], [{ folder: '/w/ropes', why: 'git status timed out\nmore' }]);
  assert.deepEqual([note(), h.names(), h.late.length], [['Not looked at: /w/ropes. git status timed out'], ['harbor', 'ropes'], 1]);
  h.late.pop()();
  h.timers.pop()();
  assert.equal(looks(), 3);
  await h.answer([], [{ folder: '/w/ropes', why: 'git status timed out' }]);
  assert.deepEqual([note().length, h.late.length], [1, 0], 'once: after that the next change asks, or "Refresh"');
  ask();
  h.tell({ row: row('/w/ropes', 5, ['a.txt']) });
  await h.answer(['/w/ropes']);
  assert.deepEqual(note(), []);
  ask();
  h.answers.pop()({ ok: false, error: 'This window is closed' });
  await settle();
  assert.deepEqual(note(), ['Not looked at: /w/ropes. This window is closed']);
});

test('the title above the changes is the name in the list, also when another folder of that name comes', async () => {
  const h = await boot().two();
  const title = () => h.viewer.querySelector('.cp-title').textContent;
  assert.equal(title(), 'harbor');
  h.tell({ row: row('/x/harbor', 99, ['c.txt']) });
  assert.deepEqual([title(), h.names()[0], h.page.project().name], ['w/harbor', 'w/harbor', 'w/harbor']);
});

test('a folder that is gone while it is open says so', async () => {
  const h = await boot().two();
  h.tell({ row: { ...row('/w/harbor', 0, []), gone: true } });
  assert.equal(h.list.querySelector('.cp-count').textContent, 'not there any more');
  h.tell({ row: { ...row('/w/ropes', 0, []), gone: true } });
  assert.deepEqual(h.names(), ['harbor']);
});
