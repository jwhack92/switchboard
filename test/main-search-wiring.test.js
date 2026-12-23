'use strict';
// main.js: what the search handlers and the search worker are given.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const { ROOT, cut, load } = require('../test-support/source-cut');

function boot({ env = {}, global = {} } = {}) {
  const handlers = {}, sent = [], asked = [], signals = [];
  const writes = { count: 1, reads: 0 };
  let made = null;
  load(cut('main.js', '// --- IPC: search ---', '// --- IPC: settings ---'), {
    file: 'main.js',
    globals: {
      require: (name) => (name === './search-store'
        ? { createSearchStore: (options) => { made = options; return { query: (request, signal) => { asked.push(request); signals.push(signal); return new Promise((resolve) => { setImmediate(resolve, null); }); }, state: () => ({ ready: false }) }; } }
        : require(path.join(ROOT, name))),
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; }, on: (name, fn) => { handlers[name] = fn; } },
      path, os: { homedir: () => path.join(path.sep, 'home', 'x') }, process: { env }, __dirname: path.join(path.sep, 'app'),
      PROJECTS_DIR: '/projects', log: {}, registry: { broadcast: (...args) => sent.push(args) },
      getSetting: () => global,
      visibleHiddenSet: require('../scratch-folder').visibleHiddenSet,
      sessionKeep: { goneRows: () => [] },
      getWriteCount: () => writes.count,
      getAllCached: () => (writes.reads++, [
        { sessionId: 'a', folder: 'F', modified: '2026-01-01', projectPath: '/work/a' },
        { sessionId: 'b', folder: 'G', modified: '2026-01-02', projectPath: '/work/hidden' },
        { sessionId: 'c', folder: 'H', modified: '2026-01-03', projectPath: null },
      ]),
      searchByType: (type) => (type === 'session' ? ['a', 'b', 'c'] : ['p']),
      dbModule: { getSearchTitles: () => [], getTextsAfter: (after) => (after ? [] : ['a', 'b', 'c'].map((sessionId) => ({ rowid: 1, sessionId, textContent: 'xyz' }))), getSearchTexts: () => [{ id: 'p', title: 'a plan', body: 'x marks it' }] },
    },
  });
  return { made, writes, sent, asked, signals, from: (id, name, ...args) => handlers[name]({ sender: { id } }, ...args), call: (name, ...args) => handlers[name]({ sender: { id: 1 } }, ...args) };
}

test('the search file follows the data folder', () => {
  const own = path.join(path.sep, 'tmp', 'data');
  assert.equal(boot({ env: { SWITCHBOARD_DATA_DIR: own } }).made.workerData.dbPath, path.join(path.resolve(own), 'search.db'));
  const { made, sent } = boot();
  assert.equal(made.workerData.dbPath, path.join(path.sep, 'home', 'x', '.switchboard', 'search.db'));
  assert.equal(made.workerData.projectsDir, '/projects');
  assert.equal(made.workerPath, path.join(path.sep, 'app', 'workers', 'search.js'));
  made.onState({ ready: true });
  assert.deepEqual(sent, [['search-state', { ready: true }]], 'every window is told');
});

test('a bad request answers empty, and hidden folders are not searched', async () => {
  const { call, asked } = boot({ global: { hiddenProjects: ['/work/hidden'] } });
  assert.deepEqual([...(await call('search', 'session', null)).ids], []);
  for (const args of [[null, ['a']], ['x', 'a'], ['x', [1]]]) assert.deepEqual([...await call('search-session-ids', ...args)], []);
  assert.equal(asked.length, 0);
  assert.deepEqual([...(await call('search', 'session', 'x')).ids], ['a']);
  assert.deepEqual([...asked[0].paths], ['F/a']);
  assert.deepEqual([...await call('search-session-ids', 'x', ['a', 'b'])].sort(), ['a', 'b'], 'the page of a project names its own');
  assert.deepEqual([...(await call('search', 'plan', 'x')).ids], ['p']);
});

test('the sessions are read again only when something was written', async () => {
  const { call, writes } = boot();
  assert.deepEqual([...(await call('search', 'session', 'x')).ids], ['b', 'a']);
  assert.deepEqual([...(await call('search', 'session', 'xy')).ids], ['b', 'a']);
  assert.equal(writes.reads, 1);
  writes.count++;
  await call('search', 'session', 'xyz');
  assert.equal(writes.reads, 2);
});

test('who asks: the box of a window, or the page of a project in it', async () => {
  const { from, signals } = boot();
  const all = [from(1, 'search', 'session', 'x'), from(2, 'search', 'session', 'x'), from(1, 'search-session-ids', 'x', ['a'], 'p1'), from(1, 'search-session-ids', 'x', ['a'], 'p2')];
  const cancelled = () => signals.map((s) => (s.aborted ? 1 : 0)).join('');
  assert.equal(cancelled(), '0000');
  from(1, 'search-leave');
  assert.equal(cancelled(), '1000');
  from(1, 'search-leave', 'p2');
  assert.equal(cancelled(), '1001');
  all.push(from(1, 'search-session-ids', 'xy', ['a'], 'p1'));
  assert.equal(cancelled(), '10110');
  await Promise.all(all);
});

test('the searches of a window end when it is closed, reloaded or crashed', () => {
  const windowOf = (id) => Object.assign(new EventEmitter(), { id: id * 10, webContents: Object.assign(new EventEmitter(), { id }) });
  const left = [];
  const open = (win) => load(cut('main.js', "const pageId = win.webContents.id;", '// Override window.open so xterm'), {
    file: 'main.js',
    globals: {
      win, conversationSearch: { leave: (...args) => left.push(args) }, activeSessions: new Map(), releaseFileWatchers() {},
      sessionMove: { cancelFrom() {} }, sessionHandover: { pageGone() {} }, messageAll: { pageGone() {} }, pageTurns: { pageGone() {} }, registry: { sessionsOwnedBy: () => [] },
    },
  });
  const [closed, reloaded, crashed] = [1, 2, 3].map(windowOf);
  [closed, reloaded, crashed].forEach(open);
  assert.deepEqual(left, []);
  reloaded.webContents.emit('did-navigate');
  assert.deepEqual(left.splice(0), [[2]]);
  crashed.webContents.emit('render-process-gone');
  assert.deepEqual(left.splice(0), [[3]]);
  delete closed.webContents;   // Electron has none for a closed window
  closed.emit('closed');
  assert.deepEqual(left, [[1]]);
});

test('the lines in main that nothing runs in a test', () => {
  const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(cut('main.js', "firstWindow.webContents.once('did-finish-load', () => sessionCache.whenListed()", 'scheduleIpc.ensureScheduleCreatorCommand();'), /\n\s+setTimeout\(searchStore\.start, 15000\);/);
  assert.equal(src.split("require('./search-store')").length, 2);
  assert.ok(src.indexOf("require('./search-store')") > src.indexOf("require('electron-reloader')"));
});

test('of a long text that was pasted into the box only the beginning is looked for', async () => {
  const { call } = boot();
  const { words } = await call('search', 'plan', 'harbor ' + 'x'.repeat(3000000));
  assert.equal(words[0], 'harbor');
  assert.ok(words[1].length <= 10000, `${words[1].length} letters`);
});
