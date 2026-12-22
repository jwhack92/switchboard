'use strict';
// The labels of a session: what one is, "label:x" in a search (public/session-labels.js,
// conversation-search.js), and how they are kept (session-labels-ipc.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/session-labels');
const { registerSessionLabels } = require('../session-labels-ipc');
const { createConversationSearch } = require('../conversation-search');

test('a label is one short line, none is there twice, and there are not too many', () => {
  assert.deepEqual(L.cleanLabels(' review ,Review, needs\n  work,,"quoted",  '), ['review', 'needs work', 'quoted']);
  assert.deepEqual(L.cleanLabels(['a'.repeat(40)]), ['a'.repeat(24)]);
  assert.equal(L.cleanLabels('1,2,3,4,5,6,7').length, 5);
  assert.deepEqual(L.cleanLabels(null), []);
  assert.deepEqual(L.cleanLabels([{}, 7]), ['[object Object]', '7']);
});

test('what is stored and damaged is no label', () => {
  assert.deepEqual(L.readLabels('["a","b"]'), ['a', 'b']);
  for (const stored of [null, '', '{', '{"a":1}', '7']) assert.deepEqual(L.readLabels(stored), []);
});

test('a search in its labels and its words', () => {
  assert.deepEqual(L.labelQuery('label:a red Label:"needs work" boats'), { labels: ['a', 'needs work'], rest: 'red boats' });
  assert.deepEqual(L.labelQuery('label:"needs w'), { labels: ['needs w'], rest: '' });
  assert.deepEqual(L.labelQuery('mylabel:a'), { labels: [], rest: 'mylabel:a' });
  assert.deepEqual(L.labelQuery('label:'), { labels: [''], rest: '' });
});

test('the beginning of a label is enough, unless one is called just that', () => {
  const of = new Map([['s1', ['review']], ['s2', ['Rev', 'later']], ['s3', ['later']]]);
  const ids = (...wanted) => [...L.sessionsWithLabels(wanted, of)];
  assert.deepEqual(ids('re'), ['s1', 's2']);
  assert.deepEqual(ids('rev'), ['s2']);
  assert.deepEqual(ids('later', 'r'), ['s2']);
  assert.deepEqual(ids(''), ['s1', 's2', 's3']);
  assert.deepEqual(ids('nothing'), []);
});

test('the filter menu puts a label into the search and takes it out again', () => {
  const both = L.toggleInQuery(L.toggleInQuery('red boats', 'later'), 'needs work');
  assert.equal(both, 'red boats label:later label:"needs work"');
  assert.equal(L.toggleInQuery(both, 'Later'), 'red boats label:"needs work"');
  assert.equal(L.toggleInQuery('label:later', 'later'), '');
});

test('the labels in use, the most used one first, in the spelling that came first', () => {
  assert.deepEqual(L.labelsInUse([{ labels: ['b', 'a'] }, {}, { labels: ['A'] }, { labels: ['c'] }]), ['a', 'b', 'c']);
});

const session = (sessionId, day) => ({ sessionId, folder: 'F', modified: new Date(Date.UTC(2026, 0, day)).toISOString(), listed: true });
function searchOver(titleHits) {
  const asked = [];
  const search = createConversationSearch({
    index: { query: async (request) => { asked.push(request.paths); return null; }, state: () => ({ ready: false, behind: true, failed: false, done: 0, files: 0 }) },
    sessions: () => [session('a', 1), session('b', 2), session('c', 3)], titles: () => titleHits.map((id) => ({ id, title: 'boats' })), searchStart: () => titleHits,
    labels: () => new Map([['a', ['later']], ['b', ['later']], ['gone', ['later']]]),
  });
  return { search, asked };
}

test('label: alone lists its sessions, newest first, and reads no conversation', async () => {
  const { search, asked } = searchOver([]);
  const answer = await search.search('label:later');
  assert.deepEqual([answer.ids, answer.words, answer.coverage], [['b', 'a'], [], 'whole']);
  assert.deepEqual((await search.search('label:later', true)).ids, ['b', 'a']);
  assert.deepEqual(await search.within('label:later', ['a', 'c']), ['a']);
  assert.deepEqual(asked, []);
});

test('label: with words looks for them in those sessions only', async () => {
  const { search, asked } = searchOver(['b', 'c']);
  assert.deepEqual((await search.search('label:later boats')).ids, ['b']);
  assert.deepEqual((await search.search('label:later boats', true)).ids, ['b']);
  assert.deepEqual(asked[0], ['F/b', 'F/a']);
});

test('labels that another window has changed since the box was opened are kept as they are there', () => {
  assert.deepEqual(L.mergeLabels(['old'], ['old'], ['old', 'mine']), ['old', 'mine']);
  assert.deepEqual(L.mergeLabels(['old'], ['theirs'], ['old', 'mine']), ['mine', 'theirs']);
  assert.deepEqual(L.mergeLabels(['old', 'b'], ['old', 'b', 'Theirs'], ['b', 'theirs']), ['b', 'theirs']);
  const handlers = {}, kept = [];
  registerSessionLabels({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} }, changed() {},
    db: { getMeta: () => ({ labels: '["theirs"]' }), setLabels: (_id, labels) => kept.push(labels) },
  });
  handlers['set-session-labels']({}, 's1', ['old', 'mine'], ['old']);
  assert.deepEqual(kept, [['mine', 'theirs']]);
});

test('main keeps clean labels, tells the windows, and says when it could not', async () => {
  const handlers = {}, kept = [];
  let told = 0, broken = false;
  registerSessionLabels({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} }, changed: () => { told++; },
    db: { setLabels: (id, labels) => { if (broken) throw new Error('disk full'); kept.push([id, labels]); } },
  });
  const set = handlers['set-session-labels'];
  assert.deepEqual(set({}, 's1', [' a ', 'A', 'b,c']), { ok: true });
  assert.deepEqual(kept, [['s1', ['a', 'b c']]]);
  assert.equal(set({}, null, ['a']).ok, false);
  broken = true;
  assert.deepEqual(set({}, 's1', ['a']), { ok: false, error: 'disk full' });
  assert.equal(told, 1);
});

test('a label that is taken off a row leaves the earlier parts it stands for too, or a search would still find it', () => {
  const handlers = {}, kept = { c: ['urgent', 'web'], b: ['Urgent', 'own'], a: ['own'] };
  registerSessionLabels({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} }, changed() {}, partsBehind: (id) => (id === 'c' ? ['a', 'b'] : []),
    db: { getMeta: (id) => ({ labels: JSON.stringify(kept[id]) }), setLabels: (id, labels) => { kept[id] = labels; } },
  });
  const set = handlers['set-session-labels'];
  set({}, 'c', ['web', 'new'], ['urgent', 'web']);
  assert.deepEqual(kept, { c: ['web', 'new'], b: ['own'], a: ['own'] }, 'nothing else of a part changes, and a new label is for the row');
  set({}, 'b', []);
  assert.deepEqual(kept, { c: ['web', 'new'], b: [], a: ['own'] });
});
