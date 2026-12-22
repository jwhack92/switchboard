'use strict';
// The search finds what one means: 60 questions about a made-up year of work (test-support/search-year.js),
// asked in every way there is to search. How long it takes: scripts/bench/search-questions.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { askYear } = require('../test-support/ask-year');
const { makeYear, QUESTIONS } = require('../test-support/search-year');

// Some sessions have the three words in their text, and the one that is meant has two in its title: all words come before some.
// One letter is not looked for in conversations by the quick switcher.
const MISSED = { everything: ['docker image size'], titles: ['docker image size'], switcher: ['docker image size', 'x'], memory: [], files: [] };

test('60 questions somebody would type: what is meant comes first', async () => {
  assert.deepEqual([makeYear().length, QUESTIONS.length], [400, 60]);
  const { ways } = await askYear();
  const missed = Object.fromEntries(Object.entries(ways).map(([way, asked]) => [way, asked.filter((one) => one.place !== 0).map((one) => one.q)]));
  assert.deepEqual(missed, MISSED);
});
