'use strict';
// token-usage-moved.js, sameFile(): is the file at the new path the one the old
// row was made from? The rows themselves are joined in test/token-usage-db.test.js
// and, with real renames, in test/token-usage-e2e.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { sameFile } = require('../token-usage-moved');
const { scanTranscript } = require('../token-usage-parse');

const NAME = '11111111-1111-4111-8111-111111111111.jsonl';
const LINE = '{"type":"user","message":{"content":"first prompt"}}\n';

function setup(t, body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'token-usage-moved-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(path.join(root, 'old'));
  fs.mkdirSync(path.join(root, 'new'));
  const from = path.join(root, 'old', NAME);
  fs.writeFileSync(from, body);
  const row = scanTranscript(from, null, root).fileRow;
  return { from, to: path.join(root, 'new', NAME), pair: { sameHead: 0, oldSize: row.size, oldHead: row.head_hash } };
}

test('a short file that grew after it was moved is still the same file', (t) => {
  const { from, to, pair } = setup(t, LINE);
  fs.renameSync(from, to);
  assert.equal(sameFile(pair, to), true);
  fs.appendFileSync(to, LINE.repeat(200));             // past the head window
  assert.equal(sameFile(pair, to), true);
});

test('a copy, a rewritten file, a shorter file and no file are not', (t) => {
  const { from, to, pair } = setup(t, LINE);
  fs.copyFileSync(from, to);
  fs.appendFileSync(to, LINE);
  assert.equal(sameFile(pair, to), false, 'same bytes, another file');
  fs.unlinkSync(to);
  assert.equal(sameFile(pair, to), false, 'nothing there');
  fs.renameSync(from, to);
  fs.writeFileSync(to, LINE.replace('first', 'other') + LINE);
  assert.equal(sameFile(pair, to), false, 'other bytes in the same file');
  fs.writeFileSync(to, '{}\n');
  assert.equal(sameFile(pair, to), false, 'shorter than what was scanned');
});

test('equal head hashes need no look at the disk', () => {
  assert.equal(sameFile({ sameHead: 1 }, path.join(os.tmpdir(), 'token-usage-moved-none', NAME)), true);
});
