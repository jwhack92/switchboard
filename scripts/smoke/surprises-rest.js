'use strict';

// A set of its own with `--all`: every click does what a person expects of it who has read
// nothing. Starting a session, prompts, messages, schedules, tokens, notes and the message
// history. Each check is a surprise that was there. Alone: npm run smoke -- --surprises-rest

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, choose, openOlder, says, screenOf, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const [gate, wall] = ['Paint the gate', 'Mend the wall'].map((title, i) => ({ id: `e${i + 1}111111-1111-4111-8111-111111111111`, title }));
const LAYERS = '.modal-overlay, .add-project-overlay, .new-session-overlay, .gg-overlay, .quick-switch-overlay, .process-view-overlay';

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  const plans = path.join(run.home, '.claude', 'plans');
  for (const folder of [path.join(dir, 'memory'), plans, path.join(run.home, '.claude', 'sessions')]) fs.mkdirSync(folder, { recursive: true });
  for (const { id, title } of [gate, wall]) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
  fs.writeFileSync(path.join(dir, 'memory', 'tide.md'), '# Tide\n\nSee [[pier]].\n');
  fs.writeFileSync(path.join(dir, 'memory', 'pier.md'), '# Pier\n');
  fs.writeFileSync(path.join(dir, 'memory', 'quay.md'), '# Quay\n');
  fs.writeFileSync(path.join(plans, 'dock.md'), '# Plan of the dock\n');
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
  let page = null;
  const { check: checkOnly, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  /** Each begins at the same place, whatever the one before it left. */
  const check = (name, body) => checkOnly(name, async () => {
    if (page) {
      await page.eval(`closeOpenMenus(); closeCoveringViews(); clickTab('sessions'); hideAllViewers(); showSession('${gate.id}')`);
      await hasKeyboard(page, gate.id);
    }
    await body();
  });
  const mouse = (type, { x, y }, more = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1, ...more });
  /** As a hand does it: the second press comes where the first one was, whatever lies there by now. */
  async function doubleClick(selector, what) {
    const at = await page.pointAt(selector, what);
    for (const clickCount of [1, 2]) {
      for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, at, { clickCount });
      await sleep(100);
    }
  }
  const same = (what, is, should) => { if (JSON.stringify(is) !== JSON.stringify(should)) throw new Error(`${what}: ${JSON.stringify(is)}, not ${JSON.stringify(should)}`); };
  const isOpen = (selector, yes = true) => page.waitFor(`${selector} to be ${yes ? 'open' : 'gone'}`, `!!document.querySelector(${JSON.stringify(selector)}) === ${yes}`);
  const mark = (selector, text) => page.waitFor(`"${text}"`, `(() => {
    document.querySelectorAll('[data-smoke]').forEach((el) => el.removeAttribute('data-smoke'));
    const found = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent.trim().startsWith(${JSON.stringify(text)}));
    found?.setAttribute('data-smoke', 'chosen');
    return !!found;
  })()`);
  const screen = (id) => page.eval(screenOf(id));

  await check('two sessions are open', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of [wall, gate]) {
      await page.click(`${row(session)} .session-summary`, session.title);
      await says(page, session.id, 'stand-in ready');
    }
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('what a double click opens stays open', async () => {
    for (const [button, label] of [['#new-menu-btn', 'New session with a first'], ['#new-menu-btn', 'Message all'], ['#new-menu-btn', 'Add folder'], ['#view-menu-btn', 'Quick switcher'], ['#view-menu-btn', 'Needs you']]) {
      await page.click(button, 'the menu');
      await mark('.ctx-item', label);
      await doubleClick('.ctx-item[data-smoke]', label);
      await sleep(200);
      await isOpen(LAYERS);
      if (label === 'Message all') await picture();
      await page.escape();
      await isOpen(LAYERS, false);
    }
    for (const button of ['#saved-prompts-btn', '#process-view-btn']) {
      await doubleClick(button, button);
      await sleep(200);
      await isOpen(LAYERS);
      await page.escape();
      await isOpen(LAYERS, false);
    }
  });

  const options = () => page.eval(`showNewSessionDialog({ projectPath: ${JSON.stringify(run.harbor)} })`);
  await check('typed text is not lost: by letting go of the mouse beside the dialog, nor by Escape', async () => {
    await options();
    await page.fill('.sp-first-message', 'Paint the harbor wall', 'the first message');
    const { right, top } = await page.eval(`document.querySelector('.sp-first-message').getBoundingClientRect().toJSON()`);
    await mouse('mouseMoved', { x: right - 40, y: top + 12 }, { buttons: 0 });
    await mouse('mousePressed', { x: right - 40, y: top + 12 });
    await mouse('mouseMoved', { x: 40, y: top + 14 });
    await mouse('mouseReleased', { x: 40, y: top + 14 });
    await sleep(200);
    const text = `document.querySelector('.sp-first-message')?.value`;
    same('after the drag', await page.eval(text), 'Paint the harbor wall');
    await page.escape();
    await isOpen('.app-dialog');
    await picture();
    await sleep(400); // a key sooner than this is none (dialogs.js)
    await page.escape();
    await isOpen('.app-dialog', false);
    same('after Cancel', await page.eval(text), 'Paint the harbor wall');
    await page.escape();
    await isOpen('.app-dialog');
    await sleep(400);
    await page.sayYes();
    await isOpen('.new-session-dialog', false);
    await options();
    await isOpen('.new-session-dialog');
    await page.escape();
    await isOpen('.new-session-dialog', false); // nothing typed, nothing asked
    await page.eval(`showScheduleDialog({ cwd: ${JSON.stringify(run.harbor)} })`);
    await page.fill('#sd-prompt', 'Look at the tide', 'the prompt');
    await page.escape();
    await isOpen('.app-dialog');
    await sleep(400);
    await page.sayYes();
    await isOpen('.schedule-dialog', false);
    await page.eval(`showScheduleDialog({ cwd: ${JSON.stringify(run.harbor)} })`);
    await page.waitFor('the defaults of the folder', `document.querySelector('#sd-config-mode').disabled === false`);
    for (const mode of ['custom', 'defaults']) await page.eval(`{ const mode = document.querySelector('#sd-config-mode'); mode.value = '${mode}'; mode.dispatchEvent(new Event('change')); }`);
    await page.escape();
    await isOpen('.schedule-dialog', false); // changed and changed back: nothing asked
    await page.eval('window.CloudSessions.startNew()');
    await page.fill('#cs-text', 'Count the boats', 'the text for the cloud');
    await page.escape();
    await isOpen('.cs-dialog', false);
    await page.eval('window.CloudSessions.startNew()');
    same('the text for the cloud', await page.eval(`document.querySelector('#cs-text').value`), 'Count the boats');
    await page.escape();
  });

  await check('Ctrl+Enter in the field for a new session starts it in the background, as it says', async () => {
    await page.eval('window.StartBox.open()');
    await page.fill('.start-box-overlay .start-box-text', 'count the lamps', 'the field');
    if (!(await page.eval(`document.querySelector('.start-box-overlay .start-box-hint').textContent`)).includes('in the background')) throw new Error('it says something else');
    await picture();
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await isOpen('.start-box-overlay', false);
    await page.waitFor('its row', `[...document.querySelectorAll('.session-item .session-summary')].some((el) => el.textContent === 'count the lamps')`);
    await hasKeyboard(page, gate.id, 'after the start');
  });

  await check('a click on any saved prompt uses it, and the place to edit them leads back to the list', async () => {
    await page.typeLine('box'); // an empty prompt, as Claude Code draws it
    await page.eval(`(async () => { for (const name of ['One', 'Two', 'Three']) await window.api.savedPrompts('save', { name, text: 'number ' + name.toLowerCase(), projectPath: null }); })()`);
    await page.click('#saved-prompts-btn', 'Saved prompts');
    await isOpen('#sp-row-2');
    await page.pointAt('#sp-row-1');
    const { x, y } = await page.eval(`document.querySelector('#sp-row-2').getBoundingClientRect().toJSON()`);
    await mouse('mouseMoved', { x: x + 30, y: y + 10 }, { buttons: 0 });
    await page.waitFor('its text beside the list', `document.querySelector('.sp-preview').textContent === 'number three'`);
    await picture();
    await page.click('.sp-footer .sp-btn', 'Edit list');
    await isOpen('.sp-editor');
    await page.escape();
    await isOpen('.sp-list #sp-row-2');
    await page.click('#sp-row-2', 'the third prompt');
    await isOpen('.sp-list', false);
    await page.waitFor('it at the prompt', `${screenOf(gate.id)}.includes('number three')`);
    if (/heard: number/.test(await screen(gate.id))) throw new Error('it was sent');
  });

  await check('a double click on a saved prompt that asks for a value leaves the box open, and what is filled in is not lost', async () => {
    await page.eval(`(async () => { for (const name of ['Four', 'Five', 'Six', 'Seven', 'Eight']) await window.api.savedPrompts('save', { name, text: 'look at {?Which file?}', projectPath: null }); })()`);
    await page.eval(`window.SavedPrompts.startSession({ projectPath: ${JSON.stringify(run.harbor)} })`);
    await isOpen('#sp-row-7');
    await doubleClick('#sp-row-7', 'the last prompt'); // the box with the question is smaller: its ground is there now
    await sleep(200);
    await isOpen('.sp-form');
    await picture();
    await page.fill('.sp-form input', 'the long name of a file', 'the value');
    await page.click('.sp-form .new-session-cancel-btn', 'Back');
    await page.waitFor('the list again', `!document.querySelector('.sp-form') && document.querySelector('#sp-row-7').getClientRects().length > 0`);
    await page.key('Enter', { keyCode: 13, modifiers: 2 });
    await page.fill('.sp-form input', 'gate.js', 'the value');
    await page.click('.sp-form .new-session-start-btn', 'Use it');
    // With Ctrl+Enter the options come first; with a click it would start at once.
    await page.waitFor('the dialog with it', `document.querySelector('.sp-first-message')?.value === 'look at gate.js'`);
    await page.escape();
    await isOpen('.app-dialog');
    await sleep(400);
    await page.escape();
    await isOpen('.app-dialog', false);
    await page.waitFor('the keyboard in the dialog', `document.querySelector('.new-session-dialog').contains(document.activeElement)`);
    await page.click('.new-session-dialog .new-session-cancel-btn', 'Cancel');
    await isOpen('.app-dialog');
    await sleep(400);
    await page.sayYes();
    await isOpen('.new-session-dialog', false);
  });

  await check('Cancel in "Save as a set" leads back to the list it was opened from', async () => {
    await page.eval('window.StartSets.open()');
    await page.click('[data-do="save"]', 'Save as a set');
    const title = (text) => page.waitFor(text, `document.querySelector('.start-sets h3')?.textContent === ${JSON.stringify(text)}`);
    await title('Save as a set');
    await page.escape();
    await title('Start sets');
    await page.escape();
    await isOpen('.start-sets', false);
  });

  await check('Run now says that it has started, and leads there', async () => {
    await page.eval(`window.api.createSchedule({ cwd: ${JSON.stringify(run.harbor)}, name: 'Digest', prompt: 'Look at the tide', every: 'day', atHour: 3, atMinute: 0, enabled: true }).then(refreshSchedules)`);
    await page.eval('runScheduleNow(cachedSchedules[0])');
    await page.waitFor('a word of it', `document.getElementById('status-bar-note').textContent.startsWith('“Digest” started.')`);
    await hasKeyboard(page, gate.id, 'after the start');
    await picture();
    await page.click('#status-bar-note button', 'Show');
    await page.waitFor('its session on screen', `sessionMap.get(activeSessionId)?.scheduleId === cachedSchedules[0].id`);
  });

  await check('the chip of the messages that wait shows them, also in a low window', async () => {
    await page.eval(`window.api.messageAllCreate('wait for me', [${JSON.stringify(wall.id)}])`);
    await page.waitFor('the chip', `!document.getElementById('message-all-chip').hidden`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 960, height: 420, deviceScaleFactor: 2, mobile: false });
    try {
      await page.click('#message-all-chip', 'the chip');
      await page.waitFor('the message in view', `(() => { const at = document.querySelector('.message-all-message')?.getBoundingClientRect(), box = document.querySelector('.message-all').getBoundingClientRect(); return at && at.top >= box.top && at.bottom <= box.bottom + 1; })()`);
      await picture();
      await page.escape();
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
    await page.eval('window.api.messageAllCancel(messageAllList[0].id, null)');
  });

  await check('a click on the name of a session that needs you leads to it', async () => {
    await page.eval(`showSession('${wall.id}')`);
    await hasKeyboard(page, wall.id);
    await page.typeLine('permit');
    await says(page, wall.id, 'Do you want to proceed');
    await page.eval(`showSession('${gate.id}')`);
    await page.click('#waiting-count-btn', 'the count in the status bar');
    await page.click('.ao-name', 'the name');
    await isOpen('.ao-overlay', false);
    await hasKeyboard(page, wall.id, 'after the click');
    await page.typeLine('1');
  });

  await check('Find in the message history closes what it opened', async () => {
    await page.eval(`showJsonlViewer(sessionMap.get('${gate.id}'))`);
    const bar = (yes) => page.waitFor(`the bar to be ${yes ? 'open' : 'gone'}`, `(document.querySelector('#history-find')?.hidden === false) === ${yes}`);
    await page.click('#history-find-btn', 'Find');
    await bar(true);
    await page.click('#history-find-btn', 'Find again');
    await bar(false);
  });

  await check('the graph shows the notes when none is on screen, or a plan is that no note links to', async () => {
    const range = () => page.waitFor('the graph', `(() => { const count = document.querySelector('.note-graph-count')?.textContent; return count && document.querySelector('.note-graph-ranges [aria-pressed="true"]').textContent + ': ' + count; })()`);
    const close = async () => { await page.escape(); await isOpen('.note-graph', false); };
    await page.click('.sidebar-tab[data-tab="memory"]', 'Knowledge');
    await mark('.memory-item .session-summary', 'tide.md');
    await page.click('[data-smoke]', 'a note');
    await page.waitFor('the note', `noteOnScreen()?.note.path.endsWith('tide.md')`);
    await page.click('#note-graph-btn', 'Graph');
    if (!/^This note: 2 notes/.test(await range())) throw new Error(`with a note open: ${await range()}`);
    await close();
    await page.click('.sidebar-tab[data-tab="sessions"]', 'Sessions');
    await hasKeyboard(page, gate.id);
    await page.click('.sidebar-tab[data-tab="memory"]', 'Knowledge');
    await page.click('#note-graph-btn', 'Graph');
    if (!/^Everything: 3 notes/.test(await range())) throw new Error(`over a session: ${await range()}`);
    await close();
    await page.click('.sidebar-tab[data-tab="plans"]', 'Plans');
    await mark('.plan-item .session-summary', 'Plan of the dock');
    await page.click('[data-smoke]', 'the plan');
    await page.waitFor('the plan', `noteOnScreen()?.note.kind === 'plan'`);
    await page.click('.sidebar-tab[data-tab="memory"]', 'Knowledge');
    await page.click('#note-graph-btn', 'Graph');
    if (!/^Everything: 3 notes/.test(await range())) throw new Error(`over a plan: ${await range()}`);
    await picture();
    await close();
  });

  await check('a second click on the heading of the tokens turns the order round', async () => {
    await page.click('.sidebar-tab[data-tab="stats"]', 'Stats');
    await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
    const heading = (words, sort) => page.waitFor(`${words}, ${sort}`, `(() => { const th = document.querySelector('.token-sort.active')?.parentElement; return th?.textContent === ${JSON.stringify(words)} && th.getAttribute('aria-sort') === '${sort}'; })()`, 15000);
    await heading('Weighted ▾', 'descending');
    await page.click('.token-sort.active', 'Weighted');
    await heading('Weighted ▴', 'ascending');
    await picture();
    await page.click('.token-sort.active', 'Weighted');
    await heading('Weighted ▾', 'descending');
    await page.click('.stats-subtab[data-subtab="activity"]', 'Activity');
  });

  await check('the question before a quit names what was chosen for a new session, and leaves it there', async () => {
    await options();
    await page.fill('.sp-first-message', 'Paint the harbor wall', 'the first message');
    // The message is there at the next start (text-typed.js), and what was chosen is not.
    await page.eval(`{ const mode = document.querySelector('.new-session-dialog [data-config-field="model"] [data-config-input]'); mode.value = 'opus'; mode.dispatchEvent(new Event('input', { bubbles: true })); mode.dispatchEvent(new Event('change', { bubbles: true })); }`);
    // From the main process, as the button of the title bar does it: window.close() asks nothing.
    await (await app.main()).send('Runtime.evaluate', { expression: `process.mainModule.require('electron').BrowserWindow.getAllWindows()[0].close()` });
    const list = await page.waitFor('the question', `document.querySelector('.quit-question-list')?.textContent`);
    if (!list.includes('what you typed for a new session')) throw new Error(`it names: ${list}`);
    await picture();
    await sleep(400); // a key sooner than this is none (public/quit-question.js)
    await page.escape();
    await isOpen('.quit-question', false);
    await page.waitFor('the keyboard in the field, with its text', `document.activeElement.matches('.sp-first-message') && document.activeElement.value === 'Paint the harbor wall'`);
    await page.escape();
    await isOpen('.app-dialog');
    await sleep(400);
    await page.sayYes();
    await isOpen('.new-session-dialog', false);
  });
}

// Each check has its own patience; this is for a run that hangs altogether.
module.exports = { projects: { harbor: 'harbor' }, totalMs: 2 * 60 * 1000, fill, runChecks };
