'use strict';

// A set of its own with `--all`: the active sessions on top of the list (public/active-top.js), with
// real sessions, clicks and keys. Two are large cards that say what each is at, with its context
// and its workflows; six have two lines, and more are rows. A card keeps its place whatever its
// session does, a search leaves the cards alone, and all of it is there after a restart.
// Alone: npm run smoke -- --active-top
//
// All other sets look at the list with this turned off (Page.open in app.js).

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { says, hasKeyboard, newWindow, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const COUNT = 12;
const NAMES = ['Repair the export', 'New price page', 'Slow search', 'Read the logs', 'Move the pictures', 'Review of the merge', 'Update the packages', 'Text for the mail',
  'Clean up styles', 'Night job', 'Sort the orders', 'Second screen'];
const SESSIONS = Array.from({ length: COUNT }, (_, i) => ({ id: `ac${i + 10}1111-1111-4111-8111-111111111111`, title: NAMES[i], where: i % 2 ? 'lighthouse' : 'harbor' }));
const OLD = Array.from({ length: 6 }, (_, i) => ({ id: `ad${i + 10}1111-1111-4111-8111-111111111111`, title: `Invoice numbers ${i + 1}`, where: i % 2 ? 'lighthouse' : 'harbor' }));
const q = JSON.stringify;
const FLOWS = ['paint-the-gate', 'read-the-tides', 'check-the-lamps', 'count-the-boats', 'write-the-log'];
const SEARCH = '#search-input';

const dirOf = (run, { id, where }) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[where]), id);

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const DAY = 24 * 3600 * 1000;
  for (const [i, session] of [...SESSIONS, ...OLD].entries()) {
    fs.mkdirSync(path.dirname(dirOf(run, session)), { recursive: true });
    const startMs = Date.now() - (i < COUNT ? (i + 1) * 60000 : i * DAY);
    fs.writeFileSync(`${dirOf(run, session)}.jsonl`, makeTranscript({ sessionId: session.id, cwd: run[session.where], title: session.title, startMs }));
  }
}

/** Adds a line to the transcript, as Claude Code does while it works. */
function write(run, session, type, content) {
  fs.appendFileSync(`${dirOf(run, session)}.jsonl`, `${q({ parentUuid: null, isSidechain: false, type, uuid: `${Date.now()}-${Math.random()}`, sessionId: session.id,
    cwd: run[session.where], version: '2.1.0', timestamp: new Date().toISOString(), message: { role: type, content } })}\n`);
}

function writeFlows(run, session) {
  const dir = dirOf(run, session);
  fs.mkdirSync(path.join(dir, 'workflows', 'scripts'), { recursive: true });
  FLOWS.forEach((name, i) => {
    const id = `wf_0000000${i}-abc`;
    fs.writeFileSync(path.join(dir, 'workflows', 'scripts', `${name}-${id}.js`), '');
    fs.mkdirSync(path.join(dir, 'subagents', 'workflows', id), { recursive: true });
    const lines = [...Array(i + 3).keys()].map((n) => ({ type: 'started', key: `k${n}` })).concat([...Array(i + 1).keys()].map((n) => ({ type: 'result', key: `k${n}` })));
    fs.writeFileSync(path.join(dir, 'subagents', 'workflows', id, 'journal.jsonl'), lines.map((line) => `${q(line)}\n`).join(''));
  });
}

const card = ({ id }) => `#active-top #si-${id}`;
const CARDS = `[...document.querySelectorAll('#active-top .active-cards > .session-item')]`;
const PLACES = `(() => ${CARDS}.map((el) => { const at = el.getBoundingClientRect(); return [el.dataset.sessionId.slice(0, 4), at.top, at.height].map((n) => (typeof n === 'number' ? Math.round(n) : n)).join(); }))()`;
const partOf = (session, part) => `document.querySelector(${q(`${card(session)} ${part}`)})`;

async function runChecks(run, out, results) {
  const start = () => new App({ inspect: true, env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), activeOnTop: true });
  let app = run.app = start();
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const size = (width, height, scale = 1) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  const type = (id, text) => page.eval(`window.api.sendInput(${q(id)}, ${q(`${text}\r`)})`);
  const open = async (session) => { await page.eval(`openSession(sessionMap.get(${q(session.id)})).then(() => 1)`, 20000); await says(page, session.id, 'stand-in ready', 20000); };
  const away = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });
  const same = (what, now, before) => { if (q(now) !== q(before)) throw new Error(`${what}: ${q(now)}, before ${q(before)}`); };
  const count = (n) => page.waitFor(`${n} cards`, `${CARDS}.length === ${n}`);
  const [one, two] = SESSIONS;

  await check('nothing runs: one line for all sessions, and a click on it opens the folders and the older ones', async () => {
    [page] = await app.windows(1);
    await size(1280, 900);
    await page.waitFor('the line', `document.querySelector('.others-head')?.textContent.includes('All sessions · ${COUNT + OLD.length} in 2 folders')`);
    if (await page.eval(`document.querySelectorAll('#sidebar-content .session-item').length`)) throw new Error('there are rows, and the line is closed');
    await page.click('.others-head', 'the line of all others');
    await page.waitFor('what stands behind it', `!!document.querySelector('#others-list #older-fold')`);
    await picture();
    await page.click('.others-head', 'the line again');
    await page.waitFor('it to be closed', `!document.querySelector('#others-list')`);
  });

  await check('two that run are large cards, with what each says, its place and its context', async () => {
    await open(one);
    await open(two);
    await away();
    await count(2);
    await page.waitFor('large ones', `document.querySelector('.active-cards').dataset.size === 'large'`);
    await type(one.id, 'work');
    await page.waitFor('that it works', `${partOf(one, '.card-state')}.textContent.startsWith('Working')`);
    write(run, one, 'user', 'Make the export keep the time zone');
    await page.waitFor('what it was asked, until it writes something', `${partOf(one, '.card-says')}.textContent === 'You: Make the export keep the time zone'`, 15000);
    write(run, one, 'assistant', [{ type: 'text', text: 'First I looked at the whole file.\n\nThe zone is lost when the date is written. I write it with its offset now, and then run the tests.' }]);
    await page.waitFor('what it wrote', `${partOf(one, '.card-says')}.textContent.startsWith('The zone is lost')`, 15000);
    await page.waitFor('its place', `${partOf(one, '.card-place')}.textContent.startsWith('harbor')`);
    if (await page.eval(`${partOf(two, '.card-context')}.getClientRects().length`)) throw new Error('a bar for a context nobody knows');
    // What the hook ctx-handoff writes about a session, where main looks for it.
    const hook = path.join(run.env.LOCALAPPDATA || path.join(run.home, 'AppData', 'Local'), 'claude-ctx');
    fs.mkdirSync(hook, { recursive: true });
    fs.writeFileSync(path.join(hook, `${one.id}.json`), q({ total_input_tokens: 312000, context_window_size: 1000000, used_percentage: 31, ts: Date.now() / 1000 }));
    await page.waitFor('its context', `${partOf(one, '.card-tokens')}.textContent === '312K' && parseInt(${partOf(one, '.card-fill')}.style.width, 10) > 20`, 40000);
    await picture();
  });
  if (results.some(({ outcome }) => outcome === 'FAIL')) return;

  await check('one that asks says what, with a red edge, and no card moves for it', async () => {
    const before = await page.eval(PLACES);
    await type(two.id, 'permit');
    await page.waitFor('that it needs the user', `${partOf(two, '.card-state')}.textContent === 'Needs you'`, 15000);
    await page.waitFor('its question', `${partOf(two, '.card-says')}.textContent.includes('proceed')`, 15000);
    await away();
    await sleep(400);
    same('the cards moved', await page.eval(PLACES), before);
    if (!await page.eval(`getComputedStyle(document.querySelector(${q(card(two))})).boxShadow.includes('inset')`)) throw new Error('it has no edge');
    await picture();
    await page.click(card(two), 'the card');
    await hasKeyboard(page, two.id, 'after a click on the card');
    await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
    await page.waitFor('it to be answered', `${partOf(two, '.card-state')}.textContent !== 'Needs you'`);
    await away();
    same('the cards moved after the answer', await page.eval(PLACES), before);
  });

  await check('five workflows are one line, and a click on it opens a line for each in its place', async () => {
    writeFlows(run, one);
    await page.waitFor('the line', `${partOf(one, '.card-flows')}.textContent === '5 workflows · 10 agents running, 15 done'`, 20000);
    const onScreen = await page.eval('activeSessionId');
    await page.click(`${card(one)} .card-flows`, 'the workflows');
    await page.waitFor('all five', `${partOf(one, '.card-flow-lines')}.children.length === 5 && !${partOf(one, '.card-flow-lines')}.hidden`);
    same('their names', await page.eval(`[...document.querySelectorAll(${q(`${card(one)} .flow-name`)})].map((el) => el.textContent)`), FLOWS);
    if (await page.eval('activeSessionId') !== onScreen) throw new Error('the click opened the session too');
    await away();
    await picture();
    // And with the keyboard.
    await page.eval(`document.querySelector(${q(card(one))}).focus()`);
    await page.key('ArrowLeft', { keyCode: 37 });
    await page.waitFor('them closed', `${partOf(one, '.card-flow-lines')}.hidden`);
    await page.key('ArrowRight', { keyCode: 39 });
    await page.waitFor('them open', `!${partOf(one, '.card-flow-lines')}.hidden`);
  });

  await check('after an hour of work a card still says for how long, a narrow list has cards of two lines, and high contrast has the bar', async () => {
    const flows = { count: 12, started: 140, finished: 97, list: [] };
    // Drawn as sessionStateOf (session-state.js) answers it, for no session here works that long.
    await page.eval(`window.smokeState = [stateForSession, stateForId, handoffContextFill, listedFolderName];
      stateForId = (id) => ({ ...smokeState[1](id), state: 'long', longMinutes: 72, workflows: ${q(flows)} });
      stateForSession = ({ sessionId }) => stateForId(sessionId);
      handoffContextFill = () => ({ level: 'due', text: '312K', title: '', pct: 60 });
      listedFolderName = () => 'a-folder-with-a-rather-long-name'; refreshSidebar(); 0`);
    const wide = (px) => page.eval(`document.getElementById('sidebar').style.width = ${q(px)}; layoutSidebar(); 1`);
    try {
      await page.waitFor('the words of its state', `${partOf(two, '.card-state')}.checkVisibility() && ${partOf(two, '.card-state')}.textContent.startsWith('Working')`, 3000);
      await wide('240px');
      for (const data of ['two', 'large']) {
        await page.eval(`document.querySelector('.active-cards').dataset.size = ${q(data)}`);
        const px = await page.eval(`document.querySelector(${q(card(two))}).offsetHeight + 6 - ActiveModel.pxOf(${q(data)}, 1)`);
        if (Math.abs(px) > 2) throw new Error(`${data}: a card is ${px} px higher than it is counted`);
      }
      await wide('345px');
      await page.eval(`stateForId = (id) => ({ ...smokeState[1](id), state: 'long', longMinutes: 72 }); refreshSidebar(); 0`);
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      // The card on screen is filled as every chosen row is, and its bar has the color of its words.
      const wrong = await page.eval(`(() => {
        const color = (name) => { const el = document.body.appendChild(document.createElement('i')); el.style.cssText = 'forced-color-adjust: none; color: ' + name; const is = getComputedStyle(el).color; el.remove(); return is; };
        const [fill, words] = [color('Highlight'), color('HighlightText')];
        return ${CARDS}.flatMap((el) => {
          const of = (part, what) => getComputedStyle(part ? el.querySelector(part) : el)[what];
          const isOn = el.classList.contains('active');
          return [...(of('.card-fill', 'backgroundColor') === (isOn ? words : fill) ? [] : ['the bar']), ...(!isOn || (of('', 'backgroundColor') === fill && of('.card-says', 'color') === words) ? [] : ['the words on screen'])];
        });
      })()`);
      if (wrong.length) throw new Error(`not to be read in high contrast: ${wrong}`);
      await picture();
    } finally {
      await page.send('Emulation.setEmulatedMedia', { features: [] });
      await page.eval(`[stateForSession, stateForId, handoffContextFill, listedFolderName] = smokeState; document.getElementById('sidebar').style.width = ''; refreshSidebar(); layoutSidebar(); 1`);
      await sleep(400);
    }
  });

  await check('a search finds other sessions under the cards, which stay as they are', async () => {
    const before = await page.eval(PLACES);
    await page.click(SEARCH, 'the search');
    await page.send('Input.insertText', { text: 'invoice' });
    await page.waitFor('what it found', `document.querySelector('.others-head')?.textContent === '6 sessions found.' && document.querySelectorAll('#others-list .session-item').length === 6`, 10000);
    same('the cards moved', await page.eval(PLACES), before);
    await picture();
    await page.escape();
    await page.waitFor('the line again', `document.querySelector('.others-head').textContent.includes('All other sessions') && !document.querySelector('#others-list')`);
    same('the cards moved after the search', await page.eval(PLACES), before);
  });

  await check('six have two lines, moved with the mouse and the keys, and a second window has the same order', async () => {
    for (const session of SESSIONS.slice(2, 6)) await open(session);
    await away();
    await count(6);
    await page.waitFor('two lines each', `document.querySelector('.active-cards').dataset.size === 'two'`);
    const ids = () => page.eval(`${CARDS}.map((el) => el.dataset.sessionId)`);
    same('the new ones came last', await ids(), SESSIONS.slice(0, 6).map(({ id }) => id));
    await page.eval(`document.querySelector(${q(card(SESSIONS[5]))}).focus()`);
    await page.key('ArrowUp', { keyCode: 38, modifiers: 1 });
    await page.waitFor('Alt+Up to move it', `${CARDS}[4].dataset.sessionId === ${q(SESSIONS[5].id)}`);
    const at = (selector, part) => page.eval(`(() => { const box = document.querySelector(${q(selector)}).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height * ${part} }; })()`);
    const [from, to] = [await at(`${card(SESSIONS[2])} .session-drag-handle`, 0.5), await at(card(one), 0.2)];
    const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
    // Main looks where the real pointer is, to know the window it is let go over: here in the middle of this one.
    const main = await app.main();
    try {
      await main.eval(`(() => { const { screen, BrowserWindow } = process.mainModule.require('electron'); const at = BrowserWindow.getAllWindows()[0].getBounds(); screen.getCursorScreenPoint = () => ({ x: Math.round(at.x + at.width / 2), y: Math.round(at.y + at.height / 2) }); })()`);
    } finally { main.ws.terminate(); }
    await mouse('mouseMoved', from);
    await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', { x: from.x + 3, y: from.y + (to.y - from.y) * i / 8 }, { button: 'left', buttons: 1 }); await sleep(30); }
    await mouse('mouseReleased', { x: from.x + 3, y: to.y }, { button: 'left', clickCount: 1 });
    await page.waitFor('the drag to put it first', `${CARDS}[0].dataset.sessionId === ${q(SESSIONS[2].id)}`);
    await away();
    await picture();
    const order = await ids();
    await newWindow(page);
    const [, second] = await app.windows(2);
    await second.waitFor('the same order there', `JSON.stringify(${CARDS}.map((el) => el.dataset.sessionId)) === ${q(q(order))}`, 15000);
    await app.closeWindow(second);
  });

  await check('twelve are one line each, and nothing is cut off at 800 wide or at 150 %', async () => {
    for (const session of SESSIONS.slice(6)) await open(session);
    await away();
    await count(COUNT);
    await page.waitFor('one line each', `document.querySelector('.active-cards').dataset.size === 'line'`);
    const outside = `(() => { const list = document.getElementById('sidebar-content'), right = list.getBoundingClientRect().right;
      return [...list.querySelectorAll('.session-item, .card-more, .others-head')].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > right + 0.5).length; })()`;
    for (const [width, height, scale] of [[800, 600, 1], [1024, 640, 1.5], [1280, 900, 1]]) {
      await size(width, height, scale);
      await sleep(300);
      if (await page.eval(outside)) throw new Error(`something stands out of the list at ${width}`);
    }
    await picture();
  });

  await check('one that ends goes with the next click elsewhere, the cards grow again, and a restart brings the order back', async () => {
    for (const session of SESSIONS.slice(3)) await page.eval(`window.api.stopSession(${q(session.id)}).then(() => 1)`);
    await page.waitFor('them to end', `activePtyIds.size === 3`, 15000);
    await page.click(card(one), 'a card');
    await away();
    await page.waitFor('three or fewer', `${CARDS}.length === 3 && document.querySelector('.active-cards').dataset.size === 'large'`, 15000);
    const order = await page.eval(`localStorage.getItem('activeOrder')`);
    await page.eval('window.smokeOld = 1');
    await page.send('Page.reload');
    await page.waitFor('the cards after a reload', `!window.smokeOld && document.readyState === 'complete' && ${CARDS}.length === 3`, 20000);
    same('the order', await page.eval(`localStorage.getItem('activeOrder')`), order);
    await page.waitFor('the workflows still open', `!${partOf(one, '.card-flow-lines')}.hidden`, 20000);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 240000 };
