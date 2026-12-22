'use strict';

// Part of the second set (more.js): "Plan usage" (public/plan-use.js). The stand-in
// ends a turn at a limit that was over a moment ago, so the message is due soon.

const { row } = require('./checks');
const { sleep } = require('./app');

/** goes: gets the message; typing: has text at its prompt when it is due. Both run in `page`. */
async function checkPlanUse({ page, open, picture, goes, typing }) {
  const screenOf = (id) => `(() => { const b = openSessions.get(${JSON.stringify(id)}).terminal.buffer.active;
    return Array.from({ length: b.length }, (_, y) => b.getLine(y).translateToString(true)).join('\\n'); })()`;
  const screen = (id) => page.eval(screenOf(id));
  const pill = (session) => `document.querySelector(${JSON.stringify(`${row(session)} .session-pill.limit .pill-text`)})?.textContent || ''`;
  const line = (session) => `[...document.querySelectorAll('.pu-stop')].find((one) => one.querySelector('.pu-name').textContent === ${JSON.stringify(session.title)})`;

  /** Leaving the field saves the message and draws the page anew, while the button of the mouse is down on the tick. */
  async function tickAfterWriting(session) {
    await page.fill('.pu-words', 'continue now', 'the message');
    const at = await page.eval(`(() => { const box = (${line(session)}).querySelector('input'); box.scrollIntoView({ block: 'nearest' });
      const b = box.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    const mouse = (type) => page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    await mouse('mousePressed');
    await sleep(150);
    await mouse('mouseReleased');
  }

  for (const session of [typing, goes]) {
    await open(session);
    await page.typeLine('box');
    await page.waitFor('its input box', `window.PromptScreen.promptBox(handoffScreenRead(${JSON.stringify(session.id)})) === ''`);
    await page.typeLine('limit');
    await page.waitFor(`the row of "${session.title}" to say that it stopped`, `(${pill(session)}) === 'limit over'`);
  }
  await page.eval(`window.api.sendInput(${JSON.stringify(typing.id)}, 'my own words')`);

  await page.click('#status-bar-quota', 'the usage in the status bar');
  for (const session of [typing, goes]) {
    await page.waitFor(`"${session.title}" in the page`, `!!(${line(session)})`);
    if (session === typing) await tickAfterWriting(session);
    else await page.eval(`(${line(session)}).querySelector('input').click()`);
    await page.waitFor('its tick', `(${line(session)})?.querySelector('input').checked || (${line(session)})?.querySelector('.pu-when').textContent.includes('ent at')`);
  }
  await page.waitFor('who used it', `document.querySelectorAll('.pu-row').length > 0`);
  await page.waitFor('why there are no limits', `document.querySelector('.pu-problem')?.textContent.includes('/login')`);
  const press = (key) => page.eval(`document.querySelector('.pu-used [data-key="${key}"]').click()`);
  for (const kind of ['models', 'projects']) {
    await press(`by ${kind}`);
    await page.waitFor(`the ${kind}`, `/^\\d+ sessions?$/.test(document.querySelector('.pu-row-where')?.textContent)`);
    await page.eval(`document.querySelector('.pu-row').click()`);
    await page.waitFor(`the sessions of the first of the ${kind}, with the keyboard on the way back`, `document.activeElement.dataset.key === 'all sessions' && document.querySelectorAll('.pu-row').length > 0`);
    await press('all sessions');
    await page.waitFor('all sessions', `!document.querySelector('.pu-only') && document.activeElement.dataset.key === 'by sessions'`);
  }
  await picture();
  await page.waitFor('the message to be sent, and the session to leave the list, for it works again', `!(${line(goes)})`, 30000);
  await page.waitFor('the other one to be left alone', `(${line(typing)})?.querySelector('.pu-when').textContent.includes('There is text at the prompt already')`, 30000);
  await page.waitFor('the answer to it', `${screenOf(goes.id)}.includes('heard: "continue now"')`); // Enter is sent before it is drawn
  const got = (await screen(goes.id)).match(/heard: "continue now"/g) || [];
  if (got.length !== 1) throw new Error(`the message came ${got.length} times`);
  if (!(await screen(typing.id)).includes('my own words')) throw new Error('the text of the user is gone');
  if ((await screen(typing.id)).includes('continue')) throw new Error('something was typed after the text of the user');

  await page.eval(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
  await page.waitFor('the page to be closed', `!document.querySelector('.pu-view')`);
  if (!await page.eval(`!!sessionOnScreen()`)) throw new Error('the session is not on screen any more');
  await page.eval(`window.api.sendInput(${JSON.stringify(typing.id)}, '\\r')`);
  for (const { id } of [typing, goes]) await page.eval(`window.api.sendInput(${JSON.stringify(id)}, 'unbox\\r')`);
}

module.exports = { checkPlanUse };
