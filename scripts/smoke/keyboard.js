'use strict';
// Part of the second set (more.js): whatever lies over the page keeps the Tab
// key, and closes with Escape without the session hearing it. The small page of
// the unit tests has no layout and no Tab of its own; Chromium has both.

/** Every layer that a session can be behind: [what, how it opens, its box]. */
const layersOf = (folder) => [
  ['the saved prompts', 'SavedPrompts.openForSession()', '.sp-list-box'],
  ['the place to edit them', 'SavedPrompts.openEditor(null)', '.sp-editor-box'],
  ['the changed files', 'openSessionFiles(activeSessionId)', '.gg-panel'],
  ['the Git history', 'openSessionHistory(activeSessionId)', '.gg-panel'],
  ['the process view', 'openProcessView()', '.process-view'],
  ['the New Session dialog', `showNewSessionDialog({ projectPath: ${JSON.stringify(folder)} })`, '.new-session-dialog'],
];

const inside = (box) => `!!document.activeElement.closest(${JSON.stringify(box)})`;

async function checkLayers({ page, folder, id, session, history, hasKeyboard }) {
  const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
  await page.click(session, 'the session'); // the check before this one ends with another one on screen
  await hasKeyboard(page, id);
  await page.eval('window.smokeSent = []; window._openSessions.get(activeSessionId).terminal.onData((data) => window.smokeSent.push(data)); 0');

  /** Tab goes round in it, both ways. */
  const goRound = async (what, box) => {
    await page.waitFor(`${what} to have the keyboard`, inside(box));
    for (const modifiers of [0, 8]) {
      for (let i = 0; i < 25; i += 1) {
        await page.key('Tab', { keyCode: 9, modifiers });
        if (!await page.eval(inside(box))) throw new Error(`${modifiers ? 'Shift+Tab' : 'Tab'} left ${what} after ${i + 1} times`);
      }
    }
  };

  for (const [what, open, box] of layersOf(folder)) {
    await page.eval(`void ${open}`);
    await goRound(what, box);
    for (const autoRepeat of [false, true, true]) await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', autoRepeat, ...escape });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...escape });
    await page.waitFor(`${what} to close`, `!document.querySelector(${JSON.stringify(box)})`);
    await hasKeyboard(page, id, `after ${what}`);
  }
  const sent = await page.eval('window.smokeSent');
  if (sent.length) throw new Error(`the session got ${JSON.stringify(sent)}`);

  // The lists of the message history: Tab stays in them too, and Escape goes back to the button.
  await page.eval(`void showJsonlViewer(sessionMap.get(${JSON.stringify(history)}))`);
  for (const [button, what] of [['#history-mine-btn', 'the list of your messages'], ['#history-save-btn', 'the export']]) {
    await page.waitFor(`the button of ${what}`, `!!document.querySelector(${JSON.stringify(button)})?.offsetParent && !!document.querySelector('.jsonl-page')`);
    await page.eval(`document.querySelector(${JSON.stringify(button)}).click()`);
    await goRound(what, '.history-panel');
    await page.escape();
    await page.waitFor(`its button to have the keyboard after ${what}`, `document.activeElement.matches(${JSON.stringify(button)})`);
  }
  await page.click(session, 'the session');
  await hasKeyboard(page, id, 'after the message history');
}

module.exports = { checkLayers };
