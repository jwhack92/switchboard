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
