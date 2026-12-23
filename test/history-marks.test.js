'use strict';
// Bookmarks in the message history: their order and the next one (public/history-marks.js),
// and what main keeps (session-bookmarks.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { historyMarkIds, historyMarkOrder, historyNextMark } = require('../public/history-marks');
const { registerBookmarks } = require('../session-bookmarks');
const { createThreadHost } = require('../test-support/thread-host');

test('a message of a fork goes by its own id and by the one it had before', () => {
  assert.deepEqual(historyMarkIds({ uuid: 'a' }), ['a']);
  assert.deepEqual(historyMarkIds({ uuid: 'b', forkedFrom: { sessionId: 's', messageUuid: 'a' } }), ['b', 'a']);
  assert.deepEqual(historyMarkIds({ uuid: 7, forkedFrom: { messageUuid: {} } }), []);
});

const at = (minute) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
const marks = historyMarkOrder([{ messageId: 'c', at: at(30) }, { messageId: 'a', at: at(10) }, { messageId: 'b', at: at(20) }]);
const go = (here, by) => { const to = historyNextMark(marks, here, by); return to && [to.mark.messageId, to.round]; };

test('the next bookmark, from a mark, from between two, and round at the ends', () => {
  assert.deepEqual(marks.map((mark) => mark.messageId), ['a', 'b', 'c']);
  assert.deepEqual(go({ id: 'a' }, 1), ['b', false]);
  assert.deepEqual(go({ id: 'b' }, -1), ['a', false]);
  assert.deepEqual(go({ id: 'c' }, 1), ['a', true]);
  assert.deepEqual(go({ id: 'a' }, -1), ['c', true]);
  const between = { ms: Date.parse(at(15)) };
  assert.deepEqual([go(between, 1), go(between, -1)], [['b', false], ['a', false]]);
  assert.deepEqual(go({ ms: Date.parse(at(50)) }, 1), ['a', true]);
  assert.deepEqual(go({ ms: 0 }, -1), ['c', true]);
  assert.equal(historyNextMark([], { ms: 0 }, 1), null);
});

test('main takes only what has an id, cuts the texts, and says when it could not', () => {
  const handlers = {}, put = [];
  let broken = false;
  registerBookmarks({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} },
    db: { listBookmarks: () => [], putBookmark: (mark) => { if (broken) throw new Error('disk full'); put.push(mark); }, deleteBookmark() {} },
  });
  assert.deepEqual(handlers['get-bookmarks']({}), { ok: true, marks: [] });
  assert.equal(handlers['put-bookmark']({}, { messageId: 'm', sessionId: 's', note: ' two\nlines ', text: 'x'.repeat(500), at: 'no time' }).ok, true);
  assert.deepEqual(put, [{ messageId: 'm', sessionId: 's', note: 'two lines', text: 'x'.repeat(200), at: null }]);
  for (const wrong of [null, {}, { messageId: 'm' }, { messageId: 'x'.repeat(101), sessionId: 's' }]) assert.equal(handlers['put-bookmark']({}, wrong).ok, false);
  broken = true;
  assert.deepEqual(handlers['put-bookmark']({}, { messageId: 'm', sessionId: 's' }), { ok: false, error: 'disk full' });
});

test('Undo sets a bookmark again only when the message has none by then', () => {
  const handlers = {}, marks = [];
  registerBookmarks({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} },
    db: { listBookmarks: () => marks, putBookmark: (mark) => marks.push(mark), deleteBookmark() {} },
  });
  const undo = () => handlers['put-bookmark']({}, { messageId: 'm', sessionId: 's', note: 'old' }, { onlyNew: true });
  assert.equal(undo().ok, true);
  marks[0].note = 'newer';
  assert.match(undo().error, /has a bookmark again/);
  assert.deepEqual(marks.map(({ note }) => note), ['newer']);
});

test('the table: a second write changes the note only, and it is there after a new start', async () => {
  const app = path.join(__dirname, '..');
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-bookmarks-'));
  const host = createThreadHost({ execPath: require('electron'), cwd: app, env });
  const inDb = async (body) => {
    const r = await host.run({ code: `const db = require('./db.js'); const out = (() => { ${body} })(); db.closeDb(); console.log(JSON.stringify(out));`, env: { ...env, SWITCHBOARD_DATA_DIR: dir } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  try {
    await inDb(`const mark = { messageId: 'm1', sessionId: 's1', note: '', text: 'Hello', at: null };
      db.putBookmark(mark); db.putBookmark({ ...mark, sessionId: 's2', note: 'why' }); db.putBookmark({ ...mark, messageId: 'm2' }); return 0;`);
    assert.deepEqual(await inDb("db.deleteBookmark('m2'); return db.listBookmarks();"), [{ messageId: 'm1', sessionId: 's1', note: 'why', text: 'Hello', at: null }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('every window is told of a bookmark that was saved or removed, and of no other', () => {
  const handlers = {};
  let told = 0;
  const db = { putBookmark() {}, deleteBookmark() {}, listBookmarks: () => [] };
  registerBookmarks({ ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, db, log: { error() {} }, changed: () => { told++; } });
  handlers['put-bookmark']({}, { messageId: 'm', sessionId: 's' });
  handlers['delete-bookmark']({}, 'm');
  assert.equal(told, 2);
  handlers['put-bookmark']({}, {});
  handlers['delete-bookmark']({}, 7);
  handlers['get-bookmarks']({});
  assert.equal(told, 2);
});
