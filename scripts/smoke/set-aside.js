'use strict';
// Part of the second set (more.js): "Set aside…" (public/set-aside.js,
// session-aside.js) from the menu of a row and the quick switcher, with a real
// question, two windows and the real keyboard. What brings a session back is
// tested one by one in test/session-aside.test.js.

const { rowMenu, row, hasKeyboard, says, talk } = require('./checks');

const count = (text) => `(document.getElementById('waiting-count-btn').hidden ? '' : document.getElementById('waiting-count-btn').textContent) === ${JSON.stringify(text)}`;
const stateIs = (id, state) => `stateForId(${JSON.stringify(id)}).state === ${JSON.stringify(state)}`;
const NEXT = ['J', { code: 'KeyJ', keyCode: 74, modifiers: 10 }];

/** asks: a session of `page` that will ask; there: one that the second window shows. */
async function checkSetAside({ page, second, open, picture, asks, there }) {
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const place = () => page.eval(`[...document.querySelectorAll('#sidebar-content .session-item')].findIndex((el) => el.matches(${JSON.stringify(row(asks))}))`);

  await open(asks);
  await page.typeLine('permit twice');
  await says(page, asks.id, 'Do you want to proceed?');
  await page.waitFor('the count', count('1 needs you'));
  const before = await place();

  await rowMenu(page, asks, 'Set aside…');
  await page.waitFor('the first choice to have the keyboard', `document.activeElement?.className === 'sa-choice'`);
  try {
    await size(800, 600, 2);
    const cut = await page.eval(`[...document.querySelectorAll('.sa-box, .sa-box *')].filter((el) => { const b = el.getBoundingClientRect(); return b.right > innerWidth || b.left < 0; }).length`);
    if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
    await picture();
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
  await page.enter(); // in 1 hour
  await page.waitFor('no count', count(''));
  await second.waitFor('no count in the other window', count(''));
  await page.waitFor('the row to say until when', `document.querySelector(${JSON.stringify(row(asks))})?.querySelector('.session-pill.aside')?.textContent.startsWith('until ')`);
  if (await place() !== before) throw new Error('the row has moved');
  await hasKeyboard(page, asks.id, 'after the box');

  // Nothing leads to it, from the other window either.
  await second.key(...NEXT);
  await second.waitFor('no session that needs you', `document.querySelector('.quick-switch-note')?.textContent.startsWith('No session needs you')`);
  await hasKeyboard(second, there.id);

  // Another question brings it back.
  await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
  await says(page, asks.id, 'Which color');
  await page.waitFor('it to be back', `${count('1 needs you')} && ${stateIs(asks.id, 'attention')}`);

  // From the quick switcher, with no time; and back by the button of its row.
  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', `document.activeElement?.className === 'quick-switch-input'`);
  await page.eval(`document.execCommand('insertText', false, 'set aside')`);
  await page.waitFor('the action', `document.querySelector('.quick-switch-row.selected .quick-switch-name')?.textContent === 'Set this session aside…'`);
  await page.enter();
  await page.waitFor('the box', `document.activeElement?.className === 'sa-choice'`);
  await page.eval(`[...document.querySelectorAll('.sa-choice')].find((el) => el.textContent.startsWith('Until it does')).click()`);
  await page.waitFor('no count', `${count('')} && ${stateIs(asks.id, 'aside')}`);
  // The row says it up to a tenth of a second later, when another alarm was drawn just before (sidebar-motion.js, drawSoon).
  await page.waitFor('the button in its row', `!!document.querySelector(${JSON.stringify(`${row(asks)} .session-back-btn`)})`);
  await page.eval(`document.querySelector(${JSON.stringify(`${row(asks)} .session-back-btn`)}).click()`);
  await page.waitFor('it to be back', `${count('1 needs you')} && ${stateIs(asks.id, 'attention')}`);
  await hasKeyboard(page, asks.id);
  await page.key('2', { code: 'Digit2', keyCode: 50, text: '2' });
  await page.waitFor('no count', count(''));
  await talk(page, asks.id, 'and on');
}

/** Before a quit: sets it aside until a time in a while. After the start: it is aside still. */
const asideOverQuit = (page, session) => page.eval(`window.api.setSessionAside(${JSON.stringify(session.id)}, { untilMs: Date.now() + 5 * 3600000 })`);
const asideStill = (page, session) => page.waitFor('it to be set aside still, in its row too',
  `${stateIs(session.id, 'aside')} && !!document.querySelector(${JSON.stringify(`${row(session)} .session-pill.aside`)})`);

module.exports = { checkSetAside, asideOverQuit, asideStill };
