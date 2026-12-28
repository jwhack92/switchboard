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
  const h = { ...page, viewer, list, did: [], shown: [], answers: [], timers: [], states: {}, search: { value: '' }, git: null, isKept: false };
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
    setTimeout: (fn) => h.timers.push(fn), clearTimeout() {}, requestAnimationFrame: (fn) => fn(), sessionFilesName: (id) => `Name ${id}`, gitChangeCode: () => 'M',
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

test('the folder changed last is on top and opens by itself; one that answers later comes on top and does not take its place', async () => {
  const h = await boot().two();
  assert.deepEqual([h.names(), h.page.folderNow(), h.shown.at(-1)], [['harbor', 'ropes'], '/w/harbor', '/w/harbor']);
  h.tell({ row: row('/w/pier', 99, ['c.txt']) });
  assert.deepEqual([h.names(), h.page.folderNow()], [['pier', 'harbor', 'ropes'], '/w/harbor']);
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

test('what a view says of a folder that is not open any more changes nothing', async () => {
  const h = await boot().two();
  await h.click('.cp-folder', '/w/ropes');
  h.page.told('folder:/w/harbor', []);
  h.page.selected('folder:/w/harbor', 'a.txt');
  assert.deepEqual(h.files(), ['/w/harbor a.txt', '/w/ropes a.txt', '/w/ropes b.txt']);
  assert.equal(h.list.querySelectorAll('.cp-file.is-open').length, 0);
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
