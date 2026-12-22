'use strict';
// Where a refusal of the settings is seen (public/settings-say.js): how far the page is scrolled.
// That it stands above the row with Save in the real page is in scripts/smoke/settings.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const { scrollBy } = require('../public/settings-say');

const box = (top, bottom) => ({ top, bottom });
const VIEW = box(100, 500);

test('what is said comes into view with its row, and the page stays where it is when both are', () => {
  assert.equal(scrollBy(box(240, 260), box(200, 260), VIEW), 0);
  assert.equal(scrollBy(box(490, 520), box(450, 520), VIEW), 20, 'below the edge');
  assert.equal(scrollBy(box(110, 130), box(60, 130), VIEW), -40, 'the row begins above');
  assert.equal(scrollBy(box(900, 920), box(850, 920), VIEW), 420);
});

test('a row higher than the view: the words count, not the row', () => {
  assert.equal(scrollBy(box(700, 720), box(0, 1000), VIEW), 220);
  assert.equal(scrollBy(box(300, 320), box(0, 1000), VIEW), 0);
  assert.equal(scrollBy(box(600, 1200), box(600, 1200), VIEW), 500, 'more than fits: from its beginning');
});
