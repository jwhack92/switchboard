'use strict';

// Part of the second set (more.js): "Since you were away" (public/while-away.js)
// with two windows. The clock of the page is put forward instead of waiting.

const { sleep } = require('./app');
const { row, hasKeyboard } = require('./checks');
const { appendTurn } = require('./transcripts');

const STAYED_MS = 10500; // STAYED_MS of the page, and a bit
const KEY = ['S', { code: 'KeyS', keyCode: 83, modifiers: 10 }];

/** here: on screen in `page`; done: behind it there; asks: on screen in the second window. */
async function checkWhileAway({ run, page, second, open, picture, here, done, asks, changedFile }) {
  const type = (where, id, line) => where.eval(`window.api.sendInput(${JSON.stringify(id)}, ${JSON.stringify(`${line}\r`)})`);
  const blocks = () => page.eval(`[...document.querySelectorAll('.wa-item')].map((item) => ({
    name: item.querySelector('.wa-name').textContent, state: item.querySelector('.wa-state').textContent,
    where: item.querySelector('.wa-where').textContent, question: item.querySelector('.wa-question').textContent,
    text: item.querySelector('.wa-text').textContent, files: item.querySelector('.wa-files').textContent }))`);
  const note = `document.querySelector('#status-bar-note .status-note-text')?.textContent || ''`;
  const comesBack = (where) => where.eval(`(() => {
    const now = Date.now;
    Date.now = () => now() + 11 * 60 * 1000;
    window.dispatchEvent(new Event('focus'));
    Date.now = now;
  })()`);
  const size = (width, height, deviceScaleFactor) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });

  await open(done);
  await hasKeyboard(second, asks.id);
  await second.typeLine('rest');
  const typedAt = Date.now();
  await open(here);
  await page.key(...KEY);
  await page.waitFor('the panel', `!!document.querySelector('.wa-view')`);
  await page.waitFor('its list', `!document.querySelector('.wa-count').textContent.startsWith('Looking')`);
  if ((await blocks()).length) await page.eval(`document.querySelector('.wa-bar button:last-child').click()`);
  await page.key(...KEY);
  await hasKeyboard(page, here.id, 'after the key closed the panel');

  // They go on while nobody looks: what was on screen a moment ago does not count as looked at.
  await sleep(1100);
  await type(page, done.id, 'work');
  await page.waitFor('it to work', `stateForId(${JSON.stringify(done.id)}).state === 'running'`);
  await sleep(1100);
  await type(page, done.id, 'rest');
  await page.waitFor('it to be done', `stateForId(${JSON.stringify(done.id)}).state !== 'running'`);
  appendTurn(run.home, run, done, [changedFile], 'toolu_smoke_away', 'done', '**All** gates are `red` <b>now</b>.');
  await sleep(Math.max(0, typedAt + STAYED_MS - Date.now())); // until then the user counts as still in front of it
  await type(second, asks.id, 'permit');
  await page.waitFor('the question', `document.getElementById('waiting-count-btn').textContent === '1 needs you'`);

  await comesBack(page);
  await page.waitFor('the line in the status bar', `(${note}) === '1 session finished, 1 waits'`);
  await comesBack(second);
  await sleep(400);
  if ((await second.eval(note)).includes('finished')) throw new Error('the second window tells the same again');
  if (await page.eval(`!!document.querySelector('.wa-view') || activeSessionId !== ${JSON.stringify(here.id)}`)) throw new Error('the view has jumped');

  await page.eval(`document.querySelector('#status-bar-note button').click()`);
  await page.waitFor('what they said', `[...document.querySelectorAll('.wa-text')].some((el) => el.textContent.includes('gates'))`);
  const [first, next, ...rest] = await blocks();
  if (rest.length || first.name !== asks.title || next?.name !== done.title) throw new Error(`the blocks are ${JSON.stringify([first, next, ...rest])}`);
  if (!first.state.startsWith('Waits for your answer since') || !first.question.includes('curl --') || !first.where.includes('Other window')) throw new Error(`the question is ${JSON.stringify(first)}`);
  if (!next.state.startsWith('Done ') || next.text !== 'All gates are red <b>now</b>.' || !next.files.startsWith('1 file changed: ') || !/worked \d+ s/.test(next.where)) throw new Error(`the finished one is ${JSON.stringify(next)}`);
  // Another one may stand there now, about something else.
  if ((await page.eval(note)).includes('finished')) throw new Error('the line stayed');
  try {
    await size(800, 600, 2);
    const wide = await page.eval(`[...document.querySelectorAll('.wa-view *')].filter((el) => el.getBoundingClientRect().right > innerWidth).length`);
    if (wide) throw new Error(`${wide} parts stand out of a window 800 wide`);
    await picture();
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }

  // With the keyboard to the second one: it has been seen then, the other one has not.
  await page.key('ArrowDown', { keyCode: 40 });
  await page.key('ArrowDown', { keyCode: 40 });
  await page.enter();
  await hasKeyboard(page, done.id);
  await page.key(...KEY);
  await page.waitFor('one block', `document.querySelectorAll('.wa-item').length === 1`);
  await page.eval(`document.querySelector('.wa-bar button:last-child').click()`);
  await page.waitFor('nothing to be left', `!document.querySelector('.wa-item') && document.querySelector('.wa-count').textContent.includes('marked as seen')`);
  await page.key('Escape', { keyCode: 27 });
  await hasKeyboard(page, done.id, 'after Escape');
  await page.waitFor('no mark in the list', `!document.querySelector(${JSON.stringify(row(done))}).classList.contains('response-ready')`);
  await second.eval(`window.api.sendInput(${JSON.stringify(asks.id)}, '1')`);
  await page.waitFor('no count', `document.getElementById('waiting-count-btn').hidden`);
}

module.exports = { checkWhileAway };
