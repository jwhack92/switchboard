'use strict';

// The third set of checks, with `--all`: the app on a computer where nobody has
// used Claude Code yet. A home without sessions, and one folder to add.

const path = require('path');
const { App } = require('./app');
const { shown, programOf, says, hasKeyboard, createChecks } = require('./checks');

const button = (id) => `#placeholder .first-start-btn[data-action="${id}"]`;

async function runChecks(run, out, results) {
  let page = null;
  let app = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const tab = (name) => page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`);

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
    for (const [name, id] of [['projects', 'project'], ['plans', 'folder'], ['memory', 'folder']]) {
      await tab(name);
      await page.waitFor(`the button in ${name}`, shown(button(id)));
    }
    await tab('sessions');
    await page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });
    await page.waitFor('the words of the empty grid', shown('#grid-empty .first-start-btn'));
    await page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });
    await page.waitFor('the first page again', shown(button('folder')));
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
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill: () => {}, runChecks, totalMs: 60000 };
