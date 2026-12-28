'use strict';

// A set of its own with `--all`: every click does what a person expects of it who has
// read nothing (terminals, tabs and windows). Each check is a surprise that was there.
// Alone: npm run smoke -- --surprises

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, openOlder, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const [gate, wall, roof] = ['Paint the gate', 'Mend the wall', 'Tile the roof'].map((title, i) => ({ id: `d${i + 1}111111-1111-4111-8111-111111111111`, title }));
const GRID = ['G', { code: 'KeyG', keyCode: 71, modifiers: 10 }];
const TEAR_OFF = ['O', { code: 'KeyO', keyCode: 79, modifiers: 10 }];

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  for (const { id, title } of [gate, wall, roof]) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const { check: checkOnly, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  /** Each begins at the same place, whatever the one before it left. */
  const check = (name, body) => checkOnly(name, async () => {
    if (page) {
      await page.eval(`closeOpenMenus(); closeCoveringViews(); clickTab('sessions'); hideAllViewers(); if (gridViewActive) hideGridView(); showSession('${gate.id}')`);
      await hasKeyboard(page, gate.id);
    }
    await body();
  });
  const press = async (at, { button = 'left', count = 1 } = {}) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    for (let n = 1; n <= count; n++) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, clickCount: n });
  };
  const go = async (session) => {
    await page.click(`${row(session)} .session-summary`, session.title);
    await says(page, session.id, 'stand-in ready');
    await hasKeyboard(page, session.id);
  };
  const view = (kind) => page.waitFor(`${kind} on screen`, `viewOnScreen()?.kind === '${kind}'`);
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));
  const gear = () => page.click('#global-settings-btn', 'the gear');
  const hasMenu = (yes) => page.waitFor(yes ? 'the menu' : 'the menu to be gone', `!!document.querySelector('.ctx-menu') === ${yes}`);
  const box = `document.querySelector('#settings-viewer .settings-toggle input')`;

  await check('three sessions are open', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    for (const session of [roof, wall, gate]) await go(session);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('the lit tab brings back what Settings or a message history covers', async () => {
    await gear();
    await view('settings');
    await tab('sessions');
    await picture();
    await view('session');
    await hasKeyboard(page, gate.id);
    await page.eval(`showJsonlViewer(sessionMap.get('${gate.id}'))`);
    await view('messages');
    await tab('sessions');
    await view('session');
    await tab('stats');
    await gear();
    await view('settings');
    await tab('stats');
    await view('stats');
    await page.eval(`window.api.createProject({ name: 'Harbor' }).then(() => loadProjects()).then(() => 1)`); // without one there is no tab
    await tab('projects');
    await gear();
    await view('settings');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the tab Projects');
    await view('projects');
    await page.waitFor('Settings to be gone', `!isViewShown(settingsViewer)`);
    await tab('sessions');
    await view('session');
  });

  await check('the gear pressed again closes the settings, and what was changed is kept without a question', async () => {
    await gear();
    await view('settings');
    await gear();
    await view('session');
    await gear();
    await view('settings');
    const was = await page.eval(`(() => { ${box}.click(); return ${box}.checked; })()`);
    await tab('sessions');
    await view('session');
    await gear();
    await view('settings');
    if (await page.eval(`${box}.checked`) !== was) throw new Error('what was changed is gone');
    await picture();
    await gear();
    await view('session');
    await gear();
    await view('settings');
    if (await page.eval(`(() => { const on = ${box}.checked; ${box}.click(); return on; })()`) !== was) throw new Error('what was changed was not saved');
    await gear();
    await view('session');
  });

  await check('a second press on the button of a menu closes the menu', async () => {
    for (const button of ['#header-more-btn', '#model-btn', '#view-menu-btn', '#new-menu-btn']) {
      await hasKeyboard(page, gate.id);
      await page.click(button);
      await hasMenu(true);
      await press(await page.pointAt(button));
      await sleep(100);
      if (button === '#header-more-btn') await picture();
      await hasMenu(false);
      await hasKeyboard(page, gate.id);
      await page.click(button);
      await hasMenu(true);
      await page.escape();
      await hasMenu(false);
    }
  });

  await check('a click on the header, the status bar or beside a panel leaves the keyboard in the terminal', async () => {
    for (const place of ['#terminal-header-name', '#terminal-header-status', '#status-bar']) {
      await page.click(place);
      await hasKeyboard(page, gate.id, `after a click on ${place}`);
    }
    await press(await page.pointAt('#terminal-header-name'), { count: 2 });
    if (!await page.eval('String(getSelection())')) throw new Error('a word of the name cannot be marked');
    await go(gate);
    for (const button of ['#help-btn', '#session-files-btn', '#status-bar-quota']) {
      await page.click(button);
      await page.waitFor('the panel', `!!document.querySelector('.gg-overlay')`);
      await press({ x: 3, y: 300 });
      await page.waitFor('it to close', `!document.querySelector('.gg-overlay')`);
      await hasKeyboard(page, gate.id, `after ${button}`);
    }
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the files', `document.getElementById('file-panel').classList.contains('open')`);
    await page.click('.fp-files-btn', 'Files again');
    await hasKeyboard(page, gate.id, 'after Files');
  });

  await check('a project that is folded with the mouse leaves the keyboard in the terminal, and its rows can be clicked right after a slip', async () => {
    const head = '#sidebar-content .project-header';
    for (const isFolded of [true, false]) {
      await page.click(head, 'the project');
      await page.waitFor(isFolded ? 'it to be folded' : 'it to be open', `document.querySelector('${head}').classList.contains('collapsed') === ${isFolded}`);
      await hasKeyboard(page, gate.id, 'after the click');
    }
    // Down on one row and up on another: that is a click on neither of them.
    const [from, to] = [await page.pointAt(`${row(roof)} .session-summary`), await page.pointAt(`${row(wall)} .session-summary`)];
    const mouse = (type, { x, y }, clickCount) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount });
    await mouse('mousePressed', to, 1);
    await mouse('mouseReleased', from, 1);
    for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, to, 2);
    await hasKeyboard(page, wall.id, 'after the second press');
  });

  await check('a right-click on the header of the terminal has the menu of the session', async () => {
    await press(await page.pointAt('#terminal-header-name'), { button: 'right' });
    await hasMenu(true);
    await page.waitFor('its entries', `document.querySelector('.ctx-menu').textContent.includes('Rename')`);
    await picture();
    await page.escape();
    await hasMenu(false);
  });

  await check('the grid comes when it is asked for on another page, and two presses on a button of a card do not end it', async () => {
    await page.key(...GRID);
    await view('grid');
    await tab('stats');
    await view('stats');
    await page.key(...GRID);
    await sleep(300);
    await picture();
    await view('grid');
    await hasKeyboard(page, gate.id);
    await tab('stats');
    await view('stats');
    await tab('sessions');
    await press(await page.pointAt(`.grid-card[data-session-id="${wall.id}"] .grid-card-menu-btn`), { count: 2 });
    await sleep(300);
    await view('grid');
    await page.eval('closeContextMenu()');
    await press(await page.pointAt(`.grid-card[data-session-id="${gate.id}"] .grid-card-name`), { count: 2 });
    await view('session');
  });

  await check('a session that Settings covers is not moved away by its key', async () => {
    await gear();
    await view('settings');
    await page.key(...TEAR_OFF);
    await page.waitFor('why not', `document.querySelector('.quick-switch-note')?.textContent.startsWith('No session is on screen')`);
    await sleep(500);
    if ((await app.targets()).length !== 1) throw new Error('it is in a window of its own');
    await tab('sessions');
    await view('session');
  });

  await check('a notification of a session that has ended shows what it printed last', async () => {
    await go(roof);
    await page.typeLine('fail');
    await says(page, roof.id, 'session exited');
    await go(gate);
    await page.eval(`showFocusedSession('${roof.id}')`); // what main sends to its window at the click
    await sleep(300);
    await picture();
    await page.waitFor('it on screen, still ended', `sessionOnScreen() === '${roof.id}' && openSessions.get('${roof.id}').closed`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
