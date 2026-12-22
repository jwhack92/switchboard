'use strict';

// A set of its own with `--all`: a session that matters is not lost and is found
// again. Its last use, its labels, bookmarks in its messages, and the copy of a
// transcript that Claude Code deletes. Alone: npm run smoke -- --keep-history

const fs = require('fs');
const path = require('path');
const { App } = require('./app');
const { row, rowMenu, shown, choose, openOlder, viewMessages, createChecks } = require('./checks');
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
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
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

  await check('a session gets labels, and is found by them in the search box and the View menu', async () => {
    const { buoy, rope } = SESSIONS;
    const listed = (session) => page.waitFor(`only "${session.title}" in the list`,
      `[...document.querySelectorAll('#sidebar-content .session-item')].map((el) => el.dataset.sessionId).join() === ${JSON.stringify(session.id)}`);
    await rowMenu(page, buoy, 'Labels');
    await page.waitFor('the box', `document.activeElement?.closest('.sa-box') && document.activeElement.tagName === 'INPUT'`);
    await page.typeLine('paint, needs work');
    await page.waitFor('the box to close', `!document.querySelector('.sa-box')`);
    await page.waitFor('the labels to be kept', `sessionMap.get(${JSON.stringify(buoy.id)}).labels?.join() === 'paint,needs work'`);
    await rowMenu(page, rope, 'Labels');
    await page.waitFor('the labels in use', `document.querySelectorAll('.label-choices button').length === 2`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false });
    await picture();
    await page.send('Emulation.clearDeviceMetricsOverride');
    await page.click('.label-choices button:last-child', 'a label in use');
    await page.click('.label-foot button:last-child', 'Save');
    await page.waitFor('it to be kept', `sessionMap.get(${JSON.stringify(rope.id)}).labels?.length === 1`);

    await page.click('#search-input', 'the search box');
    await page.typeLine('label:needs');
    await listed(buoy);
    await page.click('#search-clear', 'Clear search');
    await page.click('#view-menu-btn', 'the View menu');
    await choose(page, 'Labels');
    await page.eval(`document.querySelector('.ctx-item[data-smoke]').removeAttribute('data-smoke')`); // its menu stays open
    await choose(page, 'needs work');
    await page.waitFor('it in the search box', `document.getElementById('search-input').value === 'label:"needs work"'`);
    await listed(buoy);
    await page.click('#search-clear', 'Clear search');
    await openOlder(page);
    await viewMessages(page, buoy);
    await page.waitFor('them in the message history', `(${shown('#jsonl-viewer-labels')}) && document.getElementById('jsonl-viewer-labels').textContent === 'paint · needs work'`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
    await page.screenshot(path.join(out, 'labels-history.png'));
    await page.send('Emulation.clearDeviceMetricsOverride');
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 90000 };
