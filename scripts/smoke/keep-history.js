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
  fork: { id: 'c3333333-3333-4333-8333-333333333333', title: 'Splice the rope again' },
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
  // A fork: the messages of the other session, with their ids, and more of its own.
  const lines = fs.readFileSync(fileOf(run, SESSIONS.rope), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const copied = lines.map((line) => ({ ...line, sessionId: SESSIONS.fork.id, forkedFrom: { sessionId: SESSIONS.rope.id, messageUuid: line.uuid } }));
  fs.writeFileSync(fileOf(run, SESSIONS.fork), JSON.stringify({ type: 'custom-title', customTitle: SESSIONS.fork.title, sessionId: SESSIONS.fork.id }) + '\n'
    + copied.map((line) => JSON.stringify(line) + '\n').join(''));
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

  await check('a message gets a bookmark and a note, and the list and the keys lead there, in a fork too', async () => {
    const { rope, fork } = SESSIONS;
    const at = (text) => `document.activeElement?.classList.contains('jsonl-marked') && document.activeElement.textContent.includes(${JSON.stringify(text)})`;
    const press = (key) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0) });
    const mark = async (text) => {
      await page.eval(`(() => {
        const el = [...document.querySelectorAll('.jsonl-entry')].find((one) => one.querySelector('.jsonl-text')?.textContent.trim() === ${JSON.stringify(text)});
        document.querySelector('.smoke-marked')?.classList.remove('smoke-marked');
        el.classList.add('smoke-marked');
        el.scrollIntoView({ block: 'center' });
      })()`);
      await page.click('.smoke-marked > .jsonl-mark', 'the bookmark of a message');
      await page.waitFor('its note to have the keyboard', `document.activeElement.matches('.smoke-marked .jsonl-note input')`);
    };
    await viewMessages(page, rope);
    await page.waitFor('the messages', `document.getElementById('jsonl-viewer-session-id').textContent === ${JSON.stringify(rope.id)} && document.querySelectorAll('.jsonl-entry').length > 50`);
    await mark('Answer 4.');
    await page.typeLine('the good knot');
    await page.waitFor('the message to have the keyboard', at('Answer 4.'));
    await mark('Answer 20.');
    await page.escape();
    await page.waitFor('the message to have it, and the history still there', at('Answer 20.'));
    await press('n');
    await page.waitFor('the first one again', at('Answer 4.'));
    await press('p');
    await page.waitFor('the last one', at('Answer 20.'));
    await page.click('#history-marks-btn', 'Bookmarks');
    await page.waitFor('both in the list', `[...document.querySelectorAll('.history-marks-list .history-mine-text')].map((el) => el.textContent).join() === 'the good knot · Answer 4.,Answer 20.'`);
    for (const [width, scale, name] of [[800, 2, 'marks-200'], [1200, 1, 'marks-100']]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: scale, mobile: false });
      await page.screenshot(path.join(out, `${name}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await page.escape();

    await viewMessages(page, fork);
    await page.waitFor('them in the fork', `document.getElementById('jsonl-viewer-session-id').textContent === ${JSON.stringify(fork.id)}
      && [...document.querySelectorAll('.jsonl-note input')].map((el) => el.value).join() === 'the good knot,' && document.getElementById('history-marks-btn').textContent === 'Bookmarks (2)'`);
    await page.click('#history-marks-btn', 'Bookmarks');
    await page.enter();
    await page.waitFor('the first one of the list', at('Answer 4.'));
    await picture();
    await press('b');
    await page.waitFor('it to be gone', `document.querySelectorAll('.jsonl-marked').length === 1`);
    await page.send('Page.reload');
    await openOlder(page);
    await page.waitFor('the row again', shown(row(rope)), 15000);
    await viewMessages(page, rope);
    await page.waitFor('the one that is left, after a reload', `[...document.querySelectorAll('.jsonl-marked .jsonl-text')].map((el) => el.textContent.trim()).join() === 'Answer 20.'`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 90000 };
