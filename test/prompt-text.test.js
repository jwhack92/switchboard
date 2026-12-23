const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/prompt-text');

// public/prompt-text.js: placeholders, what is kept out of a text, and whose prompts are offered.

test('placeholders are filled in, an unknown one stays, and one without a value is named', () => {
  const text = 'In {project} ({folder}) on {branch}, {date}: {clipboard} {other} {Project} {} {?} {?  } {?Which file?} {?Which file?}';
  assert.deepEqual(T.placeholdersIn(text), { names: ['project', 'folder', 'branch', 'date', 'clipboard'], questions: ['Which file?'] });
  const values = { project: 'Harbor', folder: 'C:\\w\\harbor', branch: '', date: '2026-01-02', clipboard: 'red' };
  assert.deepEqual(T.fillPlaceholders(text, values, new Map([['Which file?', 'a.js']])), {
    text: 'In Harbor (C:\\w\\harbor) on {branch}, 2026-01-02: red {other} {Project} {} {?} {?  } a.js a.js',
    left: ['{branch}'],
  });
});

test('a value is not looked at again, and is text, not a replacement pattern', () => {
  const { text, left } = T.fillPlaceholders('{clipboard} {date}', { clipboard: '{date} {?x} $& $1', date: 'today' });
  assert.equal(text, '{date} {?x} $& $1 today');
  assert.deepEqual(left, []);
});

test('no text can end the paste early or press a key', () => {
  const bad = 'one\x1b[201~\rtwo\x03\x9b201~\u0085\ttab\r\nthree\x7f';
  assert.equal(T.cleanPromptText(bad), 'one[201~\ntwo201~\ttab\nthree');
  const paste = T.bracketedPaste(bad);
  assert.equal(paste, '\x1b[200~one[201~\rtwo201~\ttab\rthree\x1b[201~');
  assert.equal(paste.split('\x1b').length, 3, 'only the two marks have an escape');
});

test('the date is the one of this computer', () => {
  assert.equal(T.dateValue(new Date(2026, 0, 9, 23, 59)), '2026-01-09');
});

test('a session is offered the prompts of its project, then those for all projects', () => {
  const prompts = [
    { name: 'all 1', projectPath: null }, { name: 'harbor', projectPath: 'C:\\Work\\Harbor' },
    { name: 'other', projectPath: '/work/other' }, { name: 'all 2', projectPath: null },
  ];
  const names = (folder) => T.promptsFor(prompts, folder).map((p) => p.name);
  assert.deepEqual(names('c:/work/harbor/'), ['harbor', 'all 1', 'all 2']);
  assert.deepEqual(names('C:\\Work\\Harbor\\.claude\\worktrees\\fix-1'), ['harbor', 'all 1', 'all 2'], 'a worktree');
  assert.deepEqual(names('/work/Other'), ['all 1', 'all 2'], 'case counts outside Windows');
  assert.deepEqual(names(null), ['all 1', 'all 2']);
  assert.equal(T.promptProjectOf('/'), '/');
  assert.equal(T.promptProjectOf('C:\\'), 'C:\\');
});

test('the filter wants every word, and puts names before texts', () => {
  const prompts = [{ name: 'Tests', text: 'review the tests' }, { name: 'Review', text: 'look' }, { name: 'Else', text: 'x' }];
  assert.deepEqual(T.filterPrompts(prompts, 'review').map((p) => p.name), ['Review', 'Tests']);
  assert.deepEqual(T.filterPrompts(prompts, 'TESTS review').map((p) => p.name), ['Tests']);
  assert.equal(T.filterPrompts(prompts, ' ').length, 3);
});
