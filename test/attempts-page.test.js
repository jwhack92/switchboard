'use strict';
// Several attempts at one task, the rules of the page: public/attempts.js,
// attempts-start.js and attempts-compare.js. How it looks and works: scripts/smoke/attempts.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const Attempts = require('../public/attempts');
const { cut, load } = require('../test-support/source-cut');
const { nameFrom } = require('../public/attempts-start');
const { workedText, changeOf, filesTogether } = require('../public/attempts-compare');

const task = { id: 't', name: 'Fix the login', attempts: [{ n: 1, folder: 'C:\\w\\fix-1', model: 'opus', effort: 'xhigh' }, { n: 2, folder: 'C:\\w\\fix-2', model: '', effort: '' }] };

test('a session belongs to an attempt by its folder, however that is written', () => {
  assert.equal(Attempts.take([task]), true);
  assert.equal(Attempts.take(structuredClone([task])), false, 'nothing new');
  assert.equal(Attempts.ofFolder('c:/W/fix-2/').attempt.n, 2);
  assert.equal(Attempts.ofFolder('C:\\w\\fix-1').task.id, 't');
  for (const other of ['C:\\w\\fix-10', 'C:\\w', '', null, undefined]) assert.equal(Attempts.ofFolder(other), null);
  assert.equal(Attempts.take([]), true);
  assert.equal(Attempts.ofFolder('C:\\w\\fix-1'), null);
});

test('an attempt says how it was started, and nothing when it is as the settings say', () => {
  assert.deepEqual(task.attempts.map(Attempts.labelOf), ['Attempt 1 · opus, extra high effort', 'Attempt 2']);
});

test('after a /clear or a handoff a session is still called an attempt; one the user named is not', () => {
  const { continuedName } = require('../public/continue-name');
  const long = 'Make the list of sessions draw only what can be seen';
  for (const name of ['Fix the login', long]) {
    const first = continuedName(Attempts.sessionName(name, 1));
    assert.ok(Attempts.hasOwnName(first, name, 1, () => true), first);
    assert.ok(Attempts.hasOwnName(continuedName(first, { ours: true }), name, 1, () => true));
    assert.equal(Attempts.hasOwnName(first, name, 1, () => false), false, 'typed by the user');
  }
  assert.ok(Attempts.hasOwnName('Fix the login (attempt 1)', 'Fix the login', 1));
  for (const name of ['My own 2', 'Fix the login (attempt 2) 2', 'Fix the login', '', null]) assert.equal(Attempts.hasOwnName(name, 'Fix the login', 1, () => true), false, String(name));
});

test('the session that stands for an attempt runs, or was used last; no terminal and none that is archived', () => {
  const session = (sessionId, day, more) => ({ sessionId, modified: `2026-12-0${day}T00:00:00Z`, ...more });
  const all = [session('a', 1), session('b', 3), session('t', 9, { type: 'terminal' }), session('x', 9, { archived: 1 })];
  assert.equal(Attempts.newestOf(all, () => false).sessionId, 'b');
  assert.equal(Attempts.newestOf(all, (id) => id === 'a').sessionId, 'a');
  assert.equal(Attempts.newestOf([all[2], all[3]], () => true), null);
});

test('the task is named after the first line that says something, cut at a word', () => {
  assert.equal(nameFrom('\n  ## Fix   the login\nIt is broken.'), 'Fix the login');
  assert.equal(nameFrom(' \n\t'), '');
  const long = nameFrom('Make the list of sessions draw only what can be seen of it, also in a narrow window');
  assert.equal(long, 'Make the list of sessions draw only what can be seen of…');
  assert.equal(Array.from(nameFrom('x'.repeat(200))).length, 60);
});

test('from the menu beside the + the folder of the session on screen comes first, and from a folder that one', () => {
  const folder = (name) => ({ name, target: { projectPath: `C:\\w\\${name}` } });
  const at = (active) => load(cut('public/attempts-start.js', '  function foldersFor(target) {', '  function open(target = null) {'), {
    file: 'public/attempts-start.js',
    globals: {
      switcherProjects: () => ['a', 'b', 'c'].map(folder), folderKey: (path) => path.toLowerCase(), shortProjectPath: (path) => path,
      activeSessionId: active, sessionMap: new Map([['in c', { projectPath: 'c:\\W\\c' }], ['in a', { projectPath: 'C:\\w\\a' }], ['elsewhere', { projectPath: 'C:\\w\\z' }]]),
    },
  }).foldersFor;
  const names = (list) => Array.from(list, (one) => one.name).join('');
  assert.deepEqual(['in c', 'in a', 'elsewhere', null].map((active) => names(at(active)(null))), ['cab', 'abc', 'abc', 'abc']);
  assert.equal(names(at('in c')(folder('b').target)), 'bac');
});

test('how long it worked', () => {
  assert.deepEqual([null, 0, 300, 4200, 60000, 3600000, 3900000].map(workedText), ['not known', 'none yet', 'less than 1 s', '4 s', '1 min', '1 h', '1 h 5 min']);
});

test('what became of a file, to see and to hear', () => {
  const file = (status, insertions = 0, deletions = 0, more) => ({ status, insertions, deletions, ...more });
  assert.deepEqual(changeOf(null), { text: '–', spoken: 'not changed' });
  assert.deepEqual(changeOf(file('modified', 3, 1)), { text: '', plus: '+3', minus: '−1', spoken: 'changed, 3 added, 1 removed' });
  assert.deepEqual(changeOf(file('untracked', 5)), { text: 'new', plus: '+5', minus: '', spoken: 'new, 5 added' });
  assert.equal(changeOf(file('modified')).text, 'changed');
  assert.equal(changeOf(file('added', 0, 0, { binary: true })).text, 'new, binary');
});

test('the files of all: those that more of them changed come first', () => {
  const f = (path) => ({ path });
  const rows = filesTogether([[f('b'), f('z')], undefined, [f('z'), f('a')]]);
  assert.deepEqual(rows.map((row) => [row.path, row.by.map(Boolean)]), [['z', [true, false, true]], ['a', [false, false, true]], ['b', [true, false, false]]]);
  assert.deepEqual(filesTogether([[], []]), []);
});
