'use strict';

// The list of changes as folders, staging, long lines, the keys of the editor, the
// place in a preview and its headings: each needs the page, the bundle, main and git
// together. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep } = require('./app');
const { shown, choose } = require('./checks');

const NOTES = ['# Work', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '- [x] done', '',
  ...Array.from({ length: 40 }, (_, i) => [`## Part ${i}`, '', `Words of part ${i}, see [the code](../../src/app/main/lamp.js).`, '']).flat()].join('\n');
const long = (word) => `const parts = [${Array.from({ length: 60 }, (_, i) => `'part ${i}'`).join(', ')}, '${word}'];`;
const code = (word) => `${long(word)}\nlet lamp = 1;\nlamp += lamp;\n`;

/** session: one that is opened, with a program that runs. */
async function checkEditorChanges({ page, run, out, session, open, tab, picture }) {
  const repo = path.join(path.dirname(run.harbor), 'workshop');
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: repo, env: run.env, stdio: 'pipe' }).toString();
  write('src/app/main/lamp.js', code('before'));
  write('src/app/view.js', 'one\n');
  write('docs/deep/notes.md', NOTES);
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the workshop');
  write('src/app/main/lamp.js', code('after'));
  write('src/app/view.js', 'two\n');
  write('docs/deep/notes.md', NOTES.replace('Words of part 3,', 'New words of part 3,'));
  write('new.txt', 'new\n');

  const press = (key, more) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), ...more });
  const letter = (key) => press(key, { text: key });
  const button = async (text) => {
    await page.eval(`[...document.querySelectorAll('.gd button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).id = 'smoke-now'`);
    await page.click('#smoke-now', text);
    await page.eval(`document.getElementById('smoke-now')?.removeAttribute('id')`);
  };
  const listIs = (text) => page.waitFor(`the list "${text}"`, `[...document.querySelectorAll('.git-folder-row, .git-file-row')].map((el) => el._folder
    ? el.querySelector('.git-folder-name').textContent + '/' + (el.querySelector('.git-folder-count')?.textContent || '') : el.querySelector('.git-file-path').textContent).join(' ') === ${JSON.stringify(text)}`);
  const staged = () => git('diff', '--cached', '--name-only').trim().split('\n').filter(Boolean).join(' ');
  const countIs = (text) => page.waitFor(`"${text}"`, `document.querySelector('.gd-stage-count').textContent === ${JSON.stringify(text)}`);
  const pictures = async (name) => {
    for (const [at, scale] of [['100', 1], ['200', 2]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: scale, mobile: false });
      await sleep(400);
      await page.screenshot(path.join(out, `editor-${name}-800-at-${at}.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(200);
  };
  const editor = 'gitFile.panel.editorView';
  const selected = `${editor}.state.selection.ranges.map((r) => ${editor}.state.sliceDoc(r.from, r.to)).join()`;

  const before = await page.eval(`JSON.stringify(['gitDiffScope', 'gitDiffGroups', 'gitDiffWrap'].map((key) => [key, localStorage.getItem(key)]))`);
  await page.eval(`localStorage.setItem('gitDiffScope', 'one'); localStorage.setItem('gitDiffGroups', 'folder'); localStorage.removeItem('gitDiffWrap')`);
  const made = await page.eval(`window.api.createProject({ name: 'Smoke workshop', folders: [{ path: ${JSON.stringify(repo)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  const id = JSON.stringify(made.id || made.project?.id);
  try {
    await page.eval('loadProjects()');
    await tab('projects');
    await page.eval(`selectProject(${id}, { tab: 'git' }); 1`);

    // Folders, from the keyboard. The list is drawn once more when it knows the sessions, and a click would miss it.
    await page.waitFor('the sessions of the files', `document.querySelector('.gd-by-hint')?.textContent.startsWith('Known from')`);
    await listIs('docs/deep/ notes.md src/app/ main/ lamp.js view.js new.txt');
    await page.eval(`document.querySelector('.git-folder-row[title="src/app"]').focus()`);
    await page.key('ArrowLeft', { keyCode: 37 });
    await listIs('docs/deep/ notes.md src/app/2 new.txt');
    await page.key('ArrowRight', { keyCode: 39 });
    await listIs('docs/deep/ notes.md src/app/ main/ lamp.js view.js new.txt');

    // Staging, against what git itself says.
    await countIs('0 of 4 staged');
    await page.click('.git-file-row[title="src/app/main/lamp.js"]', 'a changed file');
    await page.waitFor('its diff', `document.querySelector('.gd-file').getAttribute('aria-label') === 'src/app/main/lamp.js' && !!document.querySelector('.gd-row.add .gd-word')`);
    await page.eval(`window.smokeRead = gitTabState(${id}).repositories; 1`);
    await letter('s');
    await countIs('1 of 4 staged');
    await page.waitFor('the list to be read again', `gitTabState(${id}).repositories !== window.smokeRead`);
    if (staged() !== 'src/app/main/lamp.js') throw new Error(`staged: ${staged()}`);
    // A session writes one of the files between the look and the click.
    write('src/app/view.js', 'nobody has seen this\n');
    await button('Stage all');
    await page.waitFor('the file that was left out', `/Not staged.*src\\/app\\/view\\.js.*changed after/s.test(document.querySelector('.app-dialog')?.textContent)`);
    if (staged().includes('view.js')) throw new Error('what nobody has seen was staged');
    await pictures('not-staged');
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.enter();
    await page.waitFor('the box to close', `!document.querySelector('.app-dialog')`);
    await countIs('3 of 4 staged');
    await button('Stage all');
    await countIs('4 of 4 staged');
    const lock = path.join(repo, '.git', 'index.lock');
    fs.writeFileSync(lock, '');
    await button('Unstage all');
    await page.waitFor('the reason why not', `document.querySelector('.app-dialog')?.textContent.includes('Another Git command')`);
    if (!fs.existsSync(lock)) throw new Error('the lock of another git was removed');
    fs.rmSync(lock);
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.enter();
    await page.waitFor('the box to close', `!document.querySelector('.app-dialog')`);
    await button('Unstage all');
    await countIs('0 of 4 staged');
    if (staged()) throw new Error(`still staged: ${staged()}`);

    // The changed word is at the end of a long line: N goes there sideways.
    await page.click('.gd-steps [aria-label="How the changes are shown"]', 'How the changes are shown');
    await choose(page, 'Wrap lines');
    await letter('n');
    await page.waitFor('the changed word on screen', `(() => {
      const word = document.querySelector('.gd-row.add .gd-word')?.getBoundingClientRect(), box = document.querySelector('.gd-files').getBoundingClientRect();
      return !!word && document.querySelector('.gd-hscroll').scrollLeft > 0 && word.left > box.left && word.right < box.right;
    })()`);
    await picture();
    await pictures('changes');

    // The editor.
    await letter('o');
    await page.waitFor('the file', `document.activeElement.closest('.git-file-viewer .cm-editor') && ${editor}.state.doc.lines === 4`);
    await page.eval(`${editor}.dispatch({ selection: { anchor: ${editor}.state.doc.line(2).from + 5 } })`);
    for (let i = 0; i < 3; i++) await press('d', { modifiers: 2 });
    await page.waitFor('the same word three times', `${selected} === 'lamp,lamp,lamp'`);
    await page.send('Input.insertText', { text: 'light' });
    await page.waitFor('all three changed', `${editor}.state.sliceDoc(${editor}.state.doc.line(2).from) === 'let light = 1;\\nlight += light;\\n'`);
    await press('z', { modifiers: 2 });
    await page.escape();
    if (!await page.eval(`${editor}.state.selection.ranges.length === 1 && !!document.querySelector('.git-file-viewer')`)) throw new Error('Escape did not leave one cursor, in the file');
    const mouse = async (type, line, column, more) => {
      const at = await page.eval(`(() => { const box = ${editor}.coordsAtPos(${editor}.state.doc.line(${line}).from + ${column}); return { x: box.left + 1, y: (box.top + box.bottom) / 2 }; })()`);
      await page.send('Input.dispatchMouseEvent', { type, ...at, modifiers: 1, ...more });
    };
    const left = { button: 'left', buttons: 1, clickCount: 1 };
    await mouse('mousePressed', 2, 4, left);
    for (const column of [6, 8]) await mouse('mouseMoved', 3, column, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', 3, 8, left);
    await page.waitFor('a column', `${selected} === 'lamp, += '`);
    await sleep(600); // not a double click
    await mouse('mousePressed', 2, 0, left);
    await mouse('mouseReleased', 2, 0, left);
    await page.waitFor('one more cursor', `${editor}.state.selection.ranges.length === 3`);
    // Tab indents, and lets go when asked.
    await page.escape();
    await page.key('Tab', { keyCode: 9 });
    if (!await page.eval(`!!document.activeElement.closest('.cm-editor')`)) {
      // The Escape before it was for the cursors, and Tab went on: back again, and on with a key in the text.
      await page.eval(`${editor}.focus()`);
      await page.key('End', { keyCode: 35 });
    }
    const text = await page.eval(`${editor}.state.doc.toString()`);
    await page.key('Tab', { keyCode: 9 });
    if (await page.eval(`!document.activeElement.closest('.cm-editor') || ${editor}.state.doc.toString() === ${JSON.stringify(text)}`)) throw new Error('Tab did not indent');
    await press('m', { modifiers: 2 });
    await page.key('Tab', { keyCode: 9 });
    if (await page.eval(`!!document.activeElement.closest('.cm-editor')`)) throw new Error('the keyboard could not leave the editor');
    // It stays that way: back with the keyboard, something written, and Tab leaves again.
    await page.key('Tab', { keyCode: 9, modifiers: 8 });
    if (!await page.eval(`!!document.activeElement.closest('.cm-editor')`)) throw new Error('Shift+Tab did not lead back into the editor');
    await letter('q');
    await page.key('Tab', { keyCode: 9 });
    if (await page.eval(`!!document.activeElement.closest('.cm-editor')`)) throw new Error('Ctrl+M was forgotten after the keyboard had been elsewhere');
    await page.eval(`${editor}.focus()`);
    while (await page.eval('gitFile.panel.isDirty()')) await press('z', { modifiers: 2 });
    await page.key('ArrowLeft', { keyCode: 37 });
    await page.escape();
    await page.waitFor('the changes again', `!document.querySelector('.git-file-viewer')`);

    // The preview opens where the editor is, and a heading leads on.
    await page.click('.git-file-row[title="docs/deep/notes.md"]', 'the notes');
    await page.waitFor('their diff', `document.querySelector('.gd-row.add .gd-code')?.textContent.startsWith('New words')`);
    await letter('o');
    const view = '.git-file-viewer .markdown-preview';
    await page.waitFor('the notes', `document.querySelector('.git-file-viewer .cm-content')?.textContent.includes('part 3')`);
    if (!await page.eval(shown(view))) await page.click('.git-file-viewer .viewer-toolbar [title="Preview"]', 'the preview');
    await page.click('.git-file-viewer .viewer-toolbar [title="Back to editor"]', 'the editor');
    await page.eval(`PreviewPlace.showInEditor(${editor}, 9 + 4 * 20)`);
    const topOf = (what) => page.waitFor(what, `(() => { const top = document.querySelector('${view}').getBoundingClientRect().top;
      return [...document.querySelector('${view}').children].find((el) => el.getBoundingClientRect().bottom > top + 1)?.textContent === ${JSON.stringify(what)}; })()`);
    await page.waitFor('the editor at its line', `Math.floor(PreviewPlace.editorLine(${editor})) === 89`);
    await page.click('.git-file-viewer .viewer-toolbar [title="Preview"]', 'the preview');
    await topOf('Part 20');
    await page.click('.git-file-viewer .viewer-outline-btn', 'Headings');
    await page.waitFor('the heading that is read, with the keyboard', `document.activeElement.matches('.outline-menu .ctx-item[aria-current]') && document.activeElement.textContent.trim() === 'Part 20'`);
    await page.screenshot(path.join(out, 'editor-headings.png'));
    for (let i = 0; i < 5; i++) await page.key('ArrowUp', { keyCode: 38 });
    await page.enter();
    await topOf('Part 15');
    await page.waitFor('the link to the code', `[...document.querySelectorAll('${view} a.file-ref')].some((el) => el.textContent === 'the code')`);
    await pictures('preview');
    await page.click('.git-file-viewer .viewer-toolbar [title="Back to editor"]', 'the editor');
    await page.waitFor('the editor at the same heading', `Math.floor(PreviewPlace.editorLine(${editor})) === 69`);
    await page.click('.git-file-back', 'Back to changes');

    // A diff that a session shows.
    await tab('sessions');
    await open(session);
    await page.eval(`openDiffTab(activeSessionId, 'smoke-diff', { tabName: 'smoke', oldFilePath: ${JSON.stringify(path.join(repo, 'x.js'))},
      oldContent: Array.from({ length: 90 }, (_, i) => 'line ' + i).join('\\n'), newContent: Array.from({ length: 90 }, (_, i) => 'line ' + (i === 10 || i === 70 ? 'new' : i)).join('\\n') }); filePanelEl.focus(); 1`);
    const at = `(() => { const { editorView: e } = filePanelState.get(activeSessionId).tabs.active; const { state } = e.b || e; return state.doc.lineAt(state.selection.main.head).number; })()`;
    await page.waitFor('the diff', `!!document.querySelector('#file-panel-diff .cm-changedText')`);
    const f7 = (modifiers = 0) => page.key('F7', { keyCode: 118, modifiers });
    await f7();
    await page.waitFor('the first change', `${at} === 11`);
    await f7();
    await page.waitFor('the second change', `${at} === 71`);
    await f7(8);
    await page.waitFor('the first one again', `${at} === 11`);
    await page.eval('handleClose()');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await page.eval(`for (const [key, value] of ${before}) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
      window.api.deleteProject(${id}).then(() => loadProjects())`);
    await tab('sessions');
  }
}

module.exports = { checkEditorChanges };
