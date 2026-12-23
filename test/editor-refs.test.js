'use strict';
// public/editor-refs.js: the file that a name in an open text means, by F12 at
// the cursor and by Ctrl+click.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');
const EditorRefs = require('../public/editor-refs');

/** An editor with `text`, its cursor before the letter `at`; files: reference -> target. */
function editor(text, files = {}, at = 0) {
  const listeners = {};
  const page = { opened: [], said: [], calls: [], chosen: [], resolve: async (references) => references.map((one) => files[one] ?? null) };
  const contentDOM = { contains: () => true };
  page.panel = {
    filePath: '/w/log.txt', notice: { say: (words) => page.said.push(words) },
    editorEl: { addEventListener: (type, run) => { listeners[type] = run; } },
    editorView: { contentDOM, state: EditorState.create({ doc: text, selection: { anchor: at } }), coordsAtPos: () => ({ left: 5, bottom: 6 }), posAtCoords: ({ x }) => x },
  };
  EditorRefs.attach(page.panel, { open: (target) => page.opened.push(target), context: () => ({ fromFile: page.panel.filePath }), ui: {
    resolve: async (references, context) => { page.calls.push({ references, context }); return page.resolve(references); },
    chooseFile: (event, answer, open) => page.chosen.push({ answer, open }),
  } });
  page.fire = async (type, more) => {
    const event = { button: 0, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...more };
    listeners[type](event);
    await new Promise((done) => setImmediate(done));
    return event;
  };
  return page;
}

test('F12 opens the file at the cursor with its line, and says when there is none', async () => {
  const text = '10:00 ERROR src/a.js:7 failed\nplain words\nsee gone.js';
  const target = { filePath: '/w/src/a.js', line: 7, column: 1 };
  const page = editor(text, { 'src/a.js:7': target }, text.indexOf('a.js'));
  assert.ok((await page.fire('keydown', { key: 'F12' })).prevented);
  assert.deepEqual(page.opened, [target]);
  assert.deepEqual(page.calls[0].context, { fromFile: '/w/log.txt' });

  const words = editor(text, {}, text.indexOf('words'));
  await words.fire('keydown', { key: 'F12' });
  assert.deepEqual([words.said, words.calls], [['No file is named at the cursor.'], []]);
  const gone = editor(text, {}, text.indexOf('gone.js') + 2);
  await gone.fire('keydown', { key: 'F12' });
  assert.deepEqual(gone.said, ['No such file: gone.js']);
  assert.equal((await gone.fire('keydown', { key: 'F12', shiftKey: true })).prevented, false);
});

test('Ctrl+click on a name opens it; any other click is left to the editor', async () => {
  const page = editor('see a.js now', { 'a.js': { filePath: '/w/a.js' } });
  for (const more of [{ clientX: 5 }, { clientX: 10, ctrlKey: true }, { clientX: 5, ctrlKey: true, altKey: true }, { clientX: 5, ctrlKey: true, button: 2 }]) {
    assert.equal((await page.fire('mousedown', more)).prevented, false, JSON.stringify(more));
  }
  assert.equal(page.calls.length, 0);
  assert.ok((await page.fire('mousedown', { clientX: 5, ctrlKey: true })).prevented);
  assert.deepEqual(page.opened, [{ filePath: '/w/a.js' }]);
});

test('the name of a module finds its file beside the text, and the file before a folder', async () => {
  const text = "const a = require('./lib/a');";
  const file = { filePath: '/w/lib/a.ts' };
  const page = editor(text, { './lib/a': { filePath: '/w/lib/a', directory: true }, './lib/a.ts': file }, text.indexOf('lib'));
  await page.fire('keydown', { key: 'F12' });
  assert.deepEqual(page.opened, [file]);
  assert.equal(page.calls[0].context.mode, 'link');
  assert.ok(page.calls[0].references.length <= 32);
});

test('several files are asked about, and an answer for a text that is gone opens nothing', async () => {
  const answer = { choices: [{ filePath: '/a/x.js' }, { filePath: '/b/x.js' }] };
  const page = editor('x.js', { 'x.js': answer });
  await page.fire('keydown', { key: 'F12' });
  assert.equal(page.chosen[0].answer, answer);
  page.chosen[0].open(answer.choices[1]);
  assert.equal(page.opened[0].filePath, '/b/x.js');

  const late = editor('x.js', { 'x.js': { filePath: '/w/x.js' } });
  const pending = late.fire('keydown', { key: 'F12' });
  late.panel.filePath = '/w/other.txt';
  await pending;
  assert.deepEqual([late.opened, late.said], [[], []]);
});

test('a line without end is read around the cursor only', () => {
  const line = `${'x '.repeat(500000)}src/a.js${' y'.repeat(500000)}`;
  assert.deepEqual([...new Set(EditorRefs.readingsAt(line, 1000003))], ['src/a.js']);
});
