'use strict';

// The model and the effort of a session (public/model-choice.js, session-model.js,
// message-all.js). Called by more.js with a session that shows an input box, whose
// program answers /model and /effort (claude-standin.js).

const { row, shown, screenOf, hasKeyboard, choose } = require('./checks');

const WAIT_MS = 30000; // 8 s after the last key, and main looks every 3 s

/** A session left at work with a change that waits would fail most of the checks after this one. */
async function checkModelChoice(options) {
  try { await choices(options); } catch (err) {
    const id = JSON.stringify(options.session.id);
    await options.page.escape().catch(() => {});
    await options.page.eval(`window.api.messageAllList().then((list) => Promise.all(list.flatMap((one) => one.copies.filter((copy) => copy.state === 'waiting').map((copy) => window.api.messageAllCancel(one.id, copy.copyId)))))
      .then(() => { window.api.sendInput(${id}, 'idle\\r'); })`).catch(() => {});
    throw err;
  }
}

async function choices({ page, session, sleep, picture }) {
  const { id } = session;
  const has = (text) => `${screenOf(id)}.includes(${JSON.stringify(text)})`;
  const onScreen = (what, text, ms = WAIT_MS) => page.waitFor(what, has(text), ms);
  const button = (what, test) => page.waitFor(what, `(() => { const text = document.getElementById('model-btn')?.textContent || ''; return ${test}; })()`, WAIT_MS);
  const note = (text) => page.waitFor(`the note "${text}"`, `document.querySelector('.copy-note')?.textContent.includes(${JSON.stringify(text)})`, WAIT_MS);
  const menu = async () => {
    await page.click('#model-btn', 'the button in the header');
    await page.waitFor('its menu', '!!document.querySelector(".ctx-menu")');
  };
  const send = async (text) => { await page.send('Input.insertText', { text }); await page.enter(); };
  const works = () => page.eval(`stateForId(${JSON.stringify(id)}).state === 'running' || sessionSignals.get(${JSON.stringify(id)}).busy`);

  await hasKeyboard(page, id);
  await page.waitFor('the button', shown('#model-btn'));
  await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  await menu();
  await picture();
  const outside = await page.eval(`[...document.querySelectorAll('#model-btn, .ctx-menu')].filter((el) => {
    const box = el.getBoundingClientRect();
    return box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
  }).map((el) => el.id || el.className).join()`);
  if (outside) throw new Error(`outside of a window of 800 pixels: ${outside}`);
  await page.escape();
  await page.send('Emulation.clearDeviceMetricsOverride');
  await sleep(500);
  await hasKeyboard(page, id, 'after the menu was closed');
  await menu();
  await choose(page, 'Opus');
  await onScreen('the answer to /model', 'Set model to Opus 5.5');
  await button('the new model in the button', "text.startsWith('Opus 5.5')");
  await note(' is set in');
  await hasKeyboard(page, id, 'after the menu');

  // /effort reports a progress and no turn runs.
  await menu();
  await choose(page, 'High');
  await onScreen('the answer to /effort', 'Set effort level to high');
  await button('the effort in the button', "text === 'Opus 5.5 \\u00b7 High'");
  await sleep(2500);
  if (await works()) throw new Error('the session is shown as working after /effort');

  // While it works the choice waits, and is taken back.
  await send('busy');
  await page.waitFor('it to work', `sessionSignals.get(${JSON.stringify(id)}).busy`);
  await menu();
  await choose(page, 'Haiku');
  await button('the choice that waits', "/\\u2192 Haiku[ \\d.]*$/.test(text)");
  // The keys just typed hold it for 8 s, and the app looks every 3 s (message-all.js).
  await page.waitFor('it to wait for the turn alone', `window.api.messageAllList().then((list) => list.some((one) => one.copies.some((copy) => copy.state === 'waiting' && copy.reason === 'turn')))`, 20000);
  if (await page.eval(has('/model haiku'))) throw new Error('it was typed into a session at work');
  await menu();
  await page.waitFor('why it waits', `[...document.querySelectorAll('.ctx-item')].some((el) => el.textContent.includes('Take back: Haiku') && el.textContent.includes('until its turn has ended'))`);
  await choose(page, 'Take back: Haiku');
  await button('nothing that waits', "text === 'Opus 5.5 \\u00b7 High'");

  // Chosen again, from the quick switcher: it goes when the turn is over.
  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', shown('.quick-switch'));
  await page.send('Input.insertText', { text: 'model sonnet' });
  await page.waitFor('the model in it', '/^Model: Sonnet/.test(document.querySelector(".quick-switch-row.selected")?.textContent)');
  await page.enter();
  await button('the choice that waits', "/\\u2192 Sonnet[ \\d.]*$/.test(text)");
  await hasKeyboard(page, id, 'after the quick switcher');
  await send('idle');
  await onScreen('the answer after the turn', 'Set model to Sonnet 5.5');

  // One that Claude Code does not know, by its exact name.
  await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
  await choose(page, 'Model and effort');
  await page.waitFor('the menu of models', '[...document.querySelectorAll(".ctx-label")].some((el) => el.textContent === "Other versions")');
  await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'Other versions')._openSub()`);
  await choose(page, 'Another');
  await page.waitFor('the field', shown('#ws-prompt-input'));
  await page.send('Input.insertText', { text: 'nowhere-1' });
  await page.enter();
  await note("Not changed: Model 'nowhere-1' not found");
  await button('the model that stays', "text.startsWith('Sonnet 5.5')");
  await hasKeyboard(page, id, 'after the field');

  // A card of the grid has the menu of its session.
  await page.eval('toggleGridView()');
  const card = `.grid-card[data-session-id="${id}"]`;
  await page.waitFor('its card', shown(card));
  await page.eval(`document.querySelector(${JSON.stringify(card)}).scrollIntoView(); document.querySelector(${JSON.stringify(`${card} .grid-card-menu-btn`)}).focus()`);
  await page.enter();
  await page.waitFor('the menu of the card', '!!document.querySelector(".ctx-menu")');
  await choose(page, 'Model and effort');
  await page.waitFor('the menu of models', '[...document.querySelectorAll(".ctx-label")].some((el) => el.textContent === "Other versions")');
  await page.escape();
  await page.eval('toggleGridView()');
  await page.click(`${row(session)} .session-summary`, 'the row of the session');
  await hasKeyboard(page, id, 'after the grid');
}

module.exports = { checkModelChoice };
