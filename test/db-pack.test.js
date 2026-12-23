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

test('only the texts of sessions leave the index: every row, title and other text stays, and all is found as before', async () => {
  const out = await inDb(`
    for (let n = 0; n < 60; n++) session(n);
    session(60, 'the lighthouse keeper');
    db.upsertSearchEntries([{ id: 'plan.md', type: 'plan', title: 'Pier plan', body: 'wood and rope' }, { id: 'm.md', type: 'memory', title: 'Tide', body: 'high at noon' }]);
    db.setName('s1', 'my own name');
    db.setSetting('global', { fontSize: 14 });
    const kept = ['session_cache', 'session_meta', 'search_map'];
    const before = kept.map(all), entries = search();
    const packed = db.packIfDue(NOW);
    const same = kept.map((table, i) => JSON.stringify(all(table)) === JSON.stringify(before[i]));
    const wanted = entries.map((e) => (e.type === 'session' ? { ...e, body: '' } : e));
    db.upsertSearchEntries([{ id: 'new', type: 'session', folder: 'f', title: 'after it', body: '' }]);
    const starts = require('./session-starts').createSessionStarts({ titles: () => db.getSearchTitles('session'), textsAfter: db.getTextsAfter });
    return { packed, same, entries: JSON.stringify(search().filter((e) => e.id !== 'new')) === JSON.stringify(wanted), global: db.getSetting('global'),
      found: [db.searchByType('plan', ['rope']), db.searchByType('memory', ['noon']), db.searchByType('session', ['title 7']), db.searchByType('session', ['after']), await starts(['lighthouse']), await starts(['keeper', 'title 60'])],
      whole: raw.pragma('integrity_check', { simple: true }), again: db.packIfDue(NOW + DAY), nextMonth: db.packIfDue(NOW + 31 * DAY), noted: db.getSetting('dataTidied') };`);
  assert.deepEqual(out.same, [true, true, true]);
  assert.equal(out.entries, true);
  assert.deepEqual(out.global, { fontSize: 14 });
  assert.deepEqual(out.found, [['plan.md'], ['m.md'], ['s7'], ['new'], ['s60'], ['s60']]);
  assert.ok(out.packed.after < out.packed.before / 2, JSON.stringify(out.packed));
  assert.equal(out.whole, 'ok');
  assert.deepEqual([out.again, out.nextMonth], [null, null], 'a month later there is nothing to do');
  assert.deepEqual(out.noted, { lists: { at: Date.parse('2026-12-20T12:00:00Z'), ...out.packed } });
});

test('an older version that wrote texts again: once a month, not at every quit; and a file that is too large is left alone', async () => {
  const out = await inDb(`
    for (let n = 0; n < 30; n++) session(n);
    db.packIfDue(NOW);
    for (let n = 0; n < 30; n++) session(n, text(n + 100));
    const soon = db.packIfDue(NOW + DAY);
    const later = db.packIfDue(NOW + 31 * DAY);
    session(1, text(500));
    const own = new (require('better-sqlite3'))(file);
    let started = 0;
    const large = require('./db-pack').packIfDue(own, { file, nowMs: NOW, lastMs: null, mostBytes: 100, noteStart: () => started++ });
    own.close();
    return { soon, later: !!later, large, started };`);
  assert.deepEqual(out, { soon: null, later: true, large: null, started: 0 });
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
  assert.equal(folderText(state), 'C:\\Data has 1.5 GB: token numbers 811 MB, search 350 MB, list of sessions 289 MB.');
  assert.equal(folderText({ ...state, tidied: { lists: { at: 5, before: 289e6, after: 56e6 }, tokens: { at, before: 811e6, after: 430e6 } } }).split('. ')[1],
    `Last made smaller on ${on}: token numbers from 811 MB to 430 MB, list of sessions from 289 MB to 56 MB.`);
});
