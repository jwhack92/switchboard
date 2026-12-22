'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { idQuery, pullRequestQuery } = require('../public/session-lookup');
const { numberedAt } = require('../search-text');

test('what is the beginning of a session id', () => {
  const id = 'a1b2c3d4-0000-4000-8000-000000000001';
  assert.equal(idQuery(`  ${id.toUpperCase()}\n`), id);
  for (const yes of ['a1b2c3', 'a1b2c3d4-', 'a1b2c3d4-00', '123456']) assert.equal(idQuery(yes), yes);
  for (const no of ['', null, 'a1b2c', 'a1b2c3 x', 'harbor', 'a1b2c3d40', 'a1b2-c3', id + '0']) assert.equal(idQuery(no), null, String(no));
});

test('what names a pull request', () => {
  assert.deepEqual(pullRequestQuery(' #123 '), { any: ['#123', '/pull/123'], orElse: null });
  const address = { any: ['/o/r.js/pull/7', 'o/r.js#7'], orElse: ['#7'] };
  for (const yes of ['https://github.com/O/r.js/pull/7', 'github.com/o/r.js/pull/7/files?w=1', 'https://git.example/o/r.js/pull/7#issuecomment-1']) {
    assert.deepEqual(pullRequestQuery(yes), address, yes);
  }
  for (const no of ['123', '#', '#12a', 'see #123', 'https://github.com/o/r/issues/7', '', null]) assert.equal(pullRequestQuery(no), null, String(no));
});

test('only the whole number counts', () => {
  assert.equal(numberedAt('#1234 and #123.', '#123'), 10);
  assert.equal(numberedAt('#1234 &#123;', '#123'), -1);
  assert.equal(numberedAt('at /pull/123', '/pull/123'), 3);
});
