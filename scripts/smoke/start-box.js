'use strict';

// A new session from one field (public/start-box.js): over a session by its key,
// and on the page without a session. Called by more.js, in its app.

const path = require('path');
const { shown, programs, says, hasKeyboard } = require('./checks');
const { waitFor } = require('./app');

async function checkStartBox({ page: first, run, out, session, open, openSecond, closeWindow, sleep, sameFolder, picture }) {
  let page = first;
  const key = () => page.key('B', { code: 'KeyB', keyCode: 66, modifiers: 10 });
  const type = (text) => page.send('Input.insertText', { text });
  const inText = 'document.activeElement?.matches(".start-box-text")';
  const inFolder = 'document.activeElement?.matches(".start-box-folder-name")';
  const tab = () => page.key('Tab', { keyCode: 9 });
  const enter = (modifiers) => page.key('Enter', { keyCode: 13, modifiers });
  const startedWith = (text) => waitFor(`the program with "${text}"`, () => programs(run).find((p) => p.args.at(-1) === text));
  const pickFolder = async (letters) => {
    await tab();
    await page.waitFor('the folder field', inFolder);
    await type(letters);
    await page.waitFor('the folder found', 'document.querySelectorAll(".start-box-option").length === 1');
    await page.enter();
    await page.waitFor('the text again', inText);
  };

  // Behind the session on screen, in a folder found by letters. The key closes it, and the text stays.
  await open();
  const clicked = page.clicks;
  await key();
  await page.waitFor('the field over the session', `(${shown('.start-box-overlay .start-box')}) && ${inText}`);
  await type('light the');
  await key();
  await page.waitFor('it to close', '!document.querySelector(".start-box-overlay")');
  await hasKeyboard(page, session.id, 'after the field');
  await key();
  await page.waitFor('the text again', 'document.querySelector(".start-box-overlay .start-box-text")?.value === "light the"');
  await type(' lamp');
  await page.key('Enter', { keyCode: 13, modifiers: 8, text: '\r' });
  await type('- and "oil" $it');
  await pickFolder('lightho');
  await picture();
  await enter(2);
  const text = 'light the lamp\n- and "oil" $it';
  const behind = await startedWith(text);
  if (!behind.args.includes('--session-id')) throw new Error(`not a new one: ${behind.args.join(' ')}`);
  if (!sameFolder(behind.cwd, run.lighthouse)) throw new Error(`it was started in ${behind.cwd}`);
  await page.waitFor('its row', shown(`.session-item[data-session-id="${behind.sessionId}"]`));
  await hasKeyboard(page, session.id, 'after a start behind it');

  // A folder that is gone: the reason, and nothing starts.
  const rows = await page.eval('sessionMap.size');
  await key();
  await page.waitFor('the field', inText);
  if (!await page.eval('document.querySelector(".start-box-overlay .start-box-folder-name").value.includes("lighthouse")')) throw new Error('the last folder is not the first one');
  await type('look for it');
  await pickFolder('gone');
  await page.enter();
  await page.waitFor('the reason', `document.querySelector('.start-box-overlay .start-box-problem').textContent.includes('does not exist any more')`);
  if (await page.eval('sessionMap.size') !== rows) throw new Error('a session was made');
  await page.screenshot(path.join(out, 'start-box-gone.png'));
  await pickFolder('lightho');
  await enter();
  const there = await startedWith('look for it');
  await says(page, there.sessionId, 'stand-in ready');
  await hasKeyboard(page, there.sessionId, 'after a start');
  if (page.clicks !== clicked) throw new Error('the mouse was used');

  // The page without a session, in a window of its own.
  page = await openSecond();
  await page.waitFor('the field on the empty page', shown('#placeholder .start-box'));
  await key();
  await page.waitFor('the keyboard in it', `${inText} && !document.querySelector('.start-box-overlay')`);
  await type('count the boats');
  await page.eval('loadProjects()');
  await page.waitFor('the text over a new list', `${inText} && document.activeElement.value === 'count the boats'`);
  const size = async (name, width, height, scale) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    await sleep(300);
    await page.screenshot(path.join(out, `start-box-${name}.png`));
    const wide = await page.eval('(() => { const box = document.querySelector(".start-box").getBoundingClientRect(); return box.left < 0 || box.right > innerWidth; })()');
    if (wide) throw new Error(`it does not fit at ${width} pixels`);
  };
  try {
    await size('empty-100', 1200, 800, 1);
    await size('empty-800-at-200', 800, 600, 2);
    await tab();
    await page.waitFor('the list of folders', shown('.start-box-folders'));
    await size('folders-800-at-200', 800, 600, 2);
    await page.escape();
    await page.eval('window.SavedPrompts.openEditor(null)'); // something over the page: the field comes over it too
    await page.escape();
  } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  await page.waitFor('the keyboard in the text', inText);
  await page.eval(`(async () => {
    const canvas = new OffscreenCanvas(40, 30);
    canvas.getContext('2d').fillRect(0, 0, 40, 30);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([await canvas.convertToBlob({ type: 'image/png' })], 'boats.png', { type: 'image/png' }));
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  })()`);
  await page.waitFor('the path of the picture', '/^count the boats .*pasted-pictures.*picture-.*\\.png/.test(document.activeElement.value)');
  await page.enter();
  const last = await waitFor('the program with the picture', () => programs(run).find((p) => /^count the boats .*picture-.*\.png/.test(p.args.at(-1))));
  await hasKeyboard(page, last.sessionId, 'after a start from the empty page');
  if (await page.eval(shown('#placeholder .start-box'))) throw new Error('the empty page is still there');
  await page.eval(`window.api.stopSession(${JSON.stringify(last.sessionId)}, { wait: true })`);
  await closeWindow(page);

  // Out of the list again: the checks after this one click in a list that does not scroll.
  page = first;
  await open();
  for (const { sessionId } of [behind, there, last]) {
    await page.eval(`window.api.stopSession(${JSON.stringify(sessionId)}, { wait: true }).then(() => window.api.archiveSession(${JSON.stringify(sessionId)}, 1))`);
  }
  await page.eval('loadProjects()');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 }); // under the pointer the list holds its rows
  await page.waitFor('them to leave the list', `!document.querySelector(${JSON.stringify([behind, there, last].map((p) => `.session-item[data-session-id="${p.sessionId}"]`).join())})`);
}

module.exports = { checkStartBox };
