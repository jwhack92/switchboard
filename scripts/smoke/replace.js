'use strict';
// Part of the second set (more.js): replace in the files of a folder, and go to a
// symbol, with the real threads, editor, keyboard and disk. What is replaced and what
// is left alone is tested in test/replace-in-files.test.js.

const fs = require('fs');
const path = require('path');
const { shown, choose } = require('./checks');
const { waitFor, sleep } = require('./app');

const CTRL = 2;
const MOD = process.platform === 'darwin' ? 4 : CTRL;
const FILES = {
  'quay/ferry.js': '// The ferry.\r\nfunction ferry() { return "ferry"; }\r\n\r\nclass Dock {\r\n  open() {}\r\n}\r\n',
  'quay/notes.md': '# Notes\n\nOne ferry.\n\n## Times\n\nNone.\n',
  'quay/typed.txt': 'on the disk\n',
};

async function checkReplace({ page, tab, picture }) {
  const root = await page.eval('cachedProjectTree.projects[0].root');
  const at = (name) => path.join(root, name);
  const read = (name) => fs.readFileSync(at(name), 'utf8');
  for (const [name, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  }
  const editor = (what, wanted) => page.waitFor(what, `(() => { const text = document.querySelector('#ws-editor .cm-content')?.textContent || ''; return ${wanted}; })()`);
  const key = (letter, more) => page.key(letter, { code: `Key${letter.toUpperCase()}`, keyCode: letter.toUpperCase().charCodeAt(0), modifiers: MOD, ...more });
  const replaceKey = () => (process.platform === 'darwin' ? key('f', { modifiers: 4 + 1 }) : key('h'));
  const said = (text) => page.waitFor(`"${text}"`, `document.querySelector('.ws-files .ff-status').textContent.includes(${JSON.stringify(text)})`);
  const enter = (modifiers = 0) => page.key('Enter', { code: 'Enter', keyCode: 13, modifiers, text: modifiers ? undefined : '\r' });
  const disk = (what, wanted) => waitFor(what, wanted, 5000);
  try {
    await tab('projects');
    await page.click('.ws-tab[data-tab="files"]', 'the tab Files');
    await page.click('#ws-files-refresh', 'Refresh files');
    // A file with text that is typed and not saved.
    await page.eval('openFileInProjectEditor(selectedProject(), ["quay", "typed.txt"].join(window.api.platform === "win32" ? "\\\\" : "/"))');
    await editor('the file to be open', 'text.includes("on the disk")');
    await page.click('#ws-editor .cm-content', 'the editor');
    await page.send('Input.insertText', { text: 'typed ferry ' });

    await page.click('.ws-files .ff-input', 'the find field');
    await page.send('Input.insertText', { text: 'ferry' });
    await replaceKey();
    await page.waitFor('the field for the new text', 'document.activeElement.matches(".ff-by")');
    await page.send('Input.insertText', { text: 'tram' });
    await said('5 matches in 3 files.');
    await page.waitFor('old and new beside each other', `[...document.querySelectorAll('.ff-line')].some((el) => el.querySelector('del')?.textContent === 'ferry' && el.querySelector('ins').textContent === 'tram')`);
    await picture();

    // The page is drawn again whenever a session does something.
    await page.eval('renderFilesTab(selectedProject(), document.getElementById("ws-body"))');
    await page.waitFor('the keyboard to stay in the field', 'document.activeElement.matches(".ff-by")');

    // One, with the keyboard alone.
    await enter();
    await enter();
    await said('Replaced 1 match in 1 file.');
    // All the others, after the question.
    await enter(MOD);
    await page.waitFor('the question', `document.querySelector('.app-dialog h3')?.textContent.startsWith('Replace 4 matches in 3 files?')`);
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.enter();
    await said('Replaced 4 matches in 3 files.');
    await disk('the files to have the new text', () => read('quay/ferry.js') === FILES['quay/ferry.js'].replaceAll('ferry', 'tram') && read('quay/notes.md').includes('One tram.'));
    await editor('the typed text to have it too', 'text.includes("typed tram")');
    if (read('quay/typed.txt') !== FILES['quay/typed.txt']) throw new Error('the file behind typed text was written');
    await page.waitFor('the keyboard to be back', 'document.activeElement.matches(".ff-by")');

    for (const back of ['Took back 4 matches in 3 files.', 'Took back 1 match in 1 file.']) {
      await page.click('.ws-files .ff-undo', 'Undo');
      await said(back);
    }
    for (const name of Object.keys(FILES)) if (read(name) !== FILES[name]) throw new Error(`${name} is not as it was: ${JSON.stringify(read(name))}`);
    await editor('the typed text to be as it was', 'text.includes("typed ferry")');
    await page.waitFor('the list again', 'document.querySelectorAll(".ws-files .ff-line").length === 5');
    await page.escape();
    await page.waitFor('the second field to close', `!(${shown('.ws-files .ff-with')}) && document.activeElement.matches(".ff-input")`);
    await page.escape();

    // Go to a symbol.
    await page.eval('openFileInProjectEditor(selectedProject(), ["quay", "ferry.js"].join(window.api.platform === "win32" ? "\\\\" : "/"))');
    await editor('the script to be open', 'text.includes("class Dock")');
    await page.click('#ws-editor .cm-content', 'the editor');
    const line = 'document.querySelector("#ws-editor .cm-activeLine")?.textContent';
    const before = await page.eval(line);
    await key('j');
    await page.waitFor('the symbols', `document.activeElement.matches('.symbol-input') && [...document.querySelectorAll('.symbol-name')].map((el) => el.textContent).join() === 'ferry,Dock,open'`);
    await page.send('Input.insertText', { text: 'op' });
    await page.waitFor('the text to go along', `${line}.includes('open()')`);
    await page.escape();
    await page.waitFor('the place from before', `${line} === ${JSON.stringify(before)} && !document.querySelector('.symbol-picker') && !!document.activeElement.closest('.cm-editor')`);
    await page.click('#ws-editor .viewer-more-btn', 'More');
    await choose(page, 'Go to symbol');
    await page.send('Input.insertText', { text: 'dock' });
    await page.enter();
    await page.waitFor('the class to have the cursor', `${line}.includes('class Dock') && !!document.activeElement.closest('.cm-editor')`);
    await tab('sessions');
  } finally {
    fs.rmSync(at('quay'), { recursive: true, force: true });
  }
}

module.exports = { checkReplace };
