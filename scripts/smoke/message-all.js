'use strict';
// Part of the second set (more.js): "Message all sessions" (message-all.js,
// public/message-all-view.js, public/message-all-delivery.js) with four real
// terminals in two windows. Two are idle and get the text, one of them set aside
// and one in the other window. One asks and gets it only after its answer. One
// has a line half written and keeps it. Why a copy waits is tested one by one in
// test/message-all.test.js.

const { sleep } = require('./app');
const { row, screenOf, hasKeyboard, talk } = require('./checks');

const KEY = ['Y', { code: 'KeyY', keyCode: 89, modifiers: 10 }];
const TEXT = 'stop at a safe point';
const DRAFT = 'half a line';
const WAIT_MS = 30000; // 8 s after the last key, and main looks every 3 s

/** idle, asks, drafts: sessions of `page`; there: one that the second window shows. */
async function checkMessageAll({ page, second, picture, idle, asks, drafts, there }) {
  const includes = (id, text) => `${screenOf(id)}.includes(${JSON.stringify(text)})`;
  const heard = `heard: ${JSON.stringify(TEXT)}`;
  const show = async (session) => {
    await page.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await hasKeyboard(page, session.id);
  };
  const box = async (where, session) => {
    await where.typeLine('box');
    await where.waitFor('its input box', includes(session.id, '  status'));
  };
  const copies = () => page.eval(`Object.fromEntries([...document.querySelectorAll('.message-all-message:first-child .message-all-copy')]
    .map((el) => [el.querySelector('.message-all-name').textContent, el.querySelector('.message-all-state').textContent]))`);
  // A check before this one can have given it a name.
  const nameOf = (session) => page.eval(`messageSessionName(${JSON.stringify(session.id)}).name`);
  const says = async (session, words) => {
    const now = await copies();
    const name = await nameOf(session);
    if (now[name] !== words) throw new Error(`the list says of "${name}": ${JSON.stringify(now)}`);
  };
  const untouched = async () => {
    for (const { id } of [asks, drafts]) if (await page.eval(includes(id, TEXT))) throw new Error('the text is in a session that was not ready for it');
    if (await page.eval(includes(asks.id, 'menu got'))) throw new Error('something was typed into the open question');
  };

  await hasKeyboard(second, there.id);
  await box(second, there);
  await show(idle);
  await box(page, idle);
  await page.eval(`window.api.setSessionAside(${JSON.stringify(idle.id)}, { untilMs: Date.now() + 3600000 })`);
  await show(drafts);
  await box(page, drafts);
  await page.send('Input.insertText', { text: DRAFT });
  await show(asks);
  await box(page, asks);
  await page.typeLine('permit');
  await page.waitFor('the question', `${includes(asks.id, 'Do you want to proceed?')} && sessionNeedsYou(${JSON.stringify(asks.id)})`);

  await page.key(...KEY);
  await page.waitFor('the box', `document.activeElement?.className === 'message-all-text'`);
  await page.send('Input.insertText', { text: TEXT });
  // By their names, for other sessions run too.
  const ticked = await page.eval(`(() => {
    const names = ${JSON.stringify([idle, asks, drafts, there].map(({ id }) => id))}.map((id) => messageSessionName(id).name);
    return [...document.querySelectorAll('.message-all-recipient')].filter((el) => {
      const tick = el.querySelector('input');
      if (tick.checked !== names.includes(el.querySelector('.message-all-name').textContent)) tick.click();
      return tick.checked;
    }).length;
  })()`);
  if (ticked !== 4) throw new Error(`${ticked} sessions are ticked`);
  await page.key('Enter', { keyCode: 13, modifiers: 2 });
  await page.waitFor('the empty field', `document.querySelector('.message-all-text').value === '' && document.querySelectorAll('.message-all-message:first-child .message-all-copy').length === 4`);

  await page.waitFor('the session that is set aside to have it', includes(idle.id, heard), WAIT_MS);
  await second.waitFor('the session in the other window to have it', includes(there.id, heard), WAIT_MS);
  await page.waitFor('the chip', `document.getElementById('message-all-chip').textContent === '\u2709 2 waiting'`, WAIT_MS);
  await second.waitFor('the chip in the other window', `document.getElementById('message-all-chip').textContent === '\u2709 2 waiting'`);
  await sleep(4000); // one more look of main at least
  await says(idle, 'Sent');
  await says(there, 'Sent');
  await says(asks, 'Waiting: a question is open');
  await says(drafts, 'Waiting: text in its input box');
  await untouched();
  await picture();

  // The answer is typed by the user; then the text goes, once.
  await page.escape();
  await hasKeyboard(page, asks.id, 'after the box');
  await page.typeLine('y');
  await page.waitFor('the answer', includes(asks.id, 'menu got y'));
  await page.waitFor('the session that has its answer to have the text', includes(asks.id, heard), WAIT_MS);
  await page.waitFor('one waiting', `document.getElementById('message-all-chip').textContent === '\u2709 1 waiting'`, WAIT_MS);
  if (!await page.eval(includes(drafts.id, `\u276f ${DRAFT}`))) throw new Error('the half written line is gone');
  if (await page.eval(includes(drafts.id, TEXT))) throw new Error('the text was typed behind the half written line');

  // By the mouse: the chip, and Cancel.
  await page.click('#message-all-chip', 'the chip');
  await page.click('.message-all-copy .message-all-cancel', 'Cancel');
  await page.waitFor('no chip', `document.getElementById('message-all-chip').hidden`);
  await says(drafts, 'Canceled');
  await page.escape();

  // As they were, for the checks after this one.
  await page.eval(`window.api.takeSessionBack(${JSON.stringify(idle.id)})`);
  await second.typeLine('plain');
  await talk(second, there.id, 'and on');
  await show(drafts);
  await page.enter();
  for (const session of [drafts, asks, idle]) {
    await show(session);
    await page.typeLine('plain');
    await talk(page, session.id, 'and on');
  }
}

module.exports = { checkMessageAll };
