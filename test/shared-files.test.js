const test = require('node:test');
const assert = require('node:assert/strict');
const { sharedWords, countWords } = require('../public/shared-files');

// What the Sessions list says of files that two running sessions changed (public/shared-files.js).

const names = { a: 'Fix login', b: 'Redirect' };
const shared = (path, ...ids) => ({ path, others: ids.map((sessionId) => ({ sessionId, ms: 1 })) });

test('a row names the file, and the tooltip and the card say with whom', () => {
  const words = sharedWords([shared('C:\\work\\shop\\login.js', 'a', 'b')], (id) => names[id]);
  assert.equal(words.text, 'login.js');
  assert.equal(words.card, 'login.js: also \u201cFix login\u201d, \u201cRedirect\u201d');
  assert.ok(words.title.endsWith(words.card));
});

test('of several files the row has the first and a number, the card three', () => {
  const words = sharedWords(['a', 'b', 'c', 'd', 'e'].map((name) => shared(`/w/${name}.js`, 'a')), (id) => names[id]);
  assert.equal(words.text, 'a.js +4');
  assert.deepEqual(words.card.split('\n').slice(2), ['c.js: also \u201cFix login\u201d', 'and 2 more']);
});

test('nothing shared, nothing said', () => {
  assert.equal(sharedWords(undefined), null);
  assert.equal(sharedWords([]), null);
  assert.equal(countWords({}), '');
  assert.equal(countWords({ a: [] }), '1 shares a file');
  assert.equal(countWords({ a: [], b: [] }), '2 share files');
});
