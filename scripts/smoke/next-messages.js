'use strict';
// Part of the second set (more.js): a list of next messages for one session
// (next-messages.js in the root and in public/), from its button to the program
// that gets them, with two windows and the real keyboard. Every rule by itself is
// in test/next-messages.test.js.

const { sleep } = require('./app');
const { rowMenu, says, screenOf, hasKeyboard } = require('./checks');

const badge = (text) => `document.querySelector('#next-messages-btn .nm-count').textContent === ${JSON.stringify(text)}`;
const waits = (id, count, paused) => `window.api.nextMessages('list', ${JSON.stringify(id)}).then((v) => v.count === ${count} && v.paused === ${paused})`;
const state = (text) => `document.querySelector('.nm-state')?.textContent.includes(${JSON.stringify(text)})`;
const press = (label, where = '.nm-box') => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(where + ' button')})].find((one) => one.textContent === ${JSON.stringify(label)});
  el.focus();
})()`;

/** The panel alone, over a paused list that starts with 'step one' and 'step two'. It leaves the list as it was. */
async function checkPanel(page, second, id) {
  const list = (action, ...args) => second.eval(`window.api.nextMessages(${[action, id, ...args].map((one) => JSON.stringify(one)).join(', ')})`);
  const tool = (n, action) => `document.querySelectorAll('.nm-item')[${n}].querySelector('[data-action="${action}"]')`;
  const twice = (el) => `${el}.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))`;
  const [, two] = (await list('list')).items;

  // The other window moves the message that is edited here: what is typed must not land in the field for a new one.
  await page.eval(`${tool(1, 'edit')}.focus()`);
  await page.enter();
  await page.waitFor('the field of the message', `document.activeElement?.matches('.nm-editing textarea')`);
  await list('move', two.id, -1);
  await page.waitFor('it to be first', `document.querySelector('.nm-item')?.matches('.nm-editing')`);
  if (!await page.eval(`document.activeElement.matches('.nm-editing textarea')`)) throw new Error('the message that is edited lost the keyboard when the other window moved it');
  await page.escape();
  await list('move', two.id, 1);
  await page.waitFor('the old order', `document.querySelector('.nm-text')?.textContent === 'step one'`);

  // Go on stands where Pause was.
  await page.eval(twice(`[...document.querySelectorAll('.nm-bar button')].find((el) => el.textContent === 'Go on')`));
  if (!(await list('list')).paused) throw new Error('the second click of a double click on Pause let the list go on');

  // Undo has no room any more: it says so, and is still there when there is.
  await page.eval(`${tool(1, 'delete')}.focus()`);
  await page.enter();
  await page.waitFor('Undo', `document.activeElement?.textContent === 'Undo'`);
  const more = [];
  for (let n = (await list('list')).count; n < 50; n++) more.push((await list('add', 'to fill it')).itemId);
  await page.enter();
  await page.waitFor('why not', `document.querySelector('.nm-problem').textContent.includes('50 next messages')`);
  if (!await page.eval(`document.activeElement.textContent === 'Undo'`)) throw new Error('Undo is gone, and the message with it');
  for (const itemId of more) await list('remove', itemId);
  await page.enter();
  await page.waitFor('the message to be back', `document.querySelectorAll('.nm-text')[1]?.textContent === 'step two'`);
}

/** While one part of the app types, a prompt from a window waits or says why, and the list waits too; then both go, neither into the other. */
async function checkTurns(page, id) {
  const at = JSON.stringify(id);
  const type = `window.PromptTyping.typeText({ id: ${at}, entry: openSessions.get(${at}) }, 'by a button', { onScreen: false, atEmpty: true, keep: true })`;
  const kept = await page.eval(`window.TypingTurn.take(${at}).then((turn) => { window.keptTurn = turn; return turn.ok; })`);
  if (!kept) throw new Error('the turn was not free');
  const refused = await page.eval(type);
  if (refused.typed || !refused.why.startsWith('Switchboard is typing something else')) throw new Error(`typed at the same time as another part: ${JSON.stringify(refused)}`);
  await page.eval(`window.api.nextMessages('add', ${at}, 'by the list')`);
  const { state: why } = await page.eval(`window.api.nextMessages('list', ${at})`);
  if (!why.includes('typing something else')) throw new Error(`the list does not wait for the other part: ${why}`);
  await page.eval('window.keptTurn.give(false)');
  const sent = await page.eval(`${type}.then(async (typed) => typed.typed && window.PromptTyping.send({ id: ${at}, entry: openSessions.get(${at}) }, 'by a button', typed))`);
  if (!sent) throw new Error('the prompt was not sent when its turn had come');
  await says(page, id, 'heard: "by a button"');
  await says(page, id, 'heard: "by the list"', 30000);
}

/** A real key after the text of a button: the Enter is left to the user. */
async function checkOwnKey(page, id) {
  const at = JSON.stringify(id);
  const target = `{ id: ${at}, entry: openSessions.get(${at}) }`;
  const type = () => page.eval(`window.PromptTyping.typeText(${target}, 'with a key ', { onScreen: false, atEmpty: true, keep: true }).then((one) => { window.ownKey = one; return one.typed || one.why; })`);
  // It can still be at the message before: its turn is seen to begin only a moment after its text is.
  let typed = await type();
  for (const until = Date.now() + 10000; typed === 'Session is working' && Date.now() < until; typed = await type()) await sleep(200);
  if (typed !== true) throw new Error(`nothing was typed: ${typed}`);
  const may = () => page.eval(`window.PromptTyping.mayEnter(openSessions.get(${at}))`);
  if (await may() !== 'yes') throw new Error('the text alone keeps its Enter back');
  await page.eval(`openSessions.get(${at}).terminal.focus()`);
  await page.key('x', { code: 'KeyX', keyCode: 88, text: 'x' });
  if (await may() !== 'no') throw new Error('a key in the terminal is not taken for one of the user');
  if (await page.eval(`window.PromptTyping.send(${target}, 'with a key ', window.ownKey)`)) throw new Error('what the user typed was sent along');
  await page.enter();
  await says(page, id, 'heard: "with a key x"');
}

async function checkNextMessages({ page, second, open, picture, session }) {
  const { id } = session;
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const add = async (text) => {
    await page.waitFor('the field to have the keyboard', `document.activeElement?.matches('.nm-form textarea')`);
    await page.send('Input.insertText', { text });
    await page.key('Enter', { code: 'Enter', keyCode: 13, modifiers: 2 });
    await page.waitFor(`"${text}" in the list`, `[...document.querySelectorAll('.nm-text')].some((el) => el.textContent === ${JSON.stringify(text)}) && !document.activeElement.value`);
  };
  const closed = () => page.waitFor('the panel to be gone', `!document.querySelector('.nm-box')`);

  await open(session);
  await page.typeLine('box');
  await says(page, id, '\u276f');
  await page.typeLine('turns');
  await says(page, id, 'heard: "turns"');

  // Written while it is paused, by the menu of its row.
  await rowMenu(page, session, 'Next messages…');
  await page.waitFor('the panel', state('No message waits'));
  await page.eval(press('Pause'));
  await page.enter();
  await page.waitFor('it to be paused', state('Press Go on to start it'));
  await page.eval(`document.querySelector('.nm-form textarea').focus()`);
  await add('step two');
  await add('step one');
  await add('a step at the limit');
  await add('the last step');
  await page.eval(`document.querySelectorAll('.nm-item')[1].querySelector('[data-action="up"]').focus()`);
  await page.enter();
  await page.waitFor('it to be the first, with the keyboard still on it',
    `document.querySelector('.nm-text').textContent === 'step one' && document.activeElement.closest('.nm-item')?.textContent.startsWith('step one')`);
  try {
    await size(800, 600, 2);
    const cut = await page.eval(`[...document.querySelectorAll('.nm-box, .nm-box *')].filter((el) => { const b = el.getBoundingClientRect(); return b.width && (b.right > innerWidth || b.left < 0); }).length`);
    if (cut) throw new Error(`${cut} parts stand out of a window 800 wide`);
    await picture();
  } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }

  await checkPanel(page, second, id);
  await page.eval(press('Go on'));
  await page.enter();
  await page.escape();
  await closed();
  await hasKeyboard(page, id, 'after the panel');
  await says(page, id, 'heard: "a step at the limit"', 30000);
  await page.waitFor('it to be paused at the limit', waits(id, 1, true), 15000);
  const text = await page.eval(screenOf(id));
  const at = ['step one', 'step two', 'a step at the limit'].map((one) => text.indexOf(`heard: "${one}"`));
  if (at.some((n) => n < 0) || at[0] > at[1] || at[1] > at[2]) throw new Error(`not in their order: ${at}`);
  if (text.includes('the last step')) throw new Error('it went on after the limit');
  await page.waitFor('the number on the button', badge('1'));

  // The other window shows the same list. A line half written there is not sent along, and holds the rest up.
  await second.eval(`window.NextMessages.open(${JSON.stringify(id)})`);
  await second.waitFor('why, and what was sent', `${state('usage limit')} && document.querySelectorAll('.nm-sent li').length === 3`);
  await page.send('Input.insertText', { text: 'my own' });
  await says(page, id, '\u276f my own');
  await second.eval(press('Go on'));
  await second.enter();
  await second.waitFor('the reason why it waits', state('text at the prompt'), 10000);
  if ((await page.eval(screenOf(id))).includes('my ownthe')) throw new Error('it was typed into the line');
  await page.enter();
  await says(page, id, 'heard: "my own"');
  await says(page, id, 'heard: "the last step"', 15000);
  await second.waitFor('the empty list', state('No message waits'));
  await second.escape();
  await page.waitFor('no number, and no button for nothing', `${badge('')} && document.getElementById('next-messages-btn').hidden`);
  await page.waitFor('the end of its turn', `!sessionSignals.get(${JSON.stringify(id)}).busy`);
  await checkTurns(page, id);
  await page.waitFor('the end of its turn', `!sessionSignals.get(${JSON.stringify(id)}).busy`);
  await checkOwnKey(page, id);
  await page.waitFor('the end of its turn', `!sessionSignals.get(${JSON.stringify(id)}).busy`);
  await page.typeLine('plain'); // for the checks that come
}

/** Before a quit: two messages. After the start: they are there, and paused. */
const nextOverQuit = (page, { id }) => page.eval(`window.api.nextMessages('add', ${JSON.stringify(id)}, 'after the night').then(() => window.api.nextMessages('add', ${JSON.stringify(id)}, 'and on'))`);
async function nextStill(page, { id }) {
  await page.waitFor('the list, paused', waits(id, 2, true));
  await page.eval(`window.api.nextMessages('list', ${JSON.stringify(id)}).then((v) => Promise.all(v.items.map((one) => window.api.nextMessages('remove', v.id, one.id))))`);
}

module.exports = { checkNextMessages, nextOverQuit, nextStill };
