'use strict';

// The third set of checks, with `--all`: the app on a computer where nobody has
// used Claude Code yet. A home without sessions, and one folder to add.

const fs = require('fs');
const path = require('path');
const { App } = require('./app');
const { shown, programOf, says, hasKeyboard, createChecks } = require('./checks');

const button = (id) => `#placeholder .first-start-btn[data-action="${id}"]`;

async function runChecks(run, out, results) {
  let page = null;
  let app = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));

  await check('a first start says what to do', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await page.waitFor('the button for a folder', shown(button('folder')), 15000);
    // The stand-in is there, so this is not the page for a computer without Claude Code.
    if (!await page.eval('window.api.findClaude()')) throw new Error('claude was not found');
    if (await page.eval(shown(button('install')))) throw new Error('it says that Claude Code is missing');
    await picture();
  });

  await check('every view without content has words and a button', async () => {
    await page.click('.sidebar-tab[data-tab="projects"]', 'the tab Projects');
    await page.waitFor('a way to add a folder among the projects', `${shown('#overview-viewer .overview-empty button')} && document.querySelector('.overview-empty').textContent.startsWith('No projects yet')`);
    await tab('memory');
    for (const [name, title] of [['all', 'No notes yet'], ['plan', 'No plans yet']]) {
      await page.click(`#note-kinds [data-kind="${name}"]`, name);
      await page.waitFor(`the words of ${name}`, `document.getElementById('placeholder').textContent.includes('${title}')`);
      await page.waitFor(`the button in ${name}`, shown(button('folder')));
    }
    // Behind another page it is not there for Tab either.
    const seen = 'getComputedStyle(document.getElementById("placeholder")).visibility';
    await tab('stats');
    await page.waitFor('the first page to be hidden behind Stats', `document.getElementById('stats-viewer').checkVisibility() && ${seen} === 'hidden'`);
    await tab('sessions');
    await page.waitFor('the first page to be there again', `${seen} === 'visible'`);
    await page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });
    await page.waitFor('the words of the empty grid', shown('#grid-empty .first-start-btn'));
    await page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });
    await page.waitFor('the first page again', shown(button('folder')));
  });

  await check('the buttons of the first page take the mouse', async () => {
    await page.click(button('folder'), 'the button for a folder');
    await page.waitFor('the dialog', 'document.activeElement.id === "add-project-path"');
    await page.escape();
    await page.waitFor('the dialog to close', '!document.getElementById("add-project-path")');
  });

  await check('from the first button to the first session, with the keyboard', async () => {
    await page.tabTo(button('folder'), 'the button for a folder');
    await page.enter();
    await page.waitFor('the dialog', 'document.activeElement.id === "add-project-path"');
    await page.send('Input.insertText', { text: path.join(run.harbor, 'nowhere') });
    await page.enter();
    await page.waitFor('the reason', 'document.getElementById("add-project-error").textContent === "There is no folder at this path."');
    await page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
    await page.send('Input.insertText', { text: run.harbor });
    await page.enter();
    const id = await page.waitFor('the first session', 'activeSessionId');
    await programOf(run, id);
    await says(page, id, 'stand-in ready');
    await hasKeyboard(page, id);
    // Nobody has the hook here, and what only works with it is no button.
    await page.waitFor('a header without Hand off and Ultracode', `(${shown('#session-files-btn')}) && !(${shown('#handoff-primary-btn')}) && !(${shown('#handoff-ultracode-btn')})`);
  });

  await check('Help answers a question as somebody asks it', async () => {
    await page.click('#help-btn', 'Help');
    await page.fill('.help-search', 'How do I see what a session changed?', 'the search of Help');
    await page.waitFor('the answer', `[...document.querySelectorAll('.help-row:not([hidden]) .help-where')].some((el) => el.textContent === 'Changed files in the terminal header')`);
    await picture();
    await page.escape();
    await page.escape();
    await page.waitFor('Help to close', '!window.Help.isOpen()');
  });

  // The last one: from here on the stand-in is another program.
  await check('a claude that is too old says how to update it', async () => {
    const before = await page.eval('activeSessionId');
    fs.writeFileSync(path.join(run.bin, 'claude'), `#!/bin/sh\necho "error: unknown option '--session-id'" >&2\nexit 1\n`, { mode: 0o755 });
    if (process.platform === 'win32') fs.writeFileSync(path.join(run.bin, 'claude.cmd'), `@echo error: unknown option '--session-id'>&2\r\n@exit /b 1\r\n`);
    await page.click('.project-header .project-new-btn', 'the + of the folder');
    await page.click('.new-session-popover .popover-option', 'Claude, the first choice');
    const id = await page.waitFor('the second session', `activeSessionId !== ${JSON.stringify(before)} && activeSessionId`);
    await says(page, id, 'claude update');
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill: () => {}, runChecks, totalMs: 60000 };
