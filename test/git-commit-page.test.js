'use strict';
// The page's side of "Commit" and "Discard changes…" (public/git-commit.js, git-discard.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { gitLeftText } = require('../public/git-stage');

global.addEventListener ||= () => {};
const { gitSubjectText, gitCommitBlocked, gitWorksIn, gitSessionsText } = require('../public/git-commit');
const { gitDiscardKind, gitCanDiscard, gitDiscardText, createGitDiscard } = require('../public/git-discard');
const { parsePorcelain } = require('../git');
const { asOlder } = require('../git-status');

const change = (code, path = 'a', oldPath) => parsePorcelain(`${code} ${path}\0${oldPath ? `${oldPath}\0` : ''}`)[0];

test('the first line is counted from 72 characters on, in letters and not in units', () => {
  assert.equal(gitSubjectText('x'.repeat(71)), '');
  assert.match(gitSubjectText(`${'x'.repeat(72)}\nmore`), /72 characters/);
  assert.equal(gitSubjectText('😀'.repeat(40)), '');
  assert.equal(gitSubjectText(`short\n${'x'.repeat(200)}`), '');
});

test('why there is nothing to commit', () => {
  const why = (codes, more, operation) => gitCommitBlocked({ changes: codes.map((code) => change(code)), operation }, { busy: false, amend: null, message: 'm', ...more });
  assert.equal(why(['M ']), '');
  assert.equal(why([' M', '??']), 'Nothing is staged');
  assert.equal(why([], { amend: {} }), '');
  assert.equal(why(['M '], { message: ' ' }), 'Write a message first');
  assert.match(why(['M ', 'UU']), /conflict/);
  assert.match(why(['M '], {}, 'rebase'), /A rebase is in progress/);
  assert.equal(why(['M '], {}, 'bisect'), '');
  assert.match(why(['M '], { busy: true }), /being made/);
});

test('which sessions work in the folder: Windows paths too, not one in a worktree or beside it', () => {
  for (const [root, folder, yes] of [
    ['/w/app', '/w/app', true], ['/w/app', '/w/app/sub', true], ['/w/app', '/w/app-2', false], ['/w/app', '/w/App', false],
    ['/w/app', '/w/app/.claude/worktrees/x', false], ['C:/Work/App', 'c:\\work\\app\\sub', true], ['C:/Work/App', 'C:\\Work\\App', true],
    ['//nas/share/app', '\\\\nas\\share\\app\\x', true], ['/w/app', '', false], [undefined, '/w', false],
  ]) assert.equal(gitWorksIn(root, folder), yes, `${root} ${folder}`);
  assert.equal(gitSessionsText([]), '');
  assert.match(gitSessionsText(['Lamp']), /^A session is working .*: “Lamp”$/);
  assert.match(gitSessionsText(['a', 'b']), /^2 sessions/);
});

test('the question says what becomes of each file', () => {
  const kinds = Object.fromEntries([' M', 'M ', 'MM', 'AM', ' D', 'D ', 'A ', '??', 'UU', ' A', ' T'].map((code) => [code, gitDiscardKind(change(code))]));
  assert.deepEqual(kinds, { ' M': 'staged', 'M ': 'committed', MM: 'staged', AM: 'staged', ' D': 'staged', 'D ': 'committed', 'A ': 'added', '??': 'new', UU: 'conflict', ' A': 'announced', ' T': 'staged' });
  assert.equal(gitDiscardKind(change('R ', 'n', 'o')), 'renamed');
  assert.equal(gitCanDiscard(change('??', 'inner/')), false);
  const text = gitDiscardText([change(' M', 'plain'), change('MM', 'half'), change('M ', 'all'), change('R ', 'new', 'old'), change('??', 'fresh')], 'Recycle Bin');
  assert.equal(text, ['Back to the last commit:\nplain', 'Back to what is staged:\nhalf', 'Back to the last commit, also what is staged:\nall',
    'Back to the old name, as in the last commit:\nnew → old', 'New, to the Recycle Bin:\nfresh', 'What the files hold now goes to the Recycle Bin first.'].join('\n\n'));
  assert.doesNotMatch(gitDiscardText([change(' D')], 'Trash'), /holds/, 'it holds nothing');
  assert.equal(gitDiscardText([change(' M', 'plain')], 'Trash'), 'Back to the last commit. What the file holds now goes to the Trash first.', 'the title has its name');
  assert.match(gitDiscardText(Array.from({ length: 12 }, (_, i) => change(' M', `f${i}`)), 'Trash'), /f5\nand 6 more/);
});

test('nothing is asked of main before a yes, and what was on screen is what it is told', async (t) => {
  const said = { asked: [], done: [], alerts: [] };
  Object.assign(global, { window: { api: { platform: 'win32' } }, gitLeftText, confirmDialog: async () => said.yes, alertDialog: async (text) => { said.alerts.push(text); } });
  t.after(() => { for (const name of ['window', 'gitLeftText', 'confirmDialog', 'alertDialog']) delete global[name]; });
  let answer = { changes: [], left: [], bin: 'a (discarded)' };
  const { discard } = createGitDiscard({ ask: async (files) => { said.asked.push(files); return answer; }, seen: () => 'seen', done: (now, text) => said.done.push(text) });
  const one = { ...change(' M'), inIndex: 'ids', stamp: 'newer' };
  await discard([one]);
  assert.equal(said.asked.length, 0);
  said.yes = true;
  await discard([one, change('UU', 'c')]);
  assert.deepEqual(said.asked, [[{ path: 'a', code: ' M', oldPath: null, inIndex: 'ids', stamp: 'seen', listedAt: undefined }]]);
  assert.deepEqual(said.done, ['Discarded: a. In the Recycle Bin: “a (discarded)”.']);
  answer = { changes: [], left: [{ path: 'a', why: 'was changed' }], bin: '' };
  await discard([one]);
  assert.deepEqual([said.done.at(-1), said.alerts], ['', ['a\nWas changed.']]);
  answer = { error: 'no bin' };
  await discard([one]);
  assert.equal(said.alerts.at(-1), 'no bin');
});

test('the newer form of the list becomes the older one, with names of any kind', () => {
  const ids = `${'a'.repeat(40)} ${'b'.repeat(40)}`;
  const { text, inIndex } = asOlder([`1 .M N... 100644 100644 100644 ${ids} with  two blanks`, `2 R. N... 100644 100755 100644 ${ids} R100 new name`, 'old name',
    `u UU N... 100644 100644 100644 100644 ${ids} ${'c'.repeat(40)} both`, '? new\nline', `1 M. N... 1006`].join('\0'));
  assert.equal(text, ' M with  two blanks\0R  new name\0old name\0UU both\0?? new\nline\0');
  assert.deepEqual([...inIndex], [['with  two blanks', `100644 100644 ${ids}`], ['new name', `100644 100755 ${ids}`]]);
});
