'use strict';
// Part of the first set (run.js): the editor's bundle is loaded by the first file
// and not by the window (public/editor-load.js). A slow disk is played by holding
// the script back. Has to run before anything else in the window opens a file.

const fs = require('fs');
const path = require('path');
const { waitFor } = require('./app');
const { shown } = require('./checks');

const HELD_MS = 1200;

/** folder: the one of the session on screen. */
async function checkEditor({ page, folder, picture }) {
  if (await page.eval('!!window.createEditableViewer')) throw new Error('the window has loaded the editor, and nothing needed it yet');
  const file = path.join(folder, 'late.txt');
  fs.writeFileSync(file, 'moored\n');
  await page.eval(`(() => {
    const { head } = document;
    head.append = (script) => { delete head.append; setTimeout(() => head.append(script), ${HELD_MS}); };
    document.activeElement.blur(); // or the letters belong to the terminal
    void openFileInPanel(activeSessionId, ${JSON.stringify(file)}, { line: 1 });
  })()`);
  await page.waitFor('the panel to say that it waits', `(${shown('#file-panel-message')}) && document.getElementById('file-panel-message').textContent.includes('The editor is loading')`);
  await picture();
  for (const ch of 'un') await page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
  await page.waitFor('the file, with the letters typed meanwhile', `(${shown('#file-panel-viewer')}) && fpViewerPanel.getContent() === 'unmoored\\n'`);
  await page.eval('fpViewerPanel._save()');
  await waitFor('the file to be saved', () => fs.readFileSync(file, 'utf8') === 'unmoored\n');
  if (await page.eval('document.querySelectorAll(\'script[src="codemirror-bundle.js"]\').length') !== 1) throw new Error('the editor was loaded more than once');
  await page.click('#file-panel-viewer .fp-close-btn', 'Close');
  await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
  await page.eval(`filePanelState.get(activeSessionId).tabs.tabs.forEach((tab) => closeTab(tab))`);
  fs.rmSync(file);
}

module.exports = { checkEditor };
