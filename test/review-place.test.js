'use strict';
// public/review-place.js: "Review changes" for a folder that is in no project is one
// question, and then the changes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');

const FILE = path.join(__dirname, '..', 'public', 'review-place.js');

function boot({ place = null, repo = null, yes = true, made = { ok: true, project: { id: 'p1' } } } = {}) {
  const calls = [];
  const answer = (value) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value));
  const { placeToReview } = load(fs.readFileSync(FILE, 'utf8'), { file: 'public/review-place.js', globals: {
    window: { api: {
      sessionReviewPlace: () => answer(place),
      sessionReviewRepo: () => answer(repo),
      createProject: (spec) => { calls.push(['create', JSON.parse(JSON.stringify(spec))]); return answer(made); },
    } },
    confirmDialog: async (text, { title }) => { calls.push(['ask', title]); return yes; },
    alertDialog: async (text) => { calls.push(['say', text]); },
    loadProjects: async () => { calls.push(['reload']); },
  } });
  return { calls, ask: async () => { const found = await placeToReview('s', ['a']); return found && { ...found }; } };
}
const REPO = { folderPath: '/code/web-shop', inside: ['/code/web-shop/a.js'] };

test('a folder of a project is there without a word', async () => {
  const place = { projectId: 'p', folderPath: '/x', inside: ['/x/a'] };
  const page = boot({ place });
  assert.deepEqual(await page.ask(), place);
  assert.deepEqual(page.calls, []);
});

test('one question makes the project, with the name of the folder', async () => {
  const page = boot({ repo: REPO });
  assert.deepEqual(await page.ask(), { projectId: 'p1', ...REPO });
  assert.match(page.calls[0][1], /^Make a project of “web-shop”\?$/);
  assert.deepEqual(page.calls.slice(1), [['create', { name: 'web-shop', folders: [{ path: '/code/web-shop', mode: 'in-place' }] }], ['reload']]);
  const windows = boot({ repo: { folderPath: 'C:\\code\\web-shop', inside: [] } });
  await windows.ask();
  assert.equal(windows.calls[1][1].name, 'web-shop');
});

test('Cancel makes nothing', async () => {
  const page = boot({ repo: REPO, yes: false });
  assert.equal(await page.ask(), null);
  assert.deepEqual(page.calls.map(([what]) => what), ['ask']);
});

test('what does not work is said, and nothing is asked before it', async () => {
  for (const [options, words] of [
    [{}, /None of these files is in a Git repository/], [{ place: { error: 'no thread' } }, /no thread/], [{ place: new Error('gone') }, /gone/], [{ repo: new Error('slow') }, /slow/],
  ]) {
    const page = boot(options);
    assert.equal(await page.ask(), null);
    assert.deepEqual(page.calls.map(([what]) => what), ['say']);
    assert.match(page.calls[0][1], words);
  }
  const page = boot({ repo: REPO, made: { error: 'There is already a folder' } });
  assert.equal(await page.ask(), null);
  assert.deepEqual(page.calls.map(([what]) => what), ['ask', 'create', 'say']);
});
