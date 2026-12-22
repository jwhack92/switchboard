'use strict';

// A set of its own with `--all`: a session that matters is not lost and is found
// again. Its last use, its labels, bookmarks in its messages, and the copy of a
// transcript that Claude Code deletes. Alone: npm run smoke -- --keep-history

const fs = require('fs');
const path = require('path');
const { App } = require('./app');
const { row, shown, openOlder, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = {
  buoy: { id: 'c1111111-1111-4111-8111-111111111111', title: 'Paint the buoy' },
  rope: { id: 'c2222222-2222-4222-8222-222222222222', title: 'Splice the rope' },
};
const HOUR_MS = 3600 * 1000;

const folderOf = (run) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
const fileOf = (run, session) => path.join(folderOf(run), `${session.id}.jsonl`);

function fill(run) {
  fs.mkdirSync(folderOf(run), { recursive: true });
  for (const session of Object.values(SESSIONS)) {
    fs.writeFileSync(fileOf(run, session), makeTranscript({
      sessionId: session.id, cwd: run.harbor, title: session.title, startMs: Date.now() - 6 * HOUR_MS, turns: 30,
    }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const start = async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of Object.values(SESSIONS)) await page.waitFor(`"${session.title}" in the list`, shown(row(session)), 15000);
  };
  await check('the app starts with sessions that matter', start);
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a title alone does not make a session look used', async () => {
    const age = () => page.eval(`document.querySelector(${JSON.stringify(row(SESSIONS.buoy) + ' .session-time')}).textContent`);
    const before = await age();
    const add = (record) => fs.appendFileSync(fileOf(run, SESSIONS.buoy), JSON.stringify({ sessionId: SESSIONS.buoy.id, timestamp: new Date().toISOString(), ...record }) + '\n');
    add({ type: 'ai-title', aiTitle: 'Paint the buoy red' });
    await page.waitFor('the new title', `document.querySelector(${JSON.stringify(row(SESSIONS.buoy) + ' .session-summary')}).textContent === 'Paint the buoy red'`);
    if (await age() !== before) throw new Error(`last used was ${before}, is ${await age()}`);
    add({ type: 'user', message: { role: 'user', content: 'And the chain' } });
    await page.waitFor('a message to count', `Date.now() - new Date(sessionMap.get(${JSON.stringify(SESSIONS.buoy.id)}).modified) < 60000`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 90000 };
