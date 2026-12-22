'use strict';

// A page and the main process meet only in the names of channels, as text. After a merge a
// call can lead to a handler that is gone, bring one thing less than the handler takes, or
// wait for a message nobody sends: nothing says so before a user clicks there. Read from
// the text of preload.js and of the main process; nothing runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const { visit, isFunction, line, readShapes, readScripts } = require('../test-support/module-shapes');

const textOf = (node) => (node?.type === 'Literal' && typeof node.value === 'string' ? node.value : null);
const isRest = (node) => node.type === 'RestElement' || node.type === 'SpreadElement';
const isCallOf = (node, object, method) => node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && node.callee.object.name === object && method.test(node.callee.property.name);

/** What is wrong, as lines; and how many channels were looked at. */
function checkChannels(files) {
  const { trees } = readShapes(files);
  const calls = new Map(), posts = new Map(), waits = new Map(); // of preload.js: channel -> the call
  visit(trees.get('preload.js'), (node) => {
    if (isCallOf(node, 'ipcRenderer', /^invoke$/)) calls.set(textOf(node.arguments[0]), node);
    if (isCallOf(node, 'ipcRenderer', /^send$/)) posts.set(textOf(node.arguments[0]), node);
    if (isCallOf(node, 'ipcRenderer', /^on$/)) waits.set(textOf(node.arguments[0]), node);
  });
  const handlers = new Map(), sent = new Map(), wrong = [];
  for (const [file, tree] of trees) {
    if (file === 'preload.js') continue;
    visit(tree, (node) => {
      if (node.type !== 'CallExpression') return;
      const method = node.callee.property?.name || node.callee.name || '';
      node.arguments.forEach((given, i) => {
        const channel = textOf(given);
        if (channel === null) return;
        // ipcMain.handle, webContents.ipc.on, or a module's own handle(channel, fn).
        if (i === 0 && (calls.has(channel) || posts.has(channel)) && /^(?:handle|on|once)$/.test(method)) {
          if (!handlers.has(channel)) handlers.set(channel, []);
          handlers.get(channel).push({ at: `${file}:${line(node)}`, fn: node.arguments.at(-1), own: node.callee.type === 'Identifier' });
        } else if (waits.has(channel)) {
          if (!sent.has(channel)) sent.set(channel, []);
          sent.get(channel).push({ at: `${file}:${line(node)}`, count: node.arguments.slice(i + 1).some(isRest) ? null : node.arguments.length - i - 1 });
        }
      });
    });
  }
  for (const [channel, call] of [...calls, ...posts]) {
    const found = handlers.get(channel) || [];
    if (!found.length) wrong.push(`preload.js:${line(call)} ${channel}: nobody handles it`);
    if (calls.has(channel) && found.length > 1) wrong.push(`${channel}: handled twice, ${found.map(({ at }) => at).join(' and ')}`);
    const given = call.arguments.slice(1);
    for (const { at, fn, own } of found) {
      if (own || !isFunction(fn) || given.some(isRest) || fn.params.some(isRest)) continue; // a wrapper may take the event off
      const takes = Math.max(0, fn.params.length - 1);
      if (given.length !== takes) wrong.push(`${at} ${channel}: takes ${takes}, and preload.js:${line(call)} brings ${given.length}`);
    }
  }
  for (const [channel, call] of waits) {
    const found = sent.get(channel);
    if (!found) { wrong.push(`preload.js:${line(call)} ${channel}: nobody sends it`); continue; }
    const listener = call.arguments[1];
    if (!isFunction(listener) || listener.params.some(isRest)) continue;
    const takes = Math.max(0, listener.params.length - 1);
    const most = Math.max(...found.map(({ count }) => count ?? Infinity));
    if (most < takes) wrong.push(`preload.js:${line(call)} ${channel}: hands on ${takes}, and at most ${most} are sent`);
    for (const { at, count } of found) if (count > takes) wrong.push(`${at} ${channel}: sends ${count}, and preload.js:${line(call)} hands on ${takes}`);
  }
  return { wrong, looked: calls.size + posts.size + waits.size };
}

test('a channel without the other end, handled twice, or with one thing too few is found', () => {
  const preload = `contextBridge.exposeInMainWorld('api', {
    good: (id) => ipcRenderer.invoke('good', id), gone: () => ipcRenderer.invoke('gone'), twice: () => ipcRenderer.invoke('twice'),
    short: (id) => ipcRenderer.invoke('short', id), post: (id) => ipcRenderer.send('post', id), all: (...args) => ipcRenderer.invoke('all', ...args),
    onNews: (cb) => ipcRenderer.on('news', (_e, id, what) => cb(id, what)), onNever: (cb) => ipcRenderer.on('never', () => cb()),
    onMore: (cb) => ipcRenderer.on('more', (_e, id) => cb(id)), onRest: (cb) => ipcRenderer.on('rest', (_e, id) => cb(id)),
  });`;
  const main = `ipcMain.handle('good', (_event, id) => id); ipcMain.handle('twice', () => 1); ipcMain.handle('twice', () => 2);
    ipcMain.handle('short', (_event, id, base) => base); ipcMain.on('post', (_event) => {}); ipcMain.handle('all', (_event, a, b) => a + b);
    registry.broadcast('news', 1); registry.sendTo(7, 'more', 1, 2); send('rest', ...list);`;
  assert.deepEqual(checkChannels({ 'preload.js': preload, 'main.js': main }).wrong, [
    'preload.js:2 gone: nobody handles it',
    'twice: handled twice, main.js:1 and main.js:1',
    'main.js:2 short: takes 2, and preload.js:3 brings 1',
    'main.js:2 post: takes 0, and preload.js:3 brings 1',
    'preload.js:4 news: hands on 2, and at most 1 are sent',
    'preload.js:4 never: nobody sends it',
    'main.js:3 more: sends 2, and preload.js:5 hands on 1',
  ]);
});

test('each channel of preload.js has its other end in the main process, with as many things', () => {
  const { wrong, looked } = checkChannels(readScripts(['.', 'workers', 'harnesses']));
  assert.deepEqual(wrong, []);
  assert.ok(looked > 300, `only ${looked} channels were looked at`);
});
