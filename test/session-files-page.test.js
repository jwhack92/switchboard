'use strict';
// The parts of public/session-files.js that need no page. The panel itself is
// looked at in the real app (scripts/smoke/more.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionFileDoings, sessionFilePlace, sessionFilesShown, sessionFilesNoteText } = require('../public/session-files');

test('what was done to a file is said in words', () => {
  assert.equal(sessionFileDoings({ read: 2, create: 1, edit: 3 }, false), 'Created, edited 3 times, read 2 times');
  assert.equal(sessionFileDoings({ read: 2, edit: 1 }, true), 'Edited');
});

test('a file inside the folder of the session is shown from there on', () => {
  assert.deepEqual(sessionFilePlace('/work/app/src/a.js', '/work/app'), { name: 'a.js', folder: 'src' });
  assert.deepEqual(sessionFilePlace('/work/app/a.js', '/work/app/'), { name: 'a.js', folder: '' });
  assert.deepEqual(sessionFilePlace('/work/app2/a.js', '/work/app'), { name: 'a.js', folder: '/work/app2' });
  assert.deepEqual(sessionFilePlace('c:\\Work\\app\\src\\a.js', 'C:/work/App'), { name: 'a.js', folder: 'src' });
  assert.deepEqual(sessionFilePlace('/a.js', '/work'), { name: 'a.js', folder: '/' });
});

test('changed only: by the time of the change, without the reads', () => {
  const read = { path: 'r', ms: 9, changed: false, events: [] };
  const old = { path: 'o', ms: 8, changedMs: 1, changed: true, agent: true, changedByAgent: false, events: [{ kind: 'read' }, { kind: 'edit' }] };
  const late = { path: 'l', ms: 5, changedMs: 5, changed: true, events: [] };
  assert.deepEqual(sessionFilesShown([read, old, late], true).map((f) => [f.path, f.ms, f.events.length]), [['l', 5, 0], ['o', 1, 1]]);
  assert.equal(sessionFilesShown([read, old, late], true)[1].agent, false);
  assert.equal(sessionFilesShown([read, old, late], false).length, 3);
});

test('the note in the header names the file and the session, or counts them', () => {
  const nameOf = (id) => ({ b: 'Blue', c: 'Red' })[id];
  const file = (path, ...ids) => ({ path, others: ids.map((sessionId) => ({ sessionId, ms: 1 })) });
  assert.equal(sessionFilesNoteText(undefined, nameOf), null);
  assert.equal(sessionFilesNoteText([file('C:\\w\\a.js', 'b')], nameOf).text, 'a.js also changed by \u201cBlue\u201d');
  const two = sessionFilesNoteText([file('/w/a.js', 'b'), file('/w/b.js', 'b', 'c')], nameOf);
  assert.equal(two.text, '2 files also changed by 2 other sessions');
  assert.match(two.title, /\/w\/a\.js\n\/w\/b\.js$/);
});
