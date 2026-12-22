'use strict';

// Remote Control of a session: the command at the prompt, the marks, the link.
// Called by more.js, in its app, with a session that shows an input box
// (claude-standin.js), which draws the sign as the documentation of Claude Code has it.

const fs = require('fs');
const { row, shown, screenOf, hasKeyboard, choose, programOf } = require('./checks');

async function checkRemoteLink({ page, run, session, waitFor, picture, opened, log }) {
  const { id } = session;
  const onScreen = (what, text) => page.waitFor(what, `${screenOf(id)}.replace(/\\s*\\n\\s*/g, ' ').includes(${JSON.stringify(text)})`);
  const mark = `${row(session)} .session-remote`;
  const menu = async () => {
    await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
    await page.waitFor('the menu', '!!document.querySelector(".ctx-menu")');
    await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.trim() === 'More')._openSub()`);
    return page.eval('[...document.querySelectorAll(".ctx-menu .ctx-label")].map((el) => el.textContent)');
  };
  const has = (labels, wanted, not) => {
    for (const label of wanted) if (!labels.includes(label)) throw new Error(`no "${label}" in the menu: ${labels.join(', ')}`);
    for (const label of not) if (labels.includes(label)) throw new Error(`"${label}" is in the menu`);
  };
  const { pid } = await programOf(run, id);
  const address = `https://claude.ai/code/session_smoke${pid}`;

  await hasKeyboard(page, id);
  has(await menu(), ['Turn on Remote Control'], ['Open in the browser', 'Copy the link']);
  await choose(page, 'Turn on Remote Control');
  await onScreen('the command at the prompt', '\u276f /remote-control \u2500');
  await page.waitFor('the note', 'document.querySelector(".copy-note")?.textContent.includes("Press Enter")');
  if (await page.eval(`${screenOf(id)}.includes('/rc active')`)) throw new Error('it was sent');
  await hasKeyboard(page, id, 'after the menu');
  await page.enter();
  await onScreen('the sign of the program', '/rc active');
  await page.waitFor('the mark in the row', shown(mark));
  await page.waitFor('the mark in the header', shown('#remote-mark'));
  await picture();

  has(await menu(), ['Open in the browser', 'Copy the link'], ['Turn on Remote Control']);
  await choose(page, 'Open in the browser');
  await waitFor('the browser to be asked for it', () => opened().at(-1) === address);

  // With the keyboard: the button in the header, and the quick switcher.
  await page.eval('document.getElementById("remote-mark").focus()');
  await page.enter();
  await page.waitFor('its menu', '[...document.querySelectorAll(".ctx-menu .ctx-label")].map((el) => el.textContent).join() === "Open in the browser,Copy the link"');
  await page.escape();
  await page.waitFor('the menu to close', '!document.querySelector(".ctx-menu")');
  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', shown('.quick-switch'));
  await page.send('Input.insertText', { text: 'copy the link' });
  await page.waitFor('the link in it', '/^Copy the link/.test(document.querySelector(".quick-switch-row.selected")?.textContent)');
  await page.enter();
  await page.waitFor('the note that it is copied', 'document.querySelector(".copy-note")?.textContent === "Link copied."');
  await hasKeyboard(page, id, 'after the quick switcher');
  await page.eval('window.api.pasteHere()');
  await onScreen('the link pasted', `\u276f ${address} \u2500`);
  await page.enter();

  // Not key by key: the key code of "-" as typeLine has it is that of Insert.
  const send = async (text) => { await page.send('Input.insertText', { text }); await page.enter(); };
  await send('/remote-control failed');
  await page.waitFor('the marks to go', `!document.querySelector(${JSON.stringify(mark)}) && !(${shown('#remote-mark')})`);
  await send('/remote-control off');
  if (fs.readFileSync(log, 'utf8').includes('session_smoke')) throw new Error('the address is in the log');
}

module.exports = { checkRemoteLink };
