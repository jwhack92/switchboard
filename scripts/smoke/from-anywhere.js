'use strict';
// Part of the second set (more.js): the key that works everywhere and the icon in the
// notification area (from-anywhere.js, public/from-anywhere.js), from the form to the
// session on screen. The system's part is outside-recorder.js: no real key is taken.

const fs = require('fs');
const path = require('path');
const { waitFor, sleep } = require('./app');
const { shown, says, hasKeyboard } = require('./checks');

const FIELD = '#sv-everywhereKey';
const SAYS = `(document.querySelector('.settings-field:has(${FIELD}) .settings-answer')?.textContent || '')`;
// A check before this one leaves a session that ended with an error.
// A run has a data folder of its own, so it is a second copy to itself (app-build.js).
const NONE = /^Switchboard \(2\): (no session needs you|a session has an error)$/;
const chord = (key, keyCode) => [key, { code: key.length === 1 ? `Key${key}` : key, keyCode, modifiers: 3 }]; // Ctrl+Alt

/** asks: a session of `page` that will ask; there: one that the second window shows. */
async function checkFromAnywhere({ page, second, open, picture, outside, dir, asks, there }) {
  const last = (...kinds) => outside().filter(({ what }) => kinds.includes(what)).at(-1);
  const act = (name, text = '') => { fs.writeFileSync(path.join(dir, `${name}.part`), text); fs.renameSync(path.join(dir, `${name}.part`), path.join(dir, name)); };
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const openSettings = async () => {
    await page.click('#global-settings-btn', 'the Settings button');
    // The form of the last time may still be there: the new one has the keyboard.
    await page.waitFor('the settings', `(${shown('#settings-viewer')}) && !!document.querySelector('${FIELD}') && document.getElementById('settings-viewer').contains(document.activeElement)`);
    await page.eval(`SettingsFind.reveal('sv-everywhereKey'); 0`);
  };
  const save = async () => {
    await page.click('#settings-close', 'Close');
    await page.waitFor('them to be saved and closed', `!(${shown('#settings-viewer')})`);
  };

  if (last('key', 'tray')) throw new Error('a key or an icon was there unasked');
  await openSettings();
  await page.key(...chord('F9', 120));
  await page.waitFor('that this one is taken', `${SAYS}.startsWith('Another program or the system has Ctrl+Alt+F9')`);
  await page.key(...chord('J', 74));
  await page.waitFor('the key in the field', `document.querySelector('${FIELD}').value === 'Ctrl+Alt+J' && ${SAYS}.includes('works now')`);
  await page.eval(`SettingsFind.reveal('sv-trayIcon'); 0`);
  await page.click('#sv-trayIcon + .settings-toggle-slider', 'the switch of the icon');
  try {
    await size(800, 600, 2);
    await page.eval(`document.querySelector('${FIELD}').scrollIntoView({ block: 'center' })`);
    const cut = await page.eval(`[...document.querySelectorAll('[data-group="keys"] *, [data-group="alerts"] *')].filter((el) => el.getBoundingClientRect().right > innerWidth).length`);
    if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
    await picture();
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
  await save();
  await waitFor('the key to be taken', () => last('key', 'key-gone')?.what === 'key');
  await waitFor('the icon', () => last('tray') && NONE.test(last('tray').text));

  // None waits: the switcher, in the window used last. Again: back.
  await open(asks);
  act('away');
  await sleep(300);
  act('key');
  await waitFor('the switcher in a window', async () => (await Promise.all([page, second].map((w) => w.eval(shown('.quick-switch'))))).some(Boolean));
  await sleep(900); // sooner it is taken for the key held down
  act('key');
  await waitFor('the way back', () => last('back', 'front').what === 'back');
  for (const where of [page, second]) if (await where.eval(shown('.quick-switch'))) await where.escape();

  // One waits, behind another session: a click on the icon shows it.
  await hasKeyboard(page, asks.id);
  await page.typeLine('permit');
  await says(page, asks.id, 'Do you want to proceed?');
  await waitFor('the count at the icon', () => last('tray').text === 'Switchboard (2): 1 session needs you');
  await page.click('#global-settings-btn', 'the Settings button');
  await page.waitFor('it to be covered', shown('#settings-viewer'));
  act('away');
  act('tray');
  await hasKeyboard(page, asks.id, 'after a click on the icon');

  // The menu.
  act('tray-menu', 'New session');
  await waitFor('the field for a new session', async () => (await Promise.all([page, second].map((w) => w.eval(shown('.start-box-overlay .start-box-text'))))).some(Boolean));
  const { labels } = last('menu');
  if (labels[0] !== '1 session needs you' || !labels[1].startsWith(asks.title) || labels.at(-1) !== 'Quit') throw new Error(`the menu: ${labels.join(' | ')}`);
  for (const where of [page, second]) if (await where.eval(shown('.start-box-overlay'))) await where.escape();
  act('tray-menu', asks.title);
  await hasKeyboard(page, asks.id, 'after its line in the menu');
  await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
  await waitFor('no count at the icon', () => NONE.test(last('tray').text));

  // Off again, at once.
  await openSettings();
  await page.click(`.settings-field:has(${FIELD}) .settings-reset`, 'Reset');
  await page.eval(`SettingsFind.reveal('sv-trayIcon'); 0`);
  await page.click('#sv-trayIcon + .settings-toggle-slider', 'the switch of the icon');
  await save();
  await waitFor('the key and the icon to go', () => last('key', 'key-gone').what === 'key-gone' && last('tray', 'tray-gone').what === 'tray-gone');
  await hasKeyboard(page, asks.id, 'after the settings');
  await hasKeyboard(second, there.id);
}

module.exports = { checkFromAnywhere };
