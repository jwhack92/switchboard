const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { registerGitGraphIpc } = require('../git-graph-ipc');
const { cut } = require('../test-support/source-cut');

// git-graph-ipc.js: which folder a page may ask about, and that no answer is a
// rejection. The service is a fake; its own test runs git.

const here = path.resolve(__dirname);

function setup({ windows = true } = {}) {
  const handlers = new Map();
  const calls = [];
  const win = { id: 3 };
  const answer = (name) => async (...args) => { calls.push([name, ...args]); return { ok: true, name }; };
  registerGitGraphIpc({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    log: { warn() {} },
    registry: { windowOf: (event) => (windows && event.sender === 'page' ? win : null) },
    projectFolder: (id, folder) => {
      if (id !== 'p1' || folder !== here) throw new Error('This repository is not attached to the project any more.');
      return folder;
    },
    sessionFolders: (id) => ({ live: [here], moved: [path.join(here, 'gone'), here], lost: [path.join(here, 'gone')] })[id] || [],
    service: {
      log: answer('log'), commit: answer('commit'), compare: answer('compare'), fileDiff: answer('fileDiff'),
      repoDirs: async (folder) => ({ gitDir: folder, commonDir: folder }),
    },
    watches: {
      start: async (w, viewId, dirs) => {
        const found = await dirs.catch(() => null);
        if (!found) return null;
        calls.push(['watch', w.id, viewId, found]);
        return 'stamp';
      },
      stop: (...args) => { calls.push(['unwatch', ...args]); },
    },
  });
  return { handlers, calls, ask: (channel, ...args) => handlers.get(channel)({ sender: 'page' }, ...args) };
}

test('a session is asked about by its id; its folder comes from main', async () => {
  const { ask, calls } = setup();
  assert.deepEqual(await ask('git-graph-log', { sessionId: 'live', folderPath: 'C:/elsewhere' }, { limit: 5 }), { ok: true, name: 'log' });
  assert.deepEqual(calls, [['log', here, { limit: 5 }]]);
});

test('a session whose first folder is gone is read where the next one is', async () => {
  const { ask, calls } = setup();
  await ask('git-graph-log', { sessionId: 'moved' });
  assert.equal(calls[0][1], here);
  await ask('git-graph-log', { sessionId: 'lost' });
  assert.equal(calls[1][1], path.join(here, 'gone'), 'the service then says that it is gone');
});

test('a project is asked about by its id and one of its own folders', async () => {
  const { ask, calls } = setup();
  await ask('git-graph-commit', { projectId: 'p1', folderPath: here }, 'hash');
  assert.deepEqual(calls, [['commit', here, 'hash']]);
});

test('anything else is an answer with an error, and nothing runs', async () => {
  const { ask, calls, handlers } = setup();
  const sources = [undefined, null, 'C:/x', {}, { folderPath: here }, { sessionId: 'unknown' }, { sessionId: 5 }, { sessionId: { toString: () => 'live' } },
    { projectId: 'p1', folderPath: path.dirname(here) }, { projectId: 'p2', folderPath: here }];
  for (const channel of ['git-graph-log', 'git-graph-commit', 'git-graph-compare', 'git-graph-file-diff']) {
    assert.ok(handlers.has(channel));
    for (const source of sources) {
      const result = await ask(channel, source, 'x', 'y');
      assert.equal(result.ok, false, JSON.stringify(source));
      assert.equal(typeof result.error, 'string');
    }
  }
  assert.deepEqual(calls, []);
});

test('a watch belongs to the window that asked', async () => {
  const { ask, calls } = setup();
  assert.deepEqual(await ask('git-graph-watch', 4, { sessionId: 'live' }), { ok: true, stamp: 'stamp' });
  await ask('git-graph-unwatch', 4);
  assert.deepEqual(calls, [['watch', 3, 4, { gitDir: here, commonDir: here }], ['unwatch', 3, 4]]);
});

test('no watch without a window, a number for the view, or a known folder', async () => {
  const none = setup({ windows: false });
  assert.equal((await none.ask('git-graph-watch', 4, { sessionId: 'live' })).ok, false);
  await none.ask('git-graph-unwatch', 4);
  const { ask, calls } = setup();
  assert.equal((await ask('git-graph-watch', 'x', { sessionId: 'live' })).ok, false);
  assert.deepEqual([...none.calls, ...calls], []);
  const real = setup();
  assert.equal((await real.ask('git-graph-watch', 4, { sessionId: 'unknown' })).stamp, null);
  assert.equal(real.calls.length, 0);
});

// --- main.js and preload.js ---

test('main.js: a session\'s folder is its transcript\'s, then the running one\'s, also under an earlier id', () => {
  const block = cut('main.js', '// --- Git history (read only)', '// --- IPC: browse-folder ---');
  let given = null;
  const session = { projectPath: '/live' };
  const ctx = vm.createContext({
    require: (name) => {
      assert.equal(name, './git-graph-ipc');
      return { registerGitGraphIpc: (options) => { given = options; } };
    },
    ipcMain: 'ipc', log: 'log', registry: 'registry', gitHistory: 'service',
    gitWorktrees: { folderOf: (id, folder) => `${id}:${folder}` }, // git-worktrees.test.js
    getCachedSession: (id) => ({ worktree: { projectPath: '/worktree' }, old: { projectPath: '/old' } })[id] || null,
    resolveLiveSession: (id) => ({ id, session: id === 'worktree' || id === 'before' ? session : null }),
  });
  vm.runInContext(block, ctx);
  assert.deepEqual([given.ipcMain, given.log, given.registry], ['ipc', 'log', 'registry']);
  assert.deepEqual([...given.sessionFolders('worktree')], ['/worktree', '/live']);
  assert.deepEqual([...given.sessionFolders('before')], ['/live']);
  assert.deepEqual([...given.sessionFolders('old')], ['/old']);
  assert.deepEqual([...given.sessionFolders('nobody')], []);
  assert.equal(given.projectFolder('p', '/f'), 'p:/f');
});

test('preload.js offers each channel and the change event', () => {
  const block = cut('preload.js', '  // Git history (read only', "  // { ok, files, defaults }");
  const sent = [];
  const heard = [];
  const ipcRenderer = {
    invoke: (...args) => { sent.push(args); },
    on: (channel, fn) => heard.push([channel, fn]),
  };
  const api = vm.runInNewContext(`({${block}})`, { ipcRenderer });
  const source = { sessionId: 's' };
  api.gitGraphLog(source, { limit: 1 });
  api.gitGraphCommit(source, 'h', { parents: ['p'] });
  api.gitGraphCompare(source, 'a', null);
  api.gitGraphFileDiff(source, { path: 'x' });
  api.gitGraphWatch(1, source);
  api.gitGraphUnwatch(1);
  assert.deepEqual(sent, [
    ['git-graph-log', source, { limit: 1 }], ['git-graph-commit', source, 'h', { parents: ['p'] }], ['git-graph-compare', source, 'a', null],
    ['git-graph-file-diff', source, { path: 'x' }], ['git-graph-watch', 1, source], ['git-graph-unwatch', 1],
  ]);
  const told = [];
  api.onGitGraphChanged((...args) => told.push(args));
  heard[0][1]({}, 1, 'stamp');
  assert.deepEqual([heard[0][0], ...told], ['git-graph-changed', [1, 'stamp']]);
});

test('a folder on a share that does not answer is not looked at; the service says so', async (t) => {
  const { ask, calls } = setup();
  t.mock.method(require('../folder-access'), 'reachable', async () => []);
  const looks = t.mock.method(fs.promises, 'stat');
  await ask('git-graph-log', { sessionId: 'moved' });
  assert.equal(looks.mock.callCount(), 0);
  assert.equal(calls[0][1], path.join(here, 'gone'));
});
