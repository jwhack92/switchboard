'use strict';
// Part of the second set (more.js): "Needs you" (public/answer-outside.js)
// with real terminals, two windows and the real keyboard focus. That a wrong
// answer is refused is tested in test/session-answer.test.js; here once more, whole.

const { sleep } = require('./app');
const { screenOf, says, hasKeyboard, talk, watchSent } = require('./checks');

const KEY = ['A', { code: 'KeyA', keyCode: 65, modifiers: 10 }];
const SETTLE_MS = 700; // SETTLE_MS of answer-outside.js, and a bit

/** mine: two sessions of `page`; theirs: one that the second window shows. */
async function checkAnswers({ page, second, open, picture, mine, theirs }) {
  const [first, long] = mine;
  const cards = () => page.eval(`[...document.querySelectorAll('.ao-card')].map((card) => ({
    name: card.querySelector('.ao-name').textContent, text: card.querySelector('.ao-text')?.textContent || '',
    where: card.querySelector('.ao-where').textContent, status: card.querySelector('.ao-status').textContent,
    choices: [...card.querySelectorAll('.ao-choice')].map((b) => b.textContent), focused: card === document.activeElement }))`);
  const until = async (what, holds) => {
    for (let i = 0; ; i += 1) {
      const now = await cards();
      if (holds(now)) return now;
      if (i === 80) throw new Error(`waited for ${what}: ${JSON.stringify(now)}`);
      await sleep(100);
    }
  };
  const press = (place, n) => page.eval(`document.querySelectorAll('.ao-card')[${place}].querySelectorAll('.ao-choice')[${n - 1}].click()`);
  const never = async (where, id, text) => { if ((await where.eval(screenOf(id))).includes(text)) throw new Error(`"${text}" is in the terminal`); };

  await hasKeyboard(second, theirs.id);
  await second.typeLine('permit twice');
  await second.waitFor('the count there', `document.getElementById('waiting-count-btn').textContent === '1 needs you'`);
  await open(first);
  await page.typeLine('permit');
  await says(page, first.id, 'Do you want to proceed?');
  await open(long);
  await page.typeLine('permit long');
  await page.waitFor('three in the count', `document.getElementById('waiting-count-btn').textContent === '3 need you' && !!document.getElementById('waiting-count-btn').offsetParent`);
  await page.eval('getSelection().removeAllRanges()');
  await watchSent(page);

  await page.key(...KEY);
  let now = await until('three questions', (all) => all.length === 3 && all.every((card) => card.text));
  if (now.map((card) => card.name).join() !== [theirs, first, long].map((s) => s.title).join()) throw new Error(`the order is ${now.map((card) => card.name)}`);
  if (!now[0].where.includes('Other window') || now[1].where.includes('Other window')) throw new Error('the window is not told');
  if (!now[0].text.includes('curl --') || now[0].choices.length !== 3 || !now[0].choices[1].startsWith('2.Yes, and')) throw new Error(`read as ${JSON.stringify(now[0])}`);
  if (now[2].choices.length || !now[2].status.includes('open the session')) throw new Error('a question that is cut has buttons');
  if (!now[0].focused) throw new Error('the first question has not got the keyboard');
  await picture();

  // Enter and Space on a question answer nothing, and a digit only goes to its choice.
  await sleep(SETTLE_MS);
  await page.enter();
  await page.key(' ', { code: 'Space', keyCode: 32 });
  const choiceIs = (label) => page.waitFor(`the keyboard at "${label}"`, `document.activeElement.matches('.ao-choice') && document.activeElement.textContent.startsWith(${JSON.stringify(label)})`);
  await page.key('9', { code: 'Digit9', keyCode: 57 }); // there is none
  if (!(await cards())[0].focused) throw new Error('a number without a choice moved the keyboard');
  await page.key('3', { code: 'Digit3', keyCode: 51 });
  await choiceIs('3.No');
  await page.key('2', { code: 'Digit2', keyCode: 50 });
  await choiceIs('2.Yes, and');
  await sleep(300);
  await never(second, theirs.id, 'Which color');

  // An answer to what was on the screen before, as when it changes between drawing and pressing.
  const stale = await page.eval(`window.api.answerQuestion({ sessionId: ${JSON.stringify(theirs.id)}, key: 'Bash command: rm tide.txt', n: 1 })`);
  if (stale.ok || stale.why !== 'The question has changed.') throw new Error(`answered ${JSON.stringify(stale)}`);
  await never(second, theirs.id, 'Which color');

  // With the keyboard: back to the question, Tab to Open, then to the first choice.
  await page.key('ArrowUp', { keyCode: 38 });
  await page.key('Tab', { keyCode: 9 });
  await page.key('Tab', { keyCode: 9 });
  await page.waitFor('the first choice to have the keyboard', `document.activeElement.textContent === '1.Yes'`);
  await page.enter();
  await says(second, theirs.id, 'Which color');
  await page.waitFor('it to say so', `document.querySelector('.ao-note').textContent.endsWith('Sent: 1. Yes')`);
  now = await until('the next one to have the keyboard, and the next question', (all) => all[1]?.focused && all[0].text.includes('Which color'));
  if (now[0].choices.length !== 2 || !now[0].status.includes('has to be typed')) throw new Error(`the free text is ${JSON.stringify(now[0])}`);
  await sleep(SETTLE_MS);
  await press(0, 2);
  await says(second, theirs.id, 'answered: 1 2');
  await until('it to go', (all) => all.length === 2 && all[0].name === first.title);
  await sleep(SETTLE_MS);
  await press(0, 3);
  await until('the second one to go', (all) => all.length === 1);
  await says(page, first.id, 'answered: 3');

  // Open leads to the session, and the key does not go on into it.
  await page.eval(`document.querySelector('.ao-open').focus()`);
  await page.enter();
  await hasKeyboard(page, long.id);
  if (await page.eval('!!document.querySelector(".ao-box")')) throw new Error('the list stayed');
  const sent = await page.eval('window.smokeSent.filter((data) => !data.startsWith("\\x1b["))');
  if (sent.length) throw new Error(`the session on screen got ${JSON.stringify(sent)}`);
  await page.key('1', { code: 'Digit1', keyCode: 49, text: '1' });
  await says(page, long.id, 'answered: 1');
  await page.waitFor('no count', `document.getElementById('waiting-count-btn').hidden`);

  await page.key(...KEY);
  await page.waitFor('the empty list', `document.querySelector('.ao-empty')?.textContent === 'No session waits for an answer.'`);
  await page.key(...KEY);
  await hasKeyboard(page, long.id, 'after the key closed the list');

  // The last answer closes the list, and an Escape that was meant for it stops no turn.
  await sleep(500); // the stand-in says a moment after an answer that it rests
  await page.typeLine('permit');
  await page.waitFor('the count', `document.getElementById('waiting-count-btn').textContent === '1 needs you'`);
  await page.key(...KEY);
  await until('its question', (all) => all.length === 1 && all[0].choices.length === 3);
  await sleep(SETTLE_MS);
  await page.eval('window.smokeSent.length = 0');
  await press(0, 1);
  await page.waitFor('the list to close by itself', `!document.querySelector('.ao-box')`);
  await page.escape();
  await says(page, long.id, 'answered: 1');
  if (await page.eval(`window.smokeSent.includes('\\x1b')`)) throw new Error('the Escape went into the terminal');
  await sleep(SETTLE_MS);
  await hasKeyboard(page, long.id, 'after the last answer');
  await talk(page, long.id, 'and on');
  await hasKeyboard(second, theirs.id);
  await talk(second, theirs.id, 'on we go');
}

module.exports = { checkAnswers };
