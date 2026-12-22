'use strict';

// Part of the second set (more.js): the color of a pinned session and of a folder
// (pin-colors.js, public/pin-colors.js) in two windows and wherever it shows, and what
// the card beside a row asks main for. The rules alone are in test/pin-colors.test.js.

const fs = require('fs');
const path = require('path');
const { row, rowMenu, choose, shown, hasKeyboard } = require('./checks');
const { sleep } = require('./app');
const { encodeProjectPath } = require('../../encode-project-path');

/** What cannot be seen from one look alone: 100 and 200 percent at 800 pixels, light, and a contrast theme. */
async function pictures(page, out, name) {
  const looks = { dark: [], light: [{ name: 'prefers-color-scheme', value: 'light' }], contrast: [{ name: 'forced-colors', value: 'active' }] };
  try {
    for (const [look, features] of Object.entries(looks)) {
      await page.send('Emulation.setEmulatedMedia', { features });
      for (const deviceScaleFactor of [1, 2]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor, mobile: false });
        await sleep(300);
        await page.screenshot(path.join(out, `pin-colors-${name}-${look}-${deviceScaleFactor}00.png`));
      }
    }
  } finally {
    await page.send('Emulation.setEmulatedMedia', { features: [] });
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
}

/** session: an open one, with its folder. second: the other window. */
async function checkPinColors({ run, out, page, second, open, picture, headerOf, session, folder }) {
  const { id } = session;
  const both = (what, code) => Promise.all([page, second].map((where) => where.waitFor(what, code)));
  const away = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 300 });
  const colorOf = (selector) => `document.querySelector(${JSON.stringify(selector)})?.dataset.pinColor`;
  /** In the menu behind "Color", which is open. */
  const pick = async (name) => {
    await page.eval(`document.querySelector('.ctx-item[data-smoke]')?.removeAttribute('data-smoke')`);
    await choose(page, name);
  };
  const header = await headerOf(folder);
  await open(session);
  await hasKeyboard(page, id);

  await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
  await page.waitFor('no color without a pin', `(() => {
    const more = [...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'More');
    more?._openSub();
    return !!document.querySelector('.ctx-submenu') && ![...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.startsWith('Color'));
  })()`);
  await page.escape();
  await page.escape();
  await rowMenu(page, session, 'Pin');
  await page.waitFor('the pin', `sessionMap.get(${JSON.stringify(id)}).starred === 1`);
  await rowMenu(page, session, 'Color');
  await page.waitFor('the colors', `document.querySelectorAll('.ctx-item .pin-swatch').length >= 9`);
  await picture();
  await pick('Blue');
  await both('the color of the row', `${colorOf(row(session))} === 'blue' && document.querySelector(${JSON.stringify(`${row(session)} .session-pin`)}).title === 'Pinned, blue: click to unpin'`);
  await page.waitFor('it in the header and the title', `${colorOf('#terminal-header > .pin-color')} === 'blue' && document.title.startsWith('\\u{1F535} ')`);

  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Color');
  await pick('Green');
  await both('the color of the folder', `${colorOf(header)} === 'green' && document.querySelector(${JSON.stringify(header)}).title.endsWith('\\nColor: Green')`);
  await pictures(page, out, 'list');

  // The session has gone into another folder, and says so in its transcript.
  const now = path.join(folder, 'elsewhere');
  fs.appendFileSync(path.join(run.home, '.claude', 'projects', encodeProjectPath(folder), `${id}.jsonl`), JSON.stringify({
    type: 'user', isSidechain: false, sessionId: id, cwd: now, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Go there' },
  }) + '\n');
  await away();
  const box = await page.eval(`(() => { const b = document.querySelector(${JSON.stringify(`${row(session)} .session-summary`)}).getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 }; })()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
  const line = (label, test) => `((cells) => { const at = cells.findIndex((el) => el.textContent === '${label}'); return at >= 0 && (${test})(cells[at + 1].textContent); })([...document.querySelectorAll('#sidebar-details-card:not([hidden]) > span')])`;
  await page.waitFor('the folder it works in', line('Works in', `(text) => text === ${JSON.stringify(now)}`));
  await page.waitFor('its memory', line('Memory', String.raw`(text) => /^[\d.]+ [MG]B in (1 process|\d+ processes)$/.test(text)`), 20000); // Windows starts its helper
  await page.waitFor('the color among the marks', line('Marks', `(text) => text.startsWith('Pinned, blue')`));
  await page.screenshot(path.join(out, 'pin-colors-card.png'));
  await away();

  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('it in the quick switcher', `[...document.querySelectorAll('.quick-switch-row > .pin-color')].map((el) => el.getAttribute('aria-label')).join() === 'Color: Blue'`);
  await pictures(page, out, 'switcher');
  await page.escape();
  await page.waitFor('it to close', `!(${shown('.quick-switch')})`);
  await page.eval('toggleGridView()');
  await page.waitFor('it on the card of the grid', `${colorOf(`.grid-card[data-session-id="${id}"] .grid-card-header > .pin-color`)} === 'blue'`);
  await pictures(page, out, 'grid');
  await page.eval('toggleGridView()');

  // From the other window, and none again.
  await second.eval(`window.api.setSessionColor(${JSON.stringify(id)}, 'red')`);
  await both('the color the other window gave it', `${colorOf(row(session))} === 'red'`);
  await page.waitFor('it in the header', `${colorOf('#terminal-header > .pin-color')} === 'red'`);
  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Color');
  await pick('None');
  await rowMenu(page, session, 'Unpin');
  await away();
  await both('no mark', `!document.querySelector('#sidebar-content [data-pin-color]')`);
  await page.waitFor('nor in the header and the title', `!document.querySelector('.pin-color') && !document.title.startsWith('\\u{1F534}')`);
}

module.exports = { checkPinColors };
