'use strict';
// db-pack.js: switchboard.db gets smaller at a quit, and what stays; and session-starts.js, which finds
// what the index no longer has. db.js loads only under Electron's ABI, so each test runs its body in the
// Electron binary run as Node, on a data folder of its own (the pattern of test/db-search-index.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');
const { createSessionStarts } = require('../session-starts');
const { createDataFolder } = require('../data-folder');
const said = require('../public/data-folder-settings');
const { sizeText } = require('../public/session-keep');
const folderText = (state) => said.folderText(state, sizeText).replace(/\u00a0/g, ' ');

const APP_DIR = path.join(__dirname, '..');
const ENV = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: APP_DIR, env: ENV });

async function inDb(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-db-pack-'));
  try {
    const code = `const db = require('./db');
      const file = ${JSON.stringify(path.join(dir, 'switchboard.db'))}, DAY = 86400000, NOW = Date.parse('2026-12-20T12:00:00Z');
      const raw = new (require('better-sqlite3'))(file, { readonly: true });
      const text = (n) => Array.from({ length: 900 }, (_, i) => (n * 7919 + i * 104729).toString(36)).join(' ');
      /** A session as an older version stored it: its text in the index too. */
      const session = (n, body = text(n)) => {
        db.upsertCachedSessions([{ sessionId: 's' + n, folder: 'f', projectPath: '/p', summary: 'title ' + n, firstPrompt: 'x', textContent: body, headHash: 'v5:x', indexedBytes: 5 }]);
        db.upsertSearchEntries([{ id: 's' + n, type: 'session', folder: 'f', title: 'title ' + n, body }]);
      };
      const all = (table) => raw.prepare('SELECT * FROM ' + table + ' ORDER BY 1').all();
      const search = () => raw.prepare('SELECT m.rowid, m.id, m.type, f.title, f.body FROM search_map m JOIN search_fts f ON f.rowid = m.rowid ORDER BY 1').all();
      (async () => { ${body} })().then((out) => { raw.close(); db.closeDb(); console.log(JSON.stringify(out)); }, (err) => { console.error(err); process.exit(1); });`;
    const r = await host.run({ code, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

// A folder and a thread of its own each: some at a time.
test.describe('the two steps', { concurrency: 4 }, () => {

test('only the texts of sessions leave the index: every row, title and other text stays, and all is found as before', async () => {
  const out = await inDb(`
    for (let n = 0; n < 60; n++) session(n);
    session(60, 'the lighthouse keeper');
    db.upsertSearchEntries([{ id: 'plan.md', type: 'plan', title: 'Pier plan', body: 'wood and rope' }, { id: 'm.md', type: 'memory', title: 'Tide', body: 'high at noon' }]);
    db.setName('s1', 'my own name');
    db.setSetting('global', { fontSize: 14 });
    const kept = ['session_cache', 'session_meta', 'search_map'];
    const before = kept.map(all), entries = search();
    const packed = [await db.packIfDue(NOW), await db.packIfDue(NOW)]; // two quits
    const same = kept.map((table, i) => JSON.stringify(all(table)) === JSON.stringify(before[i]));
    const wanted = entries.map((e) => (e.type === 'session-title' ? { ...e, body: '' } : e));
    db.upsertSearchEntries([{ id: 'new', type: 'session', folder: 'f', title: 'after it', body: '' }]);
    const starts = require('./session-starts').createSessionStarts({ titles: () => db.getSearchTitles('session'), textsAfter: db.getTextsAfter });
    return { packed, same, entries: JSON.stringify(search().filter((e) => e.id !== 'new')) === JSON.stringify(wanted), global: db.getSetting('global'),
      found: [db.searchByType('plan', ['rope']), db.searchByType('memory', ['noon']), db.searchByType('session', ['title 7']), db.searchByType('session', ['after']), await starts(['lighthouse']), await starts(['keeper', 'title 60'])],
      whole: raw.pragma('integrity_check', { simple: true }), again: await db.packIfDue(NOW + DAY), nextMonth: await db.packIfDue(NOW + 31 * DAY), noted: db.getSetting('dataTidied') };`);
  assert.deepEqual(out.same, [true, true, true]);
  assert.equal(out.entries, true);
  assert.deepEqual(out.global, { fontSize: 14 });
  assert.deepEqual(out.found, [['plan.md'], ['m.md'], ['s7'], ['new'], ['s60'], ['s60']]);
  assert.deepEqual(out.packed.map(({ step }) => step), ['index', 'file']);
  assert.ok(out.packed[1].after < out.packed[0].before / 2, JSON.stringify(out.packed));
  assert.equal(out.whole, 'ok');
  assert.deepEqual([out.again, out.nextMonth], [null, null], 'a month later there is nothing to do');
  assert.deepEqual(out.noted, { lists: { at: Date.parse('2026-12-20T12:00:00Z'), before: out.packed[0].before, after: out.packed[1].after } });
});

test('who packs goes on meanwhile: it is done in a thread, which has let go of the file at the end; nothing is begun when nothing is due', async () => {
  const out = await inDb(`
    for (let n = 0; n < 200; n++) session(n);
    const turns = [];
    for (let quit = 0; quit < 2; quit++) {
      let on = true, count = 0;
      const packing = db.packIfDue(NOW).then((done) => { on = false; return done; });
      while (on) { count++; await new Promise((resolve) => setTimeout(resolve, 1)); }
      turns.push([(await packing).step, count > 3]);
      db.setSetting('mine', quit); // nobody has the file any more
    }
    return { turns, mine: db.getSetting('mine'), third: db.packIfDue(NOW) };`);
  assert.deepEqual(out, { turns: [['index', true], ['file', true]], mine: 1, third: null });
});

test('a step that fails in the thread says why', async () => {
  const out = await inDb(`
    for (let n = 0; n < 30; n++) session(n);
    const own = new (require('better-sqlite3'))(file);
    own.exec('BEGIN IMMEDIATE'); // another program has the file
    const why = await db.packIfDue(NOW).catch((err) => err.message);
    own.close();
    return why;`);
  assert.equal(out, 'database is locked (SQLITE_BUSY)');
});

test('an older version that wrote texts again: once a month, not at every quit; and a file that is too large is left alone', async () => {
  const out = await inDb(`
    for (let n = 0; n < 30; n++) session(n);
    await db.packIfDue(NOW);
    await db.packIfDue(NOW);
    for (let n = 0; n < 30; n++) session(n, text(n + 100));
    const soon = await db.packIfDue(NOW + DAY);
    const later = await db.packIfDue(NOW + 31 * DAY);
    session(1, text(500));
    const own = new (require('better-sqlite3'))(file);
    let started = 0;
    const large = require('./db-pack').packIfDue(own, { file, nowMs: NOW, mostBytes: 100, note: () => started++ });
    own.close();
    return { soon, later: !!later, large, started };`);
  assert.deepEqual(out, { soon: null, later: true, large: null, started: 0 });
});

test('a step that did not end goes on at the next quit, three times; its note is written with the index or not at all', async () => {
  const out = await inDb(`
    const { packIfDue } = require('./db-pack');
    const own = new (require('better-sqlite3'))(file);
    let last, ends = null; // ends: the note at which the process is gone
    const note = (what) => { if (ends?.(what)) throw new Error('gone'); last = what; };
    const quit = (day, more) => { try { return packIfDue(own, { file, nowMs: NOW + day * DAY, last, note, ...more })?.step ?? null; } catch (err) { return err.message; } };
    const vacuumEnds = { freeBytes: () => { throw new Error('gone'); } };
    const texts = () => own.prepare("SELECT COUNT(*) FROM search_map m JOIN search_fts_content c ON c.id = m.rowid WHERE c1 <> ''").pluck().get();
    for (let n = 0; n < 60; n++) session(n);
    ends = (what) => what.owed && !what.tries;
    const index = [quit(0), texts(), last.tries];
    ends = null;
    index.push(quit(0), texts());
    const { before } = last;
    const file1 = [quit(0, vacuumEnds), last.owed, last.before === before, quit(0, vacuumEnds), quit(0, vacuumEnds), last.tries, quit(0), quit(29)];
    const month = [quit(32), last.before === before, last.after < before / 2, last.owed, last.tries];
    // Ended after the work and before the note: once more it is looked at, and that is all.
    last = { at: NOW, tries: 1 };
    const nothingLeft = [quit(1), last.tries];
    own.close();
    return { index, file1, month, nothingLeft };`);
  assert.deepEqual(out.index, ['gone', 60, 1, 'index', 0]);
  assert.deepEqual(out.file1, ['gone', true, true, 'gone', 'gone', 3, null, null]);
  assert.deepEqual(out.month, ['file', true, true, null, null]);
  assert.deepEqual(out.nothingLeft, [null, null]);
});

test('an older version finds its index empty and fills it; back again, every session is there once and one it deleted is not', async () => {
  const out = await inDb(`
    // What b5bfedf asks before it lists anything, and how it writes a session (its db.js).
    const populated = () => own.prepare('SELECT COUNT(*) as cnt FROM search_map WHERE type = ?').get('session').cnt > 0;
    const asOlder = (id, title, body) => {
      const at = own.prepare('INSERT OR REPLACE INTO search_map(id, type, folder) VALUES (?, ?, ?)').run(id, 'session', 'f').lastInsertRowid;
      own.prepare('INSERT OR REPLACE INTO search_fts(rowid, title, body) VALUES (?, ?, ?)').run(at, title, body);
    };
    const Database = require('better-sqlite3');
    const own = new Database(file);
    for (let n = 0; n < 30; n++) session(n);
    db.upsertSearchEntries([{ id: 'plan.md', type: 'plan', title: 'Pier plan', body: 'wood and rope' }]);
    const notPacked = populated();
    await db.packIfDue(NOW);
    await db.packIfDue(NOW);
    const packed = populated();
    for (let n = 0; n < 20; n++) asOlder('s' + n, 'title ' + n + ' older', text(n));
    const filled = populated();
    // It deletes a session, and sees only its own row of it.
    own.exec("DELETE FROM session_cache WHERE sessionId = 's4'; DELETE FROM search_fts WHERE rowid IN (SELECT rowid FROM search_map WHERE type = 'session' AND id = 's4'); DELETE FROM search_map WHERE type = 'session' AND id = 's4'");
    const { takeOverSessionRows } = require('./db-pack');
    takeOverSessionRows(own);
    const listed = db.getSearchTitles('session').map((row) => row.id + ' ' + row.title).sort();
    const again = (await db.packIfDue(NOW + 31 * DAY))?.step;
    const left = own.prepare('SELECT (SELECT COUNT(*) FROM search_fts_docsize) = (SELECT COUNT(*) FROM search_map)').pluck().get();
    const answer = { notPacked, packed, filled, count: listed.length, one: listed.find((l) => l.startsWith('s3 ')), gone: listed.some((l) => l.startsWith('s4 ')), kept: listed.find((l) => l.startsWith('s25 ')), again, left,
      found: [db.searchByType('session', ['title 7']), db.searchByType('plan', ['rope'])], populated: db.isSearchIndexPopulated() };
    own.close();
    return answer;`);
  assert.deepEqual(out, { notPacked: false, packed: false, filled: true, count: 29, one: 's3 title 3 older', gone: false, kept: 's25 title 25', again: 'index', left: 1, found: [['s7'], ['plan.md']], populated: true });
});

});

test('killed at ten moments of the two steps: every name, title and text is still there, and the next quits finish them', async (t) => {
  const { spawn } = require('child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-db-kill-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  /**
   * Runs code in a process of its own. killAt: so many ms after it began. It ends itself, as hard as
   * anybody else would: on Windows this process stands still for a second while it starts another one.
   */
  const node = (dir, code, killAt = null) => new Promise((resolve) => {
    if (killAt !== null) code = code.replace("console.log('begin');", `setTimeout(() => process.kill(process.pid, 'SIGKILL'), ${killAt});`);
    const child = spawn(require('electron'), ['-e', `(async () => { ${code} })()`], { cwd: APP_DIR, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (part) => { out += part; });
    child.on('close', () => resolve(out.trim()));
  });
  /** The same in a thread, for what is not ended: starting Electron takes longer than all it does here. */
  const inThread = async (dir, code) => {
    const r = await host.run({ code: `(async () => { ${code} })()`, env: { ...ENV, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const LOOK = `const raw = new (require('better-sqlite3'))(process.env.SWITCHBOARD_DATA_DIR + '/switchboard.db');
    const rows = ["SELECT * FROM session_meta", "SELECT sessionId, textContent FROM session_cache", "SELECT m.id, f.title FROM search_map m JOIN search_fts f ON f.rowid = m.rowid", "SELECT * FROM settings WHERE key = 'global'"];
    const hash = require('crypto').createHash('sha1').update(JSON.stringify(rows.map((sql) => raw.prepare(sql + ' ORDER BY 1').all()))).digest('hex');
    console.log(hash + ' ' + raw.pragma('integrity_check', { simple: true }));`;
  const TWO_QUITS = `const db = require('./db'); const from = Date.now(); console.log('begin'); const steps = [await db.packIfDue(), await db.packIfDue()].map((done) => done?.step); console.log('took ' + (Date.now() - from) + ' ' + steps); db.closeDb();`;
  const full = path.join(root, 'full');
  await node(full, `const db = require('./db'); for (let n = 0; n < 400; n++) { const body = Array.from({ length: 900 }, (_, i) => (n * 7919 + i * 104729).toString(36)).join(' ');
    db.upsertCachedSessions([{ sessionId: 's' + n, folder: 'f', projectPath: '/p', summary: 'title ' + n, firstPrompt: 'x', textContent: body, headHash: 'v5:x', indexedBytes: 5 }]);
    db.upsertSearchEntries([{ id: 's' + n, type: 'session', folder: 'f', title: 'title ' + n, body }]); db.setName('s' + n, 'name ' + n); } db.setSetting('global', { fontSize: 14 }); db.closeDb();`);
  const was = await inThread(full, LOOK);
  assert.match(was, /^[0-9a-f]{40} ok$/);
  // Each from the same file as it was before.
  const again = (name) => { const dir = path.join(root, name); fs.cpSync(full, dir, { recursive: true }); return dir; };
  let took = Number(/took (\d+) index,file$/.exec(await node(again('whole'), TWO_QUITS))[1]);
  let cut = 0;
  await Promise.all([0, 5].map(async (first) => {
    for (let n = first; n < first + 5; n++) {
      const dir = again('cut-' + n), ms = Math.round(took * (n + 0.5) / 10);
      const end = /took (\d+)/.exec(await node(dir, TWO_QUITS, ms));
      if (!end) cut++;
      else took = Math.min(took, end[1]); // the first one can be the slowest by far: the next are ended sooner
      assert.equal(await inThread(dir, LOOK), was, `killed after ${ms} of ${took} ms`);
      assert.match(await inThread(dir, TWO_QUITS), /took/, 'the next quit is a quit');
      assert.equal(await inThread(dir, LOOK), was, `killed after ${ms} of ${took} ms, and finished`);
    }
  }));
  assert.ok(cut >= 5, `only ${cut} of 10 were in the middle`);
});

test('the start of a text: every word in it or in the title, in any writing; an ended search answers nothing', async () => {
  const rows = [['a', 'The Harbor'], ['b', 'über den Pier'], ['c', null], ['d', 'x'.repeat(10)]].map(([sessionId, textContent], i) => ({ rowid: i * 3 + 1, sessionId, textContent }));
  const starts = createSessionStarts({ titles: () => [{ id: 'c', title: 'Harbor Pier' }], textsAfter: (after, count) => rows.filter((r) => r.rowid > after).slice(0, Math.min(count, 2)) });
  assert.deepEqual(await starts(['harbor']), ['a', 'c']);
  assert.deepEqual(await starts(['harbor', 'pier']), ['c']);
  assert.deepEqual([await starts(['uber']), await starts(['über']), await starts([])], [['b'], ['b'], []]);
  const stop = new AbortController();
  stop.abort();
  assert.equal(await starts(['harbor'], stop.signal), undefined);
});

test('the data folder: its parts by name, and the last time it was made smaller', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-data-folder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, bytes) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes)); };
  for (const [name, bytes] of [['token-usage.db', 50], ['token-usage.db-wal', 5], ['token-usage.db.before-rebuild-1', 7], ['switchboard.db', 40], ['search.db', 30], ['kept-sessions/a/b.gz', 9], ['backups/x.json', 3], ['odd', 1]]) write(name, bytes);
  const settings = { dataTidied: { lists: { at: 5, before: 289e6, after: 56e6 } } };
  const db = { getSetting: (key) => settings[key], setSetting: (key, value) => { settings[key] = value; } };
  const folder = createDataFolder({ dir, db, log: {} });
  folder.tokensTidied({ before: 100, after: 90 });
  const state = await folder.state();
  assert.deepEqual(state, { dir, bytes: 145, parts: { tokens: 55, oldTokens: 7, lists: 40, search: 30, copies: 9, backups: 3, other: 1 }, tidied: settings.dataTidied });
  folder.tokensTidied({ before: 811e6, after: 430e6 });
  assert.equal(settings.dataTidied.tokens.after, 430e6);
  assert.equal(settings.dataTidied.lists.at, 5, 'the other one stays');
});

test('what the settings say of it', () => {
  const at = new Date(2026, 11, 22).getTime();
  const on = new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  const state = { dir: 'C:\\Data', bytes: 1.5e9, parts: { lists: 289e6, tokens: 811e6, search: 350e6, other: 1e6 }, tidied: {} };
  assert.equal(folderText(state), '1.5 GB: token numbers 811 MB, search 350 MB, list of sessions 289 MB.');
  assert.equal(folderText({ ...state, tidied: { lists: { at: 5, before: 289e6, after: 56e6 }, tokens: { at, before: 811e6, after: 430e6 } } }).split('. ')[1],
    `Last made smaller on ${on}: token numbers from 811 MB to 430 MB, list of sessions from 289 MB to 56 MB.`);
});
