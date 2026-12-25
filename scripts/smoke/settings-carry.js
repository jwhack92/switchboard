'use strict';

// Part of the second set (more.js): settings in a file for another computer (settings-carry.js),
// written by the dialog and read again as if it came from there: other paths, a setting that
// takes away a protection, a task. Each rule alone is in test/settings-carry.test.js.

const fs = require('fs');
const path = require('path');
const { shown } = require('./checks');

/** folders: two that the list has. outsideDir: where outside-recorder.js finds what the dialogs of the system answer. */
async function checkSettingsCarry({ page, second, folders, outsideDir, picture, look = async () => {} }) {
  const file = path.join(outsideDir, 'carried.json');
  const answer = (name) => fs.writeFileSync(path.join(outsideDir, name), file);
  const settings = async () => {
    await page.eval(`openSettingsViewer('global')`);
    await page.waitFor('the row of the export', `!!document.getElementById('sv-carry-export')?.offsetParent`);
  };
  const says = (what, text) => page.waitFor(what, `document.getElementById('sv-carry-says')?.textContent.includes(${JSON.stringify(text)})`);
  const box = (name) => `[...document.querySelectorAll('.carry-import .carry-tick')].find((el) => el.children[1].textContent === ${JSON.stringify(name)})?.querySelector('input')`;
  const everywhere = (what, code) => Promise.all([page, second].map((where) => where.waitFor(what, code)));
  const NAME = 'Carried <b>prompt</b>';

  await page.eval(`window.api.savedPrompts('save', { name: 'Stays here', text: 'as it is' })`);
  await page.eval(`window.api.savedPrompts('save', { name: 'Has a secret', text: 'use ghp_abcdefghij0123456789' })`);
  answer('save');
  answer('folder');
  await settings();
  await page.click('#sv-carry-export', 'Export…');
  await page.waitFor('what stays out', `document.querySelector('.carry-export .carry-left')?.textContent.includes('Has a secret')`);
  await look('export');
  await page.click('.carry-export .add-project-add-btn', 'Export…, in the dialog');
  await says('where it was saved', 'carried.json');
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('ghp_')) throw new Error('the token is in the file');
  const made = JSON.parse(text);
  if (!made.prompts.some((one) => one.name === 'Stays here')) throw new Error('the prompt is not in the file');

  // As it would come from another computer.
  const win = process.platform === 'win32';
  const there = (folder) => (win ? `Q:\\elsewhere\\${path.basename(folder)}` : `/elsewhere/${path.basename(folder)}`);
  const [one, two] = folders;
  fs.writeFileSync(file, JSON.stringify({
    ...made, settings: { ...made.settings, permissionMode: 'skip', visibleSessionCount: 7 }, looks: { ...made.looks, look: 'light' }, keys: { switcher: 'Ctrl+Shift+KeyX' },
    prompts: [{ name: NAME, text: 'Look at <img src=x onerror=alert(1)>', folder: there(one) }],
    groups: [{ name: 'From there', folders: [there(one), there(two), there('/x/not-here')] }], stars: { starred: [there(two)], order: [] }, folders: [],
    schedules: [{ name: 'Carried task', folder: there(one), prompt: 'count the boats', every: 'hour', atMinute: 0 }],
  }));
  await page.click('#sv-carry-import', 'Import…');
  await page.waitFor('what would change', shown('.carry-import .carry-item'));
  // Since Electron 43 a dialog begins in Downloads when nobody says where (file-dialogs.js).
  const importing = fs.readFileSync(path.join(outsideDir, 'log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line)).filter((one) => one.what === 'open dialog').at(-1);
  if (importing?.defaultPath !== outsideDir) throw new Error(`the import began in ${importing?.defaultPath}, not where the export went`);
  if (await page.eval('!!document.querySelector(".carry-import b, .carry-import img")')) throw new Error('a name became HTML');
  const inputs = await page.eval(`[...document.querySelectorAll('.carry-import tbody input')].map((el) => el.value)`);
  if (JSON.stringify([...inputs].sort()) !== JSON.stringify(['', one, two].sort())) throw new Error(`the folders were guessed as ${JSON.stringify(inputs)}`);
  if (await page.eval(`${box('Permission mode')}.checked`)) throw new Error('to skip the permissions is ticked at first');
  if (!await page.eval(`${box('Look')}.checked`)) throw new Error('the look is not ticked');
  await picture();
  await look('import');

  // The keyboard: it stays in the dialog, and Esc closes that and not the settings.
  await page.escape();
  await page.waitFor('the dialog to close alone', `!document.querySelector('.carry-import') && (${shown('#sv-carry-import')})`);
  await page.click('#sv-carry-import', 'Import…');
  await page.waitFor('it again', shown('.carry-import .carry-item'));
  await page.click('.carry-import .add-project-add-btn', 'Import');
  await says('what was imported', 'switched off until you turn it on');
  await everywhere('the group', `[...document.querySelectorAll('#sidebar-content .folder-group-name')].some((el) => el.textContent === 'From there')`);
  await everywhere('the key', `AppKeys.label('switcher') === 'Ctrl+Shift+X'`);
  await everywhere('the look', `matchMedia('(prefers-color-scheme: light)').matches`);
  await page.waitFor('the form with the new look', `document.getElementById('sv-look').value === 'light' && !document.getElementById('sv-carry-undo').disabled && document.activeElement.id === 'sv-carry-import'`);
  await page.waitFor('the words about it in view', `(() => { const box = document.getElementById('sv-carry-says').getBoundingClientRect(); return box.height > 0 && box.top > 0 && box.bottom < innerHeight; })()`);
  const now = () => page.eval(`Promise.all([window.api.savedPrompts('list'), window.api.getSetting('global'), window.api.listSchedules()])
    .then(([prompts, global, tasks]) => ({ prompts: prompts.map((one) => one.name), skip: !!global.dangerouslySkipPermissions, task: (tasks.schedules || tasks).find((one) => one.name === 'Carried task') || null }))`);
  const after = await now();
  if (!after.prompts.includes(NAME) || !after.prompts.includes('Stays here')) throw new Error(`the prompts are ${after.prompts}`);
  if (after.skip || after.task?.enabled !== false) throw new Error(`more was written than was ticked: ${JSON.stringify(after)}`);
  await look('imported');

  await page.eval(`SettingsFind.reveal('sv-carry-undo'); 0`);
  await page.click('#sv-carry-undo', 'Undo');
  await says('that it was undone', 'Everything is as it was before');
  await everywhere('no group', `![...document.querySelectorAll('#sidebar-content .folder-group-name')].some((el) => el.textContent === 'From there')`);
  await everywhere('the old key', `AppKeys.label('switcher') === 'Ctrl+Shift+P'`);
  await everywhere('the old look', `!matchMedia('(prefers-color-scheme: light)').matches`);
  const undone = await now();
  if (undone.prompts.includes(NAME) || undone.task) throw new Error(`something is left: ${JSON.stringify(undone)}`);

  fs.writeFileSync(file, '{"app":"Switchboard","kind":"settings","version":99}');
  await page.click('#sv-carry-import', 'Import…');
  await says('why not', 'from a newer Switchboard');
  for (const name of ['save', 'folder']) fs.unlinkSync(path.join(outsideDir, name));
  await page.eval(`window.api.savedPrompts('list').then((all) => Promise.all(all.filter((one) => ['Stays here', 'Has a secret'].includes(one.name)).map((one) => window.api.savedPrompts('remove', one.id))))`);
  await page.click('#settings-close', 'Close');
  await page.waitFor('the settings to close', `!(${shown('#settings-viewer')})`);
}

module.exports = { checkSettingsCarry };
