'use strict';

// Where the quick switcher, notifications, changed files and saved prompts meet
// each other, the dialogs and the menus. Called by more.js, in its app.

const { row, shown, hasKeyboard, talk } = require('./checks');

/**
 * at: { page, run, SESSIONS, open, outsideShown, clickNotification, headerOf, picture }
 * outsideShown() is the newest notification.
 */
async function checkTogether({ page, run, SESSIONS, open, waitFor, sleep, outsideShown, clickNotification, headerOf, picture }) {
  const { main, special } = SESSIONS;
  const chord = (letter) => page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
  const has = (selector) => `!!document.querySelector(${JSON.stringify(selector)})`;
  const back = async (what) => { await page.key('ArrowLeft', { keyCode: 37, modifiers: 1 }); await hasKeyboard(page, special.id, `after Alt+Left in ${what}`); };

  /** `main` asks while something is open over `special`; then its notification is clicked. */
  const askOver = async (openIt) => {
    await open(main);
    const before = outsideShown();
    await talk(page, main.id, 'later');
    await page.click(`${row(special)} .session-time`, 'another session');
    await hasKeyboard(page, special.id);
    await openIt();
    await waitFor('the notification', () => outsideShown() !== before);
    clickNotification();
    await page.waitFor('the session that asks', `activeSessionId === ${JSON.stringify(main.id)}`);
    await sleep(200); // its terminal takes the keyboard a moment later
  };

  await askOver(async () => {
    await page.eval(`showNewSessionDialog({ projectPath: ${JSON.stringify(run.harbor)} })`);
    await page.waitFor('the New Session dialog', shown('.new-session-dialog .sp-first-message'));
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
  for (const [button, what, view] of [['#session-files-btn', 'the changed files', '.sf-view'], ['#terminal-history-btn', 'the Git history', '.gg-view'], ['#process-view-btn', 'the process view', '.process-view']]) {
    await page.click(button, what);
    await page.waitFor(what, has(view));
    await chord('P');
    await page.waitFor(`the quick switcher over ${what}`, shown('.quick-switch'));
    await page.escape();
    await back(what);
  }

  const plus = `${await headerOf(run.harbor)} .project-new-btn`;
  const menu = async () => { await page.click(plus, 'the + of the folder'); await page.waitFor('its menu with the keyboard', 'document.activeElement.classList.contains("popover-option")'); };
  await menu();
  await page.escape();
  await page.waitFor('the menu to close', `!${has('.new-session-popover')} && document.activeElement.matches('.project-new-btn')`);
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
}

module.exports = { checkTogether };
