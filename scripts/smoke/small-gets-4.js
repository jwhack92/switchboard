'use strict';

// F6 through the parts of the window, F11 from a terminal, and the line height of the
// terminals. Called by more.js, in its app.

const { row, shown, talk, hasKeyboard, watchSent } = require('./checks');

function smallGets({ SESSIONS, tab, open, page: now }) {
  const key = (name, modifiers = 0) => now().key(name, { keyCode: 111 + Number(name.slice(1)), modifiers });
  const SHIFT = 8;

  return [
    ['F6 goes from the terminal to the list and back, and through the file panel when it is open', async (picture) => {
      const page = now();
      const { main, dashed } = SESSIONS;
      const inRow = (session) => `document.activeElement === document.querySelector(${JSON.stringify(row(session))})`;
      await tab('sessions');
      await open(dashed);
      await open(main);
      await watchSent(page);
      await key('F6');
      await page.waitFor('the row of the session on screen to have the keyboard', `(${inRow(main)}) && document.activeElement.matches(':focus-visible.has-keyboard')`);
      await picture();
      await page.key('ArrowUp', { keyCode: 38 });
      const moved = await page.eval(`document.activeElement.id`);
      await key('F6');
      await hasKeyboard(page, main.id, 'after F6');
      await key('F6', SHIFT);
      await page.waitFor('the row it was on', `document.activeElement.id === ${JSON.stringify(moved)}`);
      await key('F6', SHIFT);
      await hasKeyboard(page, main.id, 'after Shift+F6');

      await page.eval(`openFileBrowser(${JSON.stringify(main.id)}, '', { focus: false }); 1`);
      await page.waitFor('the files', shown('#file-panel.open [role="option"]'));
      await page.eval('focusTerminal(); 1');
      await hasKeyboard(page, main.id, 'beside the files');
      await key('F6');
      await page.waitFor('the list of files to have the keyboard', `document.activeElement.matches('#file-panel [role="listbox"]')`);
      await key('F6');
      await page.waitFor('the list of sessions', `!!document.activeElement.closest('#sidebar-content')`);
      await key('F6', SHIFT);
      await page.waitFor('the files again', `!!document.activeElement.closest('#file-panel')`);
      await key('F6', SHIFT);
      await hasKeyboard(page, main.id, 'from the files');
      await page.eval('handleClose(); 1');

      // The closed sidebar has its strip, and a page takes the place of the terminal.
      await page.eval(`document.getElementById('sidebar').classList.add('collapsed'); focusTerminal(); 1`);
      await key('F6');
      await page.waitFor('the closed sidebar', `!!document.activeElement.closest('#sidebar')`);
      await page.eval(`document.getElementById('sidebar').classList.remove('collapsed'); openSettingsViewer('global'); 1`);
      await page.waitFor('the settings', shown('#settings-filter'));
      await page.eval(`document.getElementById('waiting-count-btn').blur(); document.activeElement.blur(); 1`);
      await key('F6', SHIFT);
      await page.waitFor('the settings to have the keyboard', `!!document.activeElement.closest('#settings-viewer')`);
      await page.click('#sv-cancel-btn', 'Cancel');
      await hasKeyboard(page, main.id, 'after the settings');
      const sent = await page.eval('window.smokeSent');
      if (sent.length) throw new Error(`the session got ${JSON.stringify(sent)}`);
    }],

    ['F11 in a terminal is full screen, and the program gets it once the app has no key for that', async () => {
      const page = now();
      const { main } = SESSIONS;
      await open(main);
      await watchSent(page);
      // Without a window manager a window does not get larger: what main was asked is looked at.
      const size = '[innerWidth, innerHeight].join()';
      const before = await page.eval(size);
      await key('F11');
      await page.waitFor('the window to fill the screen', `${size} !== ${JSON.stringify(before)} || matchMedia('(display-mode: fullscreen)').matches`);
      await key('F11');
      await page.waitFor('the window as it was', `${size} === ${JSON.stringify(before)}`);
      if ((await page.eval('window.smokeSent')).length) throw new Error('the program got it too');
      await page.eval(`window.api.setAppKey('full-screen', '')`);
      await page.waitFor('no key', `AppKeys.keyOf('full-screen') === ''`);
      await key('F11');
      await page.waitFor('the program to get it', `window.smokeSent.includes('\\x1b[23~')`);
      if (await page.eval(size) !== before) throw new Error('the window changed too');
      await page.eval(`window.api.setAppKey('full-screen', null)`);
      await page.waitFor('the key again', `AppKeys.keyOf('full-screen') === 'F11'`);
      await page.enter();
      await talk(page, main.id, 'here');
    }],

    ['the line height of the terminals changes at once, and fewer rows fit', async (picture) => {
      const page = now();
      const { main } = SESSIONS;
      await open(main);
      const rows = `openSessions.get(${JSON.stringify(main.id)}).terminal.rows`;
      const before = await page.eval(rows);
      const set = async (value) => {
        await page.eval(`openSettingsViewer('global')`);
        await page.fill('#sv-terminal-line-height', value, 'the line height');
        await page.click('#sv-save-btn', 'Save');
      };
      await set('1.5');
      await page.waitFor('fewer rows', `${rows} < ${Math.ceil(before * 0.8)}`);
      await hasKeyboard(page, main.id);
      await talk(page, main.id, 'more room');
      await picture();
      await set('');
      await page.waitFor('as many rows as before', `${rows} === ${before}`);
    }],
  ];
}

module.exports = { smallGets };
