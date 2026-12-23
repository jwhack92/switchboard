const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { sharedWords, countWords } = require('../public/shared-files');

// What the Sessions list says of files that two running sessions changed (public/shared-files.js).

const names = { a: 'Fix login', b: 'Redirect' };
const shared = (path, ...ids) => ({ path, others: ids.map((sessionId) => ({ sessionId, ms: 1 })) });
const textOf = ({ card }) => card.map(({ text }) => text).join('');

test('a row names the file, and the tooltip and the card say with whom', () => {
  const words = sharedWords([shared('C:\\work\\shop\\login.js', 'a', 'b')], (id) => names[id]);
  assert.equal(words.text, 'login.js');
  assert.equal(textOf(words), 'login.js: also \u201cFix login\u201d, \u201cRedirect\u201d');
  assert.deepEqual(words.card.filter(({ id }) => id).map(({ id, text }) => [id, text]), [['a', '\u201cFix login\u201d'], ['b', '\u201cRedirect\u201d']], 'the names lead there');
  assert.ok(words.title.endsWith(textOf(words)));
});

test('of several files the row has the first and a number, the card three', () => {
  const words = sharedWords(['a', 'b', 'c', 'd', 'e'].map((name) => shared(`/w/${name}.js`, 'a')), (id) => names[id]);
  assert.equal(words.text, 'a.js +4');
  assert.deepEqual(textOf(words).split('\n').slice(2), ['c.js: also \u201cFix login\u201d', 'and 2 more']);
});

test('nothing shared, nothing said', () => {
  assert.equal(sharedWords(undefined), null);
  assert.equal(sharedWords([]), null);
  assert.equal(countWords({}), '');
  assert.equal(countWords({ a: [] }), '1 shares a file');
  assert.equal(countWords({ a: [], b: [] }), '2 share files');
});

test('a name leads to the session as one that ran: ended meanwhile it is not started again, deleted it is said', () => {
  const window = {}, went = [], notes = [];
  const other = { sessionId: 'a' }, long = `<b>"${'x'.repeat(200)}`;
  const sessionMap = new Map([['a', other]]);
  load(fs.readFileSync(path.join(__dirname, '../public/shared-files.js'), 'utf8'), { file: 'public/shared-files.js', globals: {
    window, document: {}, sessionMap, sessionFilesOverlaps: { me: [shared('/w/a.js', 'a', 'gone')] }, sessionFilesName: () => long,
    openSessionHere: () => assert.fail('that starts one that has ended'), goToSession: (item) => went.push(item), showQuickSwitchNote: (text) => notes.push(text),
  } });
  const [, link, , gone] = window.SharedFiles.cardLinks('me');
  assert.equal(link.text, `\u201c${long}\u201d`);
  assert.equal(gone.run, undefined, 'not in the list: only its name');
  link.run();
  assert.deepEqual(went.map((item) => [item.session === other, item.running]), [[true, true]]);
  sessionMap.delete('a');
  link.run();
  assert.equal(went.length, 1);
  assert.match(notes[0], /not in the list any more/);
});
