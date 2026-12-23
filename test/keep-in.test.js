'use strict';
// public/keep-in.js: the selected text as a paragraph for CLAUDE.md, or as todos of the project.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { tidy, pointsOf } = require('../public/keep-in');

test('the text as it was seen: nothing hidden, no mark of an answer, no indent it does not need', () => {
  assert.equal(tidy('\u25cf Decided:\r\n  - cents\u200b only\u202e\r\n    - always\r\n\r\n'), 'Decided:\n- cents only\n  - always');
  assert.equal(tidy('a\u00a0b\tc \u{e0041}d\x1b'), 'a b c d');
  assert.equal(tidy(' \n\u200b\n'), '');
  assert.equal(tidy('of the row\n  the next one'), 'of the row\nthe next one');
});

test('each point of a list is a todo, with the rows it goes on in; anything else is one', () => {
  assert.deepEqual(pointsOf('Still open:\n- one\n  goes on\n- [ ] two\n3. three'), ['one goes on', 'two', 'three']);
  assert.deepEqual(pointsOf('Mend the lamp\nand the gate'), ['Mend the lamp and the gate']);
  assert.deepEqual(pointsOf('Mend the lamp\n- and the gate'), ['Mend the lamp', 'and the gate'], 'a line that is no heading is not lost');
  assert.deepEqual(pointsOf('- a - b\n-5 degrees'), ['a - b -5 degrees']);
});

test('a box goes without its frame, and its sentence comes out as one line; a table stays', () => {
  const box = '\u256d\u2500\u2500\u2500\u2500\u256e\n\u2502 Amounts are always   \u2502\n\u2502 in cents.            \u2502\n\u2502 Short.               \u2502\n\u2570\u2500\u2500\u2500\u2500\u256f';
  assert.equal(tidy(box), 'Amounts are always in cents.\nShort.', 'a row that had room is a line of its own');
  assert.equal(tidy('\u2502 Amounts are always \u2502\n\u2502 in cents.          \u2502'), 'Amounts are always in cents.');
  assert.equal(tidy('Amounts are always \u2502\n\u2502 in cents.'), 'Amounts are always in cents.', 'selected from letter to letter');
  assert.deepEqual(pointsOf(tidy('\u2502 - mend the \u2502\n\u2502   lamp     \u2502\n\u2502 - ask      \u2502')), ['mend the lamp', 'ask']);
  const table = '\u2502 a \u2502 b \u2502\n\u251c\u2500\u2500\u2500\u253c\u2500\u2500\u2500\u2524\n\u2502 1 \u2502 2 \u2502';
  assert.equal(tidy(table), table);
});

test('a point under another stays under it, also when the selection begins at the first mark', () => {
  assert.equal(tidy('- Paint:\n    - back', 2), '- Paint:\n  - back');
  assert.equal(tidy('- a\n  - b', 2), '- a\n- b');
});

test('what is done is no todo, and what stands after a list is not of its last point', () => {
  assert.deepEqual(pointsOf('- [x] one\n- [ ] two\n- [X] three'), ['two']);
  assert.deepEqual(pointsOf(tidy('\u23bf  \u2612 one\n     \u2610 two\n     \u2714 three\n     \u25fc four\n     \u25fb five')), ['two', 'four', 'five']);
  assert.deepEqual(pointsOf('- a\n- b\n\nTell me which first.'), ['a', 'b', 'Tell me which first.']);
  assert.deepEqual(pointsOf('Open:\n- a\n\nLater:\n- b'), ['a', 'b']);
  assert.deepEqual(pointsOf('1. one\n\n   more of it\n\n2. two'), ['one more of it', 'two']);
});

const PROJECT = { id: 'p', name: 'Harbor', folders: [{ path: '/w' }] };
function boot({ files = { 'CLAUDE.md': { ok: true, filePath: '/w/CLAUDE.md' } }, own = null, onScreen = 's', opens = true, append = () => ({ ok: true }) } = {}) {
  const seen = { opened: [], notes: [], todos: [], status: [] };
  const window = { api: {
    readProjectFile: async (_folder, name) => files[name] || { ok: false, code: 'ENOENT', error: 'gone' },
    appendPlanItem: async (id, kind, text) => { const answer = append(text); if (answer.ok) seen.todos.push([id, kind, text].join()); return answer; },
  } };
  load(fs.readFileSync(path.join(__dirname, '../public/keep-in.js'), 'utf8'), { file: 'public/keep-in.js', globals: {
    window, cachedProjectTreeAll: { projects: [PROJECT, { id: 'q', name: 'Other', folders: [{ path: '/x' }] }] },
    projectForSession: () => own && { project: own }, isPathInside: (child, root) => child.startsWith(root), sessionOnScreen: () => seen.now ?? onScreen,
    pathBasename: (p) => p.split('/').pop(), loadProjectFiles: async () => {}, openFileToAdd: async (...args) => { seen.opened.push(args.join()); return opens; },
    showCopyNote: (note) => seen.notes.push(note), showStatusNote: (note) => seen.status.push(note),
  } });
  const items = (text = '- a\n- b', more) => Array.from(window.KeepIn.items({ session: { sessionId: 's', projectPath: '/w', type: 'claude', ...more } }, text));
  return { seen, items };
}

test('offered: the file for the session on screen, the todos of its project or of those with its folder', () => {
  const labels = (at, ...args) => at.items(...args).map(({ label, hint, disabled }) => `${label}|${hint}${disabled ? '|off' : ''}`);
  assert.deepEqual(labels(boot()), ['CLAUDE.md of this folder|you save it', 'Todos of Harbor|2 todos']);
  assert.deepEqual(labels(boot({ own: { id: 'z', name: 'Own' } })).slice(1), ['Todos of Own|2 todos']);
  assert.deepEqual(labels(boot({ onScreen: null })), ['Todos of Harbor|2 todos'], 'a card of the grid');
  assert.deepEqual(labels(boot(), 'x', { projectPath: '/else' }), ['CLAUDE.md of this folder|you save it']);
  assert.deepEqual(labels(boot(), 'x'.repeat(501)), ['CLAUDE.md of this folder|you save it', 'Todos of Harbor|too long|off']);
  assert.deepEqual(labels(boot(), '- [x] a').slice(1), ['Todos of Harbor|all are done|off']);
  assert.deepEqual(labels(boot(), 'x', { type: 'terminal' }), []);
  assert.deepEqual(labels(boot(), '\u200b'), []);
});

test('the file is opened with the text, also the one in .claude; when there is none, a note says so', async () => {
  const press = async (options, before = () => {}) => { const at = boot(options); before(at); await at.items('Cents.')[0].onClick(); return at.seen; };
  assert.deepEqual((await press()).opened, ['s,/w/CLAUDE.md,Cents.']);
  assert.deepEqual((await press({ files: { '.claude/CLAUDE.md': { ok: true, filePath: '/w/.claude/CLAUDE.md' } } })).opened, ['s,/w/.claude/CLAUDE.md,Cents.']);
  const none = await press({ files: {} });
  assert.deepEqual([none.opened, none.notes], [[], ['w has no CLAUDE.md. /init in the session makes one.']]);
  const refused = await press({ files: { 'CLAUDE.md': { ok: false, code: 'EACCES', error: 'No access.' } } });
  assert.deepEqual([refused.opened, refused.notes], [[], ['CLAUDE.md of w cannot be opened. No access.']], 'not another file instead');
  assert.match((await press({ opens: false })).notes[0], /^Nothing was added/);
  const left = boot(); const [row] = left.items('Cents.'); left.seen.now = 'other';
  await row.onClick();
  assert.deepEqual(left.seen.opened, [], 'the user has gone on meanwhile');
});

test('the todos go one after the other, and what was not added is said', async () => {
  const at = boot();
  await at.items()[1].onClick();
  assert.deepEqual([at.seen.todos, at.seen.status[0].text, at.seen.status[0].action.label], [['p,todos,a', 'p,todos,b'], '2 todos added to Harbor', 'Show']);
  const half = boot({ append: (text) => (text === 'a' ? { ok: true } : { error: 'The disk is full.' }) });
  await half.items()[1].onClick();
  assert.deepEqual([half.seen.status[0].text, half.seen.status[0].error], ['Only 1 of 2 todos was added to Harbor. The disk is full.', true]);
});
