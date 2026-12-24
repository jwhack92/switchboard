'use strict';
// The watch on a project's tasks.json (task-manager.js): folders come and go.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTaskManager } = require('../task-manager');
const { goneName } = require('../test-support/folder-gone');

const LOG = { info() {}, warn() {}, error() {}, debug() {} };

/** A project with a tasks.json, and fs.watch in the hands of the test. */
function boot(t) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-task-watch-'));
  const vscode = path.join(project, '.vscode');
  const write = () => { fs.mkdirSync(vscode); fs.writeFileSync(path.join(vscode, 'tasks.json'), '{"version":"2.0.0","tasks":[]}'); };
  write();
  const open = [];
  t.mock.method(fs, 'watch', (dir, listener) => {
    const watcher = Object.assign(new EventEmitter(), { dir, listener, close() { open.splice(open.indexOf(watcher), 1); } });
    open.push(watcher);
    return watcher;
  });
  const told = [];
  const manager = createTaskManager({ log: LOG, baseEnv: {}, send: (...args) => told.push(args) });
  t.after(() => { manager.shutdown(); fs.rmSync(project, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  manager.listTasks(project);
  return { project, vscode, write, open, manager, told, on: (dir) => open.filter(w => w.dir === dir) };
}

test('a watched folder that is deleted is no uncaught error, and is watched again when the list is read', (t) => {
  const h = boot(t);
  assert.equal(h.open.length, 2);
  // What Windows does when the folder goes.
  h.on(h.vscode)[0].emit('error', Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' }));
  assert.equal(h.open.length, 0);
  h.manager.listTasks(h.project);
  assert.equal(h.open.length, 2);
});

test('a .vscode folder that went and came back, as with a branch, is watched again', (t) => {
  const h = boot(t);
  const old = h.on(h.vscode)[0];
  fs.rmSync(h.vscode, { recursive: true, maxRetries: 10, retryDelay: 200 });
  h.on(h.project)[0].listener('rename', '.vscode');
  h.write();
  h.on(h.project)[0].listener('rename', '.vscode');
  assert.equal(h.on(h.vscode).length, 1);
  assert.notEqual(h.on(h.vscode)[0], old);
});

test('while a folder is renamed nothing in it is watched, and what is still there is watched again', async (t) => {
  const h = boot(t);
  await h.manager.without(path.dirname(h.project), () => assert.equal(h.open.length, 0));
  assert.equal(h.open.length, 2);
  await h.manager.without(h.vscode, () => assert.equal(h.open.length, 0));
  await h.manager.without(h.project + '-other', () => assert.equal(h.open.length, 2));
  await assert.rejects(h.manager.without(h.project, () => { throw new Error('refused'); }), /refused/);
  assert.equal(h.open.length, 2);
  await h.manager.without(h.project, () => fs.rmSync(h.project, { recursive: true, maxRetries: 10, retryDelay: 200 }));
  assert.equal(h.open.length, 0);
});

const later = () => new Promise(resolve => setTimeout(resolve, 200));

test('a deleted .vscode folder ends its own watch alone: the one on the project says when there is one again', async (t) => {
  const h = boot(t);
  const { listener } = h.on(h.vscode)[0];
  fs.rmSync(h.vscode, { recursive: true, maxRetries: 10, retryDelay: 200 });
  for (let i = 0; i < 100; i++) listener('rename', goneName(h.vscode));
  assert.deepEqual(h.open.map(w => w.dir), [h.project]);
  await later();
  assert.deepEqual(h.told, [['project-tasks-changed', h.project]]);
  h.manager.listTasks(h.project);
  assert.equal(h.open.length, 1);
  h.write();
  h.on(h.project)[0].listener('rename', '.vscode');
  assert.equal(h.on(h.vscode).length, 1);
});

test('a deleted project folder ends every watch in it, the list is asked for once, and watched when it is back', async (t) => {
  const h = boot(t);
  const { listener } = h.on(h.project)[0];
  fs.rmSync(h.project, { recursive: true, maxRetries: 10, retryDelay: 200 });
  for (let i = 0; i < 100; i++) listener('rename', goneName(h.project));
  assert.equal(h.open.length, 0);
  await later();
  assert.deepEqual(h.told, [['project-tasks-changed', h.project]]);
  h.manager.listTasks(h.project);
  assert.equal(h.open.length, 0, 'nothing to watch');
  fs.mkdirSync(h.project);
  h.write();
  h.manager.listTasks(h.project);
  assert.equal(h.open.length, 2);
});
