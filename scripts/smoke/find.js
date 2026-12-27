'use strict';
// Part of the second set (more.js): find in the files of a folder, in the Files
// panel next to a terminal and in the Files tab of a project. The real thread,
// the real git and the real keyboard; what is found is tested in test/find-in-files.test.js.

const fs = require('fs');
const path = require('path');
const { shown, hasKeyboard, openOlder } = require('./checks');

const FILES = {
  'src/tide.js': 'const tide = 3;\n// The lantern is lit.\nmodule.exports = { tide };\n',
  'src/deep/page.html': '<p>no</p>\n<p>A lantern, once more.</p>\n',
  '-lantern.txt': 'nothing\n',
};

function put(folder) {
  for (const [name, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), text);
  }
}

/** harbor: the folder of `session`, a repository. The project on the page has a folder of its own, which is none. */
async function checkFind({ page, harbor, session, open, tab, picture }) {
  const folders = [harbor, await page.eval('cachedProjectTree.projects[0].root')];
  folders.forEach(put);
  const rows = (kind) => `[...document.querySelectorAll('.ff-${kind}')].filter((el) => el.offsetParent).map((el) => el.textContent)`;
  const found = async () => {
    await page.waitFor('the names and the lines', `(${rows('file')}).length === 1 && (${rows('line')}).length === 2 && document.querySelector('.ff-status').textContent.startsWith('1 file by name, 2 lines in 2 files.')`);
    const [name] = await page.eval(rows('file'));
    if (name !== '-lantern.txt') throw new Error(`named: ${name}`);
  };
  // The match is the selection of the editor, and the keyboard is still in the field.
  const marked = (what, where, title) => page.waitFor(what, `(() => {
    const inList = () => {
      const list = document.querySelector('.ff-list').getBoundingClientRect(), row = document.querySelector('.ff-row.selected').getBoundingClientRect();
      return row.height > 0 && row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
    };
    const viewer = document.querySelector(${JSON.stringify(where)});
    const at = viewer?.querySelector('.cm-activeLine')?.textContent || '';
    return !!viewer?.offsetParent && viewer.querySelector('.viewer-toolbar-title').textContent.includes(${JSON.stringify(title)})
      && at.includes('lantern') && !!viewer.querySelector('.cm-selectionBackground') && document.activeElement.matches('.ff-input') && inList();
  })()`);
  const down = () => page.key('ArrowDown', { keyCode: 40 });
  const ctrlF = () => page.key('f', { code: 'KeyF', keyCode: 70, modifiers: process.platform === 'darwin' ? 4 : 2 });
  try {
    await open(session);
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the list with the keyboard', 'document.activeElement.matches(".file-browser-list") && document.activeElement.textContent.includes("README.md")');
    // Up, above the folder of the session, and down again.
    const chosen = '#file-panel-browser .fb-selected .file-browser-name';
    await page.click('#file-panel-browser .viewer-up-btn', 'Up');
    await page.waitFor('the folder it came from, chosen', `document.activeElement.matches(".file-browser-list") && document.querySelector('${chosen}')?.textContent === ${JSON.stringify(path.basename(harbor))}`);
    await page.enter();
    await page.waitFor('the list of the folder again', 'document.activeElement.matches(".file-browser-list") && document.activeElement.textContent.includes("README.md")');
    // Main sees a file that comes, and the list has it.
    const late = path.join(harbor, 'late-lamp.txt');
    fs.writeFileSync(late, '');
    try {
      await page.waitFor('the new file in the list', 'document.querySelector(".file-browser-list").textContent.includes("late-lamp.txt")');
    } finally { fs.rmSync(late, { force: true }); }
    await ctrlF();
    await page.waitFor('the field to have the keyboard', 'document.activeElement.matches(".ff-input")');
    await page.send('Input.insertText', { text: 'lantern' });
    await found();
    await down();
    await down();
    await page.enter();
    await marked('the first line, marked', '#file-panel-viewer', 'page.html');
    await down();
    await page.enter();
    await marked('the next one', '#file-panel-viewer', 'tide.js');
    await picture();
    await page.escape();
    await page.waitFor('the list to go', `!(${shown('.ff-list')}) && (${shown('#file-panel-viewer')})`);
    await page.click('.fp-files-btn', 'Files, to close');
    await openOlder(page);
    await page.click(`.session-item[data-session-id="${session.id}"] .session-summary`, 'the row of the session');
    await hasKeyboard(page, session.id, 'after the search');

    await tab('projects');
    await page.click('.ws-tab[data-tab="files"]', 'the tab Files');
    await page.fill('.ws-files .ff-input', 'lantern', 'the field over the files');
    await found();
    await down();
    await down();
    await page.enter();
    await marked('the line beside the list', '#ws-editor', 'tide.js');
    // The page is drawn again whenever a session does something.
    await page.eval('renderFilesTab(selectedProject(), document.getElementById("ws-body"))');
    await marked('all of it after the page was drawn again', '#ws-editor', 'tide.js');
    await page.escape();
    await page.click('.ws-tab[data-tab="git"]', 'the tab Git, where the next checks begin');
    await tab('sessions');
  } finally {
    for (const folder of folders) for (const name of ['src', '-lantern.txt']) fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  }
}

module.exports = { checkFind };
