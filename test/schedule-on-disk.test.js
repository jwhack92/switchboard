'use strict';
// What a power cut must not take (onDisk in db.js), in the real db.js, in the
// Electron binary run as Node, on a data folder of its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const APP_DIR = path.join(__dirname, '..');

test('a run, a change and a deletion of a task wait for the disk, and only those', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-on-disk-'));
  try {
    const r = spawnSync(require('electron'), ['-e', `
      const db = require('./db.js');
      const Database = require('better-sqlite3');
      const said = [], pragma = Database.prototype.pragma;
      Database.prototype.pragma = function (text, ...rest) { if (/synchronous/.test(text)) said.push(text.split('= ')[1]); return pragma.call(this, text, ...rest); };
      db.insertSchedule({ id: 'a', name: 'a', prompt: 'p', every: 'day', cwd: '/p', created: '2026-01-01T00:00:00.000Z' });
      const others = said.splice(0).length;
      db.recordScheduleRun('a', 's', '2026-01-02T00:00:00.000Z');
      db.updateSchedule('a', { enabled: false });
      const row = db.getSchedule('a');
      db.deleteSchedule('a');
      console.log(JSON.stringify({ others, said, row: [row.lastRunAt, row.lastSessionId, row.enabled], left: db.listSchedules().length }));
      db.closeDb();
    `], { cwd: APP_DIR, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').pop()), {
      others: 0, said: ['FULL', 'NORMAL', 'FULL', 'NORMAL', 'FULL', 'NORMAL'], row: ['2026-01-02T00:00:00.000Z', 's', 0], left: 0,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
