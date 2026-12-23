'use strict';

// Short ways through what is done most: a name without opening the session, out of
// the message history, and to the changes of a turn whose folder is in no project.
// Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep } = require('./app');
const { row, shown, rowMenu, viewMessages, hasKeyboard } = require('./checks');

/** on: a session that is opened. other: one that is only named, in `folder`, which is in no project. */
async function checkEase({ page, on, other, folder, open, picture }) {
  await open(on);
  const isOpen = `openSessions.has(${JSON.stringify(other.id)})`;
  const before = await page.eval(isOpen);
  const nameIs = (name) => page.waitFor(`the name "${name}"`, `document.querySelector(${JSON.stringify(row(other) + ' .session-summary')}).textContent === ${JSON.stringify(name)}`);
  const rename = async (name) => {
    await rowMenu(page, other, 'Rename…');
    await page.waitFor('the field with the name', 'document.activeElement.matches(".app-dialog input, .add-project-dialog input, .modal-overlay input, .add-project-overlay input")');
    await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
    await page.send('Input.insertText', { text: name });
    await page.enter();
    await nameIs(name);
    await hasKeyboard(page, on.id, 'after a new name');
  };
  await rename('Named from the menu');
  if (await page.eval(isOpen) !== before) throw new Error('the session was opened');
  await rename(other.title);

  // Escape: first the find bar, then the history. Held, it does not reach the session.
  const sent = `(window.easeSent ||= (() => { const got = []; openSessions.get(${JSON.stringify(on.id)}).terminal.onData((data) => got.push(data)); return got; })())`;
  await page.eval(`${sent}.length`);
  await viewMessages(page, on);
  await page.waitFor('the messages', `(${shown('#jsonl-viewer')}) && !!document.querySelector('.jsonl-slice > *')`);
  await page.click('#history-find-btn', 'Find');
  await page.waitFor('the find bar', 'document.activeElement.matches("#history-find input")');
  await page.escape();
  await page.waitFor('it to close', '!document.activeElement.matches("#history-find input")');
  if (!await page.eval(shown('#jsonl-viewer'))) throw new Error('the first Escape left the history');
  await page.eval('jsonlViewerBody.focus()');
  const down = (autoRepeat) => page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, autoRepeat });
  await down(false);
  await hasKeyboard(page, on.id, 'after the message history');
  await down(true);
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  if (await page.eval(`${sent}.includes('\\x1b')`)) throw new Error('the session got the Escape');

  const made = !fs.existsSync(path.join(folder, '.git'));
  if (made) execFileSync('git', ['init', '-q'], { cwd: folder, stdio: 'pipe' });
  fs.writeFileSync(path.join(folder, 'gate.txt'), 'red\n');
  await page.eval(`(() => {
    const turn = { state: 'done', endMs: Date.now(), files: [{ path: sessionMap.get(${JSON.stringify(other.id)}).projectPath + '/gate.txt', counts: { edit: 1 } }] };
    openTurnFiles(${JSON.stringify(other.id)}, turn, turnFilesNote(turn, true));
  })()`);
  // The folder is in no project: one question makes one, and the changes are there.
  await page.waitFor('Review to have the keyboard', `document.activeElement.matches('.tf-review:not(:disabled)')`);
  await page.enter();
  await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('Make a project of')`);
  await picture();
  await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
  await page.enter();
  await page.waitFor('the changes', `(${shown('#git-commit-text')}) && [...document.querySelectorAll('.git-file-row')].some((el) => el.title === 'gate.txt')`);
  const name = path.basename(folder);
  await page.eval(`window.api.getProjectLists && cachedProjectTree.projects.filter((one) => one.name === ${JSON.stringify(name)}).map((one) => window.api.deleteProject(one.id))`);
  fs.rmSync(path.join(folder, 'gate.txt'));
  if (made) fs.rmSync(path.join(folder, '.git'), { recursive: true, force: true });
  await page.click('.sidebar-tab[data-tab="sessions"]', 'the tab Sessions');
  await open(on);
  await hasKeyboard(page, on.id, 'after the changes');
}

module.exports = { checkEase };
