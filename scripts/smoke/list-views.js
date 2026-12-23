'use strict';
// Part of the second set (more.js): the list by state, by hand and with no grouping
// (public/list-views.js, list-hand.js), and the strip of the closed sidebar
// (public/sidebar-strip.js), with a real question, a reload and a second window.
// Each rule alone is in test/list-views.test.js and the stand-in scenario `views`.

const { row, choose, closeMenu, hasKeyboard, says, talk } = require('./checks');

const inGroup = (key, session) => `!!document.querySelector(${JSON.stringify(`#list-${key} ${row(session)}`)})`;
const sign = (session) => `.strip-session[data-session-id="${session.id}"]`;

/** One line after the other of the View menu, which stays open for the next one. */
async function view(page, ...labels) {
  await page.click('#view-menu-btn', 'the View menu');
  for (const label of labels) {
    await choose(page, label);
    await page.waitFor(`"${label}" to be chosen`, `document.activeElement?.matches('.ctx-item[aria-checked="true"]') && document.activeElement.textContent === ${JSON.stringify(label)}`);
  }
  await closeMenu(page);
}

/** asks, quiet: two open sessions of `page`. */
async function checkListViews({ page, second, open, picture, asks, quiet }) {
  const away = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 300 });
  await open(asks);
  await open(quiet);
  await view(page, 'State');
  await away();
  await page.waitFor('both to be quiet, with their folders', `${inGroup('quiet', quiet)} && !!document.querySelector(${JSON.stringify(`${row(quiet)} .session-folder`)}).textContent`);
  if (await second.eval(`!!document.querySelector('.state-group')`)) throw new Error('the other window has another list too');

  // It asks: not on screen it goes to its group at once, and on screen it stays there until another one is.
  await page.eval(`window.api.sendInput(${JSON.stringify(asks.id)}, 'permit\\r')`);
  await page.waitFor('it to be in Needs you', inGroup('calls', asks), 15000);
  await picture();
  await page.click(`${row(asks)} .session-summary`, 'the row');
  await away();
  await says(page, asks.id, 'Do you want to proceed?');
  await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
  await page.waitFor('its question to be answered', `!stateForId(${JSON.stringify(asks.id)}).alarm`);
  if (!await page.eval(inGroup('calls', asks))) throw new Error('its row went away while it was on screen');
  await open(quiet);
  await away();
  await page.waitFor('it to go where it belongs', `!(${inGroup('calls', asks)}) && !!document.querySelector(${JSON.stringify(row(asks))})`);

  await view(page, 'Nothing', 'By hand');
  await page.eval('window.smokeOldList = true');
  await page.send('Page.reload');
  await page.waitFor('the same list after a reload', '!window.smokeOldList && typeof ListViews !== "undefined" && !!document.querySelector("#list-all .session-item")', 15000);
  await says(page, quiet.id, 'stand-in ready', 15000);
  await hasKeyboard(page, quiet.id, 'after the reload');    // the start gives it to the terminal last, and would take it from the row
  const first = await page.eval(`(() => { const rows = document.querySelectorAll('#list-all > .session-item'); rows[1].focus(); return rows[1].id; })()`);
  await page.key('ArrowUp', { keyCode: 38, modifiers: 1 });
  await page.waitFor('Alt+Up to move the second one up, and the keyboard with it', `document.querySelector('#list-all > .session-item').id === ${JSON.stringify(first)} && document.activeElement.id === ${JSON.stringify(first)}`);
  await view(page, 'Folder', 'Last used');

  // The strip.
  await page.click('#sidebar-collapse-btn', 'Hide sidebar');
  await page.waitFor('a sign for both', `[${[asks, quiet].map((s) => JSON.stringify(sign(s))).join()}].every((s) => document.querySelector(s)?.getClientRects().length)`);
  const width = await page.eval('document.getElementById("sidebar").getBoundingClientRect().width');
  if (width !== 40) throw new Error(`the strip is ${width} wide`);
  await page.click(sign(asks), 'the sign of a session');
  await hasKeyboard(page, asks.id, 'after a click in the strip');
  await talk(page, asks.id, 'from the strip');
  await picture();
  // A sign does what the row does: a session of another window comes to this one.
  await second.click('#sidebar-collapse-btn', 'Hide sidebar');
  await second.click(sign(quiet), 'the sign of a session of the other window');
  await hasKeyboard(second, quiet.id, 'in the window of the click');
  await second.click('#sidebar-expand-btn', 'Show sidebar');
  await second.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 300 });    // over its list it would hold the rows of the checks after this
  await page.waitFor('it to be known there', `window._isOwnedElsewhere(${JSON.stringify(quiet.id)})`);
  await page.click(sign(quiet), 'its sign in the first window');
  await hasKeyboard(page, quiet.id, 'back in the first window');
  await page.click(sign(asks), 'the sign of the other session');
  await page.eval(`window.api.mergeSetting('global', { sidebarStrip: false })`);
  await page.waitFor('no strip', '!document.getElementById("sidebar-strip").getClientRects().length');
  await page.eval(`window.api.mergeSetting('global', {}, ['sidebarStrip'])`);
  await page.waitFor('the strip again', '!!document.getElementById("sidebar-strip").getClientRects().length');
  await page.click('#sidebar-expand-btn', 'Show sidebar');
}

module.exports = { checkListViews };
