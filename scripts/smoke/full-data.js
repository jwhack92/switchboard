'use strict';

// A data folder that an older version filled, with `--all` or alone with --full-data: the start is not
// held up while token-usage.db gets smaller, the quit makes switchboard.db smaller, and all is there after.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, PATIENCE, waitFor } = require('./app');
const { openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const idOf = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

const ROOT = path.join(__dirname, '..', '..');
const SESSIONS = 300;
const MESSAGES = 60000;
const HELD_MS = 500;        // main-stall.js calls that much a stall
const inElectron = (run, ...args) => execFileSync(require('electron'), args, { cwd: ROOT, env: { ...run.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: run.data }, stdio: 'pipe', timeout: 60000 });

/** What an older version did to the search index at every session, and that nothing was done about it yet. */
const AS_OLDER = `const db = require('./db');
  const titles = new Map(db.getSearchTitles('session').map((row) => [row.id, row.title]));
  for (const { sessionId, textContent } of db.getTextsAfter(0, 1e6)) {
    db.upsertSearchEntries([{ id: sessionId, type: 'session', folder: db.getCachedFolder(sessionId), title: titles.get(sessionId), body: textContent }]);
  }
  db.deleteSetting('dataTidied');
  db.closeDb();`;

function fill(run) {
  inElectron(run, path.join(ROOT, 'scripts', 'data-size.js'), '--data-dir', run.data, '--make', '--older', '--messages', String(MESSAGES), '--sessions', '1');
  const folder = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(folder, { recursive: true });
  for (let n = 0; n < SESSIONS; n++) {
    const at = new Date(Date.now() - (n + 1) * 600000);
    const words = Array.from({ length: 1000 }, (_, i) => (n * 7919 + i * 104729).toString(36));
    const line = (type, content, i) => JSON.stringify({ type, uuid: `${n}-${i}`, sessionId: idOf(n), cwd: run.harbor, timestamp: at.toISOString(), message: { role: type, content } });
    const file = path.join(folder, `${idOf(n)}.jsonl`);
    fs.writeFileSync(file, [line('user', `Boat ${n}`, 0), ...Array.from({ length: 20 }, (_, i) => line('assistant', [{ type: 'text', text: `${n === 7 && i === 3 ? 'quokkaferry ' : ''}${words.slice(i * 50, i * 50 + 50).join(' ')}` }], i + 1))].join('\n') + '\n');
    fs.utimesSync(file, at, at);
  }
}

async function runChecks(run, out, results) {
  let page = null;
  let app = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const logFile = path.join(out, 'app.log');
  const log = () => fs.readFileSync(logFile, 'utf8');
  const sizeOf = (name) => fs.statSync(path.join(run.data, name)).size;
  const start = async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile });
    [page] = await app.windows(1);
    await openOlder(page);
  };
  const quit = async () => {
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    if (app.exit.code !== 0) throw new Error(`it ended with ${app.exit.code}`);
  };
  /** The search over sessions, as the box asks it. */
  const found = (words) => page.eval(`window.api.search('session', ${JSON.stringify(words)}, false).then((answer) => answer.ids)`);

  await check('a start with a large old database is not held up while it is made smaller', async () => {
    const before = sizeOf('token-usage.db');
    await start();
    // How long an answer of the main process takes, all the time until it is done.
    await page.eval(`(() => { window.longest = 0; (async () => { while (window.longest >= 0) {
      const from = performance.now(); await window.api.getSetting('global'); window.longest = Math.max(window.longest, performance.now() - from);
      await new Promise((resolve) => setTimeout(resolve, 20)); } })(); })()`);
    await waitFor('the token numbers to be made smaller', () => /\[token-usage\] tidied: [1-9]/.test(log()), 40000);
    const longest = await page.eval('window.longest');
    if (longest > HELD_MS * PATIENCE) throw new Error(`an answer took ${Math.round(longest)} ms`);
    if (!(sizeOf('token-usage.db') < before * 0.8)) throw new Error(`${before} -> ${sizeOf('token-usage.db')} bytes`);
  });

  await check('the settings say how large the data folder is, and what was done', async () => {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the line', `/ has \\d.*token numbers.*Last made smaller on .*token numbers from \\d/.test(document.getElementById('sv-data-folder')?.textContent)`);
    await page.eval(`document.getElementById('sv-data-folder').scrollIntoView({ block: 'center' })`);
    await picture();
    await page.escape();
  });

  await check('a quit makes the list of sessions smaller, and every session is there and is found', async () => {
    await quit();
    inElectron(run, '-e', AS_OLDER);
    const before = sizeOf('switchboard.db');
    // The index at one quit, the file at the next.
    for (const done of [/switchboard\.db: the search index was made anew/, /switchboard\.db: \d+ -> \d+ bytes/]) {
      await start();
      await quit();
      if (!done.test(log())) throw new Error(`the log does not say ${done}`);
    }
    const line = /\[data\] switchboard\.db: (\d+) -> (\d+) bytes/g;
    const [, from, to] = [...log().matchAll(line)].at(-1) || [];
    if (!(Number(to) < Number(from) * 0.7)) throw new Error(`${before} bytes, then ${from} -> ${to}`);
    await start();
    const sessions = await page.eval('sessionMap.size');
    if (sessions < SESSIONS) throw new Error(`${sessions} sessions`);
    // At once, before search.db was looked at: the start of the text; and by its title.
    for (const words of ['quokkaferry', 'Boat 7']) {
      const ids = await found(words);
      if (!ids.includes(idOf(7))) throw new Error(`"${words}" found ${ids.length} without it`);
    }
    await quit();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 180000 };
