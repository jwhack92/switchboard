'use strict';
// memory-read.js: `read-memory` reads only a file the Memory tab listed.
// Plain node, a stubbed guard and a stubbed read; the last test puts the real
// panel-path guard behind it, as main.js does with memoryPaths.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { readMemoryFile } = require('../memory-read');
const { createPanelPathGuard } = require('../save-containment');

/** A log that keeps its warn lines. */
function logger() {
  const warns = [];
  return { warns, warn: (text) => warns.push(String(text)) };
}

/** A read that records what it was asked for. */
function reader(result) {
  const asked = [];
  return {
    asked,
    readFile(filePath) {
      asked.push(filePath);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

test('reads a .md file the guard allows', () => {
  const read = reader({ content: '# hi' });
  const out = readMemoryFile(path.join(os.tmpdir(), 'm.md'), { allows: () => true, readFile: read.readFile, log: logger() });
  assert.deepEqual(out, { content: '# hi' });
  assert.equal(read.asked.length, 1);
});

test('the guard decides, after path.resolve', () => {
  const input = path.join(os.tmpdir(), 'a', '..', 'm.md');
  const seen = [];
  readMemoryFile(input, { allows: (p) => { seen.push(p); return true; }, readFile: () => '', log: logger() });
  assert.deepEqual(seen, [path.resolve(input)]);
});

test('refuses a .md the guard does not hold, reads nothing and warns once', () => {
  const read = reader('secret');
  const log = logger();
  const input = path.join(os.tmpdir(), 'elsewhere', 'CLAUDE.md');
  const out = readMemoryFile(input, { allows: () => false, readFile: read.readFile, log });
  assert.deepEqual(out, { content: '', missing: true }, 'it is not there: an empty text would be taken for what it holds');
  assert.equal(read.asked.length, 0);
  assert.equal(log.warns.length, 1);
  assert.ok(log.warns[0].includes(path.resolve(input)), log.warns[0]);
});

test('one that is there and not in the list is an error, never an empty text', () => {
  const out = readMemoryFile(path.join(__dirname, '..', 'README.md'), { allows: () => false, log: logger() });
  assert.equal(out.content, '');
  assert.match(out.error, /not in the list of notes/);
  assert.equal(out.missing, undefined);
});

test('a file that is gone is told from one that is empty or cannot be read', () => {
  const read = (error) => readMemoryFile(path.join(os.tmpdir(), 'm.md'), { allows: () => true, readFile: reader(Object.assign(new Error('no'), { code: error })).readFile, log: logger() });
  assert.deepEqual(read('ENOENT'), { content: '', missing: true });
  // An editor must not open empty, as if nothing stood in it.
  assert.match(read('EBUSY').error, /could not be read \(EBUSY\)/);
  assert.equal(read('EACCES').content, '');
});

test('refuses a path that does not end in .md, even when allowed', () => {
  const read = reader('text');
  const out = readMemoryFile('C:/x/notes.txt', { allows: () => true, readFile: read.readFile, log: logger() });
  assert.match(out.error, /not in the list of notes/);
  assert.equal(read.asked.length, 0);
});

test('refuses a non-string without asking the guard', () => {
  for (const value of [undefined, 42, {}]) {
    let asked = 0;
    const out = readMemoryFile(value, { allows: () => { asked++; return true; }, readFile: () => 'x', log: logger() });
    assert.equal(out.content, '');
    assert.match(out.error, /not in the list of notes/);
    assert.equal(asked, 0);
  }
});

test('a read that throws gives empty text', () => {
  const gone = Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
  const out = readMemoryFile(path.join(os.tmpdir(), 'gone.md'), { allows: () => true, readFile: reader(gone).readFile, log: logger() });
  assert.deepEqual(out, { content: '', missing: true });
});

test('says when the file is not UTF-8, so that the viewer shows it read only', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-memory-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const filePath = path.join(dir, 'm.md');
  fs.writeFileSync(filePath, Buffer.from('F\xfc\xdfe\n', 'latin1'));
  assert.deepEqual(readMemoryFile(filePath, { allows: () => true }), { content: 'F\uFFFD\uFFFDe\n', notUtf8: true });
  fs.writeFileSync(filePath, 'F\u00fc\u00dfe\n');
  assert.deepEqual(readMemoryFile(filePath, { allows: () => true }), { content: 'F\u00fc\u00dfe\n' });
});

test('the real guard: a listed file is read under another letter case', { skip: process.platform !== 'win32' }, () => {
  const guard = createPanelPathGuard({ realpath: (p) => p, platform: 'win32' });
  guard.surface('C:\\Users\\a\\.claude\\CLAUDE.md');
  const out = readMemoryFile('c:\\users\\A\\.claude\\claude.md', { allows: guard.allows, readFile: () => ({ content: 'ok' }), log: logger() });
  assert.deepEqual(out, { content: 'ok' });
});
