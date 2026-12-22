'use strict';

// The entries of the menus that only call what is elsewhere: each has to open
// its thing. Which entries there are, and in which order, is tested in
// test/view-menu.test.js and test/sidebar-menu.test.js. Called by more.js, in its app.

const { row, shown, choose, hasKeyboard } = require('./checks');

/** at: { page, session, open, picture }. session: runs, or is opened here. */
async function checkMenus({ page, session, open, picture }) {
  const { id } = session;
  await open(session);
  const entries = `JSON.stringify([...document.querySelectorAll('.ctx-menu:not(.ctx-submenu) .ctx-label')].map((el) => el.textContent))`;
  const opens = async (button, label, selector) => {
    await page.click(button, `the button of the menu with "${label}"`);
    await choose(page, label);
    await page.waitFor(`"${label}" to open its list`, shown(selector));
    await page.escape();
    await page.waitFor(`"${label}" to close`, `!(${shown(selector)})`);
  };
  await opens('#view-menu-btn', 'Quick switcher', '.quick-switch');
  await opens('#view-menu-btn', 'Needs you', '.ao-box');
  await opens('#view-menu-btn', 'Since you were away', '.wa-view');
  await opens('#view-menu-btn', 'Scheduled tasks', '.sr-view');
  await opens('#new-menu-btn', 'New session with a first message', '.start-box-overlay .start-box-text');

  // Behind "More", and back again.
  const muted = `window.speech.isMuted(${JSON.stringify(id)})`;
  for (const [label, wanted] of [['Mute', true], ['Unmute', false]]) {
    await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
    await choose(page, label);
    await page.waitFor(`${label} to do so`, `${muted} === ${wanted}`);
  }

  // The same menu wherever it opens: a right-click on the row, and one on the Projects tab.
  await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
  const here = await page.waitFor('its entries', `document.querySelector('.ctx-menu') && ${entries}`);
  await picture();
  await page.escape();
  await page.eval(`(() => { const at = { x: 60, y: 60 }; showContextMenu(sessionMenuItems(sessionMap.get(${JSON.stringify(id)}), at), at); })()`);
  const there = await page.waitFor('the menu of the Projects tab', `document.querySelector('.ctx-menu') && ${entries}`);
  await page.escape();
  if (here !== there) throw new Error(`two menus for one session: ${here} and ${there}`);
  await page.eval(`openSessions.get(${JSON.stringify(id)}).terminal.focus()`);
  await hasKeyboard(page, id, 'after the menus');
}

module.exports = { checkMenus };
