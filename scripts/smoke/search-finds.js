'use strict';

// The search in the real app: the hint of the empty box, the best hit on top, a word with a typing
// error, why a session was found, and the quick switcher in the conversations.

const fs = require('fs');
const path = require('path');
const { shown } = require('./checks');

const FIRST = "document.querySelector('#sidebar-content .session-item:not(.rowless)')?.dataset.sessionId";
const LINE = "document.getElementById('search-status').textContent";

/** titled, deep: sessions; words: of the title of `titled`, turned round; word: once in `deep`; wrong: the same with an error; folder: the name of one. */
async function checkSearchFinds({ page, home, titled, words, deep, word, wrong, folder, picture }) {
  await page.click('#search-input', 'the search box');
  await page.waitFor('what can be typed', `(${shown('#search-hint')}) && document.getElementById('search-hint').textContent.includes('any order')`);
  await picture();

  await page.fill('#search-input', words, 'the search box');
  await page.waitFor('the session with the words in its title on top', `searchMatchIds && ${FIRST} === ${JSON.stringify(titled.id)} && !(${shown('#search-hint')})`);

  await page.fill('#search-input', wrong, 'the search box');
  await page.waitFor('the word that was meant', `${FIRST} === ${JSON.stringify(deep.id)} && ${LINE}.includes(${JSON.stringify(`\u201c${word}\u201d`)})`, 15000);
  const marked = await page.eval(`document.querySelector('#sidebar-content .session-passage mark')?.textContent.toLowerCase()`);
  if (marked !== word) throw new Error(`marked in the line: ${marked}`);

  await page.fill('#search-input', folder, 'the search box');
  await page.waitFor('the reason', `[...document.querySelectorAll('#sidebar-content .session-passage.is-note')].some((el) => el.textContent === ${JSON.stringify(`In folder ${folder}`)})`);
  await page.escape();
  await page.waitFor('the whole list', 'searchMatchIds === null');

  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', shown('.quick-switch'));
  await page.send('Input.insertText', { text: word });
  await page.waitFor('the conversation with the word', `document.querySelector('.quick-switch-row .quick-switch-where')?.textContent.includes(${JSON.stringify(word)})`);
  await page.escape();
  await page.waitFor('it to close', '!document.querySelector(".quick-switch")');

  fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '# Rules\n\nAsk before you move the crane at night.\n', { flag: 'wx' });
  // An agent file: a line of its text, where the name does not say it.
  await page.click('.sidebar-tab[data-tab="memory"]', 'the Agent files tab');
  await page.waitFor('the files', "!!document.querySelector('.memory-item')");
  await page.fill('#search-input', 'crane', 'the search box');
  await page.waitFor('the line with the word', "document.querySelector('.memory-item .search-line mark')?.textContent === 'crane'");
  await page.click('.sidebar-tab[data-tab="sessions"]', 'the Sessions tab');
}

module.exports = { checkSearchFinds };
