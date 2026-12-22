'use strict';
// public/file-actions.js: a click on a file the app cannot show.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const click = async (api, result) => {
  const said = [];
  const ctx = load(cut('public/file-actions.js', 'async function openUnsupportedFile', 'function fileEntryMenuItems'), {
    file: 'public/file-actions.js', globals: { window: { api }, alert: (text) => said.push(text) },
  });
  return { handled: await ctx.openUnsupportedFile(result, '/p/a.zip', '/p'), said };
};

test('a file that cannot be shown says why; no error of the page\'s own reaches the user', async () => {
  assert.deepEqual(await click({}, { ok: false, code: 'PREVIEW_UNAVAILABLE', error: 'File type cannot be previewed' }), { handled: true, said: ['File type cannot be previewed'] });
  assert.deepEqual(await click({}, { ok: false, error: 'gone' }), { handled: false, said: [] });
});
