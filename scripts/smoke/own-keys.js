'use strict';

// The keys the user sets (run.js, with two windows): the table in the settings, both
// windows at once, a terminal, the menus and Help.

const { shown, screenOf, hasKeyboard } = require('./checks');

async function checkOwnKeys({ pages, session, picture }) {
  const [page, second] = pages;
  const ROW = (id) => `#ks-row-${id}`;
  const CTRL_SHIFT = 10;
  const letter = (where, one, modifiers = CTRL_SHIFT) => where.key(one, { code: `Key${one}`, keyCode: one.charCodeAt(0), modifiers });
  const says = (what, id, text) => page.waitFor(what, `document.querySelector(${JSON.stringify(ROW(id))}).textContent.includes(${JSON.stringify(text)})`);
  const keyIs = (where, id, label) => where.waitFor(`${id} to be ${label}`, `AppKeys.label(${JSON.stringify(id)}) === ${JSON.stringify(label)}`);
  const switcher = shown('.quick-switch');

  await page.click('#global-settings-btn', 'the Settings button');
  await page.waitFor('the table', `!!document.querySelector(${JSON.stringify(ROW('switcher'))})`);
  await page.click(`${ROW('switcher')} .ks-main`, 'the row of the quick switcher');
  await letter(page, 'G');
  await says('who has the key', 'switcher', '“Show or leave the grid” has it');
  await letter(page, 'C', 2);
  await says('that the terminal has the key', 'switcher', 'The terminal has it');
  // Main holds this one back: only its release comes.
  await letter(page, 'R');
  await says('that something else has it', 'switcher', 'Ctrl+Shift+R');
  await picture();
  await letter(page, 'X');
  for (const one of pages) await keyIs(one, 'switcher', 'Ctrl+Shift+X');

  // Another window, without a restart: the new key acts and the old one does not.
  await letter(second, 'P');
  if (await second.eval(switcher)) throw new Error('the old key still opens the switcher');
  await letter(second, 'X');
  await second.waitFor('the switcher, with the new key', switcher);
  await second.escape();

  // Taken off by its button, and found by typing.
  await page.fill('#sv-keys', 'new window', 'the search of the table');
  await page.click(`${ROW('new-window')} .ks-none`, 'None');
  for (const one of pages) await keyIs(one, 'new-window', '');
  await page.fill('#sv-keys', '', 'the search of the table');
  await page.click('#sv-cancel-btn', 'Cancel');

  // From a terminal, with nothing for the program.
  await page.eval(`showSession(${JSON.stringify(session.id)}); openSessions.get(${JSON.stringify(session.id)}).terminal.focus()`);
  await hasKeyboard(page, session.id);
  const before = await page.eval(screenOf(session.id));
  await letter(page, 'X');
  await page.waitFor('the switcher from the terminal', switcher);
  await letter(page, 'X');
  await page.waitFor('it to close with the same key', '!document.querySelector(".quick-switch")');
  if (await page.eval(screenOf(session.id)) !== before) throw new Error('the terminal got the key');

  // The View menu and Help say it as it is.
  await page.click('#view-menu-btn', 'the View menu');
  await page.waitFor('the menu without the key', `[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.trim() === 'New window')`);
  await page.escape();
  await letter(page, 'H');
  await page.waitFor('the new key in Help', `[...document.querySelectorAll('.help-key-row')].some((el) => el.textContent.includes('quick switcher') && el.textContent.includes('Ctrl+Shift+X'))`);
  await page.escape();

  await page.eval(`openSettingsViewer('global')`);
  await page.click('.ks-all', 'Set all to default');
  await page.waitFor('the question', shown('.app-dialog'));
  await page.eval('new Promise((resolve) => setTimeout(resolve, 700))'); // a click sooner is taken for a slip (dialogs.js)
  await page.enter();
  for (const one of pages) await keyIs(one, 'switcher', 'Ctrl+Shift+P');
  await page.click('#sv-cancel-btn', 'Cancel');
  await hasKeyboard(page, session.id);
}

module.exports = { checkOwnKeys };
