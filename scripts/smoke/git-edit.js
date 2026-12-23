'use strict';

// A file is corrected in its diff, and one change is taken back and undone: the page,
// the editor's bundle, main and git together. Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sleep, waitFor } = require('./app');

const LINES = Array.from({ length: 120 }, (_, i) => `const berth${i + 1} = ${i + 1};`);
const boats = (changes, end = '\n') => LINES.map((line, i) => changes[i + 1] ?? line).join(end) + end;
const FIRST = { 10: 'const berth10 = "ten";', 80: 'const berth80 = "eighty";\nconst extra = berth80;' };

async function checkGitEdit({ page, run, out, tab, picture }) {
  const repo = path.join(path.dirname(run.harbor), 'quay');
  const file = (name) => path.join(repo, name);
  const write = (name, text) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text); };
  const read = (name) => fs.readFileSync(file(name), 'utf8');
  const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: repo, env: run.env, stdio: 'pipe' }).toString();
  write('src/boats.js', boats({}));
  write('crlf.txt', boats({}, '\r\n'));
  write('gone.txt', 'gone\n');
  write('page.html', '<p>one</p>\n');
  write('data.bin', Buffer.from([0, 1, 2, 3]));
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the quay');
  write('src/boats.js', boats(FIRST));
  write('crlf.txt', boats({ 10: 'ten', 30: 'thirty' }, '\r\n'));
  write('page.html', '<p>two</p>\n');
  write('data.bin', Buffer.from([0, 9, 9]));
  fs.rmSync(file('gone.txt'));

  const press = (key, more) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0), ...more });
  const letter = (key) => press(key, { text: key });
  const editor = 'gitFile.panel.editorView';
  const lineNow = `${editor}.state.doc.lineAt(${editor}.state.selection.main.head)`;
  const inEditor = (what, text) => page.waitFor(what, `!!document.activeElement?.closest('.git-edit .cm-editor') && ${lineNow}.text === ${JSON.stringify(text)}`);
  const isClosed = () => page.waitFor('the changes again', `!document.querySelector('.git-file-viewer')`);
  const diffSays = (what, text) => page.waitFor(what, `document.querySelector('.gd-files').textContent.includes(${JSON.stringify(text)})`);
  const pick = async (name, text) => {
    await page.click(`.git-file-row[title="${name}"]`, name);
    await page.waitFor(`the diff of ${name}`, `document.querySelector('.gd-file').getAttribute('aria-label') === ${JSON.stringify(name)} && document.querySelector('.gd-file').textContent.includes(${JSON.stringify(text)})`);
  };
  const answer = async (text) => {
    await page.waitFor(`"${text}"`, `[...document.querySelectorAll('.app-dialog button')].some((b) => b.textContent.trim() === ${JSON.stringify(text)})`);
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await page.eval(`[...document.querySelectorAll('.app-dialog button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).id = 'smoke-answer'`);
    await page.click('#smoke-answer', text);
    await page.waitFor('the box to close', `!document.querySelector('.app-dialog')`);
  };
  // Of the line, not of the page: in a narrow one the list of files is above the diff, and grows.
  // Not there for a moment while the diff is drawn again, which it is when the folder is read again.
  const LINE80 = `[...document.querySelectorAll('.gd-code')].findLast((el) => el.textContent.startsWith('const berth80 ='))`;
  const place = async () => {
    await page.waitFor('the line in the diff', `!!${LINE80}`);
    return page.eval(`${LINE80}.getBoundingClientRect().top`);
  };
  const pictures = async (name) => {
    for (const scale of [1, 2]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: scale, mobile: false });
      await sleep(400);
      await page.eval(`document.querySelector('.git-file-viewer') || document.querySelector('.gd-file').scrollIntoView(); 1`);
      await sleep(200);
      await page.screenshot(path.join(out, `git-edit-${name}-800-at-${scale}00.png`));
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(200);
  };

  const before = await page.eval(`JSON.stringify(['gitDiffScope', 'gitDiffGroups', 'gitDiffWrap', 'gitDiffLayout'].map((key) => [key, localStorage.getItem(key)]))`);
  await page.eval(`localStorage.setItem('gitDiffScope', 'one'); localStorage.setItem('gitDiffGroups', 'kind'); localStorage.setItem('gitDiffLayout', 'split'); localStorage.removeItem('gitDiffWrap')`);
  const made = await page.eval(`window.api.createProject({ name: 'Smoke quay', folders: [{ path: ${JSON.stringify(repo)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  const id = JSON.stringify(made.id || made.project?.id);
  try {
    await page.eval('loadProjects()');
    await tab('projects');
    await page.eval(`selectProject(${id}, { tab: 'git' }); 1`);
    await page.waitFor('the sessions of the files', `document.querySelector('.gd-by-hint')?.textContent.startsWith('Known from')`);

    // The second change, from the keyboard: written, saved, and back at the same place.
    await pick('src/boats.js', '"eighty"');
    await letter('n');
    await letter('n');
    await page.waitFor('the second change', `document.querySelector('.gd-place').textContent === '2 of 2'`);
    await sleep(300);
    await pictures('diff');
    // Who types on at once means the editor, which is not there yet: T would take the change back.
    const asItWas = read('src/boats.js');
    await page.eval(`for (const key of ['e', 't', 's']) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); 1`);
    await inEditor('the editor at the change', 'const berth80 = "eighty";');
    await sleep(300);
    if (read('src/boats.js') !== asItWas || git('diff', '--cached', '--name-only')) throw new Error('a key pressed after E changed the file or staged it');
    await picture();
    await pictures('editor');
    const was = await place(); // under the editor, and after the window had another size
    await page.key('End', { keyCode: 35 });
    await page.send('Input.insertText', { text: ' // corrected' });
    await press('s', { modifiers: 2 });
    await waitFor('the file to be written', () => read('src/boats.js') === boats({ ...FIRST, 80: 'const berth80 = "eighty"; // corrected\nconst extra = berth80;' }));
    await page.escape();
    await isClosed();
    await diffSays('the new state in the diff', '// corrected');
    await page.waitFor('no count of the diff before', `document.querySelector('.gd-place').textContent === ''`);
    if (Math.abs(await place() - was) > 40) throw new Error(`the line was at ${was} and is at ${await place()}`);

    // A double click, on a word. A session writes the file while there is unsaved text.
    const word = await page.eval(`(() => {
      const code = [...document.querySelectorAll('.gd-half.new .gd-code, .gd-row.add > .gd-code')].find((el) => el.textContent.startsWith('const extra'));
      const walk = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      while (!walk.nextNode().data.includes('extra'));
      const range = document.createRange();
      range.setStart(walk.currentNode, walk.currentNode.data.indexOf('extra') + 1);
      range.setEnd(walk.currentNode, walk.currentNode.data.indexOf('extra') + 2);
      const box = range.getBoundingClientRect();
      return { x: box.left + 2, y: (box.top + box.bottom) / 2 };
    })()`);
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...word, button: 'left', buttons: 1, clickCount });
    await inEditor('the line that was clicked', 'const extra = berth80;');
    if (await page.eval(`${editor}.state.selection.main.head - ${lineNow}.from`) !== 6) throw new Error('the cursor is not at the word');
    await page.send('Input.insertText', { text: 'my' });
    const theirs = read('src/boats.js').replace('const berth1 =', 'const theirs = 0;\nconst berth1 =');
    write('src/boats.js', theirs);
    await press('s', { modifiers: 2 });
    await page.waitFor('the bar that says so', `/newer than the text you started from|changed on disk/.test(document.querySelector('.git-edit .viewer-notice')?.textContent)`);
    if (read('src/boats.js') !== theirs) throw new Error('the text of the session was overwritten');
    await pictures('refused');
    await page.escape();
    await answer('Go back without saving');
    await isClosed();
    await letter('e');
    await page.waitFor('the unsaved text again', `${editor}?.state.doc.toString().includes('const myextra') && !!document.querySelector('.git-edit .viewer-notice-action')`);
    await page.eval(`[...document.querySelectorAll('.git-edit .viewer-notice-action')].find((b) => b.textContent === 'Load the file').click()`);
    await page.waitFor('the text of the session', `${editor}.state.doc.line(1).text === 'const theirs = 0;' && !gitFile.panel.isDirty()`);
    await page.click('.git-file-back', 'Done');
    await isClosed();

    // One change goes and comes back. CRLF stays CRLF.
    await pick('crlf.txt', 'thirty');
    const whole = read('crlf.txt');
    await letter('n');
    await page.waitFor('the first change', `document.querySelector('.gd-place').textContent === '1 of 2'`);
    await letter('t');
    await waitFor('the change to be taken back', () => read('crlf.txt') === boats({ 30: 'thirty' }, '\r\n'));
    await page.waitFor('one change less', `document.querySelectorAll('.gd-take').length === 1`);
    await letter('n');
    await page.waitFor('the change after it', `document.querySelector('.gd-place').textContent === '1 of 1' && [...document.querySelectorAll('.gd-row.current')].some((el) => el.textContent.includes('thirty'))`);
    await pictures('taken');
    await page.click('#status-bar-note button', 'Undo');
    await waitFor('the change to be back', () => read('crlf.txt') === whole);
    await page.waitFor('both changes', `document.querySelectorAll('.gd-take').length === 2`);
    // The session changes that very line, and the diff on screen is the old one.
    const other = whole.replace('thirty', 'dreißig');
    write('crlf.txt', other);
    await page.eval(`document.querySelectorAll('.gd-take')[1].click()`);
    await answer('OK');
    if (read('crlf.txt') !== other) throw new Error('a change that is another one by now was taken back');
    await diffSays('the diff as it is now', 'dreißig');

    // A page is edited as its source. Where there is nothing to edit there is no button.
    await pick('page.html', 'two');
    await page.click('.gd-file button[aria-label="Edit page.html"]', 'Edit');
    await inEditor('the source of the page', '<p>two</p>');
    await page.escape();
    await isClosed();
    for (const [name, text] of [['gone.txt', 'gone'], ['data.bin', 'Binary file']]) {
      await pick(name, text);
      if (await page.eval(`!document.querySelector('.gd-file button[aria-label^="Edit"]').hidden || !!document.querySelector('.gd-take')`)) throw new Error(`${name} has a button that cannot work`);
    }
    if (git('diff', '--cached', '--name-only')) throw new Error('something was staged');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await page.eval(`for (const [key, value] of ${before}) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }
      clearStatusNote('git-taken');
      window.api.deleteProject(${id}).then(() => loadProjects())`);
    await tab('sessions');
  }
}

module.exports = { checkGitEdit };
