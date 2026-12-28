'use strict';
// public/git-edit.js: a file edited from its diff, and one change taken back. The
// dialogs, the status bar and main are fakes; the files are in a Map.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const TextBase = require('../public/text-base');
const { saveTextFile } = require('../text-file');
const os = require('os');

const HEAD = 'diff --git a/a.txt b/a.txt\nindex 1111111..2222222 100644\n--- a/a.txt\n+++ b/a.txt\n';
const DIFF = `${HEAD}@@ -1,3 +1,3 @@\n one\n-two\n+zwei\n three\n@@ -20,3 +20,4 @@\n x\n-y\n+why\n+more\n z\n`;
const LINES = Array.from({ length: 16 }, (_, i) => `l${i + 4}\n`).join('');
const NOW = `one\nzwei\nthree\n${LINES}x\nwhy\nmore\nz\n`;

/** The page with one file. The saves are main's own (text-file.js), in a folder of the test. */
function page(t, content = NOW, diff = DIFF) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-ge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'a.txt');
  fs.writeFileSync(filePath, content);
  const said = { alerts: [], questions: [], notes: [], copied: [], written: 0, opened: [], diffs: 0 };
  const read = async () => ({ ok: true, filePath, content: fs.readFileSync(filePath, 'utf8'), ...said.read });
  const ctx = vm.createContext({
    said, Set, Map, Math,
    api: {},
    alertDialog: async (text, { title }) => { said.alerts.push(`${title}: ${text}`); },
    confirmDialog: async (text) => { said.questions.push(text); return said.yes; },
    copyText: async (text) => { said.copied.push(text); },
    showStatusNote: (note) => { said.notes.push(note); },
    gitFileWritten: () => { said.written += 1; },
    gitWraps: () => true,
    openGitFile: async (_project, _repo, name, line, compare) => { said.opened.push({ name, line, ...await compare(fs.readFileSync(filePath, 'utf8')) }); },
  });
  ctx.window = ctx;
  ctx.TextBase = TextBase;
  ctx.api = {
    readProjectFile: read, readFileForPanel: read,
    saveFileForPanel: async (...args) => { said.beforeSave?.(); said.savedIn = args[3]; return saveTextFile(...args); },
    getProjectGitDiff: async () => { said.diffs += 1; return { ok: true, diff: said.fresh || diff }; },
  };
  for (const name of ['git-diff-model.js', 'git-diff-apply.js', 'git-edit.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'), ctx);
  const model = ctx.parseGitDiff(diff);
  const { rows, changes } = ctx.gitDiffRows(model, false);
  const file = { path: 'a.txt', change: { path: 'a.txt', status: 'modified', worktreeStatus: 'M' }, model, rows, changes };
  const about = { project: { id: 'p' }, repo: { path: dir }, file };
  return {
    said, ctx, model, disk: () => fs.readFileSync(filePath, 'utf8'), write: (text) => fs.writeFileSync(filePath, text),
    take: (i) => ctx.takeBackGitChange({ ...about, change: changes[i] }),
    undo: () => said.notes.at(-1).action.run(),
    edit: (line, more) => ctx.editGitFile({ ...about, line, ...more }),
  };
}

test('a change goes, and Undo brings it back; the last one first', async (t) => {
  const p = page(t);
  await p.take(1);
  assert.equal(p.disk(), NOW.replace('why\nmore\n', 'y\n'));
  const place = JSON.stringify(p.said.savedIn);
  assert.match(place, /^\{"projectId":"p","folderPath":".+"\}$/, 'main asks whether this folder is still the one on screen');
  p.said.savedIn = null;
  await p.take(0);
  assert.equal(p.disk(), NOW.replace('why\nmore\n', 'y\n').replace('zwei', 'two'));
  assert.deepEqual([p.said.alerts, p.said.written], [[], 2]);
  assert.equal(p.said.notes.at(-1).text, 'Took back a change in a.txt');
  await p.undo();
  assert.equal(p.disk(), NOW.replace('why\nmore\n', 'y\n'));
  await p.undo();
  assert.equal(p.disk(), NOW);
  assert.equal(JSON.stringify(p.said.savedIn), place);
  assert.equal(p.said.notes.length, 3, 'none for a list that is empty');
});

test('line ends and the byte order mark of the file stay', async (t) => {
  const crlf = (text) => `\uFEFF${text.replace(/\n/g, '\r\n')}`;
  const p = page(t, crlf(NOW));
  await p.take(0);
  assert.equal(p.disk(), crlf(NOW.replace('zwei', 'two')));
  await p.undo();
  assert.equal(p.disk(), crlf(NOW));
  const mixed = NOW.replace('l9\n', 'l9\r\n');
  p.write(mixed);
  await p.take(0);
  assert.equal(p.disk(), mixed);
  assert.match(p.said.alerts[0], /^Not taken back: .*line ends of more than one kind/);
});

test('a file that a session has written: nothing is overwritten', async (t) => {
  const p = page(t);
  const other = NOW.replace('zwei', 'deux');
  p.write(other);
  p.said.fresh = DIFF.replace('+zwei', '+deux');
  await p.take(0);
  assert.equal(p.disk(), other);
  assert.match(p.said.alerts[0], /changed after its diff was read/);
  assert.equal(p.said.written, 1, 'the diff is read again');
  // Between the read and the save: main says no.
  p.write(NOW);
  p.said.beforeSave = () => p.write(other);
  await p.take(0);
  assert.equal(p.disk(), other);
  assert.match(p.said.alerts[1], /changed after its diff was read/);
  assert.deepEqual(p.said.notes, []);
});

test('a file that git shows otherwise than it is on disk: trying again would not help, and that is said', async (t) => {
  const p = page(t, 'the text a filter has made of it\n');
  await p.take(0);
  assert.match(p.said.alerts[0], /Git shows this file otherwise than it is on disk/);
});

test('Undo after the place was written: the lines can be copied', async (t) => {
  const p = page(t);
  await p.take(1);
  p.write('all new\n');
  p.said.yes = true;
  await p.undo();
  assert.equal(p.disk(), 'all new\n');
  assert.match(p.said.questions[0], /nothing was overwritten/);
  assert.deepEqual(p.said.copied, ['why\nmore\n']);
});

test('Undo that could not read or write the file can be pressed again', async (t) => {
  const p = page(t);
  await p.take(1);
  const taken = p.disk();
  p.said.read = { ok: false, code: 'EBUSY', error: 'Another program has it open.' };
  await p.undo();
  assert.match(p.said.questions[0], /Another program has it open/);
  p.said.read = null;
  p.said.beforeSave = () => { throw new Error('EPERM'); };
  await p.undo();
  assert.match(p.said.questions[1], /EPERM/);
  assert.equal(p.disk(), taken);
  p.said.beforeSave = null;
  await p.undo();
  assert.equal(p.disk(), NOW);
  // A file that is gone does not stand in the way of the ones before it.
  await p.take(1);
  const notes = p.said.notes.length;
  p.said.read = { ok: false, code: 'ENOENT', error: 'It is gone.' };
  await p.undo();
  assert.equal(p.said.notes.length, notes);
});

test('CRLF is not lost with the last line end of the file', async (t) => {
  const diff = `${HEAD}@@ -1 +1,2 @@\n-one\n\\ No newline at end of file\n+zwei\r\n+three\r\n`;
  const p = page(t, 'zwei\r\nthree\r\n', diff);
  await p.take(0);
  assert.equal(p.disk(), 'zwei\r\nthree\r\n', 'Undo would have written it with "\\n"');
  assert.match(p.said.alerts[0], /^Not taken back: .*line ends/);
  const lf = page(t, 'zwei\nthree\n', diff.replace(/\r/g, ''));
  await lf.take(0);
  assert.equal(lf.disk(), 'one');
  await lf.undo();
  assert.equal(lf.disk(), 'zwei\nthree\n');
});

test('Undo keeps what a session wrote elsewhere in the file', async (t) => {
  const p = page(t);
  await p.take(1);
  p.write(`first\n${p.disk()}`);
  await p.undo();
  assert.equal(p.disk(), `first\n${NOW}`);
});

test('not UTF-8, too long, or not read: said, and nothing is written', async (t) => {
  const p = page(t);
  for (const [read, why] of [[{ notUtf8: true }, /not UTF-8/], [{ tail: { size: 1 } }, /too long/], [{ ok: false, error: 'It is gone.' }, /It is gone/]]) {
    p.said.read = read;
    await p.take(0);
    assert.match(p.said.alerts.at(-1), why);
  }
  assert.equal(p.disk(), NOW);
});

test('the editor gets the text before, and the line that was meant', async (t) => {
  const p = page(t);
  const line = (text) => p.model.hunks.flatMap((hunk) => hunk.lines).find((each) => each.text === text);
  await p.edit(line('why'), { column: 3, split: true });
  assert.deepEqual(JSON.parse(JSON.stringify(p.said.opened[0])), { name: 'a.txt', line: 21, target: { line: 21, column: 3 },
    against: { text: NOW.replace('zwei', 'two').replace('why\nmore\n', 'y\n'), split: true, wrap: true } });
  await p.edit(line('y'), { column: 5 });
  assert.deepEqual({ ...p.said.opened[1].target }, { line: 21, column: 1 }, 'a line that went: the one that came for it');
  assert.equal(p.said.diffs, 0);
});

test('a file written after its diff was read is compared with a new diff, at the line that has moved', async (t) => {
  const p = page(t);
  p.write(`first\n${NOW}`);
  p.said.fresh = `${HEAD}@@ -1,3 +1,4 @@\n+first\n one\n-two\n+zwei\n three\n@@ -20,3 +21,4 @@\n x\n-y\n+why\n+more\n z\n`;
  await p.edit(p.model.hunks[1].lines.find((each) => each.text === 'why'));
  assert.deepEqual({ ...p.said.opened[0].target }, { line: 22, column: 1 });
  assert.ok(p.said.opened[0].against.text.startsWith('one\ntwo\nthree\n'));
  // And when that does not fit either, the file alone.
  p.write('something else\n');
  await p.edit(p.model.hunks[0].lines[0]);
  assert.equal(p.said.opened[1].against, null);
});
