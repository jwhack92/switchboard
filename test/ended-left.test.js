'use strict';
// public/ended-left.js: what Processes says of the sessions that have ended. How main finds it is
// in session-left.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { endedText } = require('../public/ended-left');

const say = (more) => endedText({ list: [], looked: 5, unknown: 0, more: 0, days: 7, ...more });
const one = { id: 'a', count: 1, names: ['a.js'] };

test('how many, of how many, and what is not known', () => {
  assert.equal(say({ list: [one, one] }), 'Of 5 sessions that ended in the last 7 days, 2 have files that are not committed.');
  assert.equal(say({ list: [one], looked: 1 }), 'Of 1 session that ended in the last 7 days, 1 has files that are not committed.');
  assert.equal(say(), 'Of 5 sessions that ended in the last 7 days, none have files that are not committed, as far as is known.');
  assert.equal(say({ looked: 0 }), 'No session has ended in the last 7 days.');
  assert.match(say({ unknown: 2, more: 1 }), / Of 2 it is not known: their folders are gone or do not answer, or could not be read\. 1 older one was left out\.$/);
  assert.match(endedText(null), /could not be read/);
});
