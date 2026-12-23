'use strict';

// What a user has besides the data of real-data.js at the end of a day: sessions open in three
// windows, messages that wait, a text nobody sent, sets, keys, groups. Made in the older app.
// And two ways to look at it: SEEN_MORE in the page, rowsOf() in the files.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { waitFor, sleep } = require('../smoke/app');
const { screenOf } = require('../smoke/checks');
const data = require('./real-data');

const REPO = path.join(__dirname, '..', '..');
const { id } = data;
// Odd ones: these are in the six folders that have most of the sessions.
const OPEN = Array.from({ length: 21 }, (_, i) => 5 + i * 2).filter((n) => n !== 25).map(id);
const WINDOWS = [OPEN.slice(0, 8), OPEN.slice(8, 15), OPEN.slice(15)];
const BOUNDS = [{ x: 20, y: 20, width: 1200, height: 800 }, { x: 200, y: 60, width: 1000, height: 700 }, { x: 400, y: 100, width: 900, height: 640 }];
const PAUSED = OPEN[0], WAITS = OPEN[1], DRAFT = OPEN[2], ASIDE = OPEN[3];
const UNSENT = 'half a sentence about the gate';

const call = (page, code, ms = 60000) => page.eval(`(async () => {
  const api = window.api;
  const ok = async (what, promise) => { const answer = await promise; if (answer?.error || answer?.ok === false) throw new Error(what + ': ' + (answer.error || 'refused')); return answer; };
  ${code}
})()`, ms);

/** What needs no open session. */
const useMore = (page, run) => call(page, `
  const at = ${JSON.stringify({ aside: id(60), f: Array.from({ length: 6 }, (_, i) => run[`f${i}`]), some: [id(1), id(2), id(12)] })};
  await ok('labels', api.setSessionLabels(at.some[0], ['boats', 'ä & b'], []));
  await ok('labels', api.setSessionLabels(at.some[1], ['boats'], []));
  await ok('color', api.setSessionColor(at.some[1], 'blue'));
  await ok('color', api.setFolderColor(at.f[3], 'red'));
  await ok('star', api.setProjectStar(at.f[4], true));
  await ok('group', api.changeFolderGroups({ type: 'place', folders: [at.f[0], at.f[1]], group: { name: 'Harbor work' } }));
  await ok('group', api.changeFolderGroups({ type: 'place', folders: [at.f[2]], group: { name: 'Später' } }));
  for (let i = 0; i < 12; i++) await ok('prompt', api.savedPrompts('save', { name: 'Prompt ' + i, text: 'Look at {branch}\\nand <b>' + i + '</b>', projectPath: i % 3 ? null : at.f[i % 6] }));
  await ok('key', api.setAppKey('grid', 'Ctrl+Shift+Digit7'));
  await ok('key', api.setAppKey('agents', ''));
  await ok('aside', api.setSessionAside(at.aside, { untilMs: Date.now() + 3 * 86400000 }));
  await ok('copy', api.setKeepCopy(at.some[2], true));
  await ok('bookmark', api.putBookmark({ messageId: 'smoke-message', sessionId: at.some[0], note: 'here "it" began', text: 'the mast', at: new Date(0).toISOString() }));
  await ok('options', api.keepStartOptions(at.some[0], { addDirs: '/var' }));
  await ok('settings', api.mergeSetting('global', { terminalFontSize: 15, look: 'light', terminalTheme: 'dracula', notifyFinished: true, visibleSessionCount: 7, askBeforeQuit: false, sessionMaxAgeDays: 12, speechRate: 1.5 }));
`);

/** Opens the twenty in their windows, and leaves work in them. */
async function openAll(at, run) {
  const { app, main } = at;
  while (app.pages.length < 3) { await at.page.eval('window.api.newWindow() && 0'); await app.windows(app.pages.length + 1); }
  const place = "process.mainModule.require('electron').BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).filter((w) => /index.html/.test(w.webContents.getURL()))";
  await main.eval(`${place}.forEach((w, i) => w.setBounds(${JSON.stringify(BOUNDS)}[i]))`);
  await Promise.all(app.pages.map(async (page, i) => {
    await page.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null', 30000);
    for (const one of WINDOWS[i]) await page.eval(`openSessionHere(sessionMap.get('${one}')).then(() => 0)`, 30000);
    for (const one of WINDOWS[i]) await page.waitFor(`the program of ${one}`, `${screenOf(one)}.includes('stand-in ready')`, 40000);
  }));
  const [first] = app.pages;
  await call(first, `
    await ok('pause', api.nextMessages('pause', '${PAUSED}'));
    for (const text of ['first of three', 'second <i>of</i> three', 'third']) await ok('message', api.nextMessages('add', '${PAUSED}', text));
    api.sendInput('${WAITS}', 'work\\r');
    await new Promise((done) => setTimeout(done, 1500));
    await ok('message', api.nextMessages('add', '${WAITS}', 'when it is done'));
    await ok('set', api.startSets('save', { name: 'Morning', all: true }));
  `).catch((err) => { throw new Error(`the open sessions: ${err.message}`); });
  await first.eval(`window.api.sendInput('${DRAFT}', ${JSON.stringify(`box\r`)}); 0`);
  await sleep(300);
  await first.eval(`window.api.sendInput('${DRAFT}', ${JSON.stringify(UNSENT)}); 0`);
  await first.waitFor('the unsent text', `${screenOf(DRAFT)}.includes(${JSON.stringify(UNSENT)})`);
  await sleep(1000); // the record of the open ones is written half a second after a change
}

/** What is on screen or one click away, beside what look.js asks for. */
const SEEN_MORE = `(async () => {
  const api = window.api, all = await Promise.all([api.getFolderGroups(), api.getFolderColors(), api.getProjectStars(), api.savedPrompts('list'), api.startSets('list'), api.getAppKeys(), api.getBookmarks(), api.sessionKeepOverview()]);
  const [groups, colors, stars, prompts, sets, keys, marks, keep] = all;
  const lists = {}; for (const id of ${JSON.stringify([PAUSED, WAITS])}) { const { items, paused, count } = await api.nextMessages('list', id); lists[id] = { items: items.map((one) => one.text), paused, count }; }
  const rows = {};
  for (const folder of cachedAllProjects) for (const s of folder.sessions) rows[s.sessionId] = { labels: s.labels, color: s.color, aside: s.aside?.untilMs || null, onlyCopy: !!s.onlyCopy };
  const options = await api.getStartOptions('${id(1)}');
  const tokens = {};
  const day = (back) => new Date(Date.now() - back * 86400000).toLocaleDateString('sv');
  for (const [name, range] of Object.entries({ all: {}, month: { from: day(30), to: day(0) }, older: { from: day(89), to: day(40) } })) { const { scan, ...sums } = await api.getTokenStatsSummary(range); tokens[name] = sums; }
  return { groups, colors, stars, prompts, sets, keys, marks, copies: { count: keep.count, bytes: keep.bytes, failed: keep.failed }, lists, rows, options, tokens,
    sidebar: [...document.querySelectorAll('#sidebar-content .session-item')].map((el) => el.dataset.sessionId),
    asks: document.querySelector('.restore-bar-text')?.textContent || null };
})()`;

/** Every row of both databases but the search index, read from a copy. Of the token use sums and a check of all rows. */
function rowsOf(dir) {
  const run = spawnSync(require('electron'), ['--max-old-space-size=4096', '-e', `
    const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), Database = require(process.argv[2]);
    const from = process.argv[1], dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-look-')), out = {};
    try {
      for (const f of ['switchboard.db', 'token-usage.db']) for (const end of ['', '-wal']) if (fs.existsSync(path.join(from, f + end))) fs.copyFileSync(path.join(from, f + end), path.join(dir, f + end));
      const db = new Database(path.join(dir, 'switchboard.db'));
      out.check = db.pragma('integrity_check', { simple: true });
      for (const name of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_%'").pluck().all()) {
        const key = db.pragma('table_info(' + name + ')').filter((c) => c.pk).map((c) => c.name);
        out[name] = Object.fromEntries(db.prepare('SELECT * FROM ' + name).all().map((row, i) => [key.length ? key.map((k) => row[k]).join(' ') : i, row]));
      }
      for (const row of Object.values(out.settings)) row.value = JSON.parse(row.value);
      out.searchTitles = db.prepare("SELECT COUNT(*) FROM search_map WHERE type LIKE 'session%'").pluck().get();
      db.close();
      const tokens = new Database(path.join(dir, 'token-usage.db'));
      const all = crypto.createHash('sha1');
      for (const row of tokens.prepare('SELECT * FROM responses ORDER BY message_id').raw().iterate()) all.update(JSON.stringify(row));
      out.tokens = { check: tokens.pragma('integrity_check', { simple: true }), hash: all.digest('hex'), files: tokens.prepare('SELECT COUNT(*) FROM files').pluck().get(),
        lost: tokens.prepare('SELECT COUNT(*) FROM responses WHERE file_id NOT IN (SELECT id FROM files)').pluck().get(),
        ...tokens.prepare('SELECT COUNT(*) AS answers, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead, SUM(cache_write) AS cacheWrite FROM responses').get() };
      tokens.close();
      process.stdout.write(JSON.stringify(out));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }`, dir, path.join(REPO, 'node_modules', 'better-sqlite3')],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', maxBuffer: 1 << 29 });
  if (run.status) throw new Error(`the databases cannot be read: ${run.stderr}`);
  return JSON.parse(run.stdout);
}

/** { path: hash } of every file below a folder. */
function filesOf(dir) {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort()
    .map((file) => [path.relative(dir, file), crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex')]));
}

module.exports = { OPEN, WINDOWS, PAUSED, WAITS, DRAFT, ASIDE, UNSENT, useMore, openAll, call, SEEN_MORE, rowsOf, filesOf, waitFor };
