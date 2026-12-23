'use strict';
// token-usage-gone.js: is there still a file with exactly this name? Asked by
// the scan worker and by the store before a path is marked missing. On Windows
// and on most macOS volumes a path opens in any case, so a folder renamed only
// from C--myapp to C--MyApp looked as if both were there.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { isGone } = require('../token-usage-gone');

const REL = 'C--myapp/11111111-1111-4111-8111-111111111111.jsonl';
const ROOT = path.resolve('/projects');

// A disk that holds one file, `onDisk`, and opens it as REL or fails with `code`.
function disk({ onDisk = REL, code = null, realFails = false } = {}) {
  const realpathSync = () => { throw new Error('the JS realpath keeps the case it is given'); };
  realpathSync.native = (p) => {
    if (realFails) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return p === ROOT ? ROOT : path.resolve(ROOT, onDisk);
  };
  return {
    statSync() { if (code) throw Object.assign(new Error(code), { code }); return {}; },
    realpathSync,
  };
}

test('ENOENT is gone; any other failure is not', () => {
  assert.equal(isGone(disk({ code: 'ENOENT' }), ROOT, REL), true);
  for (const code of ['EACCES', 'EBUSY', 'EPERM', 'ENOTDIR']) assert.equal(isGone(disk({ code }), ROOT, REL), false, code);
});

test('a file that opens under this name but is stored in another case is gone under this name', () => {
  assert.equal(isGone(disk(), ROOT, REL), false);
  assert.equal(isGone(disk({ onDisk: REL.replace('myapp', 'MyApp') }), ROOT, REL), true);
});

test('a link to another folder, or a real name that cannot be read, is not gone', () => {
  assert.equal(isGone(disk({ onDisk: '../elsewhere/' + path.basename(REL) }), ROOT, REL), false);
  assert.equal(isGone(disk({ realFails: true }), ROOT, REL), false);
});

test('on the real disk: a folder renamed only in case', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'token-usage-gone-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(path.join(root, 'C--myapp'));
  fs.writeFileSync(path.join(root, REL), '{}\n');
  assert.equal(isGone(fs, root, REL), false);
  fs.renameSync(path.join(root, 'C--myapp'), path.join(root, 'C--MyApp'));
  assert.equal(isGone(fs, root, REL), true);
  assert.equal(isGone(fs, root, REL.replace('myapp', 'MyApp')), false);
});
