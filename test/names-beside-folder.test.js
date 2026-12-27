'use strict';
// "REPORT.md and Known knots of a pier.xlsx, both in C:\work\reports": a name without
// a folder is looked for where the text around it says. In the terminal, over the rows
// that Claude Code broke (public/terminal-links.js, cut-rows.js), on the disk
// (terminal-file-links.js), and in messages and notes (text-refs.js, file-refs.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Terminal } = require('@xterm/xterm');
const { createFileLinkProvider, findReadings, placesNamed } = require('../public/terminal-links');
const { resolveFileReferences } = require('../terminal-file-links');

const DIR = 'C:\\work\\harbor-shop\\tools\\ropes\\spring-inspection-of-ropes-20260224';
const REPORT = `${DIR}\\REPORT.md`;
const BOOK = `${DIR}\\Known knots of a pier.xlsx`;
const SAID = `I updated REPORT.md and Known knots of a pier.xlsx, both in ${DIR}. The totals are the same: 12 ropes that are to be replaced now, 7 in summer and 90 that last another year.`;
const BASE = 'C:\\work\\harbor-shop\\tools\\general';

/** A disk with these files and their folders. */
function disk(...files) {
  const kinds = new Map();
  for (const file of files) {
    kinds.set(file.toLowerCase(), 'file');
    for (let dir = path.win32.dirname(file); !kinds.has(dir.toLowerCase()); dir = path.win32.dirname(dir)) kinds.set(dir.toLowerCase(), 'folder');
  }
  const asked = [];
  return {
    asked, platform: 'win32', home: 'C:\\home', realpath: async (file) => file,
    stat: async (file) => {
      asked.push(file);
      const kind = kinds.get(file.toLowerCase().replace(/(?<!:)\\$/, ''));
      if (!kind) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return { isFile: () => kind === 'file', isDirectory: () => kind === 'folder' };
    },
  };
}

/** Rows as Claude Code writes them: broken at spaces, a word that is too long in pieces, with an indent. */
function broken(text, cols, first = '\u25cf ') {
  const width = cols - 4;
  const rows = [''];
  for (let word of text.split(' ')) {
    if (rows.at(-1) && rows.at(-1).length + 1 + word.length > width) rows.push('');
    for (; word.length > width; word = word.slice(width)) { rows[rows.length - 1] = word.slice(0, width); rows.push(''); }
    rows.push([rows.pop(), word].filter(Boolean).join(' '));
  }
  return rows.map((row, i) => (i ? '  ' : first) + row);
}

/** { text of a link: where it leads } of all rows. */
async function linksOn(t, cols, rows, files, options) {
  const terminal = new Terminal({ cols, rows: 40, allowProposedApi: true });
  const opened = [];
  const provider = createFileLinkProvider(terminal, {
    getSession: () => ({ sessionId: 's' }), getContext: () => ({ sessionId: 's' }),
    openFile: (_id, filePath) => opened.push(filePath), chooseFile: (_event, answer) => opened.push(answer.choices.map((one) => one.filePath)),
    resolve: (references, context) => resolveFileReferences(references, { bases: [BASE], near: context.near, around: context.around, ...files, ...options }),
  });
  t.after(() => { provider.dispose(); terminal.dispose(); });
  await new Promise((done) => terminal.write(rows.join('\r\n'), done));
  const found = {};
  for (let y = 1; y <= rows.length; y++) {
    // The first answer can be that of the full paths alone, when the computer is busy.
    let links;
    await new Promise((done) => { provider.provideLinks(y, (list) => { links = list; }).then(done); });
    for (const link of links) { link.activate({}); found[link.text] = opened.pop(); }
  }
  return found;
}

test('both names lead into the folder at the end of the sentence, however wide the terminal is', async (t) => {
  const files = disk(REPORT, BOOK, `${BASE}\\REPORT.md`);
  for (const cols of [40, 58, 70, 78, 100, 101, 104, 120, 200]) {
    assert.deepEqual(await linksOn(t, cols, broken(SAID, cols), files),
      { 'REPORT.md': REPORT, 'Known knots of a pier.xlsx': BOOK, [DIR]: DIR }, `${cols} columns`);
  }
});

test('a name with spaces over two rows is one link with both parts', async (t) => {
  const terminal = new Terminal({ cols: 46, rows: 10, allowProposedApi: true });
  const provider = createFileLinkProvider(terminal, { getSession: () => ({}), openFile() {},
    resolve: async (references) => references.map((one) => (one === 'Known knots of a pier.xlsx' ? { filePath: BOOK } : null)) });
  t.after(() => { provider.dispose(); terminal.dispose(); });
  await new Promise((done) => terminal.write('\u25cf It is all in tools/a now, in Known knots\r\n  of a pier.xlsx and nowhere else.', done));
  for (const y of [1, 2]) {
    const [link] = await new Promise((done) => provider.provideLinks(y, done));
    assert.deepEqual(link.range, { start: { x: 32, y: 1 }, end: { x: 16, y: 2 } }, `row ${y}`);
  }
});

test('a row with room left, an empty row and a new line of a list end the paragraph', async (t) => {
  const { paragraphOf } = require('../public/cut-rows');
  const terminal = new Terminal({ cols: 30, rows: 12, allowProposedApi: true });
  t.after(() => terminal.dispose());
  const rows = ['\u25cf The first.', '  This one goes on over the', '  edge here.', '', '  - a point that is long too', '  - another point'];
  await new Promise((done) => terminal.write(rows.join('\r\n'), done));
  const texts = rows.map((_row, i) => paragraphOf(terminal, i + 1)?.text ?? null);
  assert.deepEqual(texts, ['\u25cf The first.', 'This one goes on over the edge here.', 'This one goes on over the edge here.', null, '- a point that is long too', '- another point']);
});

test('names in a list lie in the folder of the line above it', async (t) => {
  const rows = [`\u25cf Files are in ${DIR}:`, '', '  - REPORT.md', '  - Known knots of a pier.xlsx (new)'];
  const files = disk(REPORT, BOOK);
  assert.deepEqual(await linksOn(t, 120, rows, files), { [DIR]: DIR, 'REPORT.md': REPORT, 'Known knots of a pier.xlsx': BOOK });
});

test('a row in a long list of files costs little: the pointer goes over many of them', async (t) => {
  const terminal = new Terminal({ cols: 60, rows: 60, allowProposedApi: true });
  let asked = 0;
  const provider = createFileLinkProvider(terminal, { getSession: () => ({}), getContext: () => ({}), openFile() {},
    resolve: async (references) => { asked += references.length; return references.map(() => null); } });
  t.after(() => { provider.dispose(); terminal.dispose(); });
  const rows = Array.from({ length: 58 }, (_, i) => `node_modules/package-${i}/dist/very/long/path/to/some/file/${i}/index.d.ts`.slice(0, 60));
  await new Promise((done) => terminal.write(rows.join('\r\n'), done));
  const buffer = terminal.buffer.active;
  const real = buffer.getLine;
  let read = 0;
  Object.defineProperty(terminal.buffer, 'active', { value: new Proxy(buffer, { get: (target, name) => {
    if (name === 'getLine') return (at) => { read++; return real.call(target, at); };
    const value = Reflect.get(target, name, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } }) });
  await new Promise((done) => { provider.provideLinks(30, () => {}).then(done); });
  assert.ok(read > 0 && read < 250, `${read} rows were read`);
  assert.ok(asked < 200, `${asked} names were asked for`);
});

const one = async (reference, options) => (await resolveFileReferences([reference], { bases: [BASE], ...options }))[0];

test('the folder beside a name wins over those of the session, one further off only when it is not certain', async () => {
  const own = `${BASE}\\REPORT.md`;
  assert.deepEqual(await one('REPORT.md:12', { ...disk(REPORT, own), near: [`${DIR}\\`] }), { filePath: REPORT, line: 12, column: 1 });
  assert.deepEqual(await one('REPORT.md', { ...disk(REPORT, own), around: [DIR] }), { filePath: own });
  assert.deepEqual(await one('REPORT.md', { ...disk(REPORT), around: [DIR] }), { filePath: REPORT });
  const other = 'C:\\work\\other\\REPORT.md';
  const two = { bases: [BASE, 'C:\\work\\other'], ...disk(REPORT, own, other) };
  assert.equal((await one('REPORT.md', two)).choices.length, 2);
  assert.deepEqual(await one('REPORT.md', { ...two, around: [DIR] }), { filePath: REPORT });
  assert.deepEqual((await one('REPORT.md', { ...two, near: [DIR, 'C:\\work\\other'] })).choices.map(({ filePath }) => filePath), [REPORT, other], 'in both that are named: it asks');
  assert.deepEqual(await one('gone.md', { ...disk(REPORT), near: [DIR], around: [DIR] }), null);
});

test('a file stands for its folder, but one of the session does not take a name from it', async () => {
  const plan = `${DIR}\\PLAN.md`;
  assert.deepEqual(await one('PLAN.md', { ...disk(REPORT, plan, `${BASE}\\PLAN.md`), near: [REPORT] }), { filePath: plan });
  const [root, below] = [`${BASE}\\main.js`, `${BASE}\\public\\main.js`];
  const files = disk(root, below, `${BASE}\\public\\app.js`);
  assert.deepEqual(await one('main.js', { ...files, near: ['public/app.js'] }), { filePath: root });
  assert.deepEqual(await one('main.js', { ...files, near: ['public/'] }), { filePath: below }, 'a folder that is named does');
  assert.deepEqual(await one('util.js', { ...disk(`${BASE}\\public\\util.js`, `${BASE}\\public\\app.js`), near: ['public/app.js'] }), { filePath: `${BASE}\\public\\util.js` }, 'nothing else has it');
});

test('a name with a folder of its own is looked for below the one beside it, a link of a document is not', async () => {
  const code = 'C:\\work\\app\\src\\a.js';
  assert.deepEqual(await one('src/a.js', { ...disk(code), near: ['C:\\work\\app'] }), { filePath: code });
  assert.equal(await one('src/a.js', { ...disk(code), near: ['C:\\work\\app'], mode: 'link' }), null);
});

test('no place on the network is asked, and no more than twelve', async () => {
  const files = disk(REPORT);
  assert.equal(await one('REPORT.md', { ...files, near: ['\\\\server\\share', '//server/share', 'file://server/share', 5, null], around: 'C:\\work' }), null);
  assert.ok(files.asked.every((file) => file.startsWith(BASE) || file.startsWith(path.win32.dirname(BASE))), String(files.asked));
  const many = disk(REPORT);
  await one('gone.md', { ...many, bases: [], near: Array.from({ length: 40 }, (_, i) => `C:\\n${i}`) });
  assert.equal(many.asked.length, 12);
});

test('the places of a text are its folders and files with one, full paths first', () => {
  assert.deepEqual(placesNamed(findReadings('main.js in src/lib and C:\\work\\a.md')), ['C:\\work\\a.md', 'src/lib', 'src/lib and C:\\work\\a.md'], 'what may be a name with spaces last');
  const names = (text) => findReadings(text).map(({ reference }) => reference).filter((name) => name.includes(' '));
  assert.deepEqual(names('Open My Report.xlsx now'), ['Open My Report.xlsx', 'My Report.xlsx']);
  assert.deepEqual(names('they changed the plan in notes.md'), [], 'without a folder in the text only from a word like a title');
  assert.deepEqual(names('Done. See a.js and b.js, or C.js'), ['See a.js'], 'no name goes over another file or the end of a sentence');
});

test('main hands on what stands beside the names', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(source, /resolveFileReferences\(references, \{ \.\.\.options, near: context\?\.near, around: context\?\.around, names: fileNames \}\)/);
});

test('a workbook opens in its program at once, what the viewer shows and what could start something does not', async () => {
  const opened = [];
  const alerts = [];
  const window = { ICONS: {}, api: { openInDefaultProgram: async (file) => { opened.push(file); return { ok: file !== 'C:\\w\\bad.docx', error: 'No program is set.' }; } } };
  const context = vm.createContext({ window, setTimeout, console, alertDialog: async (text) => alerts.push(text) });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'file-menu.js'), 'utf8'), context);
  for (const name of ['a.md', 'a.pdf', 'a.png', 'a.xls', 'a.xlsm', 'a.exe', 'xlsx']) assert.equal(window.FileMenu.openedOutside(`C:\\w\\${name}`), false, name);
  assert.deepEqual(opened, []);
  assert.equal(await window.FileMenu.openedOutside(BOOK), true);
  assert.equal(await window.FileMenu.openedOutside('C:\\w\\bad.docx'), true);
  assert.deepEqual([opened, alerts], [[BOOK, 'C:\\w\\bad.docx'], ['No program is set.']]);
  const { SHOWN_TYPES } = require('../open-outside');
  for (const type of ['.xlsx', '.docx', '.pptx', '.heic', '.tif', '.tiff']) assert.ok(SHOWN_TYPES.has(type), `${type}: main opens it`);
});
