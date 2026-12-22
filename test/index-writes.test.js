'use strict';
// What session-cache.js leaves in the database when a write fails half way, a transcript cannot be
// looked at, or its conversation is gone: nothing may stay wrong once the cause is over.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { projectsFolder } = require('../test-support/projects-folder');

const FOLDER = '-w-app', CWD = '/w/app';

/** The next call of one database function throws, as with a database that is in use. Returns the table it is on. */
function failOnce(p, name) {
  const real = p.db[name];
  let failed = false;
  p.db[name] = (...args) => {
    if (!failed) { failed = true; throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }); }
    return real(...args);
  };
  p.reboot();
}

for (const name of ['upsertSearchEntries', 'setName']) {
  test(`a transcript is not taken for indexed when ${name} failed`, (t) => {
    const p = projectsFolder(t);
    p.session(FOLDER, 's1', CWD);
    p.list();
    p.append(FOLDER, 's1', { type: 'custom-title', customTitle: 'Typed' }, { type: 'user', cwd: CWD, message: { content: 'needle' } });
    failOnce(p, name);
    assert.throws(() => p.cache.refreshFolder(FOLDER), /locked/);
    p.cache.refreshFolder(FOLDER);
    assert.equal(p.db.getMeta('s1')?.name, 'Typed');
    assert.match(p.db.search.get('s1').title, /^Typed /);
    assert.match(p.db.rows.get('s1').textContent, /needle/);
  });
}

test('a deleted transcript whose search row could not be deleted is deleted at the next look', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD);
  p.session(FOLDER, 's2', CWD);
  p.list();
  fs.unlinkSync(p.file(FOLDER, 's1'));
  failOnce(p, 'deleteSearchSession');
  assert.throws(() => p.cache.refreshFolder(FOLDER), /locked/);
  p.cache.refreshFolder(FOLDER);
  assert.deepEqual([...p.db.rows.keys()], ['s2']);
  assert.deepEqual([...p.db.search.keys()], ['s2']);
});

test('sessions leave the list when their transcripts and their project directory are gone, and the folder stays', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD); // CWD is on no disk
  assert.deepEqual(p.list(), { [CWD]: ['s1'] });
  fs.unlinkSync(p.file(FOLDER, 's1'));
  p.cache.refreshFolder(FOLDER, new Set(['s1']));
  assert.deepEqual(p.list(), {});
  assert.equal(p.db.search.size, 0);
});

test('a session leaves the list when its transcript was replaced by one without a conversation', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD);
  p.session(FOLDER, 's2', CWD);
  p.list();
  fs.writeFileSync(p.file(FOLDER, 's1'), '');
  p.append(FOLDER, 's1', { type: 'mode', cwd: CWD });
  p.cache.refreshFolder(FOLDER, new Set(['s1']));
  assert.deepEqual(p.list(), { [CWD]: ['s2'] });
  assert.deepEqual([...p.db.search.keys()], ['s2']);
});

test('a session stays when its transcript cannot be read or changes while it is read', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD);
  p.list();
  p.append(FOLDER, 's1', { type: 'user', cwd: CWD, message: { content: 'more' } });
  const real = fs.fstatSync;
  let calls = 0;
  // The second look at the open file finds it shorter.
  const mock = t.mock.method(fs, 'fstatSync', (...args) => {
    const stat = real(...args);
    if (++calls === 2) stat.size = 1;
    return stat;
  });
  p.cache.refreshFolder(FOLDER);
  mock.mock.restore();
  assert.ok(calls >= 2);
  assert.ok(p.db.rows.has('s1'));
  p.list();
  assert.match(p.db.rows.get('s1').textContent, /more/, 'read again, though nothing was written since');
});

test('a transcript that could not be looked at is looked at again, also when a newer one was indexed', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 'older', CWD);
  p.session(FOLDER, 'newer', CWD);
  p.list();
  p.reboot(); // the app was closed while both went on
  p.append(FOLDER, 'older', { type: 'user', cwd: CWD, message: { content: 'missed' } });
  p.append(FOLDER, 'newer', { type: 'user', cwd: CWD, message: { content: 'seen' } });
  const real = fs.statSync;
  const mock = t.mock.method(fs, 'statSync', (file, ...rest) => {
    if (String(file) === p.file(FOLDER, 'older')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real(file, ...rest);
  });
  p.list();
  mock.mock.restore();
  assert.match(p.db.rows.get('newer').textContent, /seen/);
  assert.doesNotMatch(p.db.rows.get('older').textContent, /missed/);
  p.list();
  assert.match(p.db.rows.get('older').textContent, /missed/);
});

test('a name given while the full scan is written stays, in the list and in search', async (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD);
  p.append(FOLDER, 's1', { type: 'custom-title', customTitle: 'Typed' });
  const real = p.db.upsertSearchEntries;
  p.db.upsertSearchEntries = (list) => { real(list); p.db.setName('s1', 'Mine'); };
  p.reboot();
  await p.scan();
  assert.equal(p.db.getMeta('s1').name, 'Mine');
});

test('a full scan whose last step failed is made again, as the status line says', { timeout: 5000 }, async (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 's1', CWD);
  t.mock.method(console, 'error', () => {});
  failOnce(p, 'keepSearchEntries');
  p.reboot({ scanAgainMs: 20 });
  const awake = setInterval(() => {}, 1000); // the app's timer keeps no process alive
  try { await p.scan(); } finally { clearInterval(awake); }
  assert.equal(p.db.settings.sessionScanWanted, false);
});

test('a transcript dated next year, from a wrong clock, does not hide what changed since beside it', (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 'ahead', CWD);
  p.session(FOLDER, 's1', CWD);
  const nextYear = Date.now() / 1000 + 365 * 86400;
  fs.utimesSync(p.file(FOLDER, 'ahead'), nextYear, nextYear);
  p.list();
  p.reboot(); // the app was closed while the session went on
  p.append(FOLDER, 's1', { type: 'user', cwd: CWD, message: { content: 'missed' } });
  p.list();
  assert.match(p.db.rows.get('s1').textContent, /missed/);
  const opened = t.mock.method(fs, 'readdirSync');
  p.list();
  assert.equal(opened.mock.calls.filter((call) => String(call.arguments[0]).endsWith(FOLDER)).length, 1, 'only the look at its times: it is not refreshed at every check');
});

test('sessions an older version left in the list that way leave it after the update, one whose transcript is there stays', async (t) => {
  const p = projectsFolder(t);
  p.session(FOLDER, 'gone', CWD);
  p.append(FOLDER, 'here', { type: 'user', message: { content: 'names no directory' } });
  p.list();
  assert.ok(p.db.rows.has('here') && p.db.rows.has('gone'));
  fs.unlinkSync(p.file(FOLDER, 'gone'));
  p.db.setFolderMeta(FOLDER, null, Date.now() + 3600000); // as the older version left it
  p.reboot();
  await p.scan();
  assert.deepEqual([...p.db.rows.keys()], ['here']);
  assert.deepEqual([...p.db.search.keys()], ['here']);
});
