'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { pasteLines } = require('../paste-lines');
const { cut } = require('../test-support/source-cut');
const { createPtyGuard } = require('../pty-guard');

const paste = (text) => `\x1b[200~${text}\x1b[201~`;
const claude = { isPlainTerminal: false, platform: 'win32' };

test('a paste of several lines reaches claude on Windows with line feeds, so none of them sends it', () => {
  assert.equal(pasteLines(paste('one\rtwo\r\rthree'), claude), paste('one\ntwo\n\nthree'));
  assert.equal(pasteLines(paste('one\r\ntwo'), claude), paste('one\ntwo'));
});

test('everything else is written as it is: keys, a paste into a shell, other systems', () => {
  for (const data of ['\r', 'one\rtwo', '\x1b[200~half\r', 'half\r\x1b[201~', undefined]) assert.equal(pasteLines(data, claude), data);
  const text = paste('one\rtwo');
  assert.equal(pasteLines(text, { ...claude, isPlainTerminal: true }), text);
  for (const platform of ['linux', 'darwin']) assert.equal(pasteLines(text, { ...claude, platform }), text);
});

test('pty-guard.js writes what it makes of the text, and main.js hands it in', () => {
  const guard = createPtyGuard({ log: { warn() {}, error() {} }, shape: pasteLines });
  const written = (isPlainTerminal) => {
    const out = [];
    guard.write({ pty: { write: (data) => out.push(data) }, isPlainTerminal }, paste('one\rtwo'));
    return out;
  };
  assert.deepEqual(written(true), [paste('one\rtwo')]);
  assert.deepEqual(written(false), [paste(process.platform === 'win32' ? 'one\ntwo' : 'one\rtwo')]);
  assert.match(cut('main.js', 'const ptyGuard = createPtyGuard({', '// Shell profiles'), /shape: require\('\.\/paste-lines'\)\.pasteLines,/);
});
