'use strict';
// Saving an editor's text (text-file.js, public/text-base.js, public/plan-parser.js
// and the project functions that write the brief, the tracker and the todos).
//
// What a save must leave alone: the line ends of every line, a byte order mark,
// and a file that is not UTF-8. The editor hands its text over with "\n" only.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { plainText, keepFileFormat } = require('../public/text-base');
const { decodeText, saveTextFile } = require('../text-file');
const { readPreviewFile } = require('../project-files');
const planParser = require('../public/plan-parser');
const projects = require('../projects');
const { cut } = require('../test-support/source-cut');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-text-file-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let count = 0;
function file(content, name = `f${++count}.txt`) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, content);
  return filePath;
}
const text = (filePath) => fs.readFileSync(filePath, 'utf8');
// What the editor makes of a file: CodeMirror splits on any line end and joins with "\n".
const edited = (content, from, to) => content.replace(/\r\n?|\n/g, '\n').replace(from, to);
/** "Füße\n- [ ] a\n" in Windows-1252: the byte FC alone is not UTF-8. */
const LATIN1 = Buffer.from('F\xfc\xdfe\n- [ ] a\n', 'latin1');

// --- The two pure rules ---

test('plainText: line ends and a byte order mark are not text', () => {
  assert.equal(plainText('\uFEFFa\r\nb\rc\nd'), 'a\nb\nc\nd');
  assert.equal(plainText(undefined), '');
});

test('keepFileFormat: a file with one kind of line end keeps it', () => {
  assert.equal(keepFileFormat('a\nX\n', 'a\r\nb\r\n'), 'a\r\nX\r\n');
  assert.equal(keepFileFormat('a\nX\n', 'a\nb\n'), 'a\nX\n');
  assert.equal(keepFileFormat('a\nb\nc', 'one line'), 'a\nb\nc');
  assert.equal(keepFileFormat('', 'a\r\n'), '');
  assert.equal(keepFileFormat('a\n', ''), 'a\n');
});

test('keepFileFormat: with mixed line ends, lines nobody changed keep their own', () => {
  const mixed = 'a\r\nb\nc\r\nd\r\ne\n';
  assert.equal(keepFileFormat('a\nb\nc\nd\ne\n', mixed), mixed, 'nothing changed');
  assert.equal(keepFileFormat('a\nB\nc\nD\ne\n', mixed), 'a\r\nB\nc\r\nD\r\ne\n', 'two changed lines');
  assert.equal(keepFileFormat('a\nb\nc\nNEW\nd\ne\n', mixed), 'a\r\nb\nc\r\nNEW\r\nd\r\ne\n', 'one line more');
  assert.equal(keepFileFormat('a\nb\nd\ne\n', mixed), 'a\r\nb\nd\r\ne\n', 'one line less');
  assert.equal(keepFileFormat('x', mixed), 'x');
  // What stands between two changes was not changed either.
  assert.equal(keepFileFormat('a\nNEW\nb\nc\nd\nNEW\ne\n', mixed), 'a\r\nNEW\r\nb\nc\r\nd\r\nNEW\r\ne\n');
  assert.equal(keepFileFormat('NEW\na\nb\nd\ne\n', mixed), 'NEW\r\na\r\nb\nd\r\ne\n', 'as many lines as before, at other places');
});

test('keepFileFormat: a line that became empty after a lone CR is not swallowed', () => {
  assert.equal(keepFileFormat('a\n\nc\n', 'a\rb\nc\n'), 'a\r\n\nc\n');
  // Whatever the line ends were, the lines are the ones the editor held.
  let seed = 1;
  const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
  const some = (parts) => Array.from({ length: pick([2, 4, 7]) }, () => pick(parts)).join('');
  for (let i = 0; i < 20000; i++) {
    const old = some(['a', 'b', '', '\r', '\n', '\r\n']);
    const now = some(['a', 'b', '', '\n', '\n']);
    assert.equal(plainText(keepFileFormat(now, old)), now, JSON.stringify([now, old]));
  }
});

test('keepFileFormat: a byte order mark stays, once', () => {
  assert.equal(keepFileFormat('a\nB', '\uFEFFa\r\nb'), '\uFEFFa\r\nB');
  assert.equal(keepFileFormat('\uFEFFa\nB', '\uFEFFa\nb'), '\uFEFFa\nB');
  assert.equal(keepFileFormat('a', 'b'), 'a');
});

// --- Saving ---

test('a save without an edit leaves a CRLF file as it was, byte for byte', () => {
  const batch = '@echo off\r\ngoto end\r\n:end\r\n';
  const filePath = file(batch);
  assert.deepEqual(saveTextFile(filePath, edited(batch), batch), { ok: true });
  assert.equal(text(filePath), batch);
});

test('one changed word changes one line', () => {
  const filePath = file('one\r\ntwo\r\nthree\r\n');
  saveTextFile(filePath, edited(text(filePath), 'two', '2'), text(filePath));
  assert.equal(text(filePath), 'one\r\n2\r\nthree\r\n');
});

test('a file that is not UTF-8 is not written', () => {
  const filePath = file(LATIN1);
  const answer = saveTextFile(filePath, 'changed', fs.readFileSync(filePath, 'utf8'));
  assert.equal(answer.ok, false);
  assert.equal(answer.code, 'NOT_UTF8');
  assert.match(answer.error, /not UTF-8/);
  assert.deepEqual(fs.readFileSync(filePath), LATIN1);
});

test('a file that is not there is made as given', () => {
  const filePath = path.join(dir, 'new.md');
  assert.equal(saveTextFile(filePath, 'a\n', '').ok, true);
  assert.equal(text(filePath), 'a\n');
});

test('reading says when a file is not UTF-8, and only then', () => {
  assert.equal(readPreviewFile(file(LATIN1)).notUtf8, true);
  assert.equal('notUtf8' in readPreviewFile(file('Füße \u{1F600} \uFFFD')), false, 'U+FFFD can be real text');
  assert.equal(decodeText(Buffer.from('\uFEFFa')).content, '\uFEFFa');
});

test('read as text, a page, an SVG and a large file come as their source; a picture and a binary do not', () => {
  const at = (name, bytes) => { const filePath = path.join(dir, name); fs.writeFileSync(filePath, bytes); return filePath; };
  const asText = filePath => readPreviewFile(filePath, undefined, { asText: true });
  for (const [name, kind] of [['p.html', 'html'], ['p.svg', 'image']]) {
    const filePath = at(name, '<p>');
    assert.equal(readPreviewFile(filePath).previewType, kind);
    const { previewType, content, previewUrl } = asText(filePath);
    assert.deepEqual([previewType, content, previewUrl], ['text', '<p>', undefined]);
  }
  const large = at('large.txt', 'x'.repeat(2 * 1024 * 1024 + 1));
  assert.ok(readPreviewFile(large).tail, 'else only its end');
  assert.equal(asText(large).content.length, 2 * 1024 * 1024 + 1);
  assert.equal(asText(file(LATIN1)).notUtf8, true);
  assert.equal(asText(at('p.png', 'x')).previewType, 'image');
  assert.throws(() => asText(at('b.dat', 'a\0b')), { code: 'PREVIEW_UNAVAILABLE' });
  assert.throws(() => asText(dir), error => error.code !== 'PREVIEW_UNAVAILABLE');
});

test('of a long text only the end is read, from the start of a line on', () => {
  const lines = Array.from({ length: 300000 }, (_, i) => `line ${i + 1} \u00fc\n`).join('');
  const answer = readPreviewFile(file(lines));
  assert.deepEqual(answer.tail, { size: Buffer.byteLength(lines) });
  assert.equal('notUtf8' in answer, false);
  assert.match(answer.content, /^line \d+ \u00fc\n/);
  assert.ok(lines.endsWith(answer.content));
  assert.ok(answer.content.length > 1.5 * 1024 * 1024 && Buffer.byteLength(answer.content) <= 2 * 1024 * 1024);
  // One line without an end is cut between two letters.
  const long = '\u20ac'.repeat(1024 * 1024);
  const end = readPreviewFile(file(long));
  assert.equal('notUtf8' in end, false);
  assert.ok(long.endsWith(end.content));
  assert.equal('tail' in readPreviewFile(file('short\n')), false);
  // What is no text has no end to read.
  assert.throws(() => readPreviewFile(file(Buffer.alloc(3e6))), { code: 'PREVIEW_UNAVAILABLE' });
});

test('every save from an editor goes through saveTextFile', () => {
  for (const [start, end] of [
    ["ipcMain.handle('save-file-for-panel'", '// ── File Watching'],
    ["ipcMain.handle('save-plan'", '// --- IPC: get-stats ---'],
    ["ipcMain.handle('save-memory'", '// --- IPC: search ---'],
  ]) {
    const block = cut('main.js', start, end);
    assert.match(block, /return saveTextFile\(resolved, content, base\);/, start);
    assert.doesNotMatch(block, /writeFileSync/, start);
  }
});

// --- Someone else wrote the file meanwhile ---

test('a save that started from an older text is refused, with the newer text in the answer', () => {
  const filePath = file('one\r\nagent\r\n');
  const answer = saveTextFile(filePath, 'one\nmine\n', 'one\n');
  assert.deepEqual({ ...answer, error: '' }, { ok: false, code: 'CONFLICT', error: '', disk: 'one\r\nagent\r\n' });
  assert.equal(text(filePath), 'one\r\nagent\r\n');
  // With the newer text as the base it is what the user asked for.
  assert.equal(saveTextFile(filePath, 'one\nmine\n', answer.disk).ok, true);
  assert.equal(text(filePath), 'one\r\nmine\r\n');
});

test('no conflict when only the line ends differ, or the file already holds the text', () => {
  const filePath = file('\uFEFFone\r\n');
  assert.equal(saveTextFile(filePath, 'one\ntwo\n', 'one\n').ok, true);
  assert.equal(saveTextFile(filePath, 'one\ntwo\n', 'older\n').ok, true);
  assert.equal(text(filePath), '\uFEFFone\r\ntwo\r\n');
});

test('a save that does not say what it started from is refused', () => {
  const filePath = file('one\n');
  assert.equal(saveTextFile(filePath, 'two\n').ok, false);
  assert.equal(text(filePath), 'one\n');
});

// --- One line of a checklist ---

test('a tick and an edit change one line and no line end', () => {
  const list = '# t\r\n- [ ] a\n- [ ] b\r\n## Phase\r\n\r\n';
  assert.equal(planParser.toggleLine(list, 1, true).content, '# t\r\n- [x] a\n- [ ] b\r\n## Phase\r\n\r\n');
  assert.equal(planParser.toggleLine(list, 3, true).content, '# t\r\n- [ ] a\n- [ ] b\r\n## [x] Phase\r\n\r\n');
  assert.equal(planParser.setLineText(list, 2, 'B').content, '# t\r\n- [ ] a\n- [ ] B\r\n## Phase\r\n\r\n');
});

test('an added item gets the line end of the file', () => {
  assert.equal(planParser.appendItem('- [ ] a\r\n- [ ] b', 'c'), '- [ ] a\r\n- [ ] b\r\n- [ ] c\r\n');
  assert.equal(planParser.appendItem('- [ ] a\n', 'c'), '- [ ] a\n- [ ] c\n');
  assert.equal(planParser.appendItem('', 'c', 'T'), '# T\n\n- [ ] c\n');
});

// --- The project's own files ---

function project() {
  const root = fs.mkdtempSync(path.join(dir, 'proj-'));
  projects.init({ db: { getProject: () => ({ id: 'p', name: 'P', root }), listProjectFolders: () => [] }, log: {} });
  return { root, at: (name) => path.join(root, name) };
}

test('a checklist that is not UTF-8 is refused and stays as it is', () => {
  const p = project();
  fs.writeFileSync(p.at('todos.md'), LATIN1);
  for (const answer of [
    projects.setPlanItem('p', 'todos', 1, true, '- a'),
    projects.editPlanItem('p', 'todos', 1, 'b', '- a'),
    projects.appendPlanItem('p', 'todos', 'c'),
  ]) assert.match(answer.error, /^todos\.md: .*not UTF-8/);
  assert.deepEqual(fs.readFileSync(p.at('todos.md')), LATIN1);
});

test('the brief keeps its line ends, and its folder block does not mix them', async () => {
  const p = project();
  const crlf = '# Mine\r\n\r\nText\r\n';
  for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(p.at(name), crlf);
  // Twice: the second one takes out the blank line the first put after the block.
  await projects.syncProjectBrief('p');
  await projects.syncProjectBrief('p');
  const synced = text(p.at('CLAUDE.md'));
  assert.doesNotMatch(synced, /[^\r]\n/);
  assert.match(synced, /# Mine\r\n\r\nText\r\n$/);
  const before = fs.statSync(p.at('CLAUDE.md')).mtimeMs;
  await projects.syncProjectBrief('p');
  assert.equal(fs.statSync(p.at('CLAUDE.md')).mtimeMs, before, 'the next sync has nothing to write');

  const answer = await projects.saveBrief('p', edited(synced, 'Text', 'More'), { file: 'AGENTS.md', base: edited(synced) });
  assert.equal(answer.ok, true);
  assert.equal(text(p.at('CLAUDE.md')), synced.replace('Text', 'More'));
  assert.equal(text(p.at('AGENTS.md')), text(p.at('CLAUDE.md')));
});

test('a brief that is not UTF-8 stops the save before either file is written', async () => {
  const p = project();
  fs.writeFileSync(p.at('CLAUDE.md'), 'good\n');
  fs.writeFileSync(p.at('AGENTS.md'), LATIN1);
  const answer = await projects.saveBrief('p', 'new\n', { base: 'good\n' });
  assert.match(answer.error, /^AGENTS\.md: .*not UTF-8/);
  assert.equal(text(p.at('CLAUDE.md')), 'good\n');
  await projects.syncProjectBrief('p');
  assert.deepEqual(fs.readFileSync(p.at('AGENTS.md')), LATIN1);
});

test('a brief that a session changed meanwhile is not overwritten', async () => {
  const p = project();
  for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(p.at(name), 'agent\n');
  const answer = await projects.saveBrief('p', 'mine\n', { file: 'AGENTS.md', base: 'old\n' });
  assert.equal(answer.code, 'CONFLICT');
  assert.equal(answer.disk, 'agent\n');
  assert.equal(text(p.at('CLAUDE.md')), 'agent\n');
  assert.equal(text(p.at('AGENTS.md')), 'agent\n');
  assert.match((await projects.saveBrief('p', 'x', { file: '../x.md', base: '' })).error, /Unknown file/);
});

// --- A disk that is full ---

/** Runs fn while every write past `room` new bytes fails as on a full disk. Bytes a file already has can be written again. */
function onFullDisk(room, fn) {
  const { writeSync, writeFileSync, openSync } = fs;
  const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
  fs.writeSync = (fd, bytes, from, length, at) => {
    const grows = Math.max(0, at + length - fs.fstatSync(fd).size);
    if (!grows) return writeSync(fd, bytes, from, length, at);
    if (room <= 0) throw full();
    const fits = Math.min(length, length - grows + room);
    room -= grows;
    return writeSync(fd, bytes, from, fits, at);
  };
  // Empties the file, then writes what fits: what the real one does.
  fs.writeFileSync = (file, data, options) => {
    const fd = openSync(file, (options && options.flag) || 'w');
    try {
      const bytes = Buffer.from(data);
      writeSync(fd, bytes, 0, Math.min(bytes.length, room), 0);
      if (bytes.length > room) throw full();
    } finally { fs.closeSync(fd); }
  };
  try { return fn(); } finally { Object.assign(fs, { writeSync, writeFileSync }); }
}

test('a save that does not fit on the disk leaves the file as it was', () => {
  const old = 'one\ntwo\n'.repeat(500);
  const f = file(old);
  assert.throws(() => onFullDisk(100, () => saveTextFile(f, 'new\n' + old + 'and more\n'.repeat(50), old)), { code: 'ENOSPC' });
  assert.equal(text(f), old);
  assert.throws(() => onFullDisk(0, () => saveTextFile(f, old + 'x', old)), { code: 'ENOSPC' });
  assert.equal(text(f), old);
});

test('a save works for a longer, a shorter and an empty text, and keeps the file itself', () => {
  const f = file('middle\n');
  if (process.platform !== 'win32') fs.chmodSync(f, 0o640);
  const { ino, mode } = fs.statSync(f);
  let base = 'middle\n';
  for (const next of ['a much longer text: Füße\n', 'short\n', '', 'again\n']) {
    assert.deepEqual(saveTextFile(f, next, base), { ok: true });
    assert.equal(text(f), next);
    base = next;
  }
  assert.equal(fs.statSync(f).ino, ino);
  assert.equal(fs.statSync(f).mode, mode);
});

test('a new file that does not fit is not left behind half written', () => {
  const f = path.join(dir, 'new-on-full-disk.md');
  assert.throws(() => onFullDisk(3, () => saveTextFile(f, 'too long', '')), { code: 'ENOSPC' });
  assert.equal(fs.existsSync(f), false);
});
