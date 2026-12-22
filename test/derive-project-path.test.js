'use strict';
// Which project a transcript folder belongs to, and how little of it is read to find out.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { deriveProjectPath } = require('../derive-project-path');

const CWD = 'C:\\work\\demo';

function folderWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-derive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

test('deriveProjectPath reads only the start of a large transcript', (t) => {
  const filler = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(1000) } }) + '\n';
  const dir = folderWith(t, { 'a.jsonl': JSON.stringify({ type: 'user', cwd: CWD }) + '\n' + filler.repeat(4000) });

  let bytes = 0;
  const { readSync, readFileSync } = fs;
  t.mock.method(fs, 'readSync', (...args) => { const n = readSync(...args); bytes += n; return n; });
  t.mock.method(fs, 'readFileSync', (...args) => { const r = readFileSync(...args); bytes += r.length; return r; });
  assert.equal(deriveProjectPath(dir), CWD);
  assert.ok(bytes > 0 && bytes <= 512 * 1024, `read ${bytes} bytes of a 4 MB transcript`);
});

test('deriveProjectPath finds a cwd after bad lines, lines that only mention one, and on a last line with no newline', (t) => {
  const dir = folderWith(t, {
    'a.jsonl': '{"cwd": broken\n\n' + JSON.stringify({ type: 'user', message: { content: '"cwd"', cwd: 'nested' } }) + '\n'
      + JSON.stringify({ type: 'user', cwd: CWD }),
  });
  assert.equal(deriveProjectPath(dir), CWD);
});

test('deriveProjectPath goes on to the next transcript, then to the subagents, and answers null when nothing says', (t) => {
  const mute = JSON.stringify({ type: 'summary' }) + '\n';
  const says = JSON.stringify({ type: 'user', cwd: CWD }) + '\n';
  assert.equal(deriveProjectPath(folderWith(t, { 'a.jsonl': mute, 'b.jsonl': says })), CWD);
  assert.equal(deriveProjectPath(folderWith(t, { 'a.jsonl': '', 's1/subagents/agent-1.jsonl': says })), CWD);
  assert.equal(deriveProjectPath(folderWith(t, { 'a.jsonl': mute, 'memory/MEMORY.md': 'cwd' })), null);
  assert.equal(deriveProjectPath(path.join(os.tmpdir(), 'sb-derive-not-there')), null);
});
