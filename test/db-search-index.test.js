'use strict';
// Search rows are rewritten only when their text changed: an FTS5 trigram rewrite costs tens of
// milliseconds a row. db.js loads only under Electron's ABI, so each test runs its body in the
// Electron binary run as Node, on a data folder of its own (the pattern of test/db-rekey-followups.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createThreadHost } = require('../test-support/thread-host');

const APP_DIR = path.join(__dirname, '..');
const ENV = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env: ENV });

/** Runs `body` with `db` = the real db.js on a fresh data folder and `rows()` = the search rows; answers what it returns. */
async function inDb(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-db-search-'));
  try {
    const code = `const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      const raw = new (require('better-sqlite3'))(${JSON.stringify(path.join(dir, 'switchboard.db'))}, { readonly: true });
      const rows = () => raw.prepare('SELECT m.rowid, m.id, m.type, m.folder, f.title, f.body FROM search_map m JOIN search_fts f ON f.rowid = m.rowid ORDER BY m.type, m.id').all();
      const counts = () => [raw.prepare('SELECT count(*) c FROM search_map').get().c, raw.prepare('SELECT count(*) c FROM search_fts').get().c];
      // Every row rewritten or deleted, whatever statement did it.
      const writes = (fn) => { const v = () => raw.pragma('data_version', { simple: true }); const before = v(); fn(); return v() !== before; };
      const out = (() => { ${body} })();
      raw.close();
      db.closeDb();
      console.log(JSON.stringify(out));`;
    const r = await host.run({ code, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('upsertSearchEntries: an unchanged row is not written; a changed title, body or folder is, once, and is found', async () => {
  const out = await inDb(`
    // A text cap can cut an emoji in half; the database keeps the half as U+FFFD.
    const e = { id: 's1', type: 'session', folder: 'F', title: 'red apple', body: 'some words \\ud83d' };
    const empty = { id: 's2', type: 'session', folder: null, title: '', body: null };
    db.upsertSearchEntries([e, empty]);
    const same = writes(() => db.upsertSearchEntries([{ ...e }, { ...empty }]));
    const changes = [{ title: 'green pear' }, { body: 'other text' }, { folder: 'G' }].map((c) => writes(() => db.upsertSearchEntries([Object.assign(e, c)])));
    return { same, changes, counts: counts(), row: rows().find((r) => r.id === 's1'),
      old: db.searchByType('session', ['apple']).length, now: db.searchByType('session', ['pear']).length };`);
  assert.equal(out.same, false, 'nothing written for the same text');
  assert.deepEqual(out.changes, [true, true, true]);
  assert.deepEqual(out.counts, [2, 2], 'one row each, no orphan');
  assert.deepEqual([out.row.folder, out.row.title, out.row.body], ['G', 'green pear', 'other text']);
  assert.deepEqual([out.old, out.now], [0, 1]);
});

test('syncSearchType: the rows of one type become the given list; unchanged rows and other types are left alone', async () => {
  const out = await inDb(`
    const m = (id, body) => ({ id, type: 'memory', folder: null, title: id, body });
    db.upsertSearchEntries([{ id: 'a', type: 'plan', title: 'plan a', body: 'plan' }]);
    db.syncSearchType('memory', [m('a', 'alpha'), m('b', 'bravo'), m('c', 'charlie')]);
    const before = rows();
    const same = writes(() => db.syncSearchType('memory', [m('a', 'alpha'), m('b', 'bravo'), m('c', 'charlie')]));
    db.syncSearchType('memory', [m('a', 'alpha'), m('c', 'first copy'), m('c', 'changed'), m('d', 'delta')]);
    const after = rows();
    const twice = writes(() => db.syncSearchType('memory', [m('a', 'alpha'), m('c', 'first copy'), m('c', 'changed'), m('d', 'delta')]));
    db.syncSearchType('memory', []);
    return { same, twice, before, after, end: rows().map((r) => r.type), counts: counts() };`);
  assert.equal(out.same, false);
  assert.equal(out.twice, false, 'a file listed twice is not written back and forth');
  assert.deepEqual(out.after.map((r) => [r.type, r.id, r.body]),
    [['memory', 'a', 'alpha'], ['memory', 'c', 'changed'], ['memory', 'd', 'delta'], ['plan', 'a', 'plan']]);
  assert.equal(out.after[0].rowid, out.before[0].rowid, 'the unchanged row is the same row');
  assert.deepEqual(out.end, ['plan']);
  assert.deepEqual(out.counts, [1, 1]);
});

test('getSearchTitles: the titles of one type, a rename included', async () => {
  const out = await inDb(`
    db.upsertSearchEntries([{ id: 'a', type: 'session', title: 'one', body: 'x' }, { id: 'b', type: 'session', title: 'two', body: 'x' }, { id: 'p', type: 'plan', title: 'plan', body: 'x' }]);
    db.updateSearchTitle('b', 'session', 'new name');
    return db.getSearchTitles('session').sort((a, b) => a.id.localeCompare(b.id));`);
  assert.deepEqual(out, [{ id: 'a', title: 'one' }, { id: 'b', title: 'new name' }]);
});

test('searchByType: every word, anywhere, in any order', async () => {
  const out = await inDb(`
    const add = (type, id, title, body) => db.upsertSearchEntries([{ id, type, title, body }]);
    add('plan', 'a', 'Context plan', 'the handoff goes in PO 12');
    add('plan', 'b', 'Handoff', 'no such thing');
    add('plan', 'c', 'handoff context', 'x');
    add('memory', 'm', 'context handoff', '');
    const find = (words, titleOnly) => db.searchByType('plan', words, { titleOnly }).sort().join('');
    return [find(['handoff', 'context']), find(['po']), find(['handoff', 'po']), find(['context', 'handoff'], true), find(['po'], true),
      find(['ntex']), find([]), find(['he"x']), find(['xt', 'context plan'], true), db.searchByType('memory', ['context']).join('')];`);
  assert.deepEqual(out, ['ac', 'a', 'a', 'c', '', 'ac', '', '', 'a', 'm']);
});

test('searchByType: the full-text index is asked once for all rows, not once for each row of that type', async () => {
  // With search_map first, SQLite runs one MATCH per session: over a second for a common word in 1200 sessions.
  const out = await inDb(`
    const row = (id, type, title, body) => ({ id, type, folder: null, title, body });
    db.upsertSearchEntries([row('far', 'session', 'x', 'one boat among many other words of the harbor log'), row('near', 'session', 'boat', 'boat boat'),
      row('none', 'session', 'x', 'nothing here'), row('note', 'memory', 'boat', 'boat')]);
    const connection = Object.getPrototypeOf(raw), prepare = connection.prepare, asked = [];
    connection.prepare = function (sql) { asked.push(sql); return prepare.call(this, sql); };
    const hits = ['session', 'memory'].map((type) => db.searchByType(type, ['boat']).sort());
    connection.prepare = prepare;
    return { hits, plans: asked.map((sql) => raw.prepare('EXPLAIN QUERY PLAN ' + sql).all('session', '"boat"')[0].detail) };`);
  assert.deepEqual(out.hits, [['far', 'near'], ['note']], 'every hit, of one type only');
  assert.equal(out.plans.length, 2);
  for (const plan of out.plans) assert.match(plan, /search_fts/);
});

test('deleteSearchEntries: only the rows named, of one type; an id that is not there is no error', async () => {
  const out = await inDb(`
    const e = (type, id) => ({ id, type, folder: null, title: id, body: 'tide table' });
    db.upsertSearchEntries([e('kb', 'a'), e('kb', 'a\\u001f1'), e('kb', 'b'), e('handoff', 'a'), e('memory', 'a')]);
    const ids = db.searchEntryIds('kb');
    db.deleteSearchEntries('kb', ['a', 'a\\u001f1', 'none']);
    return { ids, left: rows().map((r) => [r.type, r.id]), counts: counts(), found: ['kb', 'handoff'].map((t) => db.searchByType(t, ['tide'])) };`);
  assert.deepEqual(out.ids, ['a', 'a\u001f1', 'b']);
  assert.deepEqual(out.left, [['handoff', 'a'], ['kb', 'b'], ['memory', 'a']]);
  assert.deepEqual(out.counts, [3, 3]);
  assert.deepEqual(out.found, [['b'], ['a']]);
});

test('a note that is deleted or changed leaves no text of its own in the file', async () => {
  const out = await inDb(`
    const fs = require('fs');
    const e = (i, word) => ({ id: 'n' + i, type: 'kb', folder: null, title: 't', body: word + i + ' ' + 'filler text '.repeat(i % 50 * 10) });
    const notes = Array.from({ length: 200 }, (_, i) => i);
    const held = (word) => {
      const own = new (require('better-sqlite3'))(raw.name);
      own.pragma('wal_checkpoint(TRUNCATE)');
      own.close();
      return fs.readFileSync(raw.name).toString('latin1').split(word).length - 1;
    };
    for (const i of notes) db.upsertSearchEntries([e(i, 'oldsecret')]);
    const before = held('oldsecret');
    for (const i of notes) db.upsertSearchEntries([e(i, 'newsecret')]);
    const changed = held('oldsecret');
    db.deleteSearchEntries('kb', notes.map((i) => 'n' + i));
    return { before, changed, deleted: held('newsecret') };`);
  assert.ok(out.before >= 200);
  assert.deepEqual([out.changed, out.deleted], [0, 0]);
});
