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
