'use strict';

// A set of its own with `--all`: the settings of the app and of a folder. What is changed is kept
// without a button, over another view, a reload and Escape; nothing moves while lists come and while
// something is saved; each help is one line; and all of it fits, narrow and wide, dark and light.
// With real clicks and keys. Alone: npm run smoke -- --calm-settings

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { shown, newWindow, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const boat = { id: 'c5e11111-1111-4111-8111-111111111111', title: 'Paint the boat' };
// Of the window: the page of the settings has 340 less, for the list of sessions.
const SIZES = [[1920, 1080, 1], [1280, 800, 1], [960, 540, 2], [800, 600, 1], [640, 400, 2]];

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${boat.id}.jsonl`), makeTranscript({ sessionId: boat.id, cwd: run.harbor, title: boat.title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  let app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
  let page = null;
  const js = JSON.stringify;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (js(is) !== js(should)) throw new Error(`${what}: ${js(is)}, not ${js(should)}`); };
  const size = ([width, height, deviceScaleFactor]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const isOpen = shown('#settings-viewer .settings-form');
  const folder = `openSettingsViewer('project', ${js(run.harbor)})`;
  const gear = async () => {
    await page.click('#global-settings-btn', 'the gear');
    await page.waitFor('the settings', `(${isOpen}) && document.getElementById('settings-viewer').contains(document.activeElement)`);
  };
  const closed = () => page.waitFor('them to close', `!(${isOpen})`);
  const stored = (key, scope = 'global') => page.eval(`window.api.getSetting(${js(scope)}).then((all) => (all || {})[${js(key)}] ?? null)`);
  const isStored = (key, value, scope) => waitFor(`${key} to be ${value}`, async () => js(await stored(key, scope)) === js(value), 3000);
  const type = (text) => page.send('Input.insertText', { text });
  /** Where every row begins, and every control: what moved is another text. */
  const PLACES = `JSON.stringify([...document.querySelectorAll('.settings-section, .settings-field, .settings-field-control > *, .settings-more-btn')].filter((el) => el.getClientRects().length)
    .map((el) => { const box = el.getBoundingClientRect(); return [el.id || el.querySelector('[id]')?.id || el.className, Math.round(box.left), Math.round(box.top + document.getElementById('settings-viewer-body').scrollTop), Math.round(box.width), Math.round(box.height)].join(' '); }))`;
  /** What is in the second and not in the first. */
  const moved = (before, after) => { const were = new Set(JSON.parse(before)); return JSON.parse(after).filter((one) => !were.has(one)); };
  // The connection goes at once: with it the process would not end.
  const inMain = async (code) => {
    const main = await app.main();
    const { exceptionDetails: thrown } = await main.send('Runtime.evaluate', { expression: `((require) => { ${code}; })((name) => process.mainModule.require(name))` });
    main.ws.terminate();
    if (thrown) throw new Error(thrown.exception.description);
  };
  const openMore = () => page.eval(`document.querySelectorAll('.settings-more-btn[aria-expanded="false"]').forEach((el) => el.click())`);

  await check('nothing moves in the settings while lists, sizes and answers come', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', 20000);
    await size(SIZES[1]);
    // The groups stay open behind "More" from here on, so that what comes late is seen.
    await gear();
    await openMore();
    await page.escape();
    await closed();
    // From the frame in which the form is there, frame by frame.
    await page.eval(`window.smokePlaces = []; window.smokeWatch = () => {
      if (${isOpen}) { const now = ${PLACES}; if (now !== window.smokePlaces.at(-1)) window.smokePlaces.push(now); }
      if (!window.smokeStop) requestAnimationFrame(window.smokeWatch); }; requestAnimationFrame(window.smokeWatch); document.getElementById('settings-viewer-body').replaceChildren(); 0`);
    await gear();
    await page.waitFor('what comes late', `/\\d/.test(document.getElementById('sv-data-parts').textContent) && /MB at most/.test(document.getElementById('sv-log-size').textContent)
      && document.getElementById('sv-keep-text').textContent && document.getElementById('sv-program').textContent && document.getElementById('sv-current-version').textContent`, 15000);
    await sleep(1500);
    const seen = await page.eval('window.smokeStop = true; window.smokePlaces');
    if (!seen.length) throw new Error('no frame was looked at');
    if (seen.length > 1) throw new Error(`it moved ${seen.length - 1} times: ${moved(seen[0], seen.at(-1)).slice(0, 6).join(', ')}`);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a switch, a list and a number are saved as they are changed, nothing moves, and Undo takes the last one back', async () => {
    const before = await page.eval(PLACES);
    await page.click('#sv-chrome + .settings-toggle-slider', 'Chrome');
    await isStored('chrome', true);
    await page.waitFor('that it is saved', `document.getElementById('settings-said').textContent === 'Saved'`);
    same('what moved', moved(before, await page.eval(PLACES)), []);
    await page.click('#settings-undo', 'Undo');
    await isStored('chrome', null);
    same('the switch', await page.eval(`document.getElementById('sv-chrome').checked`), false);
    await page.fill('#sv-terminal-font-size', '16', 'the font size');
    if (await stored('terminalFontSize') !== null) throw new Error('it was saved before the field was left');
    await page.enter();
    await isStored('terminalFontSize', 16);
    await page.click('.settings-field:has(#sv-terminal-font-size) .settings-reset', 'Reset');
    await isStored('terminalFontSize', null);
    // A list, with the keyboard.
    await page.eval(`document.getElementById('sv-restore-startup').focus()`);
    await page.key('ArrowDown', { keyCode: 40 });
    await page.key('Tab', { keyCode: 9 });
    await isStored('restoreOnStartup', 'auto');
    await page.eval(`window._settingsSave.reset('restoreOnStartup')`);
    await isStored('restoreOnStartup', null);
  });

  await check('what is typed is kept by Escape, by a click on a session, and when the page is loaded again', async () => {
    const typeFolders = async (text) => { await page.eval(`SettingsFind.reveal('sv-add-dirs'); 0`); await page.fill('#sv-add-dirs', text, 'the folders'); };
    await typeFolders('/one');
    await page.escape();
    await closed();
    await isStored('addDirs', '/one');
    await gear();
    await typeFolders('/one, /two');
    await page.click('.sidebar-tab[data-tab="stats"]', 'another tab');
    await isStored('addDirs', '/one, /two');
    await gear();
    await typeFolders('/one, /two, /three');
    await page.eval('window.smokeOld = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !window.smokeOld', 20000);
    await isStored('addDirs', '/one, /two, /three');
    // A number that cannot be: said where it is, kept, and there again.
    await gear();
    await page.fill('#sv-terminal-font-size', '99', 'the font size');
    await page.escape();
    await page.waitFor('what is wrong', `document.querySelector('.settings-wrong')?.textContent === 'Terminal font size must be a whole number from 8 to 32.' && document.activeElement.id === 'sv-terminal-font-size'`);
    await picture();
    await page.escape();
    await closed();
    await page.eval('window.smokeOld = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && !window.smokeOld', 20000);
    await gear();
    await page.waitFor('the number and what is wrong with it', `document.getElementById('sv-terminal-font-size').value === '99' && !!document.querySelector('.settings-wrong')`);
    await page.click('.settings-field:has(#sv-terminal-font-size) .settings-label', 'its name');
    await page.fill('#sv-terminal-font-size', '', 'the font size');
    await page.enter();
    await page.waitFor('its default', `document.getElementById('sv-terminal-font-size').value === '12' && !document.querySelector('.settings-field:has(#sv-terminal-font-size) .settings-wrong') && !document.getElementById('settings-said').textContent`);
    same('what is stored', await stored('terminalFontSize'), null);
  });

  await check('a folder has the global value until it is changed there, and Reset gives it back', async () => {
    const scope = `project:${run.harbor}`;
    await page.eval(folder);
    await page.waitFor('the settings of the folder', `document.getElementById('settings-viewer-title').textContent.startsWith('Folder settings')`);
    same('the global folders', await page.eval(`document.getElementById('sv-add-dirs').value`), '/one, /two, /three');
    await page.click('#sv-worktree + .settings-toggle-slider', 'Worktree');
    await isStored('worktree', true, scope);
    await page.click('.settings-field:has(#sv-worktree) .settings-reset', 'Reset');
    await isStored('worktree', null, scope);
    await page.fill('#sv-ctx-limit', '500', 'the handoff limit');
    await page.enter();
    await waitFor('the limit in its file', () => page.eval(`window.api.readCtxLimits(${js(run.harbor)}).then(({ own }) => own.limit === 500000)`));
    await picture();
    await page.escape();
    await closed();
  });

  await check('the search finds what is behind "More", by its old name too, and the keyboard goes through it', async () => {
    await gear();
    await page.eval(`document.querySelectorAll('.settings-more-btn[aria-expanded="true"]').forEach((el) => el.click()); document.getElementById('settings-viewer-body').focus()`);
    await page.key('/', { code: 'Slash', keyCode: 191, text: '/' });
    await type('another computer undo');
    await page.waitFor('the row', shown('#sv-carry-undo'));
    await page.escape();
    await page.waitFor('it behind "More" again', `!(${shown('#sv-carry-undo')}) && document.getElementById('settings-filter').value === ''`);
    // Tab: the first setting, and "More" opens with Enter and keeps the keyboard.
    await page.eval(`document.getElementById('sv-connect-again').focus()`);
    await page.key('Tab', { keyCode: 9 });
    same('after the last usual one', await page.eval('document.activeElement.className'), 'settings-more-btn');
    await page.enter();
    await page.waitFor('the rare ones', shown('#sv-worktree-name'));
    await page.key('Tab', { keyCode: 9 });
    same('the first rare one', await page.eval('document.activeElement.id'), 'sv-worktree-name');
    const nameless = await page.eval(`[...document.querySelectorAll('#settings-viewer :is(input, select, button)')].filter((el) => {
      const by = el.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent).join('');
      return !(by || el.getAttribute('aria-label') || el.textContent.trim()); }).map((el) => el.id || el.className)`);
    same('controls without a name', nameless, []);
  });

  await check('at each size, in both looks, everything is inside, and with room each help is one line', async () => {
    await openMore();
    for (const look of ['dark', 'light']) {
      await page.eval(`window.api.mergeSetting('global', { look: ${js(look)} })`);
      for (const [name, open] of [['global', `openSettingsViewer('global')`], ['folder', folder]]) {
        for (const where of SIZES) {
          await size(where);
          await page.eval(open);
          await sleep(300);
          const wrong = await page.eval(`(() => {
            const body = document.getElementById('settings-viewer').getBoundingClientRect();
            const all = [...document.querySelectorAll('#settings-viewer-header *, .settings-form :is(input:not([type="checkbox"]), select, button, .settings-label, .settings-description, .settings-unit)')].filter((el) => el.getClientRects().length);
            return all.filter((el) => { const box = el.getBoundingClientRect(); return box.width && (box.left < body.left - 1 || box.right > innerWidth + 1); }).map((el) => 'outside: ' + (el.id || el.className))
              .concat(${where[0] >= 1280} ? [...document.querySelectorAll('.settings-description:not(.settings-late)')].filter((el) => el.getBoundingClientRect().height > 22).map((el) => 'two lines: ' + el.id) : []);
          })()`);
          same(`${name}, ${look}, ${where}`, wrong, []);
          if (name === 'global' && where === SIZES[4] && look === 'dark') await picture();
        }
      }
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
  });

  await check('two windows show the settings of a folder as they are, and not over what is typed', async () => {
    const scope = `project:${run.harbor}`;
    await page.eval(folder);
    await newWindow(page);
    const other = (await app.windows(2)).find((one) => one !== page);
    try {
      await other.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', 20000);
      await other.eval(folder);
      await other.waitFor('the settings of the folder', `document.getElementById('settings-viewer-title').textContent.startsWith('Folder settings')`);
      await page.click('#sv-chrome + .settings-toggle-slider', 'Chrome');
      await other.waitFor('the switch', `document.getElementById('sv-chrome').checked`);
      await page.waitFor('Undo', `document.getElementById('settings-undo').style.visibility === 'visible'`);
      await other.click('.settings-field:has(#sv-chrome) .settings-reset', 'Reset');
      await isStored('chrome', null, scope);
      await page.waitFor('the switch as it was, and no Undo', `!document.getElementById('sv-chrome').checked && document.getElementById('settings-undo').style.visibility === 'hidden'`);
      // One limit in each window: the file has both.
      await page.fill('#sv-ctx-limit', '600', 'the handoff limit');
      await other.fill('#sv-ctx-rearm', '90', 'Ask again after');
      await page.enter();
      await other.waitFor('the limit', `document.getElementById('sv-ctx-limit').value === '600' && document.getElementById('sv-ctx-rearm').value === '90'`);
      await other.enter();
      await waitFor('both limits in the file', () => page.eval(`window.api.readCtxLimits(${js(run.harbor)}).then(({ own }) => own.limit === 600000 && own.rearm === 90000)`));
    } finally {
      await app.closeWindow(other); // one that stays is in the way of the check after this
    }
  });

  await check('what is half typed counts for nothing while the user looks something up in another program', async () => {
    await page.eval(`openSettingsViewer('global')`);
    await page.eval(`SettingsFind.reveal('sv-pre-launch'); 0`);
    await page.fill('#sv-pre-launch', 'aws-va', 'the command');
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    // On Windows blur() gives the keyboard to nobody when the app has no other window.
    await inMain(process.platform === 'win32' ? `void (globalThis.smokeOther = new (require('electron').BrowserWindow)({ width: 300, height: 200 })).focus()` : `require('electron').BrowserWindow.getAllWindows()[0].blur()`);
    await page.waitFor('the window to lose the keyboard', '!document.hasFocus()');
    await sleep(300);
    same('what is stored', await stored('preLaunchCmd'), null);
    if (process.platform === 'win32') await inMain(`smokeOther.destroy()`);
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page.waitFor('the field to have it again', `document.hasFocus() && document.activeElement.id === 'sv-pre-launch' && document.activeElement.value === 'aws-va'`);
    await page.key('Tab', { keyCode: 9 });
    await isStored('preLaunchCmd', 'aws-va');
    await page.eval(`window._settingsSave.reset('preLaunchCmd')`);
    await isStored('preLaunchCmd', null);
  });

  await check('everything without asking is a question first, and what is typed as the app quits is there at the next start', async () => {
    await page.eval(`openSettingsViewer('global')`);
    await page.eval(`(() => { const el = document.getElementById('sv-perm-mode'); el.focus(); el.value = 'bypassPermissions'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('without asking')`);
    await picture();
    await sleep(400); // a key of before the question does not answer it
    await page.escape();
    await page.waitFor('the list as it was', `!document.querySelector('.app-dialog') && document.getElementById('sv-perm-mode').value === '' && document.activeElement.id === 'sv-perm-mode'`);
    same('what is stored', await stored('permissionMode'), null);
    await page.eval(`SettingsFind.reveal('sv-add-dirs'); 0`);
    await page.fill('#sv-add-dirs', '/typed/last', 'the folders');
    await inMain(`setImmediate(() => require('electron').app.quit())`);
    await waitFor('the app to end', () => app.exit, 15000);
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await page.waitFor('the list', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', 20000);
    await isStored('addDirs', '/typed/last');
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 180000 };
