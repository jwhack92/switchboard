'use strict';
// Part of the second set (more.js): whatever lies over the page keeps the Tab
// key, and closes with Escape without the session hearing it. The small page of
// the unit tests has no layout and no Tab of its own; Chromium has both.

const { watchSent, choose } = require('./checks');

/** Every layer that a session can be behind: [what, how it opens, its box]. */
const layersOf = (folder) => [
  ['the saved prompts', 'SavedPrompts.openForSession()', '.sp-list-box'],
  ['the place to edit them', 'SavedPrompts.openEditor(null)', '.sp-editor-box'],
  ['the changed files', 'openSessionFiles(activeSessionId)', '.gg-panel'],
  ['the Git history', 'openSessionHistory(activeSessionId)', '.gg-panel'],
  ['the work of the session', 'openSessionWork(activeSessionId)', '.gg-panel'],
  ['the process view', 'openProcessView()', '.process-view'],
  ['the New session dialog', `showNewSessionDialog({ projectPath: ${JSON.stringify(folder)} })`, '.new-session-dialog'],
];

const inside = (box) => `!!document.activeElement.closest(${JSON.stringify(box)})`;

async function checkLayers({ page, folder, id, session, history, hasKeyboard }) {
  const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
  await page.click(session, 'the session'); // the check before this one ends with another one on screen
  await hasKeyboard(page, id);
  await watchSent(page);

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
  for (const [button, what] of [['#history-mine-btn', 'the list of your messages'], ['#history-more-btn', 'the export']]) {
    await page.waitFor(`the button of ${what}`, `!!document.querySelector(${JSON.stringify(button)})?.offsetParent && !!document.querySelector('.jsonl-page')`);
    await page.eval(`document.querySelector(${JSON.stringify(button)}).click()`);
    if (button === '#history-more-btn') await choose(page, 'Export');
    await goRound(what, '.history-panel:not([hidden])');
    await page.escape();
    await page.waitFor(`its button to have the keyboard after ${what}`, `document.activeElement.matches(${JSON.stringify(button)})`);
  }
  await page.click(session, 'the session');
  await hasKeyboard(page, id, 'after the message history');
}

/** The sessions list: one stop of Tab, arrows inside, and a redraw takes the keyboard from nobody. row: of the session on screen. */
async function checkListKeys({ page, hasKeyboard, id, row, picture }) {
  const press = (key, keyCode, modifiers) => page.key(key, { keyCode, modifiers });
  const at = (what, test) => page.waitFor(`the keyboard on ${what}`, `(() => { const el = document.activeElement; return ${test}; })()`);
  const onRow = `el.matches(${JSON.stringify(row)})`;
  await page.click(`${row} .session-summary`, 'the session');
  await hasKeyboard(page, id);
  await page.eval(`document.querySelector(${JSON.stringify(row)}).focus()`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 300 }); // under the pointer the buttons show anyway
  await press('ArrowDown', 40);
  await at('what comes next', `el.matches('#sidebar-content [role="treeitem"]') && !(${onRow})`);
  await press('ArrowUp', 38);
  await at('the row again', onRow);
  // The list with another order: the row is moved, and has the keyboard all the same.
  await page.eval(`(() => { const order = sortedOrder.slice(); sortedOrder = order.reverse(); refreshSidebar(); sortedOrder = order.reverse(); refreshSidebar({ reason: 'sessions' }); })()`);
  await at('the row after the list was drawn again', onRow);
  if (await page.eval('document.querySelectorAll(\'#sidebar-content [role="treeitem"][tabindex="0"]\').length') !== 1) throw new Error('not one stop for Tab');
  await picture();
  await press('Tab', 9);
  await at('its first button', `el.closest(${JSON.stringify(row)}) && el.matches('.session-stop-btn')`);
  await page.eval('refreshSidebar()');
  await at('the button after the list was drawn again', `el.closest(${JSON.stringify(row)}) && el.matches('.session-stop-btn')`);
  await page.escape();
  await at('the row, from its button', onRow);
  await press('ArrowLeft', 37);
  await at('the header of its folder', 'el.matches(".project-header") && el.getAttribute("aria-expanded") === "true"');
  await press('ArrowLeft', 37);
  await at('the closed header', 'el.getAttribute("aria-expanded") === "false" && el.classList.contains("collapsed")');
  await press('ArrowRight', 39);
  await press('ArrowRight', 39);
  await at('the first row in it', onRow);
  await page.escape();
  await hasKeyboard(page, id, 'after Escape in the list');
}

module.exports = { checkLayers, checkListKeys };
