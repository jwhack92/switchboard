'use strict';

// Finding a setting in the real page: the filter and its keys, the list of groups, the
// marks, and the quick switcher. Called by run.js, in its app, with a session behind it.

const { shown } = require('./checks');

async function checkSettings({ page, project, picture }) {
  const isOpen = shown('#settings-viewer');
  const has = (id) => `document.activeElement?.id === ${JSON.stringify(id)}`;
  const type = (text) => page.send('Input.insertText', { text });
  const slash = () => page.key('/', { code: 'Slash', keyCode: 191, text: '/' });
  const found = `[...document.querySelectorAll('.settings-field')].filter((row) => row.checkVisibility()).map((row) => row.querySelector('.settings-label').textContent).join()`;
  const expect = async (what, expression, wanted) => {
    const got = await page.eval(expression);
    if (got !== wanted) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
  };
  const mark = (id) => `(() => { const row = document.getElementById(${JSON.stringify(id)}).closest('.settings-field'); return row.classList.contains('is-marked') ? row.querySelector('.settings-mark-text').textContent : ''; })()`;
  const open = async () => {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the settings', `(${isOpen}) && !!document.querySelector('.settings-group-btn')
      && document.getElementById('settings-viewer').contains(document.activeElement)`); // else a key goes to what was there before
  };
  const stored = `window.api.getSetting('global').then((all) => 'terminalFontSize' in (all || {}) ? all.terminalFontSize : 'none')`;

  // The keys.
  await open();
  await slash();
  await page.waitFor('the filter to have the keyboard', has('settings-filter'));
  await type('badge');
  await page.waitFor('what is called a badge', `${found} === 'Count on the taskbar button'`);
  await picture();
  await page.enter();
  await page.waitFor('the first one found to have the keyboard', has('sv-taskbarCount'));
  await page.escape();
  await page.waitFor('the filter to be empty', `document.getElementById('settings-filter').value === '' && ${found}.includes('Permission mode')`);
  if (!await page.eval(isOpen)) throw new Error('the first Escape closed the settings');
  await expect('the keyboard after it', has('sv-taskbarCount'), true);
  await page.key('f', { code: 'KeyF', keyCode: 70, modifiers: 2 });
  await page.waitFor('the filter after Ctrl+F', has('settings-filter'));
  await type('scratch'); // in no setting, but the name of a key
  await page.waitFor('the keys that are found', `[...document.querySelectorAll('.ks-row')].some((row) => row.checkVisibility())`);
  await page.escape();
  await page.escape();
  await page.waitFor('the settings to close', `!(${isOpen})`);

  // A refusal is in view, for a key and for a number, wherever the page stood.
  const inView = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el?.textContent) return false;
    const at = el.getBoundingClientRect(), page = document.getElementById('settings-viewer-body').getBoundingClientRect();
    return at.height > 0 && at.top >= page.top && at.bottom <= page.bottom; })()`;
  await open();
  await page.eval(`document.querySelector('#ks-row-switcher').scrollIntoView({ block: 'end' }); document.querySelector('#ks-row-switcher .ks-main').click()`);
  await page.key('C', { code: 'KeyC', keyCode: 67, modifiers: 2 });
  await page.waitFor('why the key cannot be used, in view', inView('#ks-row-switcher .ks-say'));
  await picture();
  await page.escape();
  await page.fill('#sv-terminal-font-size', '99', 'the font size');
  await page.eval(`document.getElementById('settings-viewer-body').scrollTop = 1e6`);
  await page.click('#settings-close', 'Close');
  await page.waitFor('what is wrong with the number, in view', inView('.settings-field:has(#sv-terminal-font-size) .settings-wrong'));
  await expect('the keyboard at the number', has('sv-terminal-font-size'), true);
  await page.click('.settings-field:has(#sv-terminal-font-size) .settings-label', 'its name');
  await page.fill('#sv-terminal-font-size', '', 'the font size');
  await page.click('#settings-close', 'Close');
  await page.waitFor('the settings to close', `!(${isOpen})`);

  // The groups.
  const at = `document.querySelector('.settings-group-btn[aria-current]')?.textContent`;
  await open();
  await expect('the group at the top', at, 'New sessions');
  await expect('the order of the groups', `[...document.querySelectorAll('.settings-group-btn')].map((el) => el.textContent).join()`,
    'New sessions,Appearance,Sessions,List and folders,Notifications,Voice,Keys,Updates and data');
  await page.eval(`[...document.querySelectorAll('.settings-group-btn')].find((el) => el.textContent === 'Voice').id = 'smoke-group'`);
  await page.click('#smoke-group', 'the group Voice');
  await page.waitFor('the group Voice', `${at} === 'Voice' && document.activeElement.textContent === 'Voice'`);
  await page.eval(`document.getElementById('settings-viewer-body').scrollTop = 1e6`);
  await page.waitFor('the last group at the end', `${at} === 'Updates and data'`);

  // What was typed is saved by Escape, and a default comes back without a trace in the store.
  const close = async () => { await page.click('#settings-close', 'Close'); await page.waitFor('them to be saved and closed', `!(${isOpen})`); };
  await page.fill('#sv-terminal-font-size', '15', 'the font size');
  await page.escape();
  await page.waitFor('them to be saved and closed', `!(${isOpen})`);
  await expect('the stored size', stored, 15);
  await open();
  await page.click('#sv-show-changed', 'Show only those');
  await page.waitFor('only what is changed', `${found} === 'Terminal font size'`);
  await expect('the mark', mark('sv-terminal-font-size'), 'Changed. Default: 12 px');
  await page.click('.settings-field:has(#sv-terminal-font-size) .settings-reset', 'Reset');
  await expect('the mark after Reset', mark('sv-terminal-font-size'), '');
  await expect('the keyboard after Reset', has('sv-terminal-font-size'), true);
  await close();
  await expect('the stored size after Reset', stored, 'none');
  await page.waitFor('the terminals to follow', 'openSessions.size === 0 || [...openSessions.values()][0].terminal.options.fontSize === 12');

  // A project, and what the global settings have to do with it.
  await page.eval(`openSettingsViewer('project', ${JSON.stringify(project)})`);
  await page.waitFor('the settings of the folder', "document.getElementById('settings-viewer-title').textContent.startsWith('Folder settings')");
  await expect('a value of the global settings', `${mark('sv-chrome')} + document.getElementById('sv-chrome').checked`, 'false');
  await page.click('#sv-chrome + .settings-toggle-slider', 'Chrome');
  await expect('a value of its own', mark('sv-chrome'), 'Set for this folder. Global: Off');
  await page.click('.settings-field:has(#sv-chrome) .settings-reset', 'Reset');
  await expect('the value of the global settings again', `${mark('sv-chrome')} + document.getElementById('sv-chrome').checked`, 'false');
  await slash();
  await type('theme');
  await page.waitFor('where that is', `document.querySelector('.settings-nothing').textContent.match(/In Global settings: .*Terminal theme/) !== null`);

  // The quick switcher, over all that.
  await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  await page.waitFor('the quick switcher', shown('.quick-switch'));
  await type('terminal theme');
  await page.waitFor('the setting in it', `document.querySelector('.quick-switch-row.selected.is-setting')?.textContent.includes('Terminal theme')`);
  await page.enter();
  await page.waitFor('the setting', has('sv-terminal-theme'));
  await page.escape();
  await page.waitFor('the settings to close at the end', `!(${isOpen})`);
}

module.exports = { checkSettings };
