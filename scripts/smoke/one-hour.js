'use strict';

// A set of its own with `--all`: an ordinary hour with twelve sessions, in the grid and in three
// windows, with slips of the hand and a page that crashes in the middle. What the grid, Undo, F5, the
// answer for another session and the copy for a crash know nothing of each other, they do here at the
// same time. With real clicks and keys. Alone: npm run smoke -- --one-hour

const fs = require('fs');
const path = require('path');
const { App, sleep, waitFor } = require('./app');
const { row, shown, choose, newWindow, openOlder, says, screenOf, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');
const { look } = require('./numbered');

const js = JSON.stringify;
const LINES = 400;
const TITLES = ['Paint the boat', 'Oil the gate', 'Settings of the crane', 'Stats of the week', 'Mend the wall', 'Sort the nets', 'Count the crates', 'Clean the lamp', 'Draw the chart', 'Ring the bell', 'Wind the clock', 'Sweep the pier'];
const SESSIONS = TITLES.map((title, i) => ({ id: `ea${i + 10}1111-1111-4111-8111-111111111111`, title }));
const [boat, gate, crane, week, wall, nets, crates] = SESSIONS;
const HERE = SESSIONS.slice(0, 8), SECOND = SESSIONS.slice(8, 10), THIRD = SESSIONS.slice(10);
const GRID = ['G', { code: 'KeyG', keyCode: 71, modifiers: 10 }];
const WAIT_MS = 20000;

const fileOf = (run, i) => path.join(run.home, '.claude', 'projects', encodeProjectPath(i % 2 ? run.lighthouse : run.harbor), `${SESSIONS[i].id}.jsonl`);

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const [i, { id, title }] of SESSIONS.entries()) {
    fs.mkdirSync(path.dirname(fileOf(run, i)), { recursive: true });
    fs.writeFileSync(fileOf(run, i), makeTranscript({ sessionId: id, cwd: i % 2 ? run.lighthouse : run.harbor, title, startMs: Date.now() - (i + 60) * 60000 }));
  }
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let [second, third] = [];
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const send = (where, id, text) => where.eval(`window.api.sendInput(${js(id)}, ${js(`${text}\r`)})`);
  const card = ({ id }) => `.grid-card[data-session-id="${id}"]`;
  const isIn = ({ id }) => `openSessions.has(${js(id)}) && !openSessions.get(${js(id)}).closed`;
  const stateOf = ({ id }) => `document.querySelector(${js(card({ id }))})?.dataset.state`;
  /** Every line printed so far, once and in order, with what is held back for a card out of view. */
  const allLines = async (where, { id, title }, last) => {
    await where.eval(`flushTerminalBuffer(${js(id)}); 0`);
    await says(where, id, `printed to ${last}.`, WAIT_MS);
    const found = look(await where.eval(screenOf(id)));
    if (found.first !== 1 || found.last !== last || found.wrong) throw new Error(`"${title}" has the lines ${found.first} to ${found.last}, not 1 to ${last}. ${found.wrong}`);
  };
  const noteSays = (text) => page.waitFor(`the line "${text}"`, `document.querySelector('#status-bar-note .status-note-text')?.textContent.includes(${js(text)}) && document.querySelector('#status-bar-note button')?.textContent === 'Undo'`);
  const openSwitcher = async (words) => {
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.send('Input.insertText', { text: words });
    return page.waitFor(`a hit for "${words}"`, `document.querySelector('.quick-switch-row.selected .quick-switch-name')?.textContent`);
  };
  const cardMenu = async (one, label) => {
    await page.eval(`gridCards.get(${js(one.id)}).scrollIntoView({ block: 'nearest', behavior: 'instant' }); 0`);
    await page.click(`${card(one)} .grid-card-menu-btn`, `the menu of the card "${one.title}"`);
    await choose(page, label);
  };
  /** The page has all of the sessions of before, and their cards. */
  const gridIsBack = async (list) => {
    await page.waitFor('the grid with its cards', `typeof gridCards !== 'undefined' && gridViewActive && ${js(list.map(({ id }) => id))}.every((id) => gridCards.has(id) && openSessions.has(id) && !openSessions.get(id).history)`, WAIT_MS);
  };

  await check('twelve sessions in three windows, eight of them in the grid', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    await newWindow(page);
    second = (await app.windows(2)).find((one) => one !== page);
    await newWindow(page);
    third = (await app.windows(3)).find((one) => one !== page && one !== second);
    for (const [where, list] of [[page, HERE], [second, SECOND], [third, THIRD]]) {
      await where.send('Emulation.setDeviceMetricsOverride', { width: 1536, height: 864, deviceScaleFactor: 1.25, mobile: false });
      await openOlder(where);
      for (const { id } of list) await where.eval(`openSession(sessionMap.get(${js(id)})).then(() => 1)`, WAIT_MS);
      for (const { id } of list) await says(where, id, 'stand-in ready', WAIT_MS);
      await where.key(...GRID);
      await where.waitFor('the cards', `document.querySelectorAll('.grid-card').length === ${list.length}`);
      for (const { id } of list) await send(where, id, `lines ${LINES} 1`);
      for (const one of list) await allLines(where, one, LINES);
    }
    await page.pointerAway();
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('in the grid a wrong name and a wrong archive come back, on the card too, with every line', async () => {
    await page.click(`${card(boat)} .grid-card-name`, 'the first card');
    await hasKeyboard(page, boat.id);
    await cardMenu(gate, 'Rename…');
    await page.waitFor('the box for the name', `document.activeElement?.matches('input')`);
    await page.eval('document.activeElement.select(); 0');
    await page.typeLine('no such gate');
    const name = `document.querySelector(${js(`${card(gate)} .grid-card-name`)})?.textContent`;
    await page.waitFor('the wrong name on the card', `${name} === 'no such gate'`);
    await noteSays('Renamed');
    await page.click('#status-bar-note button', 'Undo');
    await page.waitFor('the name from before on the card', `${name} === ${js(gate.title)}`);
    await send(page, crane.id, 'box'); // a prompt that can be seen to be empty: it is not asked about
    await page.waitFor('its prompt', `archiveAsks(sessionMap.get(${js(crane.id)})) === false`);
    await cardMenu(crane, 'Archive');
    await page.waitFor('the line or the question', `document.querySelector('#status-bar-note .status-note-text')?.textContent.includes('rchived') || !!document.querySelector('.app-dialog')`);
    if (await page.eval(`!!document.querySelector('.app-dialog')`)) throw new Error('it was asked about, at an empty prompt');
    await noteSays('rchived “Settings of the crane”');
    await picture();
  });

  await check('after slips, the quick switcher goes where its words say, and to Undo for "undo"', async () => {
    const first = await openSwitcher('settings');
    const list = await page.eval(`[...document.querySelectorAll('.quick-switch-name')].map((el) => el.textContent)`);
    await picture();
    if (first.startsWith('Undo') || list.some((one) => one.startsWith('Undo'))) throw new Error(`"settings" finds ${list.join(' | ')}`);
    await page.escape();
    await openSwitcher('undo crane');
    await page.waitFor('its Undo', `document.querySelector('.quick-switch-row.selected .quick-switch-name').textContent.includes('rchived “Settings of the crane”')`);
    await page.enter();
    await page.waitFor('it out of the archive', `!sessionMap.get(${js(crane.id)}).archived`);
    await page.eval(`openSession(sessionMap.get(${js(crane.id)})).then(() => 1)`, WAIT_MS);
    await page.waitFor('it to run again, in its card', `${isIn(crane)} && gridViewActive && ['', 'ready', 'idle'].includes(${stateOf(crane)})`, WAIT_MS);
    await says(page, crane.id, 'stand-in ready', WAIT_MS);
    await send(page, crane.id, `lines ${LINES} 1`);
  });

  await check('the page crashes while cards out of view print and one asks: the grid is back with every line', async () => {
    await page.click(`${card(boat)} .grid-card-name`, 'the first card');
    await page.eval('terminalsEl.scrollTop = 0');
    await allLines(page, crane, LINES);
    const order = await page.eval(`[...terminalsEl.querySelectorAll('.grid-card')].map((el) => el.dataset.sessionId)`);
    const far = HERE.find(({ id }) => id === order.at(-1));
    if (!await page.eval(`GridCards.isOut(${js(far.id)})`)) throw new Error('all cards are in view');
    await sleep(6000); // main has been told of all until now
    // More than main keeps of the output, printed by one that nobody sees; and one ask while there is no page.
    await send(page, week.id, 'lines 3000 1');
    await send(page, far.id, 'run');
    await sleep(700);
    await send(page, wall.id, 'later');
    page = await app.crash(page);
    await gridIsBack(HERE);
    await page.waitFor('the one that asks', `${stateOf(wall)} === 'attention'`, WAIT_MS);
    await picture();
    await send(page, far.id, 'halt');
    await page.eval(`flushTerminalBuffer(${js(far.id)}); 0`);
    await waitFor('the end of the run', async () => { await page.eval(`flushTerminalBuffer(${js(far.id)}); 0`); return (await page.eval(screenOf(far.id))).includes('the run ended after'); }, WAIT_MS);
    const text = await page.eval(screenOf(far.id));
    const seen = [...text.matchAll(/line (\d+) of the run/g)].map((one) => Number(one[1]));
    const said = Number(/the run ended after (\d+) lines/.exec(text)[1]);
    if (seen.length !== said || seen.some((n, i) => n !== i + 1)) throw new Error(`${seen.length} of the ${said} lines of the run, or not in order`);
    for (const one of [boat, gate, nets, crates].filter((each) => each !== far)) await allLines(page, one, LINES);
  });

  await check('the quick switcher offers no Undo that went with the page that crashed', async () => {
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.send('Input.insertText', { text: 'undo' });
    await sleep(300);
    const list = await page.eval(`[...document.querySelectorAll('.quick-switch-name')].map((el) => el.textContent).filter((one) => one.startsWith('Undo: '))`);
    if (list.length) throw new Error(`offered: ${list.join(' | ')}`);
    await page.escape();
  });

  await check('from the grid to the messages, F5 reads what is new there, and Close leads back to the same card', async () => {
    await page.click(`${card(gate)} .grid-card-name`, 'the card');
    await hasKeyboard(page, gate.id);
    await sleep(600); // what is on screen for less was only passed through (view-history.js)
    await cardMenu(gate, 'Message history');
    await page.waitFor('the messages', shown('#jsonl-viewer-body'), WAIT_MS);
    for (const [uuid, type, content] of [['hour-1', 'user', 'And the hinges?'], ['hour-2', 'assistant', [{ type: 'text', text: 'They are of brass now.' }]]]) {
      fs.appendFileSync(fileOf(run, 1), `${js({ type, isSidechain: false, uuid, sessionId: gate.id, cwd: run.lighthouse, timestamp: new Date().toISOString(), message: { role: type, content } })}\n`);
    }
    await page.key('F5', { keyCode: 116 });
    await page.waitFor('the new message', `document.getElementById('jsonl-viewer-body').innerText.includes('of brass now')`);
    await page.click('#history-more-btn', 'More');
    await picture();
    await choose(page, 'Close');
    await page.waitFor('the grid', `gridViewActive && viewOnScreen()?.kind === 'grid'`);
    await hasKeyboard(page, gate.id, 'in its card');
  });

  await check('after the crash an answer goes to a session in another window, and nothing is sent', async () => {
    await page.click(`${card(gate)} .grid-card-name`, 'the card');
    const to = SECOND[0];
    await send(second, to.id, 'box');
    await sleep(500);
    await page.eval(`ToAnother.answerItem(openSessions.get(${js(gate.id)})).submenu.find((one) => one.label === ${js(to.title)}).onClick(); 0`);
    await second.waitFor('the answer at its prompt', `${screenOf(to.id)}.includes('of brass now')`, WAIT_MS);
    if ((await second.eval(screenOf(to.id))).includes('heard: They are')) throw new Error('it was sent');
    await second.waitFor('it with the keyboard, in its card', `activeSessionId === ${js(to.id)}`);
    await second.screenshot(path.join(out, 'one-hour-second.png'));
  });

  await check('a session goes from the window that crashed to another one with every line, and that window crashes too', async () => {
    await page.eval(`(async () => { const all = await window.api.listWindows(); const own = await window.api.getSessionMeta(${js(THIRD[0].id)}); await moveSessionTo(${js(nets.id)}, own.ownerWindowId); })()`, WAIT_MS);
    await third.waitFor('it there', `${isIn(nets)} && !openSessions.get(${js(nets.id)}).history`, WAIT_MS);
    await page.waitFor('its card gone here', `!gridCards.has(${js(nets.id)})`);
    await allLines(third, nets, LINES);
    await sleep(6000);
    third = await app.crash(third);
    await third.waitFor('its sessions', `typeof openSessions !== 'undefined' && ${js([nets, ...THIRD].map(({ id }) => id))}.every((id) => openSessions.has(id) && !openSessions.get(id).history)`, WAIT_MS);
    for (const one of [nets, ...THIRD]) await allLines(third, one, LINES);
    for (const one of [boat, crates]) await allLines(page, one, LINES);
  });

  await check('a card is shown alone and is back at its place after the crash, and all twelve still answer', async () => {
    await page.click(`${card(crates)} .grid-card-alone-btn`, 'the arrows');
    await page.waitFor('it alone', `!gridViewActive && activeSessionId === ${js(crates.id)}`);
    await hasKeyboard(page, crates.id);
    await page.click('#grid-back-btn', 'Grid');
    await page.waitFor('the grid', 'gridViewActive');
    await hasKeyboard(page, crates.id, 'in its card');
    await send(page, wall.id, '1');
    for (const [where, list] of [[page, HERE.filter((one) => one !== nets && one !== wall)], [second, SECOND.slice(1)], [third, [nets, ...THIRD]]]) {
      for (const { id } of list) await send(where, id, 'still here');
      for (const { id } of list) { await where.eval(`flushTerminalBuffer(${js(id)}); 0`); await says(where, id, 'heard: still here', WAIT_MS); }
    }
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 240000 };
