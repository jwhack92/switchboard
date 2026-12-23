'use strict';

// The page of the scheduled tasks: opened from the clock, with the keyboard, in a
// window 800 wide. Its words follow the session while it is open. Called by
// more.js, in its app, once the schedule has started its session.

async function checkScheduleRuns({ page, header, sessionId, item, picture }) {
  const task = '.sr-item';
  const says = (text, ms) => page.waitFor(`"${text}" on the page`,
    `document.querySelector(${JSON.stringify(`${task} > .sr-run`)})?.textContent.includes(${JSON.stringify(text)})`, ms);
  const type = (line) => page.eval(`window.api.sendInput(${JSON.stringify(sessionId)}, ${JSON.stringify(`${line}\r`)})`);

  await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false });
  try {
    await page.click(`${header} .project-schedule-btn`, 'the clock of the folder');
    await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
    await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.trim() === 'All scheduled tasks').click()`);
    await says('Started'); // works still, or on a slow computer finished by now
    // What a session does after its run is over is not the run's any more.
    if (!await page.eval(`document.querySelector(${JSON.stringify(`${task} > .sr-run`)}).textContent.includes('finished')`)) {
      await type('ask');
      await says('waits for you');
      await type('rest');
      await says('heard: rest');
    }
    await says('finished');
    const next = await page.eval(`document.querySelector('.sr-next').textContent`);
    if (!/^Next: (today|tomorrow) \d/.test(next)) throw new Error(`it says "${next}"`);
    const wide = await page.eval(`[...document.querySelectorAll('.sr-view *')].filter((el) => el.getBoundingClientRect().right > innerWidth).length`);
    if (wide) throw new Error(`${wide} parts stand out of the window`);
    await page.eval(`document.querySelector('.sr-item > .sr-run button').focus()`);
    await picture();
    await page.enter();
    await page.waitFor('its session on screen', `!document.querySelector('.sr-view') && activeSessionId === ${JSON.stringify(sessionId)}`);
    await page.waitFor('its row to be the chosen one', `document.querySelector(${JSON.stringify(item)})?.classList.contains('active')`);
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
}

module.exports = { checkScheduleRuns };
