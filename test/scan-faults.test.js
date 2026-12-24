'use strict';
// What can go wrong around the scan of all transcripts (session-cache.js): no session may be
// missing afterwards that is on the disk, and none may stay that is not.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { projectsFolder } = require('../test-support/projects-folder');

/** Longer than a slice, so that the work stops at its next pause. */
const busy = () => { for (const end = performance.now() + 10; performance.now() < end;); };
const until = async (done, what) => {
  for (let i = 0; i < 1000; i++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('waited 10 s for ' + what);
};

test('a folder that is deleted after a crash in the middle of its rows leaves nothing behind', async (t) => {
  const h = projectsFolder(t);
  h.session('gone', 's1', '/gone');
  const { upsertCachedSessions } = h.db;
  let stored;
  const cut = new Promise((resolve) => { stored = resolve; });
  h.db.upsertCachedSessions = (rows) => { upsertCachedSessions(rows); busy(); h.cache.close(); stored(); };
  h.reboot();
  h.cache.populateCacheViaWorker();
  await cut;
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(h.db.rows.size, 1);

  h.db.upsertCachedSessions = upsertCachedSessions;
  fs.rmSync(path.join(h.root, 'gone'), { recursive: true });
  h.session('kept', 's2', '/kept');
  h.reboot();
  await h.scan();
  assert.deepEqual(h.list(), { '/kept': ['s2'] });
  assert.deepEqual([...h.db.search.keys()], ['s2']);
});

test('the same when it was a check that was cut off', (t) => {
  const h = projectsFolder(t);
  h.session('gone', 's1', '/gone');
  const { setFolderMeta } = h.db;
  h.db.setFolderMeta = (...args) => { if (h.db.rows.size) throw new Error('killed'); setFolderMeta(...args); };
  h.reboot();
  t.mock.method(console, 'error', () => {});
  h.cache.reconcileCacheFromFilesystem();
  assert.equal(h.db.rows.size, 1);

  h.db.setFolderMeta = setFolderMeta;
  fs.rmSync(path.join(h.root, 'gone'), { recursive: true });
  h.reboot();
  assert.deepEqual(h.list(), {});
});

test('a session on screen stays there when the scan cannot read its transcript, and is read once it can be', async (t) => {
  const h = projectsFolder(t);
  h.session('F', 's1', '/p');
  h.session('F', 's2', '/p');
  await h.scan();
  // Reading fails while the file is there, as with one that another program holds.
  const file = h.file('F', 's2');
  const text = fs.readFileSync(file);
  const { atime, mtime } = fs.statSync(file);
  fs.rmSync(file);
  fs.mkdirSync(file);
  await h.scan();
  assert.deepEqual(h.list(), { '/p': ['s1', 's2'] });
  assert.equal(h.db.search.size, 2);

  h.db.rows.get('s2').projectPath = '/of an older version';
  fs.rmdirSync(file);
  fs.writeFileSync(file, text);
  fs.utimesSync(file, atime, mtime);
  assert.deepEqual(h.list(), { '/p': ['s1', 's2'] }, 'read again, though its time is the old one');
});

test('a session with a copy in two folders stays when one of them goes', async (t) => {
  for (const whole of [false, true]) {
    const h = projectsFolder(t);
    h.session('A', 's1', '/a');
    h.session('B', 's1', '/b');
    h.session('B', 'other', '/b');
    await h.scan();
    assert.deepEqual(h.list(), { '/a': [], '/b': ['other', 's1'] }, 'listed once, where it went on last');
    if (whole) fs.rmSync(path.join(h.root, 'B'), { recursive: true });
    else fs.rmSync(h.file('B', 's1'));
    h.cache.refreshFolder('B', whole ? null : new Set(['s1']));
    const { projects } = h.cache.buildProjectLists();
    assert.deepEqual(projects.filter((p) => p.sessions.some((s) => s.sessionId === 's1')).map((p) => p.projectPath), ['/a']);
    assert.equal(h.db.search.get('s1')?.folder, 'A');
  }
});

test('of two copies of a session the one that was written on last is listed, whichever is stored last', async (t) => {
  // Folders are stored in the order of their names.
  for (const [older, newer] of [['A', 'B'], ['B', 'A']]) {
    const h = projectsFolder(t);
    h.session(older, 's1', '/older');
    h.session(newer, 's1', '/newer');
    h.append(newer, 's1', { type: 'user', cwd: '/newer', message: { content: 'more' } });
    await h.scan();
    assert.deepEqual([h.db.rows.get('s1').folder, h.db.rows.get('s1').messageCount], [newer, 3]);
    h.session(older, 'new', '/older');
    h.cache.reconcileCacheFromFilesystem({ recheck: true });
    assert.equal(h.db.rows.has('new'), true);
    assert.equal(h.db.rows.get('s1').folder, newer, 'a check of the other folder does not bring the old copy back');
  }
});

test('a worker that answers twice, or fails after its answer, is heard once', async (t) => {
  const h = projectsFolder(t);
  h.session('F', 's1', '/p');
  const worker = path.join(h.root, 'scan.js');
  const result = { folder: 'F', projectPath: '/p', sessions: [], indexMtimeMs: 1, emptyPaths: [], unread: [] };
  fs.writeFileSync(worker, `const { parentPort } = require('worker_threads');
    parentPort.postMessage({ type: 'folder', n: 0, result: ${JSON.stringify(result)} });
    parentPort.postMessage({ ok: true });
    parentPort.postMessage({ ok: true });
    setTimeout(() => { throw new Error('too late'); }, 50);`);    // thrown at once it can overtake the messages: it comes by another way
  t.mock.method(console, 'error', () => {});
  const said = [];
  let told = 0;
  h.reboot({
    scanWorker: worker,
    broadcast: (channel, text) => {
      if (channel === 'status-update') said.push(text);
      else if (++told === 1) h.cache.buildProjectLists();
    },
  });
  h.cache.populateCacheViaWorker();
  await until(() => h.db.settings.sessionScanWanted === false, 'the search');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(said.filter((text) => /^Indexed/.test(text)), ['Indexed 0 sessions in 1 folder']);
  assert.deepEqual(said.filter((text) => /could not be read/.test(text)), []);
  assert.deepEqual(h.list(), { '/p': ['s1'] });
});

test('a session begun during a scan that fails is listed right after it, not only after one that succeeds', async (t) => {
  const h = projectsFolder(t);
  h.session('F', 's1', '/p');
  await h.scan();
  const worker = path.join(h.root, 'scan.js');
  fs.writeFileSync(worker, 'setTimeout(() => process.exit(1), 200)');
  t.mock.method(console, 'error', () => {});
  h.reboot({ scanWorker: worker });
  h.cache.populateCacheViaWorker();
  h.session('N', 'new', '/new');
  assert.equal(h.cache.refreshFolder('N', new Set(['new'])), false, 'left to the scan');
  await until(() => h.db.rows.has('new'), 'the new session');
  assert.equal(h.db.settings.sessionScanWanted, true, 'the scan is still to be made');
  h.cache.close();
});
