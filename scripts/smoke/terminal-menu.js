'use strict';

// The menu of a terminal, and the word in the status bar while the computer is
// kept awake. Called by more.js, in its app. `session` shows an input box
// (claude-standin.js), `other` answers line by line.

const { row, shown, screenOf, says, hasKeyboard, openOlder } = require('./checks');

async function checkTerminalMenu({ page, session, other, sleep, picture }) {
  const mouse = (type, at, more) => page.send('Input.dispatchMouseEvent', { type, ...at, ...more });
  const rightClick = async (at, modifiers = 0) => {
    for (const type of ['mousePressed', 'mouseReleased']) await mouse(type, at, { button: 'right', clickCount: 1, modifiers });
  };
  const terminalOf = (id) => `window._openSessions.get(${JSON.stringify(id)}).terminal`;
  const selected = `${terminalOf(other.id)}.getSelection()`;
  /** The cell where a text begins, the last one on the screen. */
  const placeOf = async (text) => {
    const at = await page.eval(`(() => {
      const terminal = ${terminalOf(other.id)}, { active } = terminal.buffer;
      const box = terminal.element.querySelector('.xterm-screen').getBoundingClientRect();
      for (let y = terminal.rows - 1; y >= 0; y--) {
        const x = active.getLine(active.viewportY + y).translateToString(true).lastIndexOf(${JSON.stringify(text)});
        if (x >= 0) return { x: box.left + (x + 0.2) * box.width / terminal.cols, y: box.top + (y + 0.5) * box.height / terminal.rows, cell: box.width / terminal.cols };
      }
      return null;
    })()`);
    if (!at) throw new Error(`"${text}" is not on the screen`);
    return at;
  };
  const select = async (text) => {
    const { cell, ...at } = await placeOf(text);
    const end = { x: at.x + cell * text.length, y: at.y };
    await mouse('mousePressed', at, { button: 'left', clickCount: 1 });
    await mouse('mouseMoved', end, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', end, { button: 'left', clickCount: 1 });
    await page.waitFor(`"${text}" to be selected`, `${selected} === ${JSON.stringify(text)}`);
    return { x: at.x + cell * 2, y: at.y };
  };
  const rowOf = (label) => `[...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === ${JSON.stringify(label)})`;
  const choose = async (label) => {
    await page.waitFor(`"${label}" in the menu`, `!!(${rowOf(label)})`);
    await page.eval(`document.getElementById('smoke-choice')?.removeAttribute('id'); (${rowOf(label)}).id = 'smoke-choice'; 0`);
    await page.click('#smoke-choice', label);
  };
  const noMenu = async (why) => { await sleep(200); if (await page.eval('!!document.querySelector(".ctx-menu")')) throw new Error(`a menu ${why}`); };

  await openOlder(page);
  await page.click(`${row(other)} .session-summary`, 'the other session');
  await hasKeyboard(page, other.id);
  await page.typeLine('the pier at night');
  await says(page, other.id, 'heard: the pier at night');

  // The selection survives the click, and Escape gives the keyboard back.
  let at = await select('pier at night');
  await rightClick(at);
  await page.waitFor('the menu', '!!document.querySelector(".ctx-menu")');
  await page.waitFor('the other session in it', `!!(${rowOf('Put at the prompt of')})`);
  if (await page.eval(selected) !== 'pier at night') throw new Error('the right click took the selection away');
  await picture();
  await page.escape();
  await hasKeyboard(page, other.id, 'after the menu');
  if (await page.eval(selected) !== 'pier at night') throw new Error('the menu took the selection away');
  await rightClick(at, 8);
  await noMenu('with Shift held');

  // Copy and paste, the real ones.
  await rightClick(at);
  await choose('Copy');
  await hasKeyboard(page, other.id, 'after Copy');
  await rightClick(at);
  await choose('Paste');
  await page.waitFor('the text to be pasted', `${screenOf(other.id)}.trimEnd().endsWith('> pier at night')`);
  await page.enter();

  // With the keys: a submenu, and the text at the prompt of a session that is not on screen.
  await select('pier at night');
  await page.key('F10', { keyCode: 121, modifiers: 8 });
  await page.waitFor('the first item to have the keyboard', 'document.activeElement.textContent.startsWith("Copy")');
  await page.eval(`(${rowOf('Put at the prompt of')}).focus()`);
  await page.key('ArrowRight', { keyCode: 39 });
  await page.waitFor('the first name in the submenu', 'document.activeElement.matches(".ctx-submenu .ctx-item")');
  await page.enter();
  await page.waitFor('the text at the other prompt', `${screenOf(session.id)}.includes('\u276f pier at night')`);
  await page.waitFor('the note', 'document.querySelector(".copy-note")?.textContent.includes("not sent yet")');
  await hasKeyboard(page, other.id, 'after the submenu');
  if ((await page.eval(screenOf(session.id))).includes('heard: "pier at night')) throw new Error('it was sent');

  // The link under the pointer: xterm is asked for it in a way it does not promise to keep.
  await page.send('Input.insertText', { text: 'https://harbor.example/tide' });
  await page.enter();
  await says(page, other.id, 'heard: https://harbor.example/tide');
  const link = await placeOf('https://harbor');
  await mouse('mouseMoved', { x: link.x, y: link.y + 100 });
  await mouse('mouseMoved', { x: link.x + 20, y: link.y });
  await page.waitFor('the link to be underlined', `${terminalOf(other.id)}._core.linkifier.currentLink?.link.text === 'https://harbor.example/tide'`);
  await rightClick({ x: link.x + 20, y: link.y });
  await page.waitFor('it in the menu', `!!(${rowOf('Open link')})`);
  await page.escape();
  await hasKeyboard(page, other.id, 'after the menu of a link');

  // The search, and the way back.
  at = await select('the rope is long');
  await rightClick(at);
  await choose('Search the selection in all sessions');
  await page.waitFor('the words in the search box', 'document.activeElement.id === "search-input" && document.activeElement.value === "the rope is long"');
  await page.waitFor('the session to be found', shown(row(other)));
  await page.escape();
  await page.escape();
  await hasKeyboard(page, other.id, 'after the search');

  // The scrollback goes, the screen stays and follows its output.
  await page.typeLine('run');
  await page.waitFor('a scrollback', `${terminalOf(other.id)}.buffer.active.baseY > 100`);
  await page.typeLine('halt');
  await says(page, other.id, 'the run ended');
  const screen = `(() => { const { buffer: { active }, rows } = ${terminalOf(other.id)}; return Array.from({ length: rows }, (_, y) => active.getLine(active.baseY + y).translateToString(true)).join('|'); })()`;
  const before = await page.eval(screen);
  at = await placeOf('the run ended');
  await rightClick({ x: at.x, y: at.y });
  await page.waitFor('More in the menu', `!!(${rowOf('More')})`);
  await choose('More');
  await choose('Clear the scrollback');
  await page.waitFor('it to be gone', `${terminalOf(other.id)}.buffer.active.baseY === 0`);
  if (await page.eval(screen) !== before) throw new Error('the screen changed too');
  // The first line of the stand-in went with it, and later checks look for that.
  await page.send('Input.insertText', { text: 'stand-in ready' });
  await page.enter();
  await says(page, other.id, 'heard: stand-in ready');
  await page.waitFor('the end to be in view', `(() => { const { active } = ${terminalOf(other.id)}.buffer; return active.viewportY === active.baseY; })()`);

  await page.click(`${row(session)} .session-summary`, 'the session with the box');
  await hasKeyboard(page, session.id);
  await page.enter(); // the text goes, for whoever comes next
  await says(page, session.id, 'heard: "pier at night"');
}

async function checkKeepAwake({ page, session, waitFor, picture, last }) {
  const wordShown = shown('#keep-awake-btn');
  const setting = '#sv-keep-awake + .settings-toggle-slider';
  const save = async () => {
    await page.click('#settings-close', 'Close');
    await page.waitFor('them to be saved and closed', `!(${shown('#settings-viewer')})`);
  };
  await openOlder(page);
  await page.click(`${row(session)} .session-summary`, 'the session');
  await hasKeyboard(page, session.id);
  await page.typeLine('work');
  await page.waitFor('it to work', `stateForId(${JSON.stringify(session.id)}).state === 'running'`);
  if (last()) throw new Error('the computer is kept awake unasked');
  await page.click('#global-settings-btn', 'the Settings button');
  await page.waitFor('the setting', '!!document.getElementById("sv-keep-awake")');
  await page.eval('document.getElementById("sv-keep-awake").scrollIntoView({ block: "center" })');
  await page.click(setting, 'the switch');
  await save();
  await page.waitFor('the word in the status bar', wordShown);
  if (last() !== 'awake') throw new Error('the system was not asked');
  await picture();

  // The word leads to the setting. Off, it counts at once.
  await page.click('#keep-awake-btn', 'Kept awake');
  await page.waitFor('the setting to have the keyboard', 'document.activeElement?.id === "sv-keep-awake"');
  await page.click(setting, 'the switch');
  await save();
  await page.waitFor('the word to go', `!(${wordShown})`);
  await waitFor('the system to be told', () => last() === 'asleep');
  await hasKeyboard(page, session.id, 'after the settings');
  await page.typeLine('rest');
  await page.waitFor('it to rest', `stateForId(${JSON.stringify(session.id)}).state !== 'running'`);
}

module.exports = { checkTerminalMenu, checkKeepAwake };
