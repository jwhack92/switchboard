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
    // Beside the list the bar has room for Help alone: the others are marked as gone (bar-room.js), which takes a moment.
    await page.waitFor('Help alone', `!document.getElementById('help-btn').classList.contains('no-room') && document.getElementById('process-view-btn').classList.contains('no-room')`);
    const cut = await page.eval(`JSON.stringify([...document.querySelectorAll('#status-bar .stop-btn:not(.no-room)')].filter((el) => el.checkVisibility())
      .filter((el) => { const box = el.getBoundingClientRect(); return box.bottom > innerHeight || box.right > innerWidth; }).map((el) => el.id))`);
    if (cut !== '[]') throw new Error(`buttons of the status bar out of the window: ${cut}`);
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the settings', '!!document.getElementById("sv-perm-mode")');
    const fields = await outside(page, '#settings-viewer-body :is(input:not([type="checkbox"]), select, button)');
    if (fields.length) throw new Error(`settings out of the window: ${fields}`);
    await picture();
    await page.eval('document.getElementById("settings-close").click()');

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
    await page.eval('document.getElementById("settings-viewer-body").replaceChildren()'); // the form of the last time is still there
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the settings', '!!document.getElementById("sv-look")');
    await page.eval(`(() => { const el = document.getElementById('sv-look'); el.value = ${JSON.stringify(look)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.click('#settings-close', 'Close');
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

/** Every button of the list and of the status bar can be pressed on 24 by 24, and with "reduce motion" nothing moves. */
async function checkPressable({ page, picture }) {
  // Measured a little inside: an edge can fall between two pixels.
  const small = await page.waitFor('buttons of the list and the status bar', `(() => {
    const all = [...document.querySelectorAll('#search-bar button, #session-filters button, .project-header button, #status-bar .stop-btn')].filter((el) => el.checkVisibility());
    const meets = (el, x, y) => el.contains(document.elementFromPoint(x, y));
    return all.length > 8 && JSON.stringify(all.filter((el) => {
      const box = el.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      return meets(el, x, y) && ![[-10.5, 0], [10.5, 0], [0, -10.5], [0, 10.5]].every(([dx, dy]) => meets(el, x + dx, y + dy));
    }).map((el) => el.id || el.className));
  })()`);
  if (small !== '[]') throw new Error(`smaller than 24 pixels: ${small}`);
  await picture();
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    const moves = await page.eval(`JSON.stringify([...document.querySelectorAll('body *')].filter((el) => {
      const { transitionDuration, animationName, animationDuration } = getComputedStyle(el);
      const longest = (list) => Math.max(...list.split(',').map(parseFloat));
      return longest(transitionDuration) > 0.001 || (animationName !== 'none' && longest(animationDuration) > 0.001);
    }).map((el) => el.id || el.className).slice(0, 5))`);
    if (moves !== '[]') throw new Error(`these still move: ${moves}`);
  } finally {
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  }
}

module.exports = { checkNarrow, checkLook, checkPressable };
