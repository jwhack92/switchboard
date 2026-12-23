'use strict';
// session-head.js: the first lines of a transcript, whole, without reading more
// of the file than asked for.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { headLines } = require('../session-head');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-session-head-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let files = 0;
function file(text) {
  const name = path.join(TMP, `${++files}.jsonl`);
  fs.writeFileSync(name, text);
  return name;
}
const read = (text, goOn = () => true, options = { block: 8 }) => [...headLines(file(text), goOn, options)];

test('session-head: lines come whole over the end of a block, signs of several bytes too; empty lines are left out', () => {
  assert.deepEqual(read('one\n\na line longer than two blocks\n\u00fc\u00e4\u00f6\u20ac\u00fc\u00e4\u00f6\nend\n'),
    ['one', 'a line longer than two blocks', '\u00fc\u00e4\u00f6\u20ac\u00fc\u00e4\u00f6', 'end']);
  assert.deepEqual(read(''), []);
  assert.deepEqual(read('1234567\n'), ['1234567'], 'a file that ends with its block');
});

test('session-head: a last line without a line break is given as it stands', () => {
  assert.deepEqual(read('one\nhalf a line that'), ['one', 'half a line that']);
});

test('session-head: when nobody wants more after a block, the line that was cut off is not given', () => {
  assert.deepEqual(read('one\ntwo and a good deal more\nthree\n', () => false), ['one']);
});

test('session-head: past the most it reads, the line that was cut off is not given', () => {
  assert.deepEqual(read('one\n' + 'x'.repeat(100) + '\nthree\n', () => true, { block: 8, most: 32 }), ['one']);
});

test('session-head: stopping early closes the file', () => {
  const name = file('one\ntwo\n');
  for (const line of headLines(name, () => true)) { assert.equal(line, 'one'); break; }
  fs.rmSync(name); // on Windows a file that is still open cannot be replaced or removed at once
  assert.equal(fs.existsSync(name), false);
});
