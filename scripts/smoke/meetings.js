'use strict';

// Where the lists, the menus above the Sessions list and the keys that start a
// session meet: which layer one Escape closes after a click on plain text, and
// what is on screen after it. Called by more.js, in its app.

const { row, hasKeyboard, watchSent } = require('./checks');

/** at: { page, run, SESSIONS, open, sleep, picture } */
async function checkMeetings({ page, run, SESSIONS, open, sleep, picture }) {
  const { main, special } = SESSIONS;
  const chord = (letter) => page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
  const has = (selector) => `!!document.querySelector(${JSON.stringify(selector)})`;
  const wrong = [];
  /** Goes on after a fault, so that one run names them all. */
  const step = async (what, body) => {
    try { await body(); } catch (err) {
      wrong.push(`${what}: ${err.message}`);
      await page.eval(`(() => {
        document.querySelector('.ao-box button')?.click();
        document.querySelector('.start-box-overlay .start-box-text')?.focus();
      })()`);
      for (let i = 0; i < 3; i++) await page.escape();
      await page.eval(`document.querySelector('.sidebar-tab[data-tab="sessions"]').click()`);
    }
  };

  // A click on the text of a layer leaves the keyboard there: Escape closes it, and only it.
  for (const [letter, layer, text] of [['A', '.ao-overlay', '.ao-title'], ['B', '.start-box-overlay', '.start-box-overlay .start-box-hint']]) {
    await step(`a click in ${layer}`, async () => {
      await open(special);
      await chord(letter);
      await page.waitFor(layer, has(layer));
      await page.click(text, `the text in ${layer}`);
      await page.escape();
      await page.waitFor('Escape to close it', `!${has(layer)}`, 2000);
      await hasKeyboard(page, special.id, 'after it');
    });
  }

  await step('a dialog over the page of schedules', async () => {
    await page.eval('SchedulesPage.open()');
    await page.click('.sr-head .gg-btn[data-key^="edit"]', 'Edit');
    await page.click('.schedule-dialog h3', 'the title of the dialog');
    await page.escape();
    await page.waitFor('the dialog to close', `!${has('.schedule-dialog')}`, 2000);
    if (!await page.eval(has('.sr-view'))) throw new Error('one Escape closed the page under the dialog too');
    await page.escape();
    await hasKeyboard(page, special.id, 'after the page');
  });

  // Another window, or a notification, goes to a session: no list stays over it.
  await step('a way to a session while Waiting for you is open', async () => {
    await open(main);
    await open(special);
    await chord('A');
    await page.waitFor('the list', has('.ao-overlay'));
    await page.eval(`window.api.focusSession(${JSON.stringify(main.id)})`);
    await page.waitFor('the session', `activeSessionId === ${JSON.stringify(main.id)}`);
    await page.waitFor('the list to make room', `!${has('.ao-overlay')}`, 2000);
    await hasKeyboard(page, main.id, 'after the list');
  });

  // The View menu opens again after a tick. The keyboard stays on that line: a second Enter takes the tick off.
  await step('the View menu with the keyboard', async () => {
    const line = `document.activeElement.matches('.ctx-item') && document.activeElement.textContent`;
    await page.eval(`document.getElementById('search-input').focus()`);
    await page.tabTo('#view-menu-btn', 'the View menu');
    await page.enter();
    await page.waitFor('its first line', `(${line}) === 'Running'`);
    await page.key('ArrowDown', { keyCode: 40 });
    await page.enter();
    await page.waitFor('the tick', 'showStarredOnly');
    await page.enter();
    await sleep(100);
    const now = await page.eval(`JSON.stringify([showRunningOnly, showStarredOnly, ${line}])`);
    if (now !== '[false,false,"Pinned"]') {
      await page.eval('showRunningOnly = showStarredOnly = false; ViewMenu.paint(); refreshSidebar()');
      throw new Error(`Enter twice on Pinned left ${now}`);
    }
    await page.escape();
    await page.waitFor('the button again', `document.activeElement.id === 'view-menu-btn'`);
  });

  // The Enter that ends a new name is not for the session: it would send what stands at its prompt.
  await step('a new name for the session on screen', async () => {
    await open(special);
    await watchSent(page);
    await page.eval(`document.querySelector(${JSON.stringify(`${row(special)} .session-summary`)}).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await page.waitFor('the box for the name', `document.activeElement.matches('.session-rename-input')`);
    await page.enter(); // left as it was: nothing is saved
    await hasKeyboard(page, special.id, 'after the name');
    await sleep(100);
    const sent = await page.eval('window.smokeSent');
    if (sent.length) throw new Error(`the session got ${JSON.stringify(sent)}`);
  });

  // A Scratch session is shown as any other new one: with the Sessions list beside it.
  await step('a Scratch session from another tab', async () => {
    await open(special);
    await page.click('.sidebar-tab[data-tab="stats"]', 'the tab Stats');
    await page.waitFor('Stats', `activeTab === 'stats'`);
    await sleep(600); // a view on screen for less was only passed through (view-history.js)
    await page.eval('document.activeElement.blur()');
    await chord('T');
    const id = await page.waitFor('the new session', `sessionOnScreen() !== ${JSON.stringify(special.id)} && sessionOnScreen()`);
    await hasKeyboard(page, id);
    await picture();
    const tab = await page.eval('activeTab');
    await page.eval(`window.api.stopSession(${JSON.stringify(id)})`);
    if (tab !== 'sessions') throw new Error(`the tab ${tab} is still lit, with its list`);
    await page.waitFor('it to end', `!openSessions.has(${JSON.stringify(id)}) || openSessions.get(${JSON.stringify(id)}).closed`);
  });

  await open(special);
  if (wrong.length) throw new Error(wrong.join('; '));
}

module.exports = { checkMeetings };
