'use strict';
// Which notes may answer a question (ask-notes-find.js): with the search tool of the folder, for which
// test-support/ask-notes-cli.js stands in, and without it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('../spawn-off-main');
const { readToolOutput, pythons, toolOf, runTool, findNotes, aboutOf, searchWords, ToolFailed } = require('../ask-notes-find');

const STANDIN = path.join(__dirname, '..', 'test-support', 'ask-notes-cli.js');
const log = { warn(text) { this.lines = [...(this.lines || []), text]; }, info() {} };

// As such a tool prints, with sample data.
const OUTPUT = [
  'in no doc: zebra (the base does not hold it: go to the source)',
  'watering-the-garden.md  (3 of 4 words)',
  '    Watering the garden: Use when a plant looks dry: how much, how often.',
  '    matching lines: 4, 2, 400',
  '    4: Water it in the morning, matching lines: 9',
  '    not in this doc: zebra',
  'old/pump.md  (2 of 4 words)  SUPERSEDED: do not act on it',
  '    matching lines: 1',
  'unknown.md  (2 of 4 words)',
  '    Unknown: nobody has it',
  '    matching lines: 1',
  'my notes.md  (1 of 4 words)',
  '    My notes; matching lines: 3',
  '../../outside.md  (1 of 4 words)',
  'to read a doc: Read /somewhere/<doc> with offset = a matching line',
].join('\n');

function folder(t, tool) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-ask-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put('watering-the-garden.md', '---\ntitle: Watering\nhook: "How much water"\n---\n# Watering the garden\n\nEvery morning the plants get two cans of water.\n');
  put('old/pump.md', '# The pump\n\nThe pump is posted by the shed. It pumps water.\n');
  put('my notes.md', '# Mine\n\nNothing here.\n');
  if (tool !== undefined) put('_kb/kb.py', tool);
  const files = ['watering-the-garden.md', 'old/pump.md', 'my notes.md'].map((rel) => ({ rel, path: path.join(dir, rel), title: rel }));
  const texts = new Map(files.map((file) => [file.path, fs.readFileSync(file.path, 'utf8')]));
  return {
    dir, files, put,
    read: async (file) => (texts.has(file) ? { ok: true, content: texts.get(file) } : { ok: false }),
    findRows: (type, [word]) => { assert.equal(type, 'kb'); return files.filter((file) => texts.get(file.path).toLowerCase().includes(word)).map((file) => `${file.path}\u001f1`); },
    run: (question, more) => runTool({ execFile, tool: path.join(dir, '_kb', 'kb.py'), dir, question, env: process.env, programs: [{ file: process.execPath, before: [STANDIN] }], ...more }),
  };
}

test('what the tool prints: names, lines and texts, and nothing breaks on a line that looks different', () => {
  const found = readToolOutput(OUTPUT);
  assert.deepEqual(found.map((one) => [one.name, one.lines, one.state]), [
    ['watering-the-garden.md', [4, 2, 400], ''], ['old/pump.md', [1], 'SUPERSEDED: do not act on it'],
    ['unknown.md', [1], ''], ['my notes.md', [3], ''], ['../../outside.md', [], ''],
  ]);
  assert.match(found[0].about, /^Watering the garden: Use when/);
  assert.equal(found[1].about, '', 'without a description');
  assert.equal(found[0].texts.get(4), 'Water it in the morning, matching lines: 9');
  for (const odd of ['', '\n\n', '   x\n 4: y', 'a.md', 'no match; try other words', '\u0000\u001b[1mx.md']) assert.doesNotThrow(() => readToolOutput(odd));
});

test('the notes of the tool in its order: only known ones, with their own titles and lines that exist', async (t) => {
  const f = folder(t, OUTPUT);
  const { notes, by, why } = await findNotes({ ...f, question: 'how much water', log });
  assert.deepEqual([by, why], ['tool', '']);
  assert.deepEqual(notes.map((note) => [path.relative(f.dir, note.path).replace(/\\/g, '/'), note.title, note.about, note.lines]), [
    ['watering-the-garden.md', 'Watering', 'How much water', [{ n: 4, text: '---' }, { n: 2, text: 'title: Watering' }]],
    ['old/pump.md', 'old/pump.md', 'SUPERSEDED: do not act on it. The pump is posted by the shed. It pumps water.', [{ n: 1, text: '# The pump' }]],
    ['my notes.md', 'my notes.md', 'Nothing here.', [{ n: 3, text: 'Nothing here.' }]],
  ]);
});

test('the question is one argument, whatever is in it, and runs in the folder without colors', async (t) => {
  const f = folder(t, '%Q|%CWD|%COLOR');
  for (const question of ['--help', '-x; echo "a" & del $HOME `ls` %PATH% ^| \'b\' \\', 'two\nlines\u0000 of it', 'größer 完了']) {
    const [, asked, cwd, color] = /^(".*")\|([^|]*)\|(.*)$/s.exec(await f.run(question));
    assert.equal(JSON.parse(asked), ' ' + question.replace(/[\s\0]+/g, ' ').trim());
    assert.deepEqual([cwd, color], [path.basename(f.dir), '1']);
  }
});

test('a tool that fails, takes too long or prints too much: the own search stands in, and why is said', async (t) => {
  const f = folder(t, 'exit 2');
  const found = await findNotes({ ...f, question: 'Where is the pump posted?', log });
  assert.deepEqual([found.by, found.why], ['app', 'The search tool of this folder failed (exit code 2). Switchboard looked itself.']);
  assert.equal(found.notes[0].title, 'old/pump.md');
  f.put('_kb/kb.py', 'wait');
  let at = 0;
  await assert.rejects(f.run('water', { now: () => (at++ ? 0 : -14_500) }), { message: 'The search tool of this folder took too long.' });
  f.put('_kb/kb.py', 'x'.repeat(600 * 1024));
  await assert.rejects(f.run('water'), { message: 'The search tool of this folder printed too much.' });
  await assert.rejects(f.run('water', { programs: [] }), (err) => err instanceof ToolFailed && /Python was not found/.test(err.message));
  await assert.rejects(f.run('water', { programs: [{ file: path.join(f.dir, 'gone.exe'), before: [] }] }), { message: 'The search tool of this folder could not be started.' });
  f.put('_kb/kb.py', 'fine');
  assert.equal(await f.run('water', { programs: [{ file: path.join(f.dir, 'gone.exe'), before: [] }, { file: process.execPath, before: [STANDIN] }] }), 'fine', 'the second Python');
});

test('nothing of the question is in what is logged or said when it goes wrong', async (t) => {
  const f = folder(t, 'exit 1');
  log.lines = [];
  const found = await findNotes({ ...f, question: 'secretword', log });
  assert.doesNotMatch(JSON.stringify([log.lines, found.why]), /secretword/);
});

test('without a tool: the words that say something, the title before the text, the best line first', async (t) => {
  const f = folder(t);
  const found = await findNotes({ ...f, run: null, question: 'How often do the plants get water in the morning?', log });
  assert.deepEqual([found.by, found.why], ['app', '']);
  assert.deepEqual(found.notes.map((note) => note.title), ['Watering', 'old/pump.md']);
  assert.deepEqual(found.notes[0].lines[0], { n: 7, text: 'Every morning the plants get two cans of water.' });
  assert.deepEqual((await findNotes({ ...f, run: null, question: 'zebra', log })).notes, []);
  assert.deepEqual(searchWords('Why is the "posting" posted?'), ['post']);
});

test('what a note says of itself', () => {
  assert.deepEqual(aboutOf(['---', 'title: \'A\'', 'description: b', '---', '# C']), { title: 'A', about: 'b', body: 5 });
  assert.deepEqual(aboutOf(['# C', '', '- a list', 'The text.']), { title: '', about: 'The text.', body: 1 });
  assert.equal(aboutOf(['---', 'description: >-', '  x', '---', 'Text']).about, 'Text');
  assert.deepEqual(aboutOf(['---', 'never closed']), { title: '', about: 'never closed', body: 1 });
});

test('Python is taken from PATH by its full path, never from the folder it runs in', () => {
  const isThere = (file) => /python\.exe$|py\.exe$|\/opt\/bin\/python3$/i.test(file);
  const look = (file) => { if (!isThere(file)) throw new Error('ENOENT'); return { isFile: () => true, isSymbolicLink: () => false }; };
  const files = { existsSync: isThere, statSync: look, lstatSync: look };
  assert.deepEqual(pythons({ platform: 'win32', env: { Path: '.;C:\\Py' }, files }), [{ file: 'C:\\Py\\python.exe', before: [] }, { file: 'C:\\Py\\py.exe', before: ['-3'] }]);
  assert.deepEqual(pythons({ platform: 'linux', env: { PATH: '.:bin:/opt/bin' }, files }), [{ file: '/opt/bin/python3', before: [] }]);
  assert.deepEqual(pythons({ platform: 'win32', env: {}, files }), []);
});

test('a tool is a file that lies in the folder, not a link that leads out of it', async (t) => {
  const f = folder(t);
  assert.equal(await toolOf(f.dir), null);
  const other = folder(t, 'x');
  fs.symlinkSync(path.join(other.dir, '_kb'), path.join(f.dir, '_kb'), 'junction');
  assert.equal(await toolOf(f.dir), null);
  assert.equal(await toolOf(other.dir), path.join(other.dir, '_kb', 'kb.py'));
});
