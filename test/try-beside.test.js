'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { quieten, removeCopy } = require('../scripts/try-beside');

test('the copy for a try starts no scheduled task, reopens nothing and keeps the other settings', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE schedules (id TEXT, enabled INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  db.exec("INSERT INTO schedules VALUES ('a', 1), ('b', 0)");
  db.prepare("INSERT INTO settings VALUES ('global', ?)").run(JSON.stringify({ sidebarWidth: 300, restoreOnStartup: 'auto', windowLayout: [1], keepCopiesGb: 2, everywhereKey: 'Ctrl+Alt+J', answerKey: 'Ctrl+Alt+K', trayIcon: true, pullChecks: true }));
  quieten(db);
  assert.equal(db.prepare('SELECT sum(enabled) n FROM schedules').get().n, 0);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'global'").get().value), { sidebarWidth: 300, restoreOnStartup: 'off', keepCopiesGb: 0, everywhereKey: '', answerKey: '', trayIcon: false, pullChecks: false });
  db.close();
});

test('data without settings can be copied too', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE schedules (id TEXT, enabled INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  quieten(db);
  assert.equal(JSON.parse(db.prepare('SELECT value FROM settings').get().value).restoreOnStartup, 'off');
  db.close();
});

test('a fresh copy does not take the old one away from an app that uses it', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-try-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const dir = path.join(root, 'try');
  fs.mkdirSync(path.join(dir, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'switchboard.db'), 'data');
  if (process.platform !== 'win32') { // there an open file keeps the folder
    const mark = path.join(dir, 'electron', 'SingletonLock');
    fs.symlinkSync(`some-computer-${process.pid}`, mark);
    assert.throws(() => removeCopy(dir), { code: 'EBUSY' });
    assert.equal(fs.readFileSync(path.join(dir, 'switchboard.db'), 'utf8'), 'data');
    fs.unlinkSync(mark);
    fs.symlinkSync('some-computer-2147483646', mark); // left by a crash
  }
  removeCopy(dir);
  assert.deepEqual(fs.readdirSync(root), []);
  removeCopy(dir);
});
