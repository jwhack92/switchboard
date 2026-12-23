'use strict';

// A set of its own with `--all`: the key that goes on to what is next, the buttons over the
// grid, keys in titles, filters that are turned round, windows at rest, and a terminal
// with a name after a restart. Alone: npm run smoke -- --small-gets-5

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, closeMenu, openOlder, running, screenOf, says, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');
const { checkProjectPage } = require('./project-page');

const SESSIONS = {
  asks: { id: 'e1111111-1111-4111-8111-111111111111', project: 'harbor', title: 'Ask about the buoy' },
  first: { id: 'e2222222-2222-4222-8222-222222222222', project: 'harbor', title: 'Count the ropes' },
  last: { id: 'e3333333-3333-4333-8333-333333333333', project: 'lighthouse', title: 'Trim the wick' },
};
const { asks, first, last } = SESSIONS;
const J = ['J', { code: 'KeyJ', keyCode: 74, modifiers: 10 }];

function fill(run) {
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in says there that it asks
  for (const session of Object.values(SESSIONS)) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - 3600000 }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const begin = async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
  };
  const open = async (session) => {
    await page.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await says(page, session.id, 'stand-in ready');
    await hasKeyboard(page, session.id);
  };
  /** The list waits while the pointer is on it. */
  const pointerAway = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 650 });
  const note = (text) => page.waitFor(`"${text}" in the status bar`, `document.getElementById('status-bar-note')?.textContent.includes(${JSON.stringify(text)})`);
  const unread = () => page.eval('[...responseReadySessions].sort().join()');
  /** The window at 800 pixels, at 100 and at 200 percent. what: the parts that must not stand out of it. */
  const narrow = async (name, what) => {
    try {
      for (const [percent, deviceScaleFactor] of [[100, 1], [200, 2]]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
        await sleep(300);
        const cut = await page.eval(`[...document.querySelectorAll(${JSON.stringify(what)})].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1); }).length`);
        if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
        await page.screenshot(path.join(out, `gets-5-${name}-800-at-${percent}.png`));
      }
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  };

  await check('the app starts for the small things', begin);
  if (results.at(-1).outcome !== 'PASS') return;

  await check('the page of a project says at first sight what waits, and nothing jumps', () => checkProjectPage({ run, page, picture, narrow, session: asks }));
  await check('a failure is said in plain words, with what the program said behind Details, and the keys reach both', async () => {
    const raw = "EACCES: permission denied, open '/work/notes.md'";
    const box = (what) => `document.querySelector('.app-dialog ${what}')`;
    await page.eval(`void sayFailure('The notes were not saved', new Error(${JSON.stringify(raw)}), 'Save them again.')`);
    await page.waitFor('the box in plain words', `/does not allow this for “notes\\.md”/.test(${box('.app-dialog-message')}?.textContent) && ${box('.app-dialog-raw')}.offsetParent === null`);
    await sleep(500);
    await page.key('Tab', { code: 'Tab', keyCode: 9 });
    await page.enter();
    await page.waitFor('what Node said', `${box('.app-dialog-raw')}?.offsetParent && ${box('.app-dialog-raw')}.textContent.includes(${JSON.stringify(raw)})`);
    await picture();
    await narrow('failure', '.app-dialog, .app-dialog button');
    await page.escape();
    await page.waitFor('the box to go', '!document.querySelector(".app-dialog")');
    // As the browser tells of a call to main that nobody caught. A real one would fail this check.
    await page.eval(`window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: new Error("Error invoking remote method 'toggle-star': SqliteError: database is locked") }))`);
    await note('That may not have worked. The data of Switchboard is in use');
    await page.click('#status-bar-note button', 'Details');
    await page.waitFor('the whole of it', `${box('.app-dialog-message')}?.textContent.includes('SqliteError')`);
    await sleep(500);
    await page.escape();
    await page.waitFor('the box to go', '!document.querySelector(".app-dialog")');
  });

  await check('one key goes to the session that asks, then to the unread ones, the longest wait first', async () => {
    for (const session of [first, last, asks]) await open(session);
    await page.typeLine('permit');
    await says(page, asks.id, 'Do you want to proceed?');
    await page.waitFor('it to be known', `sessionNeedsYou(${JSON.stringify(asks.id)})`);
    await page.click(`${row(first)} .session-summary`, 'another row');
    await hasKeyboard(page, first.id);
    // The turns of both ended while the user was elsewhere, that of "last" sooner.
    await page.eval(`for (const id of ${JSON.stringify([last.id, first.id])}) { markUnread(id); sessionEventTimes.set(id, id === ${JSON.stringify(last.id)} ? Date.now() + 1000 : Date.now() + 2000); }`);
    await page.key(...J);
    await hasKeyboard(page, asks.id, 'after the first press');
    await page.key(...J);
    await hasKeyboard(page, last.id, 'after the second press');
    await page.key(...J);
    await hasKeyboard(page, first.id, 'after the third press');
    if (await unread()) throw new Error('the look at them took no mark away');
  });

  await check('over the grid all cards are marked as read, with Undo, and stopped after one question', async () => {
    await page.eval('toggleGridView()');
    // The active card gets the keyboard a frame later, and with it loses its mark, as one the user looks at.
    await page.waitFor('three cards, and the keyboard at one', `gridCards.size === 3 && gridCards.get(${JSON.stringify(first.id)})?.classList.contains('focused')`);
    await page.eval(`for (const id of ${JSON.stringify([last.id, first.id])}) markUnread(id)`);
    const before = await unread();
    await page.click('#grid-read-btn', 'Mark all as read');
    await note('Marked 2 sessions as read');
    if (await unread()) throw new Error('some are unread still');
    await page.click('#status-bar-note button', 'Undo');
    if (await unread() !== before) throw new Error(`Undo left ${await unread()}`);
    await narrow('grid', '#grid-viewer-header, #grid-viewer-header *');
    await page.click('#grid-stop-btn', 'Stop all that are shown');
    await page.waitFor('the question', `document.querySelector('.app-dialog h3')?.textContent === 'Stop 3 sessions in the grid?'`);
    if (!await page.eval(`document.querySelector('.app-dialog').textContent.includes('Ask about the buoy · needs you')`)) throw new Error('it does not say that one of them asks');
    await narrow('stop', '.app-dialog, .app-dialog *');
    await picture();
    await sleep(700); // a key sooner than this is no answer (dialogs.js)
    await page.enter(); // on Cancel
    await sleep(300);
    if (running(run).length !== 3 || await page.eval('!!document.querySelector(".app-dialog")')) throw new Error('Enter alone was not Cancel');
    await page.click('#grid-stop-btn', 'Stop all that are shown');
    await page.waitFor('the question again', `!!document.querySelector('.app-dialog')`);
    await sleep(750); // a click sooner than this is taken for a slip (dialogs.js)
    await page.click('.app-dialog .add-project-add-btn', 'Stop all');
    await waitFor('all to end', () => running(run).length === 0, 20000);
    await page.waitFor('the grid without cards', 'gridCards.size === 0');
    await page.eval('toggleGridView()');
  });

  await check('the title of a button follows the key the user gives its action', async () => {
    const title = (id) => page.eval(`document.getElementById(${JSON.stringify(id)}).title`);
    if (await title('new-tmp-btn') !== 'New session without a project, in the folder Scratch (Ctrl+Shift+T)') throw new Error(await title('new-tmp-btn'));
    if (await title('help-btn') !== 'What is new, and all keys (F1)') throw new Error(await title('help-btn'));
    if (await title('settings-filter') !== 'Find a setting (Ctrl+F)') throw new Error(await title('settings-filter'));
    await page.eval(`window.AppKeys.use({ scratch: 'F9' })`);
    if (await title('new-tmp-btn') !== 'New session without a project, in the folder Scratch (F9)') throw new Error(await title('new-tmp-btn'));
    await page.eval('window.AppKeys.use({})');
  });

  await check('Shift turns a filter of the View menu round, with the mouse and with the keyboard', async () => {
    await open(first);
    await openOlder(page);
    const listed = (session) => `(${shown(row(session))})`;
    await page.waitFor('both in the list', `${listed(first)} && ${listed(last)}`);
    await page.click('#view-menu-btn', 'the View menu');
    await page.waitFor('Running in the menu', `!!document.querySelector('.ctx-item[role="menuitemcheckbox"]')`);
    await page.key('ArrowDown', { keyCode: 40 });
    await page.key('Enter', { keyCode: 13, text: '\r', modifiers: 8 });
    const line = (label) => `document.activeElement?.matches('.ctx-item') && document.activeElement.querySelector('.ctx-label').textContent === '${label}' && document.activeElement.getAttribute('aria-checked') === 'true'`;
    await page.waitFor('the line to say it, with the keyboard on it', line('Not running'));
    await page.waitFor('the running one out of the list', `!document.querySelector(${JSON.stringify(row(first))}) && document.getElementById('view-menu-btn').title.includes('Not running')`);
    await narrow('filter', '.ctx-menu, .ctx-menu *');
    await picture();
    await page.key('Enter', { keyCode: 13, text: '\r', modifiers: 8 });
    await page.waitFor('only the running one', `${line('Running')} && ${listed(first)} && !document.querySelector(${JSON.stringify(row(last))})`);
    await page.key('Enter', { keyCode: 13, text: '\r' });
    await page.waitFor('the filter off', `showRunningOnly === false && !document.getElementById('view-menu-btn').classList.contains('active')`);
    await closeMenu(page);
  });

  await check('a window that cannot be seen has no moving picture, and has it again when it is back', async () => {
    const seen = (hidden) => page.eval(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange'))`);
    const ring = () => page.eval(`(() => {
      const dot = document.body.appendChild(Object.assign(document.createElement('span'), { className: 'grid-card-dot busy' }));
      const picture = getComputedStyle(dot, '::after').backgroundImage;
      dot.remove();
      return picture;
    })()`);
    if (!(await ring()).includes('busy-spinner.png')) throw new Error(`the ring: ${await ring()}`);
    await seen(true);
    const resting = await ring();
    await page.eval(`delete document.hidden; document.dispatchEvent(new Event('visibilitychange'))`);
    if (resting !== 'none') throw new Error(`at rest: ${resting}`);
    if (!(await ring()).includes('busy-spinner.png')) throw new Error('it stands still in a window that is back');
  });

  await check('a plain terminal with a name and a pin is back after a restart, as a new shell in its project', async () => {
    const terminals = `[...openSessions.values()].filter((entry) => entry.session.type === 'terminal' && !entry.closed).map((entry) => entry.session.sessionId)`;
    const pier = path.join(path.dirname(run.harbor), 'old-pier');
    fs.mkdirSync(pier);
    for (let n = 1; n <= 3; n++) {
      if (n === 3) await page.eval(`void launchTerminalSession({ projectPath: ${JSON.stringify(pier)} })`);
      else await page.click('#new-menu-btn', 'More to start');
      if (n < 3) await choose(page, 'New terminal');
      await page.waitFor(`terminal ${n}`, `${terminals}.length === ${n}`, 15000);
    }
    await pointerAway();
    const [named, plain, lost] = await page.eval(terminals);
    await page.eval(`window.api.renameSession(${JSON.stringify(named)}, 'Tide log').then(() => window.api.toggleStar(${JSON.stringify(named)}))`);
    const { project: made } = await page.eval(`window.api.createProject({ name: 'Smoke tides' })`);
    if (!made?.id) throw new Error(`the project was not made`);
    await page.eval(`window.api.setSessionAssignment(${JSON.stringify(named)}, ${JSON.stringify(made.id)}, null).then(() => window.api.renameSession(${JSON.stringify(lost)}, 'Pier log'))`);
    await page.waitFor('its name in the row', `document.querySelector(${JSON.stringify(row({ id: named }))})?.textContent.includes('Tide log')`);
    await waitFor('the record of the open sessions', async () => (await page.eval(`window.api.getSetting('sessionRestore')`))?.windows.some((w) => w.sessions.some((one) => one.sessionId === lost && one.type === 'terminal')));
    await sleep(700);
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    fs.rmSync(pier, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    await begin();
    await page.waitFor('the question', `document.querySelector('.restore-bar-text')?.textContent.startsWith('Reopen 3 sessions')`);
    await page.eval('toggleGridView()');
    await page.click('.restore-bar-btn--primary', 'Reopen');
    await page.waitFor('its name in its card of the grid', `document.querySelector('.grid-card[data-session-id=${JSON.stringify(named)}] .grid-card-name')?.textContent === 'Tide log'`, 20000);
    await page.waitFor('a word of the one whose folder is gone', `document.querySelector('#status-bar-note .status-note-text')?.textContent.startsWith('1 of 3 sessions did not reopen')`, 20000);
    await page.screenshot(path.join(out, 'gets-5-back-in-the-grid.png'));
    await page.click('#status-bar-note button', 'Forget it');
    await page.waitFor('it in its project', `cachedProjectTree.projects.find((project) => project.id === ${JSON.stringify(made.id)})?.sessions.some((one) => one.sessionId === ${JSON.stringify(named)})`);
    await page.eval('toggleGridView()');
    await pointerAway();
    await page.waitFor('the terminal with its name and pin', `(() => { const el = document.querySelector(${JSON.stringify(row({ id: named }))}); return !!el?.offsetParent && el.textContent.includes('Tide log') && !!sessionMap.get(${JSON.stringify(named)}).starred && !openSessions.get(${JSON.stringify(named)})?.closed; })()`, 20000);
    if (await page.eval(`sessionMap.has(${JSON.stringify(plain)})`)) throw new Error('the one without a name is back too');
    await page.click(`${row({ id: named })} .session-summary`, 'its row');
    await hasKeyboard(page, named);
    // The app types a line of its own into a new shell.
    let before = '';
    await waitFor('the shell to be quiet', async () => { await sleep(1000); const now = await page.eval(screenOf(named)); const same = !!now.trim() && now === before; before = now; return same; }, 30000);
    await page.typeLine('echo hightide'); // one word: PowerShell prints each on a line of its own
    await waitFor('its answer', async () => (await page.eval(screenOf(named))).split('hightide').length > 2);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 150000 };
