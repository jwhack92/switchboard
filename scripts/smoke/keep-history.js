'use strict';

// A set of its own with `--all`: a session that matters is not lost and is found
// again. Its last use, its labels, bookmarks in its messages, and the copy of a
// transcript that Claude Code deletes. Alone: npm run smoke -- --keep-history

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { row, rowMenu, shown, choose, openOlder, viewMessages, newWindow, createChecks } = require('./checks');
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

  await check('a second window that shows the same messages has the bookmarks and labels of the first', async () => {
    const { rope } = SESSIONS;
    await newWindow(page);
    const second = (await app.windows(2)).find((one) => one !== page);
    await openOlder(second);
    await viewMessages(second, rope);
    const notes = (own) => own.eval(`[...document.querySelectorAll('.jsonl-note input')].map((el) => el.value).join('|')`);
    const has = (text) => `[...document.querySelectorAll('.jsonl-note input')].map((el) => el.value).join('|') === ${JSON.stringify(text)}`;
    await second.waitFor('the bookmark that is there', has(await notes(page)));
    await page.click('.jsonl-marked .jsonl-note input', 'the note in the first window');
    await page.typeLine('<b>tight</b>');
    await second.waitFor('the note in the second window, as text', has('<b>tight</b>'));
    await second.click('#history-marks-btn', 'Bookmarks');
    await second.waitFor('it in the list', `document.querySelector('.history-marks-list strong')?.textContent === '<b>tight</b>'`);
    await page.click('.jsonl-marked > .jsonl-mark', 'the bookmark in the first window');
    await second.waitFor('no bookmark in the second window', `!document.querySelector('.jsonl-marked, .history-marks-list button') && document.getElementById('history-marks-btn').textContent === 'Bookmarks'`);
    await page.eval(`window.api.setSessionLabels(${JSON.stringify(rope.id)}, ['<i>x</i>'])`);
    await second.waitFor('the label in the second window, as text', `document.getElementById('jsonl-viewer-labels').textContent === '<i>x</i>'`);
    await second.screenshot(path.join(out, 'marks-second-window.png'));
    await second.eval('window.close()').catch(() => {});
    await app.windows(1);
  });

  await check('a pinned session is copied, read when Claude Code has deleted it, and put back', async () => {
    const { rope } = SESSIONS;
    const file = fileOf(run, rope), dir = file.replace(/\.jsonl$/, ''), copy = path.join(run.data, 'kept-sessions', rope.id);
    const text = fs.readFileSync(file, 'utf8');
    fs.mkdirSync(path.join(dir, 'subagents'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'subagents', 'agent-a1.jsonl'), makeTranscript({ sessionId: rope.id, cwd: run.harbor, title: 'Hold the end', startMs: Date.now() }));
    const old = new Date(Date.now() - 27.5 * 24 * HOUR_MS);
    fs.utimesSync(file, old, old);
    await rowMenu(page, rope, 'Pin');
    await waitFor('the copy', () => fs.existsSync(path.join(copy, rope.id, 'subagents', 'agent-a1.jsonl')) && fs.readFileSync(path.join(copy, `${rope.id}.jsonl`), 'utf8') === text);

    await page.waitFor('the pin', shown(`${row(rope)} .session-pin`));
    const { x, y } = await page.eval(`(() => { const box = document.querySelector(${JSON.stringify(row(rope) + ' .session-summary')}).getBoundingClientRect(); return { x: box.x + 20, y: box.y + 8 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + 400, y });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const card = `document.getElementById('sidebar-details-card')`;
    await page.waitFor('the card to say when it goes, and that there is a copy', `!${card}.hidden && ${card}.textContent.includes('Claude Code deletes this in 2 days') && ${card}.textContent.includes('Copymade ')`);
    await page.screenshot(path.join(out, 'keep-card.png'));

    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('what is set', `document.getElementById('sv-keep-text')?.textContent.includes('30 days after its last change') && document.getElementById('sv-keep-text').textContent.includes('1 copy uses')`);
    for (const [width, scale, name] of [[800, 2, 'keep-settings-200'], [1200, 1, 'keep-settings-100']]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: scale, mobile: false });
      await page.eval(`document.getElementById('sv-keep-copies').scrollIntoView({ block: 'center' })`);
      await page.screenshot(path.join(out, `${name}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await page.click('#sv-cancel-btn', 'Cancel');

    fs.rmSync(file);
    fs.rmSync(dir, { recursive: true });
    await page.waitFor('the row to say that only the copy is left', shown(`${row(rope)} .session-copy`), 15000);
    await page.click(`${row(rope)} .session-summary`, 'the row');
    await page.waitFor('its messages', `(${shown('#jsonl-viewer')}) && document.getElementById('jsonl-viewer-session-id').textContent === ${JSON.stringify(rope.id)} && document.getElementById('jsonl-viewer-body').textContent.includes('Answer 30.')`);
    await page.click(`${row(rope)} .session-more-btn`, 'the menu of the row');
    await page.waitFor('its menu', `[...document.querySelectorAll('.ctx-label')].some((el) => el.textContent === 'Delete copy…')`);
    await picture();
    await choose(page, 'Put back');
    await waitFor('the transcript to be back', () => fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text && fs.existsSync(path.join(dir, 'subagents', 'agent-a1.jsonl')));
    if (Date.now() - fs.statSync(file).mtimeMs > 60000) throw new Error('Claude Code would delete it again at once');
    await page.waitFor('the row to be as before', `(${shown(row(rope))}) && !document.querySelector(${JSON.stringify(row(rope) + ' .session-copy')})`, 15000);
  });

  await check('over the limit the oldest copy goes, not the pinned one, and one window says it once', async () => {
    const { rope, buoy, fork } = SESSIONS;
    const copyOf = (session) => path.join(run.data, 'kept-sessions', session.id, `${session.id}.jsonl`);
    const there = () => [rope, fork, buoy].map((session) => (fs.existsSync(copyOf(session)) ? 1 : 0)).join('');
    for (const session of [fork, buoy]) await page.eval(`window.api.setKeepCopy(${JSON.stringify(session.id)}, true)`);
    await waitFor('a copy of all three', () => there() === '111');
    await page.waitFor('all of them noted', 'window.api.sessionKeepOverview().then(({ count }) => count === 3)');
    const known = [...app.pages]; // with one that a check before has closed
    await newWindow(page);
    const second = (await app.windows(2)).find((one) => !known.includes(one));
    await openOlder(second);
    // Less than the form takes: these copies are small.
    const limitTo = (less) => page.eval(`window.api.sessionKeepOverview().then(({ bytes }) => window.api.mergeSetting('global', { keepCopiesGb: (bytes - ${less}) / 1e9 }))`);
    const said = async () => (await Promise.all([page, second].map((one) => one.eval(`document.getElementById('status-bar-note').textContent`)))).filter((text) => /copies|copy/.test(text));
    await limitTo(1);
    await waitFor('the one used longest ago to go', () => there() === '101');
    await waitFor('the line', async () => (await said()).length > 0);
    await sleep(500);
    const lines = await said();
    if (lines.length !== 1 || !/^Deleted 1 old copy of a session \(\d+ KB\)/.test(lines[0])) throw new Error(`said: ${JSON.stringify(lines)}`);
    const teller = await page.eval(`!!document.getElementById('status-bar-note').textContent`) ? page : second;
    for (const [width, scale, name] of [[800, 2, 'keep-limit-200'], [1200, 1, 'keep-limit-100']]) {
      await teller.send('Emulation.setDeviceMetricsOverride', { width, height: 600, deviceScaleFactor: scale, mobile: false });
      await teller.screenshot(path.join(out, `${name}.png`));
    }
    await teller.send('Emulation.clearDeviceMetricsOverride');
    await teller.eval(`document.querySelector('#status-bar-note button').click()`);
    await teller.waitFor('the setting', `document.activeElement?.id === 'sv-keep-copies'`);
    await teller.click('#sv-cancel-btn', 'Cancel');
    await limitTo(1);
    await waitFor('the next one to go', () => there() === '100');
    await sleep(500);
    if ((await said()).length) throw new Error(`said again: ${JSON.stringify(await said())}`);
    if (!fs.existsSync(fileOf(run, fork)) || !fs.existsSync(fileOf(run, buoy))) throw new Error('a session went with its copy');
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
