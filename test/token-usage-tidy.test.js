'use strict';
// token-usage-tidy.js: the token store gets smaller, and every page says the same as before.
// better-sqlite3 loads only under Electron's ABI, so each test runs its body in the Electron binary
// run as Node, on a folder of its own (the pattern of test/db-search-index.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { createThreadHost } = require('../test-support/thread-host');
const { isDue, startTidy, EVERY_MS } = require('../token-usage-tidy');

const APP_DIR = path.join(__dirname, '..');
const ENV = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env: ENV });

/** What the bodies share: a store as an older version left it, and what the pages ask of it. */
const SETUP = `
  const fs = require('fs'), path = require('path');
  const Database = require('better-sqlite3');
  const store = require('./token-usage');
  const { tidy, pack } = require('./token-usage-tidy');
  const { createQueries } = require('./token-usage-queries');
  const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222', DAY = 86400000, NOW = Date.parse('2026-12-20T12:00:00Z');
  const file = path.join(process.env.SWITCHBOARD_DATA_DIR, 'token-usage.db');
  const day = (ts) => store.localDay(ts);
  function olderStore() {
    const db = new Database(file);
    store.createSchema(db);
    store.createIndexes(db);
    db.exec('ALTER TABLE responses DROP COLUMN n; ALTER TABLE responses DROP COLUMN first_ts;');
    db.exec('CREATE INDEX idx_resp_model ON responses (model); CREATE INDEX idx_resp_day_slug ON responses (local_day, slug)');
    db.exec("INSERT INTO meta VALUES ('schema_version', '1'), ('backfill_done', 'x'), ('indexes_built', '1'), ('tz', '" + Intl.DateTimeFormat().resolvedOptions().timeZone + "')");
    return db;
  }
  /** A transcript with its answers, each { id, at, ...columns }. gone: for how many days. */
  function add(db, id, { kind = 'main', session = S1, agent = null, wf = null, gone = null }, answers) {
    const rel = 'p/' + session + (agent ? '/subagents/' + (wf || '') + agent : '') + '-' + id + '.jsonl';
    db.prepare('INSERT INTO files (id, rel_path, kind, slug, session_id, agent_id, wf_id, size, mtime_ms, birthtime_ms, head_hash, indexed_bytes, missing_since) VALUES (?, ?, ?, ?, ?, ?, ?, 9, 9, 9, ?, 9, ?)')
      .run(id, rel, kind, 'p', session, agent, wf, 'v1:' + id, gone === null ? null : NOW - gone * DAY);
    for (const { id: message, at, ...more } of answers) {
      const row = { message_id: message, file_id: id, session_id: session, kind, slug: 'p', wf_id: wf, agent_id: agent, owner_birth_ms: 9, model: 'claude-haiku-4-5', ts_ms: at, local_day: day(at),
        input: 3, output: 50, cache_write: 7, cache_write_5m: 3, cache_write_1h: 4, cache_read: 900, thinking: null, finalized: 1, stop_reason: 'end_turn', ...more };
      const names = Object.keys(row);
      db.prepare('INSERT INTO responses (' + names + ') VALUES (' + names.map((n) => '@' + n) + ')').run(row);
      db.prepare('INSERT INTO sightings VALUES (?, ?)').run(message, id);
    }
  }
  const some = (prefix, at, count, more = {}) => Array.from({ length: count }, (_, i) => ({ id: prefix + String(i).padStart(3, '0'), at: at + i * 60000, output: 10 + i, ...more }));
  const upgraded = (db) => { db.exec('ALTER TABLE responses ADD COLUMN n INTEGER NOT NULL DEFAULT 1; ALTER TABLE responses ADD COLUMN first_ts INTEGER'); return db; };
  /** Every page of the Tokens tab, over all days and over some, and what a session's row says. */
  function pages(db) {
    const q = createQueries(db, { localDay: store.localDay, dayList: store.dayList, now: () => NOW });
    const ranges = [[90, 0], [50, 45], [45, 45], [1, 0]].map(([a, b]) => ({ from: day(NOW - a * DAY), to: day(NOW - b * DAY) }));
    const out = {};
    for (const name of ['summary', 'models', 'daily', 'sessions']) out[name] = ranges.map((r) => q[name](r));
    out.context = [S1, S2].map((sessionId) => q.context({ sessionId }));
    out.of = q.ofSessions({ sessionIds: S1 + ',' + S2 });
    return JSON.parse(JSON.stringify(out));
  }
  const ids = (db, where = '1') => db.prepare('SELECT message_id FROM responses WHERE ' + where + ' ORDER BY 1').pluck().all();
  /** Two sessions with every case: see what the test says stays. */
  function everyCase(db) {
    const old = NOW - 45 * DAY;
    add(db, 1, { gone: 40 }, some('main', old, 5));
    add(db, 2, { kind: 'subagent', agent: 'a1', gone: 40 }, [...some('one', old, 20, { thinking: 2 }), ...some('next', old + DAY, 20), ...some('dear', old, 4, { model: 'claude-opus-5-5' }),
      { id: 'cut', at: old + 5, finalized: 0, output: 1 }, { id: 'single', at: old + 5 * DAY }]);
    add(db, 3, { kind: 'workflow', agent: 'a1', wf: 'wf_1', gone: 31 }, some('flow', old, 10));
    add(db, 4, { kind: 'subagent', agent: 'a2', session: S2, gone: 29 }, some('late', old, 10));
    add(db, 5, { kind: 'subagent', agent: 'a3', session: S2 }, some('here', old, 10));
    // Two answers of the agent whose file is gone are in this one too, which is still there.
    add(db, 6, { session: S2 }, some('two', old, 3));
    for (const id of ['one003', 'one004']) db.prepare('INSERT INTO sightings VALUES (?, 6)').run(id);
  }`;

async function run(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-tidy-'));
  try {
    const code = `(async () => { ${SETUP}\n${body} })().then((out) => { console.log(JSON.stringify(out)); }, (err) => { console.error(err); process.exit(1); });`;
    const r = await host.run({ code, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('every page says the same after it, and only the answers of agents that are gone for a month became sums', async () => {
  const out = await run(`
    const db = upgraded(olderStore());
    everyCase(db);
    const before = pages(db);
    const result = tidy(db, file, NOW);
    const after = pages(db);
    return { before, after, result, left: ids(db), sums: db.prepare("SELECT file_id, n, output, thinking FROM responses WHERE n > 1 ORDER BY message_id").all(),
      sightings: db.prepare('SELECT * FROM sightings ORDER BY 1').all(), indexes: db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'idx%' ORDER BY 1").pluck().all(),
      again: tidy(db, file, NOW).fewer, whole: db.pragma('integrity_check', { simple: true }) };`);
  assert.ok(out.before.summary[0].totals.responses > 80, 'the pages have something to say');
  assert.deepEqual(JSON.stringify(out.before).match(/"error":"[^"]*"/g), null);
  assert.deepEqual(out.after, out.before);
  const all = (prefix, count) => Array.from({ length: count }, (_, i) => prefix + String(i).padStart(3, '0'));
  assert.deepEqual(out.left, [...all('main', 5), 'cut', 'single', 'one003', 'one004', ...all('late', 10), ...all('here', 10), ...all('two', 3),
    'sum:dear000', 'sum:flow000', 'sum:next000', 'sum:one000'].sort(), 'what stays, row by row');
  assert.deepEqual(out.sums.map(({ file_id, n }) => [file_id, n]), [[2, 4], [3, 10], [2, 20], [2, 18]]);
  assert.equal(out.sums[3].thinking, 36);
  assert.equal(out.result.fewer, 4 + 10 + 20 + 18 - 4);
  assert.deepEqual(out.sightings, [{ message_id: 'one003', file_id: 6 }, { message_id: 'one004', file_id: 6 }]);
  assert.deepEqual(out.indexes, ['idx_comp_session', 'idx_resp_file', 'idx_resp_session_ts', 'idx_resp_ts', 'idx_sight_file']);
  assert.equal(out.again, 0);
  assert.equal(out.whole, 'ok');
});

test('a transcript that comes back and is read again from its start does not count twice', async () => {
  const out = await run(`
    const db = upgraded(olderStore());
    add(db, 2, { kind: 'subagent', agent: 'a1', gone: 40 }, some('one', NOW - 45 * DAY, 20));
    tidy(db, file, NOW);
    const rel = db.prepare('SELECT rel_path FROM files').pluck().get();
    db.close();
    const none = () => 0;
    store.init({ projectsDir: process.env.SWITCHBOARD_DATA_DIR, dataDir: process.env.SWITCHBOARD_DATA_DIR, clock: { now: () => NOW, setTimeout: none, clearTimeout: none } });
    const total = () => store._handle().prepare('SELECT COUNT(*) AS rows, SUM(n) AS n, SUM(output) AS output FROM responses').get();
    const before = total();
    const row = { rel_path: rel, kind: 'subagent', slug: 'p', session_id: S1, agent_id: 'a1', wf_id: null, size: 10, mtime_ms: 9, birthtime_ms: 9, head_hash: 'v1:other', indexed_bytes: 10, tail_hash: 't' };
    const candidates = some('one', NOW - 45 * DAY, 20).map(({ id, at, output }) => ({ message_id: id, session_id: S1, kind: 'subagent', slug: 'p', wf_id: null, agent_id: 'a1', owner_birth_ms: 9, model: 'claude-haiku-4-5',
      ts_ms: at, input: 3, output, cache_write: 7, cache_read: 900, finalized: 1 }));
    store.applyChunk({ gen: store._gen(), rel_path: rel, seq: 0, last: true, fullRescan: true, fileRow: row, candidates, compactions: [], lines_skipped: 0 });
    const after = total();
    store.close();
    return { before, after };`);
  assert.equal(out.before.rows, 1);
  assert.deepEqual(out.after, { rows: 20, n: 20, output: out.before.output });
  assert.equal(out.before.n, 20);
});

test('the file is packed when more than a quarter comes back, and only with room for it beside the old one', async () => {
  const out = await run(`
    const db = upgraded(olderStore());
    add(db, 1, {}, some('m', NOW, 900));
    add(db, 2, {}, some('x', NOW, 900));
    const size = () => { db.pragma('wal_checkpoint(TRUNCATE)'); return fs.statSync(file).size; };
    const full = size();
    const little = pack(db, file, () => 1e12);
    db.exec("DELETE FROM responses WHERE file_id = 2; DELETE FROM sightings");
    const noRoom = pack(db, file, () => full / 4);
    const between = size();
    const done = pack(db, file, () => 1e12);
    return { little, noRoom, done, full, between, end: size(), left: ids(db).length };`);
  assert.deepEqual([out.little, out.noRoom, out.done, out.left], [false, false, true, 900]);
  assert.equal(out.between, out.full);
  assert.ok(out.end < out.full * 0.7, `${out.full} -> ${out.end}`);
});

test('once a month, and not kept from it by a clock that was wrong', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.deepEqual([null, '', 'x', ago(EVERY_MS), ago(EVERY_MS - 1000), ago(0), ago(-1000)].map((at) => isDue(at, now)), [true, true, true, true, false, false, true]);
});

test('the store waits for it: no walk and no scan meanwhile, then both; Rebuild ends it', async () => {
  const out = await run(`
    olderStore().close();
    const EventEmitter = require('events');
    const posted = [], timers = [], told = [], tidies = [];
    let ended = null, stops = 0;
    const createWorker = (_path, data) => { const w = new EventEmitter(); w.postMessage = (m) => posted.push(m.type); w.terminate = () => {}; w.gen = data.gen; createWorker.last = w; return w; };
    const ctx = { projectsDir: process.env.SWITCHBOARD_DATA_DIR, dataDir: process.env.SWITCHBOARD_DATA_DIR, workerPath: 'none', createWorker, tidied: (r) => told.push(r),
      startTidy: (options) => { tidies.push(options.file === file); ended = options.ended; return { stop() { stops++; } }; },
      clock: { now: () => NOW, setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimeout: (t) => { if (timers.includes(t)) timers.splice(timers.indexOf(t), 1); } } };
    const run = (ms) => { const at = timers.findIndex((t) => t.ms === ms); timers.splice(at, 1)[0].fn(); };
    const hello = () => createWorker.last.emit('message', { type: 'hello', gen: createWorker.last.gen, parseVersion: 1 });
    store.init(ctx);
    const columns = store._handle().pragma('table_info(responses)').map((c) => c.name).slice(-2);
    hello();
    fs.mkdirSync(path.join(process.env.SWITCHBOARD_DATA_DIR, 'p'));
    fs.writeFileSync(path.join(process.env.SWITCHBOARD_DATA_DIR, 'p', 's.jsonl'), '{}');
    run(10000);
    store.noteChanged('p/s.jsonl');
    const waits = store.flush();
    const during = [...posted];
    ended(null, { fewer: 1, before: 2, after: 1 });
    const after = [...posted];
    store.flush();
    const flushed = [...posted];
    store.close();
    // The next start: nothing wrote that it was done, so it is due again.
    store.init(ctx);
    hello();
    run(10000);
    store.rescan();
    const later = [stops, tidies.length];
    store.close();
    return { columns, waits, during, after, flushed, told, later };`);
  assert.deepEqual(out.columns, ['n', 'first_ts'], 'an older store has the new columns from its first start on');
  assert.equal(out.waits.waiting, true);
  assert.deepEqual([out.during, out.after, out.flushed], [[], ['walk'], ['walk', 'scan']]);
  assert.equal(out.told.length, 1);
  assert.deepEqual(out.later, [1, 2]);
});

test('a renamed folder takes its whole history along, from a store with the rows of an older version too', async () => {
  const out = await run(`
    const db = upgraded(olderStore());
    add(db, 1, { gone: 1 }, some('m', NOW, 1200));
    add(db, 2, {}, some('later', NOW + DAY, 3));
    add(db, 3, { session: S2 }, some('fork', NOW, 2));
    db.exec("UPDATE files SET head_hash = 'v1:same' WHERE id < 3");
    // The new path has one of the old answers too, and the old path has one of the fork's.
    db.exec("INSERT INTO sightings VALUES ('m001', 2), ('fork001', 1)");
    const moved = require('./token-usage-moved').prepareMoved(db);
    const pairs = moved.pairs();
    let steps = 1;
    while (!moved.step(pairs[0])) steps++;
    return { pairs: pairs.length, steps, owners: db.prepare('SELECT file_id, COUNT(*) AS n FROM responses GROUP BY 1').all(),
      others: db.prepare('SELECT s.message_id AS id, s.file_id AS file FROM sightings s JOIN responses r ON r.message_id = s.message_id AND r.file_id <> s.file_id').all(),
      ofTheOld: db.prepare('SELECT COUNT(*) FROM sightings WHERE file_id = 1').pluck().get(), files: db.prepare('SELECT id FROM files').pluck().all() };`);
  assert.equal(out.pairs, 1);
  assert.ok(out.steps > 2, 'in steps');
  assert.deepEqual(out.owners, [{ file_id: 2, n: 1203 }, { file_id: 3, n: 2 }]);
  assert.deepEqual([out.others, out.ofTheOld, out.files], [[{ id: 'fork001', file: 2 }], 0, [2, 3]]);
});

test('its process answers when it is gone, once, and not after a stop', () => {
  const child = () => Object.assign(new EventEmitter(), { killed: 0, kill() { this.killed++; } });
  const said = [];
  const begin = () => { const one = child(); const handle = startTidy({ file: 'f', nowMs: 5, start: (args) => { said.push(args); return one; }, ended: (error, result) => said.push(error?.message || result) }); return { one, handle }; };
  const a = begin().one;
  a.emit('message', { result: { fewer: 1 } });
  assert.deepEqual(said, [['f', '5']], 'it can still hold the file');
  a.emit('exit', 0);
  a.emit('exit', 0);
  const b = begin().one;
  b.emit('message', { error: 'disk full' });
  b.emit('exit', 0);
  begin().one.emit('exit', 3);
  const { one, handle } = begin();
  handle.stop();
  one.emit('exit', null);
  assert.equal(one.killed, 1);
  assert.deepEqual(said.filter((s) => !Array.isArray(s)), [{ fewer: 1 }, 'disk full', 'it ended with 3']);
});

test('the real process does it while the store has the file open', async () => {
  const out = await run(`
    const db = upgraded(olderStore());
    everyCase(db);
    const before = pages(db);
    const here = setInterval(() => {}, 1000); // the app has a window; nothing else keeps this thread
    const result = await new Promise((resolve, reject) => require('./token-usage-tidy').startTidy({ file, nowMs: NOW, ended: (error, r) => (error ? reject(error) : resolve(r)) })).finally(() => clearInterval(here));
    return { result, same: JSON.stringify(pages(db)) === JSON.stringify(before), due: db.prepare("SELECT value FROM meta WHERE key = 'last_tidy'").pluck().get() };`);
  assert.equal(out.result.fewer, 48);
  assert.equal(out.same, true);
  assert.equal(out.due, '2026-12-20T12:00:00.000Z');
});
