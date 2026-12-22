'use strict';

// Every folder of a tree at once (public/fold-all.js). The groups of the Sessions
// list are looked at in the real app (scripts/smoke/small-gets.js).

const test = require('node:test');
const assert = require('node:assert/strict');
global.FileBrowser = require('../public/file-browser.js');
const { foldersOf } = require('../public/fold-all.js');

const TREE = { '': ['a', 'node_modules', '.git'], a: ['a/b'], 'a/b': ['a/b/c'], node_modules: ['node_modules/x'] };
const list = async (path) => [{ name: 'file', relativePath: `${path}/file`, type: 'file' },
  ...(TREE[path] || []).map((relativePath) => ({ name: relativePath.split('/').pop(), relativePath, type: 'directory' }))];

test('all folders are found, but not those of git and of npm', async () => {
  const { folders, whole } = await foldersOf(list);
  assert.deepEqual([[...folders], whole], [['a', 'a/b', 'a/b/c'], true]);
});

test('a folder without end stops at the limit, the upper ones first', async () => {
  const endless = async (path) => ['x', 'y'].map((name) => ({ name, relativePath: `${path}/${name}`, type: 'directory' }));
  const { folders, whole } = await foldersOf(endless, 5);
  assert.deepEqual([[...folders], whole], [['/x', '/y', '/x/x', '/x/y', '/y/x'], false]);
});
