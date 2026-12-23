'use strict';
// A setting that is put back: its key has to go out of the stored row, or it would never follow the
// global one again. db.js's real mergeSetting, under Electron run as Node. What the page sends:
// settings-panel.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_DIR = path.join(__dirname, '..');

test('mergeSetting: unset removes keys in the same write and keeps the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-unset-'));
  try {
    const code = `
      const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      db.setSetting('project:x', { permissionMode: 'plan', chrome: true, shellProfile: 'pwsh' });
      db.mergeSetting('project:x', { chrome: false }, ['permissionMode', 'neverThere']);
      console.log(JSON.stringify(db.getSetting('project:x')));
      db.mergeSetting('project:x', { worktree: true });
      console.log(JSON.stringify(db.getSetting('project:x')));
      db.closeDb();`;
    const r = spawnSync(require('electron'), ['-e', code], {
      cwd: APP_DIR, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir },
    });
    assert.equal(r.status, 0, r.stderr);
    const [first, second] = r.stdout.trim().split('\n').slice(-2).map((line) => JSON.parse(line));
    assert.deepEqual(first, { chrome: false, shellProfile: 'pwsh' });
    assert.deepEqual(second, { chrome: false, shellProfile: 'pwsh', worktree: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
