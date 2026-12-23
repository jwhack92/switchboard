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
    db.exec('CREATE INDEX idx_resp_model ON responses (model); CREATE INDEX idx_resp_day_slug ON responses (local_day, slug)');
    db.exec("INSERT INTO meta VALUES ('schema_version', '1'), ('backfill_done', 'x'), ('indexes_built', '1'), ('tz', '" + Intl.DateTimeFormat().resolvedOptions().timeZone + "')");
    return db;
  }
  /** A transcript with its answers, each { id, at, ...columns }. gone: for how many days. */
  function add(db, id, { kind = 'main', session = S1, agent = null, wf = null, gone = null }, answers) {
    const rel = 'p/' + session + (agent ? '/subagents/' + (wf || '') + agent : '') + '-' + id + '.jsonl';
    db.prepare('INSERT INTO files (id, rel_path, kind, slug, session_id, agent_id, wf_id, size, mtime_ms, birthtime_ms, head_hash, indexed_bytes, missing_since) VALUES (?, ?, ?, ?, ?, ?, ?, 9, 9, 9, ?, 9, ?)')
      .run(id, rel, kind, 'p', session, agent, wf, 'v1:' + id, gone === null ? null : NOW - gone * DAY);
    // In one transaction: one for each row takes a minute for some thousand where a scanner looks at every file.
    db.transaction(() => { for (const { id: message, at, ...more } of answers) {
      const row = { message_id: message, file_id: id, session_id: session, kind, slug: 'p', wf_id: wf, agent_id: agent, owner_birth_ms: 9, model: 'claude-haiku-4-5', ts_ms: at, local_day: day(at),
        input: 3, output: 50, cache_write: 7, cache_write_5m: 3, cache_write_1h: 4, cache_read: 900, thinking: null, finalized: 1, stop_reason: 'end_turn', ...more };
      const names = Object.keys(row);
      db.prepare('INSERT INTO responses (' + names + ') VALUES (' + names.map((n) => '@' + n) + ')').run(row);
      db.prepare('INSERT INTO sightings VALUES (?, ?)').run(message, id);
    } })();
  }
  const some = (prefix, at, count, more = {}) => Array.from({ length: count }, (_, i) => ({ id: prefix + String(i).padStart(3, '0'), at: at + i * 60000, output: 10 + i, ...more }));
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

test('every row of an answer is the same after it, and so is every page; only what repeats goes', async () => {
  const out = await run(`
    const db = olderStore();
    everyCase(db);
    const rows = () => JSON.stringify(['responses', 'files', 'compactions'].map((t) => db.prepare('SELECT rowid, * FROM ' + t + ' ORDER BY rowid').all()));
    const was = rows(), before = pages(db);
    const result = tidy(db, file, NOW);
    const same = rows() === was, after = pages(db);
    tidy(db, file, NOW + 31 * DAY);
    return { before, after, result, count: ids(db).length, same, again: rows() === was,
      sightings: db.prepare('SELECT * FROM sightings ORDER BY 1').all(), indexes: db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'idx%' ORDER BY 1").pluck().all(),
      whole: db.pragma('integrity_check', { simple: true }) };`);
  assert.ok(out.count > 80 && out.before.summary[0].totals.responses > 80, 'the pages have something to say');
  assert.deepEqual([out.same, out.again], [true, true]);
  assert.deepEqual(JSON.stringify(out.before).match(/"error":"[^"]*"/g), null);
  assert.deepEqual(out.after, out.before);
  assert.deepEqual(Object.keys(out.result), ['before', 'after']);
  assert.deepEqual(out.sightings, [{ message_id: 'one003', file_id: 6 }, { message_id: 'one004', file_id: 6 }]);
  assert.deepEqual(out.indexes, ['idx_comp_session', 'idx_resp_file', 'idx_resp_session_ts', 'idx_resp_ts', 'idx_sight_file']);
  assert.equal(out.whole, 'ok');
});

test('the file is packed when more than a quarter comes back, and only with room for it beside the old one', async () => {
  const out = await run(`
    const db = olderStore();
    add(db, 1, {}, some('m', NOW, 900));
    add(db, 2, {}, some('x', NOW, 900));
    const size = () => { db.pragma('wal_checkpoint(TRUNCATE)'); return fs.statSync(file).size; };
    const full = size();
    const little = pack(db, file, () => 1e12);
    db.exec("DELETE FROM responses WHERE file_id = 2; DELETE FROM sightings");
    const noRoom = pack(db, file, () => full / 4);
    const between = size();
    const done = pack(db, file, () => 1e12);
    const answer = { little, noRoom, done, full, between, end: size(), left: ids(db).length };
    db.close();
    return answer;`);
  assert.deepEqual([out.little, out.noRoom, out.done, out.left], [false, false, true, 900]);
  assert.equal(out.between, out.full);
  assert.ok(out.end < out.full * 0.7, `${out.full} -> ${out.end}`);
});

test('once a month, and not kept from it by a clock that was wrong', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.deepEqual([null, '', 'x', ago(EVERY_MS), ago(EVERY_MS - 1000), ago(0), ago(-1000)].map((at) => isDue(at, now)), [true, true, true, true, false, false, true]);
});

/** A store with a scanner, a clock and a tidying that the test moves by hand. */
const BY_HAND = `
    { const db = olderStore(); everyCase(db); db.exec('UPDATE files SET missing_since = NULL'); db.close(); }
    const EventEmitter = require('events');
    const dir = process.env.SWITCHBOARD_DATA_DIR, posted = [], timers = [], told = [], tidies = [], logs = [];
    const createWorker = (_path, data) => { const w = new EventEmitter(); w.postMessage = (m) => posted.push(m.type); w.terminate = () => {}; w.gen = data.gen; createWorker.last = w; return w; };
    const say = (type, more) => createWorker.last.emit('message', { type, gen: store._gen(), ...more });
    const hello = () => say('hello', { parseVersion: 1 });
    const log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map((level) => [level, (m) => logs.push(level + ' ' + m)]));
    const ctx = { projectsDir: dir, dataDir: dir, workerPath: 'none', createWorker, log, tidied: (r) => told.push(r), createQueryWorker: () => { throw new Error('none here'); },
      startTidy: (options) => { const one = { ended: options.ended, stops: 0 }; one.gone = new Promise((resolve) => { one.exit = resolve; }); tidies.push(one); return { stop() { one.stops++; return one.gone; } }; },
      clock: { now: () => NOW, setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimeout: (t) => { if (timers.includes(t)) timers.splice(timers.indexOf(t), 1); } } };
    const run = (ms) => { const at = timers.findIndex((t) => t.ms === ms); if (at < 0) throw new Error('no timer of ' + ms); timers.splice(at, 1)[0].fn(); };
    const turn = () => new Promise((resolve) => setImmediate(resolve));
    const transcript = (name) => { fs.mkdirSync(path.join(dir, 'p'), { recursive: true }); fs.writeFileSync(path.join(dir, 'p', name + '.jsonl'), '{}'); return 'p/' + name + '.jsonl'; };
    const chunk = (rel, id) => ({ rel_path: rel, seq: 0, last: true, fullRescan: false, lines_skipped: 0, compactions: [],
      fileRow: { rel_path: rel, kind: 'main', slug: 'p', session_id: S2, agent_id: null, wf_id: null, size: 3, mtime_ms: 9, birthtime_ms: 9, head_hash: 'v1:n', indexed_bytes: 3, tail_hash: 't' },
      candidates: [{ message_id: id, session_id: S2, kind: 'main', slug: 'p', wf_id: null, agent_id: null, owner_birth_ms: 9, model: 'claude-haiku-4-5', ts_ms: NOW, input: 1, output: 1, cache_write: 0, cache_read: 0, finalized: 1 }] });
    const has = (id) => !!store._handle().prepare('SELECT 1 FROM responses WHERE message_id = ?').get(id);
    const count = () => store._handle().prepare('SELECT COUNT(*) FROM responses').pluck().get();
    const copies = () => fs.readdirSync(dir).filter((name) => /before-rebuild-\\d+$/.test(name));
`;

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('the store gets smaller', { concurrency: 4 }, () => {

test('the store waits for it: no walk and no scan meanwhile, then both', async () => {
  const out = await run(`${BY_HAND}
    store.init(ctx);
    hello();
    const rel = transcript('s');
    run(10000);
    store.noteChanged(rel);
    const waits = store.flush();
    const during = [...posted];
    tidies[0].ended(null, { before: 2, after: 1 });
    const after = [...posted];
    store.flush();
    store.close();
    return { waits, during, after, flushed: posted, told };`);
  assert.equal(out.waits.waiting, true);
  assert.deepEqual([out.during, out.after, out.flushed], [[], ['walk'], ['walk', 'scan']]);
  assert.equal(out.told.length, 1);
});

test('it does not start while a scan is unanswered, but with the answer; and a chunk that comes meanwhile waits', async () => {
  const out = await run(`${BY_HAND}
    store.init(ctx);
    hello();
    const rel = transcript('s'), other = transcript('o');
    store.noteChanged(rel);
    store.flush();
    run(10000);
    const before = tidies.length;
    store.noteChanged(other);
    const held = store.flush().waiting;
    say('chunk', chunk(rel, 'new1'));
    const answered = [has('new1'), tidies.length];
    say('chunk', chunk(other, 'new2'));
    const meanwhile = [has('new2'), posted.filter((type) => type === 'ack').length];
    tidies[0].ended(null, { before: 2, after: 1 });
    const later = [has('new2'), posted.filter((type) => type === 'ack').length, store.status().state];
    store.close();
    // A path the scanner does not know, or one it cannot read, is an answer too.
    const others = [];
    for (const answer of [['ignored', { rel_path: rel }], ['progress', { warn: 'cannot scan', rel_path: rel }]]) {
      store.init(ctx); hello(); store.noteChanged(rel); store.flush(); run(10000);
      const at = tidies.length;
      say(...answer);
      others.push(tidies.length - at);
      tidies.at(-1).exit();
      store.close();
      await turn();
    }
    return { before, held, answered, meanwhile, later, others };`);
  assert.deepEqual(out, { before: 0, held: true, answered: [true, 1], meanwhile: [false, 1], later: [true, 2, 'ok'], others: [1, 1] });
});

test('Rebuild while it runs waits for the end of its process, and only then moves the file', async () => {
  const out = await run(`${BY_HAND}
    store.init(ctx);
    hello();
    run(10000);
    const rows = count(), said = [];
    const answer = store.rescan();
    answer.then((a) => said.push(a));
    await turn();
    const early = [said.length, copies().length, count() === rows, tidies[0].stops, store.rescan()];
    tidies[0].exit();
    await answer;
    const kept = new Database(path.join(dir, copies()[0]), { readonly: true });
    const all = kept.prepare('SELECT COUNT(*) FROM responses').pluck().get() === rows;
    kept.close();
    const empty = count();
    store.close();
    return { early, said, all, empty };`);
  assert.deepEqual(out.early, [0, 0, true, 1, { error: 'rescan already running' }]);
  assert.deepEqual([out.said, out.all, out.empty], [[{ ok: true }], true, 0]);
});

test('Rebuild: a process that does not end, a file that is held, a reader, no room: it says so, and every row is still there and goes on', async () => {
  const out = await run(`${BY_HAND}
    store.init(ctx);
    hello();
    run(10000);
    const rows = () => JSON.stringify(store._handle().prepare('SELECT * FROM responses ORDER BY 1').all());
    const was = rows(), said = [];
    const refused = async (answer) => { said.push([(await answer).error, rows() === was, copies().length, store.status().state]); };
    const answer = store.rescan();
    run(10000);
    await refused(answer);
    tidies[0].exit();
    await turn();
    const goesOn = posted.includes('walk');
    // As Windows refuses it: for as long as it is asked.
    const { renameSync } = fs;
    for (const code of ['EBUSY', 'EPERM']) {
      fs.renameSync = () => { throw Object.assign(new Error(code), { code }); };
      try { await refused(store.rescan()); } finally { fs.renameSync = renameSync; }
      hello();
    }
    const reader = new Database(file, { readonly: true });
    const reading = reader.prepare('SELECT * FROM responses').iterate();
    reading.next();
    store._handle().prepare("UPDATE meta SET value = 'z' WHERE key = 'backfill_done'").run();
    await refused(store.rescan());
    reading.return();
    reader.close();
    // The old one is aside and a new one cannot be made: the old one comes back.
    const { unlinkSync } = fs;
    let left = 1;
    fs.renameSync = (from, to) => { renameSync(from, to); if (to.includes('before-rebuild')) fs.writeFileSync(from, 'x'.repeat(5000)); };
    fs.unlinkSync = (name) => { if (name === file && left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); unlinkSync(name); };
    try { await refused(store.rescan()); } finally { Object.assign(fs, { renameSync, unlinkSync }); }
    store.close();
    return { said, goesOn };`);
  assert.equal(out.goesOn, true);
  for (const [error, same, copies, state] of out.said) {
    assert.match(error, /nothing was changed$/);
    assert.deepEqual([same, copies, state], [true, 0, 'ok'], error);
  }
  assert.deepEqual(out.said.map(([error]) => /not ended|another program|not a database/.exec(error)?.[0]), ['not ended', 'another program', 'another program', 'another program', 'not a database']);
});

test('Rebuild of a store whose first read has not ended, while another program writes to it: it says so, and opens again by itself as it was', {
  skip: process.platform !== 'win32' && 'a file in use can be deleted here, so the rebuild is simply done',
}, async () => {
  const out = await run(`${BY_HAND}
    store.init({ ...ctx, startTidy: () => ({ stop() {} }) });
    hello();
    store._handle().prepare("UPDATE meta SET value = '' WHERE key = 'backfill_done'").run();
    const rows = count();
    const other = new Database(file);
    other.exec('BEGIN IMMEDIATE');
    const said = store.rescan().error;
    const off = [store.status().reasonCode, store.status().reason];
    other.exec('COMMIT');
    other.close();
    run(15000);
    hello();
    const back = [store.status().state, count() === rows, store.rescan()];
    store.close();
    return { said, off, back, errors: logs.filter((l) => l.startsWith('error')) };`);
  assert.match(out.said, /another program is using .* tried again by itself/);
  assert.equal(out.off[0], 'failure', 'the page has its Try again');
  assert.match(out.off[1], /another program/);
  assert.deepEqual([out.back, out.errors], [['ok', true, { ok: true }], []]);
});

test('another version of the store or of the parser while another program has the file: tried again by itself, and then rebuilt', async () => {
  const out = await run(`${BY_HAND}
    const { renameSync } = fs, said = [];
    for (const [key, value] of [['schema_version', '0'], ['parse_version', '0']]) {
      { const db = new Database(file); if (!said.length) said.push(db.prepare('SELECT COUNT(*) FROM responses').pluck().get()); db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(key, value); db.prepare("UPDATE meta SET value = 'x' WHERE key = 'backfill_done'").run(); db.close(); }
      fs.renameSync = () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
      store.init(ctx);
      if (store.status().state === 'ok') hello();
      const off = [store.status().state, store.status().reason, copies().length];
      run(15000);                    // still held
      if (store.status().state === 'ok') hello();
      const still = store.status().state;
      fs.renameSync = renameSync;
      run(15000);
      hello();
      const kept = new Database(path.join(dir, copies()[0]), { readonly: true });
      said.push([off, still, store.status().state, kept.prepare('SELECT COUNT(*) FROM responses').pluck().get()]);
      kept.close();
      hello();
      if (key === 'schema_version') say('chunk', chunk('p/' + S2 + '.jsonl', 'new1'));
      store.close();
    }
    return said;`);
  const [rows, ...both] = out;
  for (const [i, [off, still, end, kept]] of both.entries()) {
    assert.match(off[1], /another program is using .* tried again by itself/);
    assert.deepEqual([off[0], still, end, kept], ['disabled', 'disabled', 'ok', i ? 1 : rows]);
  }
  assert.deepEqual(both.map(([off]) => off[2]), [0, 1]);
});

test('a chunk is stored once when the tidying it held up cannot start', async () => {
  const out = await run(`${BY_HAND}
    store.init({ ...ctx, startTidy: () => { throw new Error('no process'); } });
    hello();
    const rel = transcript('s');
    store.noteChanged(rel);
    store.flush();
    run(10000);
    say('chunk', { ...chunk(rel, 'new1'), last: false });
    say('chunk', { ...chunk(rel, 'new2'), seq: 1, lines_skipped: 1 });
    const file1 = store._handle().prepare('SELECT scan_error AS error, lines_skipped AS skipped FROM files WHERE rel_path = ?').get(rel);
    const answer = { file1, has: [has('new1'), has('new2')], posted, lines: logs.filter((l) => l.startsWith('warn')) };
    store.close();
    return answer;`);
  assert.deepEqual([out.file1, out.has, out.posted], [{ error: null, skipped: 1 }, [true, true], ['scan', 'ack', 'ack', 'walk']]);
  assert.deepEqual(out.lines, ['warn [token-usage] the store could not be made smaller: no process']);
});

test('a store that another program writes to is not turned off: what is new waits, and an open is tried again', async () => {
  const out = await run(`${BY_HAND}
    store.init(ctx);
    hello();
    run(10000);
    tidies[0].ended(null, { before: 2, after: 1 });
    say('done', { mode: 'catchup', missing: [] });
    const other = new Database(file);
    other.exec('BEGIN IMMEDIATE');
    const rel = transcript('s');
    store.noteChanged(rel);
    store.flush();
    say('chunk', chunk(rel, 'new1'));
    run(5000);                       // tried again, still held
    store.noteChanged('p/gone.jsonl');
    store.flush();
    const during = [store.status().state, has('new1')];
    other.exec('COMMIT');
    run(5000);
    const after = [store.status().state, has('new1')];
    store.close();
    other.exec('BEGIN IMMEDIATE');
    const open = store.init({ ...ctx, appVersion: '1' }).state;
    store.close();
    other.exec('COMMIT');
    // One that lets nobody read either, as a repair does.
    other.pragma('locking_mode = EXCLUSIVE');
    other.exec('BEGIN EXCLUSIVE');
    const start = store.init(ctx);
    const off = store.status().reason;
    other.exec('COMMIT');
    other.close();
    run(15000);
    const back = [store.status().state, has('new1')];
    store.close();
    return { during, after, open, start: start.error, off, back, lines: logs.filter((l) => /^(warn|error)/.test(l)) };`);
  assert.deepEqual([out.during, out.after, out.back], [['ok', false], ['ok', true], ['ok', true]]);
  assert.equal(out.open, 'ok', 'a start only reads');
  assert.match(out.off, /another program is using .* tried again by itself/);
  assert.ok(out.start.includes(out.off));
  assert.ok(out.lines.every((l) => l.startsWith('warn')), out.lines.join('\n'));
});

test('a renamed folder takes its whole history along, from a store with the rows of an older version too', async () => {
  const out = await run(`
    const db = olderStore();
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

test('its process answers when it is gone, once, and not after a stop, which waits for its exit', async () => {
  const child = () => Object.assign(new EventEmitter(), { pid: 7, killed: 0, kill() { this.killed++; } });
  const said = [];
  const begin = () => { const one = child(); const handle = startTidy({ file: 'f', nowMs: 5, start: (args) => { said.push(args); return one; }, ended: (error, result) => said.push(error?.message || result) }); return { one, handle }; };
  const a = begin().one;
  a.emit('message', { result: { before: 1 } });
  assert.deepEqual(said, [['f', '5']], 'it can still hold the file');
  a.emit('exit', 0);
  a.emit('exit', 0);
  const b = begin().one;
  b.emit('message', { error: 'disk full' });
  b.emit('exit', 0);
  begin().one.emit('exit', 3);
  const never = begin().one;
  never.pid = undefined;
  never.emit('error', new Error('no such program'));
  const { one, handle } = begin();
  let gone = false;
  const stopped = handle.stop().then(() => { gone = true; });
  one.emit('error', new Error('kill refused'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([one.killed, gone], [1, false]);
  one.emit('exit', null);
  await stopped;
  assert.deepEqual(said.filter((s) => !Array.isArray(s)), [{ before: 1 }, 'disk full', 'it ended with 3', 'no such program']);
});

test('the real process does it while the store has the file open; ended at any moment it leaves every row', async () => {
  const out = await run(`
    const db = olderStore();
    everyCase(db);
    for (let id = 10; id < 40; id++) add(db, id, {}, some('f' + id + '-', NOW - DAY, 300));
    const rows = () => JSON.stringify(db.prepare('SELECT * FROM responses ORDER BY 1').all());
    const before = pages(db), was = rows();
    const { startTidy } = require('./token-usage-tidy');
    const here = setInterval(() => {}, 1000); // the app has a window; nothing else keeps this thread
    const kept = [];
    for (const ms of [0, 60, 90, 120, 160]) {
      const one = startTidy({ file, nowMs: NOW, ended: () => {} });
      await new Promise((resolve) => setTimeout(resolve, ms));
      await one.stop();
      kept.push(rows() === was && db.pragma('quick_check', { simple: true }) === 'ok');
    }
    await new Promise((resolve, reject) => startTidy({ file, nowMs: NOW, ended: (error, r) => (error ? reject(error) : resolve(r)) })).finally(() => clearInterval(here));
    return { kept, rows: rows() === was, same: JSON.stringify(pages(db)) === JSON.stringify(before), due: db.prepare("SELECT value FROM meta WHERE key = 'last_tidy'").pluck().get() };`);
  assert.deepEqual(out.kept, [true, true, true, true, true]);
  assert.deepEqual([out.rows, out.same], [true, true]);
  assert.equal(out.due, '2026-12-20T12:00:00.000Z');
});

test('ended in the middle it is due again at the next start, but not more than three times in a month', async () => {
  const out = await run(`
    const db = olderStore();
    everyCase(db);
    // Ended in the longest part: what comes after it is not reached.
    const { isDue } = require('./token-usage-tidy');
    const cut = { pragma: (...a) => db.pragma(...a), prepare: (...a) => db.prepare(...a), transaction: (...a) => db.transaction(...a),
      exec(sql) { if (sql === 'VACUUM') throw new Error('ended'); return db.exec(sql); } };
    const meta = (key) => db.prepare('SELECT value FROM meta WHERE key = ?').pluck().get(key) ?? null;
    for (let id = 10; id < 14; id++) add(db, id, {}, some('f' + id + '-', NOW - DAY, 900));
    db.exec('DELETE FROM responses WHERE file_id > 9');
    const start = (on, at) => { try { tidy(on, file, at); return 'done'; } catch (err) { return err.message; } };
    const due = [];
    for (let i = 0; i < 3; i++) due.push(start(cut, NOW + i), isDue(meta('last_tidy'), NOW + i));
    // A month later there are three more, and one that comes to its end is enough.
    const month = NOW + 31 * DAY;
    due.push(start(cut, month), isDue(meta('last_tidy'), month), start(db, month + 1), isDue(meta('last_tidy'), month + 1));
    return { due, tries: meta('tidy_tries') };`);
  assert.deepEqual(out.due, ['ended', true, 'ended', true, 'ended', false, 'ended', true, 'done', false]);
  assert.equal(out.tries, null);
});

test('answers that an older version left with a file it took away go to the file that has them too', async () => {
  // 4184f0d5 moves what a renamed folder had by the sightings of its owner, which are gone here, and takes the row of the old file away.
  const out = await run(`
    const db = olderStore();
    add(db, 1, { gone: 1 }, some('m', NOW - DAY, 5));
    add(db, 2, { session: S2 }, some('other', NOW - DAY, 3));
    db.prepare("INSERT INTO files (id, rel_path, kind, slug, session_id, size, mtime_ms, birthtime_ms, head_hash, indexed_bytes) VALUES (9, 'new/s.jsonl', 'main', 'new', ?, 9, 9, 9, 'v1:1', 9)").run(S1);
    db.exec("DELETE FROM sightings WHERE file_id = 1; DELETE FROM files WHERE id = 1; INSERT INTO sightings SELECT message_id, 9 FROM responses WHERE file_id = 1 AND message_id <> 'm004'");
    const total = () => db.prepare('SELECT COUNT(*) AS n, SUM(output) AS output FROM responses').get();
    const before = total();
    tidy(db, file, NOW);
    return { before, after: total(), of: db.prepare('SELECT message_id AS id, file_id AS file, slug FROM responses ORDER BY 1').all().map((r) => r.id + ' ' + r.file + ' ' + r.slug), sightings: db.prepare('SELECT COUNT(*) FROM sightings').pluck().get() };`);
  assert.deepEqual(out.after, out.before);
  assert.deepEqual(out.of, ['m000 9 new', 'm001 9 new', 'm002 9 new', 'm003 9 new', 'm004 1 p', 'other000 2 p', 'other001 2 p', 'other002 2 p']);
  assert.equal(out.sightings, 0);
});

});
