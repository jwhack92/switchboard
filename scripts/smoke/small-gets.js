'use strict';

// Small things: the pull requests of a session.
// Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { row, shown, rowMenu, choose } = require('./checks');

const transcriptOf = (run, session) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), session.id + '.jsonl');
const pointAt = (page, place) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place });

/** The card beside a row, by the pointer. */
async function cardOf(page, session) {
  await pointAt(page, { x: 700, y: 400 });
  await page.eval(`document.querySelector(${JSON.stringify(row(session))}).scrollIntoView({ block: 'nearest' })`);
  await pointAt(page, await page.eval(`(() => {
    const box = document.querySelector(${JSON.stringify(row(session))}).getBoundingClientRect();
    return { x: box.left + 60, y: box.top + box.height / 2 };
  })()`));
  await page.waitFor('the card beside the row', '!document.getElementById("sidebar-details-card").hidden');
}

/** Written to the transcript while the app runs: the header, the card and the menu have it, and a click opens it. */
async function checkPulls({ page, run, session, open, opened, waitFor, picture }) {
  const url = 'https://github.com/acme/harbor/pull/123';
  await open(session);
  fs.appendFileSync(transcriptOf(run, session), JSON.stringify({
    type: 'pr-link', sessionId: session.id, prNumber: 123, prUrl: url, prRepository: 'acme/harbor', timestamp: new Date().toISOString(),
  }) + '\n');
  await page.waitFor('it in the header', `(${shown('#header-pull')}) && document.getElementById('header-pull').textContent === '#123'`);
  const times = () => opened().filter((one) => one === url).length;
  await page.click('#header-pull');
  await waitFor('the browser to be asked for it', () => times() === 1);
  await cardOf(page, session);
  await picture();
  await page.click('.details-link', 'the number in the card');
  await waitFor('the browser to be asked from the card', () => times() === 2);
  await rowMenu(page, session, 'Open pull request #123');
  await waitFor('the browser to be asked from the menu', () => times() === 3);
}

/** From the menu of a folder. here: a session of it, other: one of another folder that the same word finds. */
async function checkSearchIn({ page, header, here, other, picture }) {
  const found = (what, ids) => page.waitFor(what, `searchMatchIds && ${JSON.stringify(ids)}.every(([id, yes]) => searchMatchIds.has(id) === yes)`);
  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Search in this project');
  await page.waitFor('the word in the box, with the keyboard behind it', `(${shown('#search-in')}) && document.activeElement === searchInput`);
  await page.send('Input.insertText', { text: 'the' });
  await found('the sessions of the folder alone', [[here.id, true], [other.id, false]]);
  await picture();
  await page.click('#search-in', 'the word');
  await found('those of all folders', [[here.id, true], [other.id, true]]);
  await page.escape();
  await page.waitFor('the whole list', 'searchMatchIds === null');
  // The same with the keyboard: Escape in the empty box takes the word, and leaves the keyboard there.
  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Search in this project');
  await page.waitFor('the word again', shown('#search-in'));
  await page.escape();
  await page.waitFor('it to go', `!(${shown('#search-in')}) && document.activeElement === searchInput`);
}

module.exports = { checkPulls, checkSearchIn };
