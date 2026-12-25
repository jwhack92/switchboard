'use strict';
// What a workflow says of itself, out of its script (workflow-script.js): read, never run.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { metaOf, readScript, isLocalScript, HEAD_BYTES } = require('../workflow-script');

const phasesOf = (script) => metaOf(script).phases.map(({ title, detail }) => [title, detail]);

test('description and phases, in quotes of any kind, with comments, trailing commas and what is not asked for', () => {
  const script = `// A workflow.
export const meta = {
  name: 'review', /* } */ 'description': "It\\'s for \\"all\\" files\\u0021 \\x41\\u{1F600}",
  // phases: [{ title: 'Not this' }],
  whenToUse: { a: [1, 2, { b: '}' }], c: /x/ },
  phases: [
    { title: 'Look', detail: \`one agent
per file\`, model: 'opus' },
    { title: "Judge", },
  ],
};
const other = { description: 'no' };`;
  assert.deepEqual(metaOf(script), { name: 'review', description: 'It\'s for "all" files! A\u{1F600}', phases: [{ title: 'Look', detail: 'one agent\nper file' }, { title: 'Judge', detail: '' }] });
});

test('a text in pieces is one text, and what has to be computed is left out alone', () => {
  assert.equal(metaOf("export const meta = { description: 'one ' +\n 'two ' + \"three\", phases: [] }").description, 'one two three');
  const script = "export const meta = { description: `for ${count({ a: '`' })} files`, phases: [{ title: NAMES[0] }, ...more, { title: 'Look', detail: 'x' + y }, { title: 'a', detail: f('b', \"}\") }, { title: 'End' }] }";
  assert.deepEqual([metaOf(script).description, phasesOf(script)], ['', [['Look', ''], ['a', ''], ['End', '']]]);
  assert.deepEqual(phasesOf("export const meta = { phases: LIST, description: 'x' }"), []);
});

test('nothing in it is run', () => {
  globalThis.ran = 0;
  for (const code of ['ran++', '(() => { globalThis.ran = 1; })()', '`${globalThis.ran = 1}`', '{ get title() { globalThis.ran = 1; } }']) {
    assert.deepEqual(metaOf(`export const meta = { description: ${code}, phases: [${code}] }`), { name: '', description: '', phases: [] });
  }
  assert.equal(globalThis.ran, 0);
  delete globalThis.ran;
  const words = metaOf("export const meta = { __proto__: { description: 'no' }, constructor: 'x', phases: [{ title: '__proto__' }] }");
  assert.deepEqual([words.description, words.phases, {}.description], ['', [{ title: '__proto__', detail: '' }], undefined]);
});

test('a script that is cut, broken or something else ends, with what was there', () => {
  assert.deepEqual(metaOf("export const meta = { description: 'All', phases: [{ title: 'Look' }, { title: 'Jud"), { name: '', description: 'All', phases: [{ title: 'Look', detail: '' }] });
  for (const odd of ['', null, 7, 'export const meta = make()', 'export const meta = {', 'export const meta = { ) ] , : }', "export const meta = { 'a", 'export const meta = { a: `${', `export const meta = ${'{ a: ['.repeat(3000)}`, `export const meta = { a: ${'('.repeat(9000)}`]) {
    assert.deepEqual(metaOf(odd), { name: '', description: '', phases: [] }, String(odd).slice(0, 40));
  }
  assert.equal(metaOf(`export const meta = { a: '${'x'.repeat(HEAD_BYTES)}', description: 'behind it' }`).description, '');
});

test('only a script on a drive of this computer is read', () => {
  for (const file of ['C:\\work\\a.js', 'c:/work/a.workflow.js']) assert.equal(isLocalScript(file, 'win32'), true, file);
  for (const file of ['\\\\server\\share\\a.js', '//server/share/a.js', '\\\\?\\C:\\a.js', '\\\\.\\pipe\\a.js', 'C:\\\\server\\a.js', 'C:a.js', '\\a.js', 'a.js', '..\\a.js', 'C:\\a.txt', 'C:\\a.txt:b.js', 'C:\\a\0.js', '', null, { length: 3 }]) {
    assert.equal(isLocalScript(file, 'win32'), false, String(file));
  }
  assert.deepEqual(['/work/a.js', '//server/a.js', 'work/a.js'].map((file) => isLocalScript(file, 'linux')), [true, false, false]);
});

test('no other computer, no folder and no large file is opened', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-workflow-script-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, text) => { const file = path.join(dir, name); fs.writeFileSync(file, text); return file; };
  assert.equal(readScript(put('a.js', 'const a = 1;')), 'const a = 1;');
  assert.equal(readScript(put('long.js', 'x'.repeat(HEAD_BYTES * 3))).length, HEAD_BYTES);
  assert.equal(readScript(put('huge.js', 'x'.repeat(1024 * 1024 + 1))), '');
  fs.mkdirSync(path.join(dir, 'folder.js'));
  assert.equal(readScript(path.join(dir, 'folder.js')), '');
  const asked = [];
  for (const name of ['lstatSync', 'openSync']) t.mock.method(fs, name, (file) => { asked.push(file); throw new Error('asked'); });
  assert.equal(readScript('\\\\server\\share\\a.js'), '');
  assert.equal(readScript('//server/share/a.js'), '');
  assert.deepEqual(asked, []);
});

test('texts within texts, however deep, do not end the reading', () => {
  const script = `export const meta = { description: 'All', x: ${'`${'.repeat(5400)}`;
  assert.equal(metaOf(script).description, 'All');
});
