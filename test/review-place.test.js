'use strict';
// public/review-place.js: "Review changes" goes to the changes of any repository, and asks nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');

const FILE = path.join(__dirname, '..', 'public', 'review-place.js');

function boot({ place = null, repo = null } = {}) {
  const calls = [];
  const answer = (value) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value));
  const { placeToReview, reviewPlaceOf } = load(fs.readFileSync(FILE, 'utf8'), { file: 'public/review-place.js', globals: {
    window: { api: {
      sessionReviewPlace: () => answer(place),
      sessionReviewRepo: (...args) => { calls.push(['repo', ...args]); return answer(repo); },
    } },
    alertDialog: async (text, { title }) => { calls.push(['say', text, title]); },
  } });
  return { calls, ask: async () => { const found = await placeToReview('s', ['a']); return found && { ...found }; }, quiet: async () => ({ ...await reviewPlaceOf('s', ['a']) }) };
}

test('a folder of a project is there without a word', async () => {
  const place = { projectId: 'p', folderPath: '/x', inside: ['/x/a'] };
  const page = boot({ place });
  assert.deepEqual(await page.ask(), place);
  assert.deepEqual(page.calls, []);
});

test('a folder of no project is too, and main is told which session it is about', async () => {
  const repo = { projectId: 'folder:/code/web-shop', folderPath: '/code/web-shop', inside: ['/code/web-shop/a.js'] };
  const page = boot({ repo });
  assert.deepEqual(await page.ask(), repo);
  assert.deepEqual(page.calls, [['repo', ['a'], 's']]);
});

test('what does not work is said once, and only by the one that is to say it', async () => {
  for (const [options, words] of [
    [{}, /None of these files is in a Git repository/], [{ place: { error: 'no thread' } }, /no thread/], [{ place: new Error('gone') }, /gone/], [{ repo: new Error('slow') }, /slow/],
    [{ repo: { error: 'no git' } }, /no git/], [{ repo: { unknown: true } }, /No session known here/],
  ]) {
    const page = boot(options);
    assert.equal(await page.ask(), null);
    const said = page.calls.filter(([what]) => what === 'say');
    assert.equal(said.length, 1);
    assert.match(said[0][1], words);
    assert.equal(said[0][2], 'Review changes');
    const quiet = boot(options);
    assert.match((await quiet.quiet()).error, words);
    assert.equal(quiet.calls.filter(([what]) => what === 'say').length, 0);
  }
});
