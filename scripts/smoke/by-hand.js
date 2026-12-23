'use strict';
// Part of the second set (more.js): files by hand in the Files tab of a project,
// with the real keyboard and mouse on real files. Names, links and what is taken
// are tested in test/file-by-hand.test.js. The recycle bin is a folder
// (outside-recorder.js).

const fs = require('fs');
const path = require('path');
const { shown, choose } = require('./checks');
const { waitFor, sleep } = require('./app');

const CTRL = 2;
const FILES = { 'notes.md': 'one\n', 'two words.md': 'two\n', 'docs/a.md': 'a\n', 'docs/sub/b.md': 'b\n', 'docs/sub/c.md': 'c\n' };
const RENAMED = 'Größe 🚢 neu.md';

/** The page has a project; its folder is one of the run's. `binned()`: what went to the recycle bin. `hold(on)`: no copy ends until it is off. */
async function checkByHand({ page, outsideFolder, tab, picture, binned, hold }) {
  const root = await page.eval('cachedProjectTree.projects[0].root');
  const at = (...rel) => path.join(root, ...rel);
  const is = (...rel) => fs.existsSync(at(...rel));
  for (const [name, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  }
  const rowOf = (...rel) => `.ws-file-row[data-rel=${JSON.stringify(path.join(...rel))}]`;
  const hasRow = (...rel) => page.waitFor(`the row of ${rel.join('/')}`, shown(rowOf(...rel)));
  const focused = (...rel) => page.waitFor(`the keyboard at ${rel.join('/')}`, `document.activeElement?.dataset.rel === ${JSON.stringify(path.join(...rel))}`);
  const focus = (...rel) => page.eval(`document.querySelector(${JSON.stringify(rowOf(...rel))}).focus()`);
  const field = () => page.waitFor('the field for the name', 'document.activeElement?.matches(".fh-name")');
  const name = async (text) => {
    await field();
    await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: CTRL });
    await page.send('Input.insertText', { text });
  };
  const said = (text) => page.waitFor(`"${text}" in the status bar`, `document.getElementById('status-bar-note')?.textContent.includes(${JSON.stringify(text)})`);
  const box = (text) => page.waitFor(`a question with "${text}"`, `document.querySelector('.app-dialog-message')?.textContent.includes(${JSON.stringify(text)})`);
  const answer = async () => {
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.sayYes();
    await page.waitFor('the question to close', '!document.querySelector(".app-dialog")');
  };
  const f2 = () => page.key('F2', { keyCode: 113 });
  const ctrl = (letter) => page.key(letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers: CTRL });
  const middle = (selector) => page.eval(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const dropOn = async (selector, data) => {
    const place = await middle(selector);
    for (const type of ['dragEnter', 'dragOver', 'drop']) await page.send('Input.dispatchDragEvent', { type, ...place, data });
  };

  await tab('projects');
  await page.click('.ws-tab[data-tab="files"]', 'the tab Files');
  await page.click('#ws-files-refresh', 'Refresh files');

  // A rename in the row, of a file that is open with text that is not saved.
  await page.click(rowOf('notes.md'), 'notes.md');
  await page.waitFor('its text', 'document.querySelector("#ws-editor .cm-content")?.textContent.includes("one")');
  await page.click('#ws-editor .cm-content', 'the editor');
  await page.send('Input.insertText', { text: 'TYPED' });
  await focus('notes.md');
  await f2();
  await name('two words.md');
  await page.waitFor('that the name is taken', 'document.querySelector(".fh-problem").textContent.includes("already there")');
  await page.enter();
  await sleep(300);
  await field();
  // The page is drawn again whenever a session does something.
  await page.eval('refreshProjectViews()');
  await field();
  await name(RENAMED);
  await picture();
  await page.enter();
  await waitFor('the file to have its new name', () => is(RENAMED) && !is('notes.md'));
  await focused(RENAMED);
  await said('Renamed “notes.md”');
  await page.waitFor('the editor to follow with its text', `(() => {
    const editor = document.getElementById('ws-editor');
    return editor.querySelector('.cm-content').textContent.includes('TYPED') && editor.querySelector('.viewer-toolbar-title').textContent.includes(${JSON.stringify(RENAMED)});
  })()`);
  if (fs.readFileSync(at('two words.md'), 'utf8') !== 'two\n') throw new Error('the other file was replaced');

  // Something new: with the button, then with the menu from the keyboard.
  await focus('docs');
  await page.click('#ws-files-new-folder', 'New folder');
  await name('neu');
  // A session does something at the wrong moment: the page is drawn again after the field has
  // closed and before the new row is there.
  await page.eval(`(() => {
    const real = renderFileTree;
    renderFileTree = (...args) => { renderFileTree = real; const drawn = real(...args); renderOverview(); return drawn; };
  })()`);
  await page.enter();
  await waitFor('the new folder', () => is('docs', 'neu'));
  await focused('docs', 'neu');
  await page.key('F10', { keyCode: 121, modifiers: 8 });
  await choose(page, 'New file');
  await name('list.md');
  await page.enter();
  await waitFor('the new file', () => is('docs', 'neu', 'list.md'));
  await focused('docs', 'neu', 'list.md');
  await page.waitFor('it in the editor', 'document.querySelector("#ws-editor .viewer-toolbar-title")?.textContent.includes("list.md")');

  // Dragged with the mouse, and taken back with the keyboard.
  let dragged = null;
  page.onEvent = (method, params) => { if (method === 'Input.dragIntercepted') dragged = params.data; };
  await page.send('Input.setInterceptDrags', { enabled: true });
  try {
    const from = await middle(rowOf('two words.md'));
    const mouse = (type, y, buttons) => page.send('Input.dispatchMouseEvent', { type, x: from.x, y, button: 'left', buttons, clickCount: 1 });
    await mouse('mousePressed', from.y, 1);
    for (const step of [4, 8, 12]) await mouse('mouseMoved', from.y - step, 1);
    await waitFor('the row to be dragged', () => dragged);
    await dropOn(rowOf('docs'), dragged);
    await mouse('mouseReleased', from.y - 12, 0);
  } finally {
    page.onEvent = null;
    await page.send('Input.setInterceptDrags', { enabled: false });
  }
  await waitFor('the file in the folder', () => is('docs', 'two words.md') && !is('two words.md'));
  await focused('docs', 'two words.md');
  await ctrl('z');
  await waitFor('the file to be back', () => is('two words.md') && !is('docs', 'two words.md'));
  await focused('two words.md');

  // Cut and pasted.
  await ctrl('x');
  await focus('docs', 'sub');
  await ctrl('v');
  await waitFor('the file in the other folder', () => is('docs', 'sub', 'two words.md') && !is('two words.md'));
  await said('Moved “two words.md” to “sub”');
  // The drag was taken back with the keyboard: its line would take back this move instead.
  const kept = await page.eval(`UndoList.actions().map(({ name }) => name).filter((name) => name.includes('two words.md')).join(' | ')`);
  if (!/^Undo: Moved [^|]*“sub”/.test(kept) || kept.includes('|')) throw new Error(`the list of Undos has: ${kept}`);

  // Files from outside: one whose name is taken gets a number, when that is chosen.
  const files = ['a.md', 'photo 1.txt'].map((one) => path.join(outsideFolder, one));
  for (const file of files) fs.writeFileSync(file, 'from outside');
  await dropOn(rowOf('docs'), { items: [], files, dragOperationsMask: 1 });
  await box('Already in “docs”: “a.md”');
  if (!is('docs', 'photo 1.txt')) throw new Error('the free one was not copied');
  await answer();
  await waitFor('the copy with a number', () => is('docs', 'a (2).md'));
  if (fs.readFileSync(at('docs', 'a.md'), 'utf8') !== 'a\n') throw new Error('a file was replaced');
  await said('Copied “a (2).md”');

  // A session takes one away: said, and the row goes.
  await hasRow('docs', 'a.md');
  await focus('docs', 'a.md');
  fs.unlinkSync(at('docs', 'a.md'));
  await f2();
  await name('b.md');
  await page.enter();
  await said('“a.md” is not there any more.');
  await page.waitFor('its row to go', `!document.querySelector(${JSON.stringify(rowOf('docs', 'a.md'))})`);

  // The recycle bin: how many, and what is not saved.
  await page.click(rowOf('docs', 'photo 1.txt'), 'photo 1.txt');
  await page.waitFor('its text', 'document.querySelector("#ws-editor .cm-content")?.textContent.includes("from outside")');
  await page.click('#ws-editor .cm-content', 'the editor');
  await page.send('Input.insertText', { text: 'more ' });
  await focus('docs');
  await page.key('Delete', { keyCode: 46 });
  await box('It has 6 files and 2 folders in it.');
  await box('Text in “photo 1.txt” is not saved, and is lost.');
  await picture();
  if (!is('docs')) throw new Error('it went before the answer');
  // A session makes a file while the question waits: the list is drawn anew, and the row of the folder is another one.
  fs.writeFileSync(at('meanwhile.md'), '');
  await page.eval(`window.oldRow = document.querySelector(${JSON.stringify(rowOf('docs'))}); document.getElementById('ws-files-refresh').click()`);
  await page.waitFor('the list to be drawn anew', `!window.oldRow.isConnected && !!document.querySelector(${JSON.stringify(rowOf('docs'))})`);
  fs.unlinkSync(at('meanwhile.md'));
  await answer();
  await waitFor('the folder in the bin', () => !is('docs') && binned().includes('docs'));
  await said('Moved “docs” to the');
  await page.waitFor('the keyboard in the list', 'document.activeElement?.matches(".ws-file-row")');
  await page.waitFor('the editor to let go of it', '!document.querySelector("#ws-editor .cm-content")');

  // From here on in a folder of its own.
  const calm = { ' first.md': 'first\n', 'one.md': 'one\n', 'cut.md': 'mine\n', 'to/x.md': '' };
  for (const [file, text] of Object.entries(calm)) {
    fs.mkdirSync(path.dirname(at('calm', file)), { recursive: true });
    fs.writeFileSync(at('calm', file), text);
  }
  await page.click('#ws-files-refresh', 'Refresh files');
  await hasRow('calm');
  await page.click(rowOf('calm'), 'the folder calm');

  // A name with a space in front, looked at and left as it is.
  await hasRow('calm', ' first.md');
  await focus('calm', ' first.md');
  await f2();
  await field();
  await page.enter();
  await focused('calm', ' first.md');
  if (!is('calm', ' first.md')) throw new Error('F2 and Enter renamed a file');

  // The page is drawn again with the keyboard on a row, and the folders have to be read again: the next key counts.
  await page.eval('filesState(selectedProject()).cache.clear(); renderOverview()');
  await f2();
  await field();
  await page.escape();
  await focused('calm', ' first.md');

  // A copy that ends while a name is typed.
  fs.writeFileSync(path.join(outsideFolder, 'late.txt'), '');
  hold(true);
  try {
    await dropOn(rowOf('calm', 'to'), { items: [], files: [path.join(outsideFolder, 'late.txt')], dragOperationsMask: 1 });
    await said('Copying 1 item');
    await focus('calm', 'one.md');
    await f2();
    await name('hal');
  } finally { hold(false); }
  await said('Copied “late.txt”');
  await field();
  if (!is('calm', 'one.md')) throw new Error('half a name was taken');
  await page.escape();
  await focused('calm', 'one.md');

  // The same with a copy that did not work: its box takes the keyboard, and gives it back.
  hold(true);
  try {
    await dropOn(rowOf('calm', 'to'), { items: [], files: ['late.txt', 'nowhere.txt'].map((one) => path.join(outsideFolder, one)), dragOperationsMask: 1 });
    await focus('calm', 'one.md');
    await f2();
    await name('hal');
  } finally { hold(false); }
  await box('“nowhere.txt” is not there any more.');
  await sleep(700);
  await page.enter();
  await box('Already in “to”');
  if (await page.eval('document.getElementById("status-bar-note")?.textContent.includes("Copied 0")')) throw new Error('it says that 0 items were copied');
  await sleep(700);
  await page.escape();
  await page.waitFor('the question to close', '!document.querySelector(".app-dialog")');
  await field();
  if (!is('calm', 'one.md')) throw new Error('a box that opened took half a name');
  await page.escape();
  await focused('calm', 'one.md');

  // Cut, renamed, and a session writes another file with the old name: the one that was cut moves.
  await focus('calm', 'cut.md');
  await ctrl('x');
  await f2();
  await name('mine.md');
  await page.enter();
  await focused('calm', 'mine.md');
  fs.writeFileSync(at('calm', 'cut.md'), 'a session\n');
  await focus('calm', 'to');
  await ctrl('v');
  await said('Moved “mine.md” to “to”');
  if (!is('calm', 'cut.md') || is('calm', 'to', 'cut.md')) throw new Error('the file of the session was moved');

  // A picture out of a browser has no file.
  await page.eval(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'p.png', { type: 'image/png' }));
    document.querySelector(${JSON.stringify(rowOf('calm', 'to'))}).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  })()`);
  await said('Nothing was copied: this is no file');

  await page.click('.ws-tab[data-tab="git"]', 'the tab Git, where the next checks begin');
  await tab('sessions');
}

module.exports = { checkByHand };
