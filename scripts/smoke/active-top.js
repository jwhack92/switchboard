'use strict';

// A set of its own with `--all`: the active sessions on top of the list (public/active-top.js), with
// real sessions, clicks and keys. Two are large cards that say what each is at, each under the header of
// its project in its color, with a short bar for the context and for each workflow, and then with the text a
// model wrote (the stand-in answers it), and what that cost in the View menu, with its switch; six have two
// lines, and twelve in a low window are rows. The buttons, the key and a search show All, where each is one
// line, and Esc and Active go back. A card keeps its place while others change and its height whatever its
// session does, and all of it is there after a reload. Those of one project stand under one header, which has
// "+" and the menu of the project, and moves with all of them.
// Alone: npm run smoke -- --active-top
//
// All other sets look at the list with this turned off (Page.open in app.js).

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { says, choose, closeMenu, hasKeyboard, newWindow, createChecks } = require('./checks');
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
function write(run, session, type, content, more = {}) {
  fs.appendFileSync(`${dirOf(run, session)}.jsonl`, `${q({ parentUuid: null, isSidechain: false, type, uuid: `${Date.now()}-${Math.random()}`, sessionId: session.id,
    cwd: run[session.where], version: '2.1.0', timestamp: new Date().toISOString(), message: { role: type, content }, ...more })}\n`);
}

/** The files of workflow number i, as Claude Code writes them. */
function flowFiles(run, session, i) {
  const id = `wf_0000000${i}-abc`, dir = path.join(dirOf(run, session), 'subagents', 'workflows', id);
  return { id, dir, journal: path.join(dir, 'journal.jsonl') };
}
const linesOf = (all) => all.map((line) => `${q(line)}\n`).join('');
const began = (n) => ({ type: 'started', key: `k${n}`, agentId: `ab${n}`, label: `look at lamp ${n}` });
const ended = (n) => ({ type: 'result', key: `k${n}`, agentId: `ab${n}`, result: 'done' });
const numbers = (count) => [...Array(count).keys()];

/** What an agent used, at the end of its own file. */
function writeAgent(run, session, i, n, tokens) {
  fs.appendFileSync(path.join(flowFiles(run, session, i).dir, `agent-ab${n}.jsonl`), linesOf([{ type: 'assistant', isSidechain: true, agentId: `ab${n}`, uuid: `${i}-${n}-${tokens}`,
    timestamp: new Date().toISOString(), message: { role: 'assistant', model: 'claude-test', content: [{ type: 'text', text: 'I look at it.' }], usage: { input_tokens: tokens, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 } } }]));
}

/** The session said how many agents this one will have. */
const PLANNED = { i: 3, agents: 40 };

function writeFlow(run, session, i) {
  const { id, dir, journal } = flowFiles(run, session, i);
  const scripts = path.join(dirOf(run, session), 'workflows', 'scripts');
  for (const folder of [scripts, dir]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(scripts, `${FLOWS[i]}-${id}.js`), '');
  for (const n of numbers(i + 3)) writeAgent(run, session, i, n, 10000);
  fs.writeFileSync(journal, linesOf([...numbers(i + 3).map(began), ...numbers(i + 1).map(ended)]));
}

const card = ({ id }) => `#active-top #si-${id}`;
const CARDS = `[...document.querySelectorAll('#active-top .group-cards > .session-item')]`;
const GROUPS = `[...document.querySelectorAll('#active-top .active-cards > .card-group')]`;
/** The ids of the cards, box by box. */
const BOXES = `${GROUPS}.map((group) => [...group.querySelectorAll('.session-item')].map((el) => el.dataset.sessionId))`;
/** The header over the box of a session, or a part of it. */
const headOf = ({ id }, part = '') => `#active-top .card-group:has(#si-${id}) > .top-head${part && ` ${part}`}`;
const PLACES = `(() => ${CARDS}.map((el) => { const at = el.getBoundingClientRect(); return [el.dataset.sessionId.slice(0, 4), at.top, at.height].map((n) => (typeof n === 'number' ? Math.round(n) : n)).join(); }))()`;
const VIEW = `(() => ({ pressed: document.querySelector('.list-switch:not(#note-kinds) [aria-pressed="true"]').textContent, size: document.querySelector('.active-cards')?.dataset.size, isOpen: !!document.getElementById('others-list') }))()`;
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
  /** Where the cards are once nothing moves them any more: what the pointer in the list held comes a moment later. */
  const placesAtRest = async () => {
    for (let last = null, i = 0; i < 20; i++) {
      const now = q(await page.eval(PLACES));
      if (now === last) break;
      last = now;
      await sleep(700);
    }
    return page.eval(PLACES);
  };
  const count = (n) => page.waitFor(`${n} cards`, `${CARDS}.length === ${n}`);
  const [one, two] = SESSIONS;
  const view = (what, wanted) => page.waitFor(what, `JSON.stringify(${VIEW}) === ${q(q(wanted))}`, 10000);
  const ACTIVE = { pressed: 'Active', size: 'large', isOpen: false }, ALL = { pressed: 'All', size: 'line', isOpen: true };
  /** How much higher the boxes of the projects are than active-model.js counts them. */
  const OFF = `(() => ${GROUPS}.reduce((px, el) => px + el.offsetHeight + parseFloat(getComputedStyle(el).marginBottom), 0) - ActiveTop.fit())()`;
  /** Waits for these boxes, each a list of sessions, in this order. */
  const boxes = (what, ...wanted) => page.waitFor(what, `JSON.stringify(${BOXES}) === ${q(q(wanted.map((box) => box.map(({ id }) => id))))}`, 10000);
  const setTexts = (isOn) => page.eval(`window.api.mergeSetting('global', { cardTexts: ${isOn} }).then(() => 1)`);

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
    if (await page.eval(`document.querySelectorAll('.list-switch:not(#note-kinds) button').length`) !== 2) throw new Error('there are no two buttons');
  });

  await check('two that run are large cards under the headers of their projects, with what each says and its context', async () => {
    // Until its own check: what Claude wrote last is looked at first, and a text can come at any time.
    await setTexts(false);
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
    await page.waitFor('what it wrote', `${partOf(one, '.card-says')}.textContent.includes('The zone is lost')`, 15000);
    await page.waitFor('what it was asked under that', `${partOf(one, '.card-asked')}.textContent === 'You: Make the export keep the time zone'`, 15000);
    await page.waitFor('its project over it', `document.querySelector(${q(headOf(one, '.card-project'))}).textContent.startsWith('harbor')`);
    // A box for each project, its header in a color of its own, and no count beside the name for one session.
    await boxes('a box for each', [one], [two]);
    const heads = await page.eval(`[...document.querySelectorAll('#active-top .top-head')].map((el) => [getComputedStyle(el).backgroundColor, el.querySelector('.top-count').textContent])`);
    if (new Set(heads.map(([color]) => color)).size !== 2 || heads.some(([color, count]) => color === 'rgba(0, 0, 0, 0)' || count)) throw new Error(`the headers of two projects: ${q(heads)}`);
    if (await page.eval(`${partOf(two, '.card-context')}.getClientRects().length`)) throw new Error('a bar for a context nobody knows');
    // What the hook ctx-handoff writes about a session, where main looks for it.
    const hook = path.join(run.env.LOCALAPPDATA || path.join(run.home, 'AppData', 'Local'), 'claude-ctx');
    fs.mkdirSync(hook, { recursive: true });
    fs.writeFileSync(path.join(hook, `${one.id}.json`), q({ total_input_tokens: 312000, context_window_size: 1000000, used_percentage: 31, ts: Date.now() / 1000 }));
    await page.waitFor('its context', `${partOf(one, '.card-tokens')}.textContent === '312K' && parseInt(${partOf(one, '.card-fill')}.style.width, 10) > 20`, 40000);
    // The eye has not to go over the whole card: the bar is short, and its numbers begin right behind it.
    const [wide, gap] = await page.eval(`(() => { const [bar, text] = ['.card-meter', '.card-tokens'].map((part) => document.querySelector(${q(card(one))}).querySelector(part).getBoundingClientRect()); return [bar.width, text.left - bar.right]; })()`);
    if (Math.abs(wide - 72) > 1 || gap > 12) throw new Error(`the bar is ${wide} px wide, and its number ${gap} px behind it`);
    // Compacted while it rests: the hook has no number then, and the card says when that was, in the same place.
    const heightOf = () => page.eval(`document.querySelector(${q(card(one))}).getBoundingClientRect().height`);
    const high = await heightOf();
    fs.appendFileSync(`${dirOf(run, one)}.jsonl`, q({ type: 'system', subtype: 'compact_boundary', timestamp: new Date().toISOString(), sessionId: one.id, compactMetadata: { trigger: 'auto', preTokens: 312000 } }) + '\n');
    fs.writeFileSync(path.join(hook, `${one.id}.json`), q({ total_input_tokens: null, context_window_size: 1000000, used_percentage: 0, ts: Date.now() / 1000 }));
    await page.waitFor('when it was compacted', `/^compacted at .*,$/.test(${partOf(one, '.card-tokens')}.textContent) && ${partOf(one, '.card-until')}.textContent === 'was 312K' && ${partOf(one, '.card-meter')}.hidden`, 40000);
    const cut = await page.eval(`(() => { const until = ${partOf(one, '.card-until')}; return until.scrollWidth - until.clientWidth; })()`);
    if (cut > 0 || Math.abs(await heightOf() - high) > 0.5) throw new Error(`cut off by ${cut} px, and the card is ${await heightOf()} px high, not ${high}`);
    await picture();
    fs.writeFileSync(path.join(hook, `${one.id}.json`), q({ total_input_tokens: 312000, context_window_size: 1000000, used_percentage: 31, ts: Date.now() / 1000 }));
    await page.waitFor('its context again', `${partOf(one, '.card-tokens')}.textContent === '312K' && !${partOf(one, '.card-meter')}.hidden`, 40000);
    await picture();
  });
  if (results.some(({ outcome }) => outcome === 'FAIL')) return;

  await check('one that asks says what, marked in its part of the box, and the card above it does not move', async () => {
    // Its own card grows for the question, those above it stay.
    const above = async () => (await page.eval(PLACES)).slice(0, 1);
    await sleep(400);
    const before = await above();
    await type(two.id, 'permit');
    await page.waitFor('that it needs the user', `${partOf(two, '.card-state')}.textContent === 'Needs you'`, 15000);
    await page.waitFor('its question', `${partOf(two, '.card-says')}.textContent.includes('proceed')`, 15000);
    await away();
    await sleep(400);
    same('the card above moved', await above(), before);
    if (!await page.eval(`getComputedStyle(document.querySelector(${q(card(two))})).boxShadow !== 'none' && getComputedStyle(${partOf(two, '.card-state')}).backgroundColor !== 'rgba(0, 0, 0, 0)'`)) throw new Error('nothing marks it');
    await picture();
    // Under the pointer the buttons come, and with a mark beside them as well its words are whole: in the font of
    // Windows, for which the box beside the name is made. Those of Linux are wider, and the frame says it there too.
    const at = await page.eval(`(() => { const box = document.querySelector(${q(card(two))}).getBoundingClientRect(); return { x: box.left + 40, y: box.top + 14 }; })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await page.waitFor('Stop and More', `${partOf(two, '.session-actions')}.checkVisibility()`);
    if (process.platform === 'win32') same('the words "Needs you" beside a pin and the buttons', await page.eval(`(() => {
      const marks = ${partOf(two, '.session-marks')}, pin = document.createElement('span'), word = ${partOf(two, '.state-word')};
      pin.className = 'session-pin'; pin.innerHTML = '<svg width="12" height="12"></svg>'; marks.append(pin);
      try { return word.checkVisibility() && word.scrollWidth <= word.clientWidth; } finally { pin.remove(); }
    })()`), true);
    await away();
    await page.click(card(two), 'the card');
    await hasKeyboard(page, two.id, 'after a click on the card');
    await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
    await page.waitFor('it to be answered', `${partOf(two, '.card-state')}.textContent !== 'Needs you'`);
    await away();
    same('the card above moved after the answer', await above(), before);
  });

  await check('the buttons, the key and the line of all others change the view, and the mouse on All leads to the search', async () => {
    await view('Active at first', ACTIVE);
    const before = await placesAtRest();
    const onScreen = await page.eval('activeSessionId');
    await page.click('#list-switch-all', 'All');
    await view('All', ALL);
    await page.waitFor('the keyboard in the search box', `document.activeElement.matches(${q(SEARCH)})`);
    await picture();
    await page.click('#list-switch-active', 'Active');
    await view('Active', ACTIVE);
    await away();
    same('the cards are not as they were', await page.eval(PLACES), before);
    await page.click('#others-head', 'the line of all others');
    await view('All by the line', ALL);
    await page.click('#others-head', 'the line again');
    await view('Active by the line', ACTIVE);
    // With the keyboard it stays on the button.
    await page.eval(`document.getElementById('list-switch-all').focus()`);
    await page.enter();
    await view('All by Enter', ALL);
    if (await page.eval('document.activeElement.id') !== 'list-switch-all') throw new Error('the keyboard left the button');
    await page.key('F', { code: 'KeyF', keyCode: 70, modifiers: 10 });
    // All was there already, so only the keyboard moves. From the search box it goes back.
    await page.waitFor('the keyboard in the search box by the key', `document.activeElement.matches(${q(SEARCH)})`);
    await view('All still', ALL);
    await page.key('F', { code: 'KeyF', keyCode: 70, modifiers: 10 });
    await view('Active by the key', ACTIVE);
    if (await page.eval('activeSessionId') !== onScreen) throw new Error('another session came on screen');
    await away();
    await page.click(card(two), 'the card');
    await hasKeyboard(page, two.id, 'after the views');
    // The whole way from the session and back, with the key and with the mouse.
    await page.key('F', { code: 'KeyF', keyCode: 70, modifiers: 10 });
    await view('All from the session', ALL);
    await page.waitFor('the keyboard in the search box again', `document.activeElement.matches(${q(SEARCH)})`);
    await page.key('F', { code: 'KeyF', keyCode: 70, modifiers: 10 });
    await view('Active again', ACTIVE);
    await hasKeyboard(page, two.id, 'back by the key');
    await page.click('#list-switch-all', 'All');
    await page.click('#list-switch-active', 'Active');
    await view('Active by the mouse', ACTIVE);
    await hasKeyboard(page, two.id, 'back by the mouse');
    await away();
  });

  await check('five workflows say how far they are, one of them with a bar, no agent has a line, and no height changes with a count or a text', async () => {
    write(run, one, 'assistant', [{ type: 'tool_use', id: 'toolu_flow', name: 'Workflow', input: { script: '', args: { plannedAgents: PLANNED.agents } } }]);
    write(run, one, 'user', [{ type: 'tool_result', tool_use_id: 'toolu_flow', content: 'started' }], { toolUseResult: { status: 'async_launched', taskId: 'w1', workflowName: FLOWS[PLANNED.i], runId: flowFiles(run, one, PLANNED.i).id } });
    for (const i of numbers(FLOWS.length)) writeFlow(run, one, i);
    const names = `[...document.querySelectorAll(${q(`${card(one)} .flow-name`)})].map((el) => el.textContent)`;
    const running = `[...document.querySelectorAll(${q(`${card(one)} .flow-running`)})].map((el) => el.textContent).join()`;
    await away();
    await page.waitFor('five workflows', `${names}.length === 5`, 20000);
    same('their names', (await page.eval(names)).sort(), [...FLOWS].sort());
    const boxOf = (i) => `[...document.querySelectorAll(${q(`${card(one)} .card-flow`)})].find((el) => el.textContent.startsWith(${q(FLOWS[i])}))`;
    const last = boxOf(4), planned = boxOf(PLANNED.i);
    await page.waitFor('how far the last one is', `${last}.querySelector('.flow-meter').textContent.startsWith('5 done · 2 running')`, 10000);
    same('no bar where nobody knows how many there will be', await page.eval(`${last}.querySelector('.flow-bar').checkVisibility()`), false);
    await page.waitFor('the one whose session said it', `${planned}.querySelector('.flow-done').textContent === '4/40' && ${planned}.querySelector('.flow-bar').checkVisibility()`, 10000);
    same('its bar', await page.eval(`['role', 'aria-valuenow', 'aria-valuemax', 'aria-label'].map((name) => ${planned}.querySelector('.flow-bar').getAttribute(name))`), ['progressbar', '4', '40', FLOWS[PLANNED.i]]);
    await page.waitFor('its time and its tokens', `/^ · \\d+[sm]$/.test(${last}.querySelector('.flow-time').textContent) && ${last}.querySelector('.flow-tokens').textContent === ' · ↓ 70k tokens'`, 30000);
    same('the names of its agents', await page.eval(`${last}.textContent.includes('look at lamp')`), false);
    const off = await page.eval(OFF);
    if (Math.abs(off) > 1) throw new Error(`the cards are ${off} px higher than they are counted`);
    await picture();
    const { journal } = flowFiles(run, one, 4);
    for (const n of numbers(6)) writeAgent(run, one, 4, 7 + n, 5000);
    fs.appendFileSync(journal, linesOf(numbers(3).map((n) => began(7 + n))));
    await page.waitFor('three more', `${running}.includes('5 running')`, 20000);
    await sleep(1200);
    const before = await page.eval(PLACES);
    const heights = () => page.eval(`[...document.querySelectorAll(${q(`${card(one)} .card-flow`)})].map((el) => el.offsetHeight)`);
    const bars = await heights();
    // More begin, then all end; and it writes a long text.
    fs.appendFileSync(journal, linesOf(numbers(3).map((n) => began(10 + n))));
    write(run, one, 'assistant', [{ type: 'text', text: 'The tests of the export pass now, those of the reports too. '.repeat(12).trim() }]);
    await page.waitFor('and three more', `${running}.includes('8 running')`, 20000);
    await page.waitFor('the new text', `${partOf(one, '.card-says')}.textContent.startsWith('The tests of the export')`, 15000);
    same('the cards moved for more agents', await page.eval(PLACES), before);
    same('the bars moved for more agents', await heights(), bars);
    fs.appendFileSync(journal, linesOf(numbers(7).map((n) => ended(5 + n))));
    await page.waitFor('nearly all done', `${last}.querySelector('.flow-meter').textContent.startsWith('12 done · 1 running')`, 20000);
    await sleep(1200);
    same('the cards moved when agents ended', await page.eval(PLACES), before);
    same('the bars moved when agents ended', await heights(), bars);
    await picture();
    // A click on the numbers, with the mouse: the page of that workflow, and the same session on screen.
    const at = await page.eval(`(() => { const box = ${last}.querySelector('.flow-done').getBoundingClientRect(); return { x: box.left + 10, y: box.top + 5 }; })()`);
    const shownBefore = await page.eval('activeSessionId');
    for (const kind of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type: kind, ...at, ...(kind !== 'mouseMoved' && { button: 'left', clickCount: 1 }) });
    await page.waitFor('the page of the workflow', `document.querySelector('#agents-overview .ago-name')?.checkVisibility() && document.querySelector('.ago-name').textContent === ${q(FLOWS[4])} && document.querySelector('.ago-numbers').textContent.includes(' agents done')`, 15000);
    same('the session on screen', await page.eval('activeSessionId'), shownBefore);
    await picture();
    await page.click('#history-close-btn', 'Close');
    await page.waitFor('it to close', `!document.getElementById('agents-overview').checkVisibility()`);
    // The keyboard gets to it from the row of the session.
    await page.eval(`document.querySelector(${q(card(one))}).focus()`);
    same('the workflows for the Tab key', await page.eval(`[...document.querySelectorAll(${q(`${card(one)} .flow-name`)})].every((el) => el.tagName === 'BUTTON' && !el.disabled)`), true);
    await page.eval(`focusSessionView(openSessions.get(activeSessionId)); 1`);
    await away();
    await sleep(700);
    same('the cards moved for a click on a workflow', await page.eval(PLACES), before);
  });

  await check('after an hour of work a card still says for how long, a narrow list has cards of two lines, and high contrast has the bar', async () => {
    const flows = { count: 2, started: 140, finished: 97, list: [{ id: 'wf_a', name: 'a-workflow-with-a-rather-long-name', started: 100, finished: 90, planned: 200, startedMs: 1, tokens: 55200000 }, { id: 'wf_b', started: 40, finished: 7 }] };
    // Drawn as sessionStateOf (session-state.js) answers it, for no session here works that long.
    await page.eval(`window.smokeState = [stateForSession, stateForId, handoffContextFill, listedFolderName];
      stateForId = (id) => ({ ...smokeState[1](id), state: 'long', longMinutes: 72, workflows: ${q(flows)} });
      stateForSession = ({ sessionId }) => stateForId(sessionId);
      handoffContextFill = () => ({ tone: 'near', text: '312K', until: '\u00b7 compacts at 368K', title: '', pct: 85 });
      listedFolderName = () => 'a-folder-with-a-rather-long-name'; refreshSidebar(); 0`);
    const wide = (px) => page.eval(`document.getElementById('sidebar').style.width = ${q(px)}; layoutSidebar(); 1`);
    try {
      await page.waitFor('the words of its state', `${partOf(two, '.card-state')}.checkVisibility() && ${partOf(two, '.card-state')}.textContent.startsWith('Working')`, 3000);
      await wide('240px');
      // As large as they are, and in a low list.
      for (const [data, high] of [['large', 900], ['two', 430]]) {
        await size(1280, high);
        await page.waitFor(`cards of the size ${data}`, `document.querySelector('.active-cards').dataset.size === ${q(data)}`, 5000);
        const px = await page.eval(OFF);
        if (Math.abs(px) > 2) throw new Error(`${data}: the cards are ${px} px higher than they are counted`);
        const [over, least] = await page.eval(`[sidebarContent.scrollWidth - sidebarContent.clientWidth, Math.min(...${CARDS}.map((el) => el.querySelector('.card-says').clientWidth))]`);
        if (over > 0 || least < 50) throw new Error(`${data}: ${over} px over the edge, and ${least} px for what a card says`);
      }
      await size(1280, 900);
      // The name and how many are done stay to the last.
      const gone = `['.flow-done', '.flow-word', '.flow-time'].filter((part) => !document.querySelector(${q(card(two))}).querySelector(part).getClientRects().length).join()`;
      for (const [px, parts] of [['345px', ''], ['290px', '.flow-word'], ['240px', '.flow-word,.flow-time']]) {
        await wide(px);
        await page.waitFor(`a workflow at ${px} without "${parts}"`, `${gone} === ${q(parts)}`, 5000);
      }
      await wide('345px');
      await page.eval(`stateForId = (id) => ({ ...smokeState[1](id), state: 'long', longMinutes: 72 }); refreshSidebar(); 0`);
      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      // The bar has the color of the system, and so has the frame of the card on screen.
      const wrong = await page.eval(`(() => {
        const color = (name) => { const el = document.body.appendChild(document.createElement('i')); el.style.cssText = 'forced-color-adjust: none; color: ' + name; const is = getComputedStyle(el).color; el.remove(); return is; };
        const fill = color('Highlight');
        return ${CARDS}.flatMap((el) => {
          const of = (part, what) => getComputedStyle(part ? el.querySelector(part) : el)[what];
          const isOn = el.classList.contains('active');
          return [...(of('.card-fill', 'backgroundColor') === fill ? [] : ['the bar']), ...(!isOn || of('', 'outlineColor') === fill ? [] : ['the frame of the one on screen']), ...(of('.card-says', 'color') === color('CanvasText') ? [] : ['the words'])];
        });
      })()`);
      if (wrong.length) throw new Error(`not to be read in high contrast: ${wrong}`);
      await picture();
    } finally {
      await page.send('Emulation.setEmulatedMedia', { features: [] });
      await size(1280, 900);
      await page.eval(`[stateForSession, stateForId, handoffContextFill, listedFolderName] = smokeState; document.getElementById('sidebar').style.width = ''; refreshSidebar(); layoutSidebar(); 1`);
      await sleep(400);
    }
  });

  await check('a search shows All while it is on, Escape brings the cards back, and so does Active', async () => {
    const before = await page.eval(PLACES);
    const search = async () => {
      await page.click(SEARCH, 'the search');
      await page.send('Input.insertText', { text: 'invoice' });
      await page.waitFor('what it found', `document.querySelector('.others-head')?.textContent === '6 sessions found.' && document.querySelectorAll('#others-list .session-item').length === 6`, 10000);
      await view('All while it is on', ALL);
    };
    await search();
    if (await page.eval(`ActiveTop.isOthersOpen()`)) throw new Error('the search changed the view that is kept');
    await picture();
    await page.escape();
    await view('Active after Escape', ACTIVE);
    await page.waitFor('the line again', `document.querySelector('.others-head').textContent.includes('All other sessions')`);
    await away();
    same('the cards moved after the search', await page.eval(PLACES), before);
    await search();
    await page.click('#list-switch-active', 'Active');
    await view('Active', ACTIVE);
    if (await page.eval(`document.querySelector(${q(SEARCH)}).value`)) throw new Error('the text is still in the box');
    await away();
    same('the cards moved after Active', await page.eval(PLACES), before);
  });

  await check('what a model wrote stands on the cards, with Next and without Now when the turn is over; the View menu says what it cost, and turned off there it is what Claude wrote', async () => {
    const LABEL = 'Descriptions by Haiku';
    const line = `[...document.querySelectorAll('.ctx-menu .ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === ${q(LABEL)})`;
    /** { on, cost } as the open menu says it. */
    const menuSays = (what, on, cost) => page.waitFor(what, `(() => { const el = ${line}; return !!el && el.getAttribute('aria-checked') === '${on}' && (el.querySelector('.ctx-hint')?.textContent || '') === ${q(cost)}; })()`, 10000);
    const openMenu = () => page.click('#view-menu-btn', 'the View menu');
    await openMenu();
    await menuSays('it to be off, and no cost before the first text', false, '');
    await choose(page, LABEL);
    await menuSays('it to be on, in the menu that stays open', true, '');
    await page.waitFor('the setting to be saved', `window.api.getSetting('global').then((all) => all.cardTexts === true)`, 5000);
    await closeMenu(page);
    await away();
    // The card without workflows: it has room for all lines.
    write(run, two, 'assistant', [{ type: 'text', text: 'The export keeps the time zone now. I look at the reports next.' }]);
    await type(two.id, 'rest');
    await page.waitFor('the text', `${partOf(two, '.card-says')}.textContent === 'The stand-in has read what was said last.'`, 90000);
    await page.waitFor('Next, and no Now', `${partOf(two, '.card-next')}.getClientRects().length && !${partOf(two, '.card-now')}.getClientRects().length`, 5000);
    const COUNTED = `#sidebar-countline [data-part="yours"]`;
    await page.waitFor('You, for the turn is over and its next step is for the user', `${partOf(two, '.card-next .card-label')}.textContent === 'You' && document.querySelector(${q(COUNTED)})?.textContent === '1 waiting for you'`, 10000);
    await page.click(COUNTED, 'the count of those that wait');
    await page.waitFor('that session on screen', `activeSessionId === ${q(two.id)} && isTerminalShown(${q(two.id)})`, 5000);
    await page.waitFor('no count and no You any more, and the step still there', `!document.querySelector(${q(COUNTED)}) && ${partOf(two, '.card-next .card-label')}.textContent === 'Next' && ${partOf(two, '.card-next')}.getClientRects().length`, 5000);
    await away();
    const cutOff = await page.eval(`[...document.querySelectorAll('.card-row:not([hidden], .is-empty) .card-words')].filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)`);
    if (cutOff.length) throw new Error(`cut off, though the list has room: ${cutOff.join(' | ')}`);
    await picture();
    // Nothing of it stands in the list: the cards have the room.
    const words = await page.eval(`document.getElementById('sidebar-content').textContent`);
    if (/Descriptions by|\$\d/.test(words)) throw new Error('the list says what the descriptions cost');
    const cardsAt = await placesAtRest();
    await openMenu();
    await menuSays('what it cost', true, 'under $0.01 today');
    const [cut, over] = await page.eval(`(() => { const el = ${line}, label = el.querySelector('.ctx-label'), hint = el.querySelector('.ctx-hint'); return [label.scrollWidth > label.clientWidth, hint.getClientRects().length > 1 || hint.offsetHeight > 20]; })()`);
    if (cut || over) throw new Error(`the line is ${cut ? 'cut' : 'two lines high'}`);
    await picture();
    // Off: every window and the settings have it.
    await choose(page, LABEL);
    await menuSays('it to be off, with the cost of today', false, 'under $0.01 today');
    await page.waitFor('the setting to be saved', `window.api.getSetting('global').then((all) => all.cardTexts === false)`, 5000);
    await closeMenu(page);
    await away();
    await page.waitFor('what Claude wrote again', `!${partOf(two, '.card-says')}.textContent.includes('stand-in has read') && !${partOf(two, '.card-next')}.getClientRects().length`, 10000);
    // On again: the text is still there, and the cards are where they were.
    await openMenu();
    await choose(page, LABEL);
    await closeMenu(page);
    await away();
    await page.waitFor('the text again', `${partOf(two, '.card-says')}.textContent === 'The stand-in has read what was said last.'`, 10000);
    same('the cards moved', await placesAtRest(), cardsAt);
    await setTexts(false);
    await page.waitFor('what Claude wrote for the other checks', `!${partOf(two, '.card-says')}.textContent.includes('stand-in has read')`, 10000);
  });

  await check('six in a low window have two lines, moved with the mouse and the keys within their project, and a second window has the same order', async () => {
    for (const session of SESSIONS.slice(2, 6)) await open(session);
    await away();
    await count(6);
    await size(1280, 580);    // too low for larger ones, with the five workflows of the first
    await page.waitFor('two lines each', `document.querySelector('.active-cards').dataset.size === 'two'`);
    const ids = () => page.eval(`${CARDS}.map((el) => el.dataset.sessionId)`);
    const [harbor, lighthouse] = [0, 1].map((from) => [0, 2, 4].map((i) => SESSIONS[from + i]));
    await boxes('each new one to come last in its project', harbor, lighthouse);
    await page.eval(`document.querySelector(${q(card(SESSIONS[5]))}).focus()`);
    await page.key('ArrowUp', { keyCode: 38, modifiers: 1 });
    await page.waitFor('Alt+Up to move it', `${CARDS}[4].dataset.sessionId === ${q(SESSIONS[5].id)}`);
    const at = (selector, part) => page.eval(`(() => { const box = document.querySelector(${q(selector)}).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height * ${part} }; })()`);
    await placesAtRest();    // else the hand takes hold of where the card was
    const [from, to] = [await at(`${card(SESSIONS[2])} .session-drag-handle`, 0.5), await at(card(one), 0)];
    to.y -= 2;    // in the gap over the first card: the nearest one counts
    const mouse = (kind, place, more) => page.send('Input.dispatchMouseEvent', { type: kind, ...place, ...more });
    // Main looks where the real pointer is, to know the window it is let go over: here in the middle of this one.
    const main = await app.main();
    try {
      await main.eval(`(() => { const { screen, BrowserWindow } = process.mainModule.require('electron'); const at = BrowserWindow.getAllWindows()[0].getBounds(); screen.getCursorScreenPoint = () => ({ x: Math.round(at.x + at.width / 2), y: Math.round(at.y + at.height / 2) }); })()`);
    } finally { main.ws.terminate(); }
    await mouse('mouseMoved', from);
    await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', { x: from.x + 3, y: from.y + (to.y - from.y) * i / 8 }, { button: 'left', buttons: 1 }); await sleep(30); }
    // For the report, should it not come first: whether the drag began, and where it would have gone.
    const held = await page.eval(`JSON.stringify({ drags: document.body.className, over: [...document.querySelectorAll('.drop-before, .drop-after')].map((el) => [el.dataset.sessionId, el.className]) })`);
    await mouse('mouseReleased', { x: from.x + 3, y: to.y }, { button: 'left', clickCount: 1 });
    await page.waitFor(`the drag to put it first, from ${q(from)} to ${q(to)} with ${held}`, `${CARDS}[0].dataset.sessionId === ${q(SESSIONS[2].id)}`);
    await away();
    await picture();
    const order = await ids();
    await newWindow(page);
    const [, second] = await app.windows(2);
    await second.waitFor('the same order there', `JSON.stringify(${CARDS}.map((el) => el.dataset.sessionId)) === ${q(q(order))}`, 15000);
    await app.closeWindow(second);
    await size(1280, 900);
  });

  await check('twelve in a low window are one line each, and nothing is cut off at 800 wide or at 150 %', async () => {
    for (const session of SESSIONS.slice(6)) await open(session);
    await away();
    await count(COUNT);
    await size(1280, 700);    // higher than that they still have two lines
    await page.waitFor('one line each', `document.querySelector('.active-cards').dataset.size === 'line'`);
    const outside = `(() => { const list = document.getElementById('sidebar-content'), right = list.getBoundingClientRect().right;
      return [...list.querySelectorAll('.session-item, .top-head, .card-more, .others-head')].filter((el) => el.getClientRects().length && el.getBoundingClientRect().right > right + 0.5).length; })()`;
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
    await page.click(`${card(one)} .session-summary`, 'a card');    // its middle is a workflow
    await away();
    await page.waitFor('three or fewer', `${CARDS}.length === 3 && document.querySelector('.active-cards').dataset.size === 'large'`, 15000);
    const order = await page.eval(`localStorage.getItem('activeOrder')`);
    await page.click('#list-switch-all', 'All');
    await view('All', ALL);
    await page.eval('window.smokeOld = 1');
    await page.send('Page.reload');
    await page.waitFor('the cards after a reload', `!window.smokeOld && document.readyState === 'complete' && ${CARDS}.length === 3`, 20000);
    same('the order', await page.eval(`localStorage.getItem('activeOrder')`), order);
    await view('All as before the reload', ALL);
    await page.click('#list-switch-active', 'Active');
    await view('Active', ACTIVE);
    await page.waitFor('the workflows', `document.querySelectorAll(${q(`${card(one)} .flow-bar`)}).length === 5`, 20000);
    await away();
    await picture();
  });

  await check('two of one project stand under one header: More and + are of that project, a third comes last, and the header moves them all', async () => {
    const harbor = [SESSIONS[2], one];
    await boxes('one box for the two of a project', harbor, [two]);
    const names = () => page.eval(`[...document.querySelectorAll('#active-top .top-head')].map((el) => el.querySelector('.card-project').textContent + ' ' + el.querySelector('.top-count').textContent)`);
    same('the headers', await names(), [`${path.basename(run.harbor)} 2`, `${path.basename(run.lighthouse)} `]);
    await page.click(headOf(one, '.project-more-btn'), 'More on the header');
    await page.waitFor('the menu of the project', `document.querySelector('.ctx-menu .ctx-item .ctx-label')?.textContent === 'Open project page'`);
    await choose(page, 'Open project page');
    await page.waitFor('the page of that project', `FolderPage.folderNow() === ${q(run.harbor)}`);
    await page.click(headOf(one, '.card-project'), 'its name in the header');
    await page.waitFor('the page to close', `!FolderPage.isOpen()`);

    await page.click(headOf(two, '.project-new-btn'), '+ on the header of the other one');
    await page.click('.new-session-popover .popover-option', 'the choice "Claude"');
    const third = { id: await page.waitFor('the new session on screen', `!${q(SESSIONS.map(({ id }) => id))}.includes(activeSessionId) && activeSessionId`) };
    await boxes('it last in the box of that project', harbor, [two, third]);
    await says(page, third.id, 'stand-in ready', 20000);
    same('the headers', await names(), [`${path.basename(run.harbor)} 2`, `${path.basename(run.lighthouse)} 2`]);

    // The keys: the whole project up, and the folders below keep their order.
    const folders = await page.eval('projectOrder.join()');
    await away();
    await placesAtRest();
    await page.eval(`document.querySelector(${q(headOf(two))}).focus()`);
    await page.key('ArrowUp', { keyCode: 38, modifiers: 1 });
    await boxes('Alt+Up on the header to move the project', [two, third], harbor);

    // The mouse: the other one by its header to the top again, and Undo takes that back.
    await placesAtRest();
    const at = (session, part) => page.eval(`(() => { const box = document.querySelector(${q(headOf(session))}).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height * ${part} }; })()`);
    const mouse = (type, place, more) => page.send('Input.dispatchMouseEvent', { type, ...place, ...more });
    let data = null;
    page.onEvent = (method, params) => { if (method === 'Input.dragIntercepted') ({ data } = params); };
    await page.send('Input.setInterceptDrags', { enabled: true });
    try {
      const from = await at(one, 0.5);
      await mouse('mouseMoved', from);
      await mouse('mousePressed', from, { button: 'left', clickCount: 1 });
      for (const by of [4, 12]) await mouse('mouseMoved', { x: from.x, y: from.y - by }, { button: 'left', buttons: 1 });
      for (let i = 0; !data; i++) { if (i > 50) throw new Error('the header cannot be dragged'); await sleep(100); }
      await sleep(800);    // until then the list is held for the click (sidebar-motion.js)
      const to = await at(two, 0.2);
      for (const type of ['dragEnter', 'dragOver', 'drop']) await page.send('Input.dispatchDragEvent', { type, ...to, data });
      await mouse('mouseReleased', to, { button: 'left', clickCount: 1 });
    } finally {
      await page.send('Input.setInterceptDrags', { enabled: false });
      page.onEvent = null;
    }
    await boxes('the drag to move the project', harbor, [two, third]);
    await page.waitFor('the note with Undo', `document.getElementById('status-bar-note').textContent.includes(${q(`Moved \u201c${path.basename(run.harbor)}\u201d`)})`);
    await away();
    await picture();
    await page.click('#status-bar-note button', 'Undo');
    await boxes('the order from before the drag', [two, third], harbor);
    same('the folders below', await page.eval('projectOrder.join()'), folders);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 420000 };
