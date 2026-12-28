'use strict';
// Part of the second set (more.js): names of files in plain text are links in a
// preview, in the editor and in the message history, with the mouse and the
// keyboard. Which kinds of names is tested in test/reference-lines.test.js.

const fs = require('fs');
const path = require('path');
const { shown, viewMessages, hasKeyboard, openOlder } = require('./checks');
const { appendTurn } = require('./transcripts');

const NOTE = ['# Moorings', '', 'The ropes are counted in ropes/count.js, line 7, and `ropes/count.js:3` has the sum.', '',
  '```', 'Error: too few', '    at count (ropes/count.js:5:3)', 'ropes/gone.js:1: no such file', '```', ''].join('\n');

/** harbor: the folder of `session`, whose row is on screen. */
async function checkTextLinks({ page, run, harbor, session, open, picture }) {
  const code = path.join(harbor, 'ropes', 'count.js');
  const note = path.join(harbor, 'moorings.md');
  const log = path.join(harbor, 'ropes', 'today.log');
  fs.mkdirSync(path.dirname(code), { recursive: true });
  fs.writeFileSync(code, Array.from({ length: 20 }, (_, i) => `const rope${i + 1} = ${i + 1};`).join('\n'));
  fs.writeFileSync(note, NOTE);
  fs.writeFileSync(log, 'INFO begun\nERROR ropes/count.js:11 is short\n');
  const linksIn = (where) => `[...document.querySelectorAll('${where} .file-ref')].filter((el) => el.offsetParent).map((el) => el.textContent + ' ' + el.title.split(/[\\\\/]/).at(-1)).join('|')`;
  const atLine = (where, line) => page.waitFor(`line ${line} of the file`, `(() => {
    const viewer = document.querySelector('${where}');
    return !!viewer?.offsetParent && viewer.querySelector('.cm-activeLine')?.textContent === 'const rope${line} = ${line};';
  })()`);
  try {
    await open(session);
    // In the terminal: blue without the pointer on it, and a click there opens it (public/link-colors.js).
    const terminal = `window._openSessions.get(${JSON.stringify(session.id)}).terminal`;
    const blue = `(() => {
      const { buffer: { active }, options, _core } = ${terminal};
      return [..._core._decorationService.decorations].filter((one) => one.options.foregroundColor === options.theme.blue).map(({ marker, options: { x, width } }) => ({ x, y: marker.line - active.viewportY,
        text: active.getLine(marker.line).translateToString(false, x, x + width) })).filter((one) => one.text.startsWith('ropes/'));
    })()`;
    await page.eval(`${terminal}.write('\\r\\nThe sum is in ropes/count.js:9, not in ropes/gone.js.\\r\\n')`);
    await page.waitFor('the name in the terminal to be blue', `${blue}.map((one) => one.text).join() === 'ropes/count.js:9'`);
    await picture();
    const spot = await page.eval(`(() => {
      const [{ x, y }] = ${blue}, { element, cols, rows } = ${terminal}, box = element.querySelector('.xterm-screen').getBoundingClientRect();
      return { x: box.left + (x + 2.5) * box.width / cols, y: box.top + (y + 0.5) * box.height / rows };
    })()`);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot });
    await page.waitFor('the link under the pointer', `${terminal}._core.linkifier.currentLink?.link.text === 'ropes/count.js:9'`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 });
    await atLine('#file-panel-viewer', 9);

    await page.eval(`openFileInPanel(${JSON.stringify(session.id)}, ${JSON.stringify(note)}, { anchor: 'moorings' })`);
    const inNote = '#file-panel-viewer .markdown-preview';
    await page.waitFor('the names in the text to be links', `${linksIn(inNote)} === 'ropes/count.js count.js:7:1|ropes/count.js:3 count.js:3:1|ropes/count.js:5:3 count.js:5:3'`);
    await picture();
    await page.eval(`document.querySelector('${inNote} span.file-ref').focus()`);
    await page.enter();
    await atLine('#file-panel-viewer', 7);
    await page.click('#file-panel-viewer .viewer-back-btn', 'Back');
    await page.waitFor('the note again', shown(inNote));
    await page.click(`${inNote} pre .file-ref`, 'the name in the code block');
    await atLine('#file-panel-viewer', 5);

    // In the editor: Ctrl+click on a name, and F12 with the cursor in it.
    const openLog = async () => {
      await page.eval(`openFileInPanel(${JSON.stringify(session.id)}, ${JSON.stringify(log)}, { line: 2, column: 8 })`);
      await page.waitFor('the log', "document.querySelector('#file-panel-viewer .cm-activeLine')?.textContent.startsWith('ERROR')");
    };
    await openLog();
    await page.eval("document.querySelector('#file-panel-viewer .cm-content').focus()");
    await page.key('F12', { keyCode: 123 });
    await atLine('#file-panel-viewer', 11);
    await openLog();
    const at = await page.eval('(() => { const { left, top, bottom } = fpViewerPanel.editorView.coordsAtPos(fpViewerPanel.editorView.state.doc.line(2).from + 9); return { x: left + 2, y: (top + bottom) / 2 }; })()');
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1, modifiers: process.platform === 'darwin' ? 4 : 2 });
    await atLine('#file-panel-viewer', 11);

    appendTurn(run.home, run, session, [], 'toolu_smoke_links', 'done', 'I counted them in ropes/count.js:9.');
    await openOlder(page);
    await viewMessages(page, session);
    const said = '#jsonl-viewer-body .jsonl-text span.file-ref';
    await page.waitFor('the name in the message to be a link', `document.querySelector('${said}')?.textContent === 'ropes/count.js:9'`);
    await page.click(said, 'the name in the message');
    await atLine('#jsonl-file-drawer', 9);
    await page.escape();
    await page.waitFor('the file to close', `!(${shown('#jsonl-file-drawer')})`);

    // Names without a folder, which the end of the sentence names. The workbook is not clicked: that starts another program.
    const folder = path.join(harbor, 'ropes', 'reports');
    fs.mkdirSync(folder);
    for (const name of ['TALLY.md', 'Known knots by pier.xlsx']) fs.writeFileSync(path.join(folder, name), '# Tally of the ropes\n');
    appendTurn(run.home, run, session, [], 'toolu_smoke_names', 'done', `I updated TALLY.md and Known knots by pier.xlsx, both in ${folder}. The sums are the same.`);
    await openOlder(page);
    await viewMessages(page, session);
    const names = `[...document.querySelectorAll('${said}')].filter((el) => el.title.includes('reports')).map((el) => el.textContent + ' ' + el.title.split(/[\\\\/]/).at(-1)).slice(0, 2).join('|')`;
    await page.waitFor('both names to lead into that folder', `${names} === 'TALLY.md TALLY.md|Known knots by pier.xlsx Known knots by pier.xlsx'`);
    await page.eval(`[...document.querySelectorAll('${said}')].find((el) => el.textContent === 'TALLY.md').setAttribute('data-smoke', 'tally')`);
    await page.click('[data-smoke="tally"]', 'the report');
    await page.waitFor('the report beside the message', `document.querySelector('#jsonl-file-drawer')?.textContent.includes('Tally of the ropes')`);
    await page.escape();
    await page.waitFor('the report to close', `!(${shown('#jsonl-file-drawer')})`);
  } finally {
    await page.eval(`filePanelState.get(${JSON.stringify(session.id)})?.tabs.tabs.slice().forEach((tab) => closeTab(tab))`).catch(() => {});
    fs.rmSync(path.dirname(code), { recursive: true, force: true });
    fs.rmSync(note, { force: true });
  }
}

module.exports = { checkTextLinks };
