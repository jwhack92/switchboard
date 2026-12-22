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

/** Light and back in Settings, with every window open: no page loads again, and the terminals and the title bar go along. */
async function checkLook({ pages, picture }) {
  const [page] = pages;
  const choose = async (look) => {
    await page.eval('document.getElementById("sv-look")?.remove()'); // the form of the last time is still there
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the settings', '!!document.getElementById("sv-look")');
    await page.eval(`(() => { const el = document.getElementById('sv-look'); el.value = ${JSON.stringify(look)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.click('#sv-save-btn', 'Save');
    await page.waitFor('the settings to close', 'document.getElementById("settings-viewer").style.display === "none"');
  };
  const isLook = async (ground, terminal) => {
    for (const one of pages) {
      await one.waitFor(`the ground ${ground}`, `getComputedStyle(document.body).backgroundColor === ${JSON.stringify(ground)}`);
      await one.waitFor(`the terminals on ${terminal}`, `window.smokeSamePage && [...openSessions.values()].every((entry) => entry.terminal.options.theme.background === ${JSON.stringify(terminal)})`);
    }
  };
  for (const one of pages) await one.eval('window.smokeSamePage = true');
  await choose('light');
  await isLook('rgb(251, 251, 253)', '#ffffff');
  await picture();
  await choose('dark');
  await isLook('rgb(17, 17, 24)', '#1a1a1a');
}

module.exports = { checkNarrow, checkLook };
