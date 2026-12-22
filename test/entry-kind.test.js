'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { kindOf } = require('../entry-kind');

const is = (kind) => ({ isSymbolicLink: () => kind === 'link', isDirectory: () => kind === 'folder', isFile: () => kind === 'file' });

test('what Windows lists as a link is asked for by its name: OneDrive marks files and folders like one', () => {
  const fs = { lstatSync: (full) => { if (full === 'gone') throw new Error('ENOENT'); return is(full); } };
  for (const kind of ['folder', 'file', 'link']) assert.equal(kindOf(is('link'), kind, fs), kind);
  assert.equal(kindOf(is('link'), 'gone', fs), 'link');
  const unasked = { lstatSync() { throw new Error('not asked'); } };
  for (const kind of ['folder', 'file', 'other']) assert.equal(kindOf(is(kind), 'x', unasked), kind);
});
