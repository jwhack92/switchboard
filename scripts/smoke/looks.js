'use strict';

// A window of 640 by 400, as one of 1280 by 800 at 200 percent: what was out of
// it before looks.css. Style sheets have no unit test that would see it.

const { sleep } = require('./app');

/** Selectors of what is wider than its page, or stands outside of the window. */
const outside = (page, selector) => page.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})]
  .filter((el) => el.checkVisibility()).filter((el) => { const box = el.getBoundingClientRect(); return box.width < 8 || box.left < 0 || box.right > innerWidth + 1; })
  .map((el) => el.id || el.className)`);

async function checkNarrow({ page, session, file, picture }) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 400, deviceScaleFactor: 2, mobile: false });
  try {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the settings', '!!document.getElementById("sv-save-btn")');
    const fields = await outside(page, '#settings-viewer-body :is(input:not([type="checkbox"]), select, button)');
    if (fields.length) throw new Error(`settings out of the window: ${fields}`);
    await picture();
    await page.eval('document.getElementById("sv-cancel-btn").click()');

    await page.eval(`showSession(${JSON.stringify(session.id)}); void openFileInPanel(${JSON.stringify(session.id)}, ${JSON.stringify(file)})`);
    await page.waitFor('the file', '!!document.querySelector("#file-panel-viewer .cm-content")?.offsetParent');
    await sleep(300); // its width moves
    const buttons = await outside(page, '#file-panel .viewer-toolbar button, #terminal-header button');
    if (buttons.length) throw new Error(`buttons out of the window: ${buttons}`);
    await page.click('#file-panel-viewer .fp-close-btn', 'Close, of the file');
    await page.waitFor('the terminal to be free again', '!document.getElementById("file-panel").classList.contains("open")');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
}

module.exports = { checkNarrow };
