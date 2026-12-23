'use strict';

// Where the quick switcher, notifications, changed files and saved prompts meet
// each other, the dialogs and the menus. Called by more.js, in its app.

const { row, shown, openGitHistory, hasKeyboard, talk } = require('./checks');

/**
 * at: { page, run, SESSIONS, open, outsideShown, clickNotification, headerOf, picture }
 * outsideShown() is the newest notification.
 */
async function checkTogether({ page, run, SESSIONS, open, waitFor, sleep, outsideShown, clickNotification, headerOf, picture }) {
  const { main, special, spaced } = SESSIONS;
  const chord = (letter) => page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
  const has = (selector) => `!!document.querySelector(${JSON.stringify(selector)})`;
  const back = async (what) => { await page.key('ArrowLeft', { keyCode: 37, modifiers: 1 }); await hasKeyboard(page, special.id, `after Alt+Left in ${what}`); };

  /** `main` asks while something is open over `special`; then its notification is clicked. */
  const askOver = async (openIt) => {
    await open(main);
    const before = outsideShown();
    await talk(page, main.id, 'later');
    await page.click(`${row(special)} .session-summary`, 'another session');
    await hasKeyboard(page, special.id);
    await openIt();
    await waitFor('the notification', () => outsideShown() !== before);
    clickNotification();
    await page.waitFor('the session that asks', `activeSessionId === ${JSON.stringify(main.id)}`);
    await sleep(200); // its terminal takes the keyboard a moment later
  };

  await askOver(async () => {
    await page.eval(`showNewSessionDialog({ projectPath: ${JSON.stringify(run.harbor)} })`);
    await page.waitFor('the New session dialog', shown('.new-session-dialog .sp-first-message'));
  });
  if (!await page.eval('!!document.activeElement.closest(".new-session-dialog")')) throw new Error('the session took the keyboard from the dialog over it');
  await page.escape();
  await hasKeyboard(page, main.id, 'after the dialog');
  await talk(page, main.id, 'yes');

  await askOver(async () => { await chord('E'); await page.waitFor('the prompts', has('.sp-list .sp-row')); });
  if (await page.eval(has('.sp-list'))) throw new Error('the prompts for the other session stayed on top');
  await hasKeyboard(page, main.id, 'after the prompts');
  await talk(page, main.id, 'yes');

  await open(special);
  for (const [press, what, view] of [[() => page.click('#session-files-btn'), 'the changed files', '.sf-view'], [() => openGitHistory(page), 'the Git history', '.gg-view'], [() => page.click('#process-view-btn'), 'the process view', '.process-view']]) {
    await press();
    await page.waitFor(what, has(view));
    await chord('P');
    await page.waitFor(`the quick switcher over ${what}`, shown('.quick-switch'));
    await page.escape();
    await back(what);
  }

  // The list of recent files makes room as the quick switcher does.
  const recent = async () => { await chord('L'); await page.waitFor('the recent files', has('.quick-switch #recent-files-list')); };
  const noList = `!${has('#recent-files-list')}`;
  await recent();
  await chord('P');
  await page.waitFor('the quick switcher in place of the recent files', `${noList} && ${shown('.quick-switch')}`);
  await page.escape();
  await hasKeyboard(page, special.id);
  await askOver(recent);
  if (!await page.eval(noList)) throw new Error('the recent files of the other session stayed on top');
  await hasKeyboard(page, main.id, 'after the recent files');
  await talk(page, main.id, 'yes');

  // A side button of the mouse on the backdrop: one press closes the layer and does not go back as well.
  await open(special);
  await page.click('#process-view-btn', 'the process view');
  await page.waitFor('the process view', has('.process-view'));
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, button: 'back', clickCount: 1, x: 5, y: 300 });
  await page.waitFor('it to close', `!${has('.process-view')}`);
  await sleep(300);
  await hasKeyboard(page, special.id, 'after a side button on a backdrop');

  const plus = `${await headerOf(run.harbor)} .project-new-btn`;
  const menu = async () => { await page.click(plus, 'the + of the folder'); await page.waitFor('its menu with the keyboard', '!!document.activeElement.closest(".new-session-popover")'); };
  await menu();
  await page.escape();
  await page.waitFor('the menu to close', `!${has('.new-session-popover')}`);
  await hasKeyboard(page, special.id, 'after a menu that the mouse opened');
  await menu();
  await chord('E');
  await page.waitFor('the prompts and no menu over them', `${has('.sp-list')} && !${has('.new-session-popover')}`);
  await page.escape();

  await open(special);
  await chord('P');
  await page.send('Input.insertText', { text: 'changed files' });
  await page.waitFor('the changed files in the switcher', 'document.querySelector(".quick-switch-row.selected")?.textContent === "Changed files of this session"');
  await picture();
  await page.enter();
  await page.waitFor('them to open', has('.sf-view'));
  await page.escape();
  await hasKeyboard(page, special.id);

  // What was typed into Settings is there after a look at a session.
  await page.click('#global-settings-btn', 'the Settings button');
  await page.fill('#sv-visible-count', '9', 'the number of sessions shown');
  await sleep(600); // a view on screen for less was only passed through (view-history.js)
  await page.click(`${row(spaced)} .session-summary`, 'another session');
  await hasKeyboard(page, spaced.id);
  await page.eval('goInViewHistory(-1)');
  await page.waitFor('Settings with the typed number', `(${shown('#settings-viewer')}) && document.querySelector('#sv-visible-count')?.value === '9'`);
  await page.click('#settings-close', 'Close');
  await hasKeyboard(page, spaced.id);
  await page.eval('goInViewHistory(-1)');
  await page.waitFor('Settings as they are stored', `(${shown('#settings-viewer')}) && document.querySelector('#sv-visible-count')?.value === String(visibleSessionCount)`);
  await page.click('#settings-close', 'Close');

  // A folder that is gone is still offered, and a start there says why it fails.
  await chord('P');
  await page.send('Input.insertText', { text: 'new session gone' });
  await page.waitFor('the folder in the switcher', 'document.querySelector(".quick-switch-row.selected")?.textContent.includes("New session in")');
  await page.enter();
  await page.waitFor('the reason on screen', `activeSessionId !== ${JSON.stringify(spaced.id)} && document.getElementById('terminal-header').offsetParent
    && document.querySelector('.open-failure-reason')?.checkVisibility() && document.querySelector('.open-failure-reason').textContent.includes('no longer exists')`);
  // Its row says so too, above the fold, and can be dismissed there.
  await page.waitFor('the mark in its row', `document.getElementById('si-' + activeSessionId)?.querySelector('.session-unopened .mark-label')?.textContent === 'failed to start' && !document.getElementById('si-' + activeSessionId).closest('#older-fold')`);
}

module.exports = { checkTogether };
