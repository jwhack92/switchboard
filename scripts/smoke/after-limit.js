'use strict';

// Part of the second set (more.js): what comes when a limit of the plan is over
// (public/after-limit.js, go-on-queue.js): the notice, its list, "Go on after" in
// the menu of a session, and the message, in one session first.

const { row, rowMenu, hasKeyboard } = require('./checks');

const NOTICE = `(document.getElementById('after-limit-notice').hidden ? '' : document.querySelector('#after-limit-notice span').textContent)`;

/** stopped: two sessions that `page` shows. */
async function checkAfterLimit({ page, second, open, picture, stopped }) {
  const [one, other] = stopped;
  const pill = (session) => `(document.querySelector(${JSON.stringify(`${row(session)} .session-pill.limit .pill-text`)})?.textContent || '')`;
  const screen = (id) => `(() => { const b = openSessions.get(${JSON.stringify(id)}).terminal.buffer.active;
    return Array.from({ length: b.length }, (_, y) => b.getLine(y).translateToString(true)).join('\\n'); })()`;
  const count = (id) => page.eval(`(${screen(id)}.match(/heard: "continue/g) || []).length`);

  for (const session of stopped) {
    // The check before this one may have left it at work.
    await page.waitFor(`"${session.title}" to rest`, `(({ limit, busy } = {}) => !limit && !busy)(sessionSignals.get(${JSON.stringify(session.id)}))`);
    await open(session);
    await page.typeLine('box');
    await page.waitFor('its input box', `window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(session.id)})) === ''`);
    await page.typeLine('limit 3600');
    await page.waitFor(`the row of "${session.title}" to say until when`, `${pill(session)}.startsWith('limit until ')`);
  }

  // One goes on by itself: its row says so in both windows, and a click on that takes it back.
  await rowMenu(page, one, 'Go on after ');
  for (const window of [page, second]) await window.waitFor('the row to say that it goes on', `${pill(one)}.startsWith('goes on ')`);
  await page.click(`${row(one)} .session-pill.goes-on`, 'the mark in its row');
  for (const window of [page, second]) await window.waitFor('the row to say that it does not', `${pill(one)}.startsWith('limit until ')`);
  await page.waitFor('the other session to stay on screen', `sessionOnScreen() === ${JSON.stringify(other.id)}`);

  for (const session of stopped) {
    await page.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await hasKeyboard(page, session.id);
    await page.typeLine('limit'); // over a moment ago
    await page.waitFor(`"${session.title}" to have stopped`, `${pill(session)} === 'limit over'`);
  }
  for (const window of [page, second]) await window.waitFor('the notice', `${NOTICE} === 'The usage limit is over. 2 sessions were stopped by it.'`, 30000);
  await hasKeyboard(page, other.id, 'with the notice there');

  await page.click('#after-limit-notice button:nth-of-type(2)', 'Choose…');
  await page.waitFor('the list', `document.querySelectorAll('.al-row input:checked').length === 2 && document.activeElement?.textContent === 'Continue 2 sessions'`);
  try {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 2, mobile: false });
    const cut = await page.eval(`[...document.querySelectorAll('.al-box, .al-box *, #after-limit-notice, #after-limit-notice *')].filter((el) => { const b = el.getBoundingClientRect(); return b.right > innerWidth || b.left < 0; }).length`);
    if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
    const doing = await page.eval(`[...document.querySelectorAll('.al-doing')].map((el) => el.textContent)`);
    if (doing.length !== 2 || doing.some((text) => !text.startsWith('heard: limit'))) throw new Error(`they were doing: ${JSON.stringify(doing)}`);
    await picture();
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
  await page.escape();
  await page.waitFor('the list to go', `!document.querySelector('.al-box')`);

  await page.eval(`document.querySelector('#after-limit-notice .bar-notice-main').focus()`);
  await page.enter(); // Continue all
  for (const window of [page, second]) await window.waitFor('the notice to go', `${NOTICE} === ''`);
  // The first one works, and only then the other one gets it.
  const got = (id) => `/heard: "continue/.test(${screen(id)})`;
  await page.waitFor('one of them to go on', `${got(one.id)} || ${got(other.id)}`, 15000);
  if (await count(one.id) + await count(other.id) !== 1) throw new Error('both got it at once');
  await page.waitFor('the other one to go on', `${got(one.id)} && ${got(other.id)}`, 20000);
  for (const { id } of stopped) if (await count(id) !== 1) throw new Error(`a session got the message ${await count(id)} times`);
  for (const session of stopped) await page.waitFor(`the row of "${session.title}" to say nothing of a limit`, `${pill(session)} === ''`);
  for (const { id } of stopped) await page.eval(`window.api.sendInput(${JSON.stringify(id)}, 'plain\\r')`);
}

module.exports = { checkAfterLimit };
