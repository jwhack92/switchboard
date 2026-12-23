'use strict';
// public/tell-session.js: lines of a diff at the prompt of the session that changed the file. That
// nothing is typed into a question is in session-paste-page.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { lineSpan, movedSpan, spanText } = require('../public/tell-session');
const { parseGitDiff, gitDiffRows } = require('../public/git-diff-model');

const DIFF = '--- a/a.js\n+++ b/a.js\n@@ -4,4 +4,4 @@\n four\n-five\n-six\n+FIVE\n+SIX\n seven\n@@ -20,3 +20,2 @@\n twenty\n-gone\n last\n';
const lines = parseGitDiff(DIFF).hunks.flatMap((hunk) => hunk.lines);
const said = (some) => spanText(lineSpan(some));

test('the numbers are those of the file as it is now', () => {
  assert.equal(said(lines.filter((line) => /five|six/i.test(line.text))), 'lines 5 to 6');
  assert.equal(said(lines.filter((line) => line.text === 'SIX')), 'line 6');
  assert.equal(said(lines.filter((line) => line.text === 'gone')), 'at line 21, what was removed');
  assert.equal(said([]), '');
  const { rows, changes } = gitDiffRows(parseGitDiff(DIFF), false);
  assert.equal(said(rows.slice(changes[0].from, changes[0].to).map((row) => row.line)), 'lines 5 to 6', 'a change');
});

function boot({ running = ['a'], onScreen = null, why = '' } = {}) {
  const seen = { opened: [], pasted: [], typed: [], notes: [], copied: [] };
  const window = {
    PromptTyping: {
      targetOnScreen: () => { const id = onScreen || seen.opened.at(-1); return { entry: { session: { sessionId: id } } }; },
      typeWhenReady: async (target, text) => { seen.typed.push([target.entry.session.sessionId, text]); return { typed: !why, why }; },
    },
    SessionPaste: { pastePaths: async (entry, paths, after, how) => { seen.pasted.push([entry.session.sessionId, paths.join(), after, how.isApart]); } },
    api: { sessionPastePaths: async (_id, [file]) => ({ text: `"${file}" ` }) },
  };
  load(fs.readFileSync(path.join(__dirname, '../public/tell-session.js'), 'utf8'), { file: 'public/tell-session.js', globals: {
    window, activePtyIds: new Set(running), sessionMap: new Map([['a', {}], ['b', {}], ['copy', { onlyCopy: true }]].map(([id, more]) => [id, { sessionId: id, ...more }])),
    sessionFilesName: (id) => `Name ${id}`, openSessionHere: async ({ sessionId }) => { seen.opened.push(sessionId); },
    copyText: async (text) => { seen.copied.push(text); return true; }, showCopyNote: (text) => seen.notes.push(text),
  } });
  return { items: window.TellSession.items, seen };
}

test('one session has its name in the entry, several are behind it, and one that is gone is not there', () => {
  const { items } = boot();
  assert.deepEqual([items(['gone', 'copy'], '/r/a.js').length, items([], '/r/a.js').length], [0, 0]);
  const [one] = items(['a', 'gone'], '/r/a.js', { first: 3, last: 4 });
  assert.deepEqual([one.label, one.hint, one.submenu], ['Put at the prompt of “Name a”', 'lines 3 to 4', undefined]);
  const [several] = items(['b', 'a'], '/r/a.js');
  assert.deepEqual([several.label, [...several.submenu.map((row) => row.label)].join()], ['Put at the prompt of', 'Name b,Name a']);
});

test('lines of a diff that changed since are found where they are now, and only when there is no doubt', async () => {
  const later = (diff) => parseGitDiff(diff).hunks.flatMap((hunk) => hunk.lines);
  const moved = later(DIFF.replace('@@ -4,4 +4,4 @@', '@@ -4,4 +14,4 @@').replace('@@ -20,3 +20,2 @@', '@@ -20,3 +30,2 @@'));
  const some = (test) => lines.filter((line) => test.test(line.text));
  assert.equal(spanText(movedSpan(some(/FIVE|SIX/), moved)), 'lines 15 to 16');
  assert.equal(spanText(movedSpan(some(/gone/), moved)), 'at line 31, what was removed');
  assert.equal(movedSpan(some(/SIX/), later(DIFF.replace('+SIX', '+sicks'))), null, 'it is another line now');
  assert.equal(movedSpan(some(/SIX/), later(DIFF.replace('+FIVE', '+SIX'))), null, 'there are two');
  const { items, seen } = boot();
  const span = { first: 3, last: 3, gone: false };
  await items(['a'], '/r/a.js', span, async () => ({ ...span, first: 13, last: 13 }))[0].onClick();
  await items(['a'], '/r/a.js', span, async () => null)[0].onClick();
  await items(['a'], '/r/a.js', span, async () => { throw new Error('no git'); })[0].onClick();
  assert.deepEqual(seen.pasted.map((one) => one[2]), ['line 13: ', '', '']);
  assert.match(seen.notes[0], /^The file has changed since/);
});

test('one that runs gets it at once, one that does not when it is ready', async () => {
  const { items, seen } = boot();
  await items(['a'], '/r/a.js', { first: 3, last: 3 })[0].onClick();
  assert.deepEqual([seen.opened, seen.pasted, seen.typed], [['a'], [['a', '/r/a.js', 'line 3: ', true]], []]);
  await items(['b'], '/r/a.js')[0].onClick();
  assert.deepEqual([seen.opened, seen.typed, seen.notes], [['a', 'b'], [['b', '"/r/a.js" ']], []]);
});

test('nothing goes into another session, and what was not typed is in the clipboard', async () => {
  const other = boot({ onScreen: 'c' });
  await other.items(['a'], '/r/a.js')[0].onClick();
  assert.deepEqual([other.seen.pasted, other.seen.typed], [[], []]);
  const refused = boot({ running: [], why: 'The session has ended.' });
  await refused.items(['b'], '/r/a.js', { first: 3, last: 3 })[0].onClick();
  assert.deepEqual(refused.seen.copied, ['"/r/a.js" line 3: ']);
  assert.match(refused.seen.notes[0], /^Nothing was typed\. The session has ended\. The text is in the clipboard/);
});
