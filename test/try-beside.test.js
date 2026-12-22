'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { quieten } = require('../scripts/try-beside');

test('the copy for a try starts no scheduled task, reopens nothing and keeps the other settings', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE schedules (id TEXT, enabled INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  db.exec("INSERT INTO schedules VALUES ('a', 1), ('b', 0)");
  db.prepare("INSERT INTO settings VALUES ('global', ?)").run(JSON.stringify({ sidebarWidth: 300, restoreOnStartup: 'auto', windowLayout: [1], keepCopiesGb: 2 }));
  quieten(db);
  assert.equal(db.prepare('SELECT sum(enabled) n FROM schedules').get().n, 0);
  assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'global'").get().value), { sidebarWidth: 300, restoreOnStartup: 'off', keepCopiesGb: 0 });
  db.close();
});

test('data without settings can be copied too', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE schedules (id TEXT, enabled INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
  quieten(db);
  assert.equal(JSON.parse(db.prepare('SELECT value FROM settings').get().value).restoreOnStartup, 'off');
  db.close();
});
