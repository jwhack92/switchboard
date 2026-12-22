'use strict';
// derive-project-path.js runs on the main thread for every folder a session
// writes in, so it must stop at the first directory it finds.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { deriveProjectPath } = require('../derive-project-path');

const line = (record) => JSON.stringify(record) + '\n';

/** A transcript folder with these files, removed after the test. */
function folder(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-derive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

/** Runs fn and counts the bytes read from disk, whichever way they are read. */
function bytesRead(t, fn) {
  let bytes = 0;
  const { readSync, readFileSync } = fs;
  t.mock.method(fs, 'readSync', (...args) => { const n = readSync(...args); bytes += n; return n; });
  t.mock.method(fs, 'readFileSync', (...args) => { const got = readFileSync(...args); bytes += got.length; return got; });
  const value = fn();
  t.mock.restoreAll();
  return { value, bytes };
}

test('a large transcript is read up to its first directory, not to its end', (t) => {
  const filler = line({ type: 'assistant', message: { content: 'x'.repeat(100000) } });
  const dir = folder(t, { 'a.jsonl': line({ type: 'user', cwd: '/w/app' }) + filler.repeat(80) });
  const { value, bytes } = bytesRead(t, () => deriveProjectPath(dir));
  assert.equal(value, '/w/app');
  assert.ok(bytes <= 256 * 1024, `one chunk, not the whole file (${bytes} bytes)`);
});

test('a directory after a record larger than a chunk is found, also when a character lies across the border', (t) => {
  for (const pad of [0, 1, 2]) {
    // Three bytes a character: one of the three paddings puts one on the border.
    const snapshot = line({ type: 'file-history-snapshot', data: 'y'.repeat(pad) + '\u6587'.repeat(100 * 1024) });
    const dir = folder(t, { 'a.jsonl': snapshot + line({ type: 'user', cwd: '/w/\u6587\u6863' }) });
    assert.equal(deriveProjectPath(dir), '/w/\u6587\u6863');
  }
  // And with the border inside the record that names the directory.
  const head = line({ type: 'mode', data: 'z'.repeat(256 * 1024 - 45) });
  const dir = folder(t, { 'a.jsonl': head + line({ type: 'user', cwd: '/w/' + '\u6863'.repeat(30) }) });
  assert.equal(deriveProjectPath(dir), '/w/' + '\u6863'.repeat(30));
});

test('a last line without a line break counts; torn lines and a directory that is no text do not', (t) => {
  assert.equal(deriveProjectPath(folder(t, { 'a.jsonl': '{"cwd":"/w/to\n' + line({ cwd: 7 }) + '{"type":"user","cwd":"/w/app"}' })), '/w/app');
  assert.equal(deriveProjectPath(folder(t, { 'a.jsonl': line({ type: 'user' }) + 'null\n', 'b.jsonl': '' })), null);
  assert.equal(deriveProjectPath(folder(t, {})), null);
});

test('a folder that holds only subagent transcripts still names its directory', (t) => {
  const dir = folder(t, { 'aaaa/subagents/agent-1.jsonl': line({ type: 'user', cwd: '/w/app' }) });
  assert.equal(deriveProjectPath(dir), '/w/app');
});

test('a directory that a message only mentions does not count', (t) => {
  const dir = folder(t, { 'a.jsonl': line({ type: 'user', message: { content: '"cwd"', cwd: '/w/nested' } }) + line({ type: 'user', cwd: '/w/app' }) });
  assert.equal(deriveProjectPath(dir), '/w/app');
});

test('the next transcript is asked when one names no directory; other files and a missing folder name none', (t) => {
  const mute = line({ type: 'summary' });
  assert.equal(deriveProjectPath(folder(t, { 'a.jsonl': mute, 'b.jsonl': line({ type: 'user', cwd: '/w/app' }) })), '/w/app');
  assert.equal(deriveProjectPath(folder(t, { 'a.jsonl': mute, 'memory/MEMORY.md': 'cwd' })), null);
  assert.equal(deriveProjectPath(path.join(os.tmpdir(), 'sb-derive-not-there')), null);
});

test('the harness answers with the same functions, not with copies', () => {
  const claude = require('../harnesses/claude'), shared = require('../derive-project-path');
  assert.equal(claude.deriveProjectPath, shared.deriveProjectPath);
  assert.equal(claude.resolveWorktreePath, shared.resolveWorktreePath);
});
