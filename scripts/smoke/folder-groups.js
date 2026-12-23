'use strict';

// Part of the second set (more.js): groups of folders (folder-groups.js), kept by
// main and told to every window. Each rule of the list alone is in
// test/folder-groups.test.js and the stand-in scenario `groups`.

const { row, shown, choose } = require('./checks');

const GROUP = '#sidebar-content .folder-group';
const HEAD = `${GROUP} > .folder-group-header`;
const both = (page, second, what, code) => Promise.all([page, second].map((where) => where.waitFor(what, code)));

/** folders: two of them. asks, quiet: a session in the second and in the first. */
async function checkFolderGroups({ page, second, open, picture, headerOf, folders, asks, quiet }) {
  await open(asks);
  await open(quiet);
  const holds = (n) => `document.querySelectorAll('${GROUP} .project-group').length === ${n}`;
  const inBox = async (folder) => {
    await page.click(`${await headerOf(folder)} .project-more-btn`, 'the menu of the folder');
    await choose(page, 'Group…');
    await page.waitFor('the box', shown('.folder-group-dialog'));
  };
  await inBox(folders[0]);
  await page.fill('#folder-group-new', 'Harbor <b>apps</b>', 'the name');
  await page.enter();
  await both(page, second, 'the group with its first folder', `(${holds(1)}) && document.querySelector('${HEAD} .folder-group-name').textContent === 'Harbor <b>apps</b>'`);
  await inBox(folders[1]);
  await picture();
  await page.enter();    // the keyboard is on the only group there is
  await both(page, second, 'both folders in it', holds(2));

  // Folded in one window it is folded in both, and says that something in it asks.
  await page.click(`${HEAD} .folder-group-name`, 'the header');
  await both(page, second, 'it to be folded', `document.querySelector('${HEAD}').classList.contains('collapsed') && !(${shown(row(asks))})`);
  await page.eval(`window.api.sendInput(${JSON.stringify(asks.id)}, 'permit\\r')`);
  await both(page, second, 'the question on the header', `document.querySelector('${HEAD} .folder-group-alarm.attention')?.textContent === '◆ 1'`);
  await picture();
  await page.eval(`window.api.sendInput(${JSON.stringify(asks.id)}, '1')`);
  await both(page, second, 'the question to be answered', `!document.querySelector('${HEAD} .folder-group-alarm')`);

  await page.eval(`document.querySelector('${HEAD}').focus({ focusVisible: true })`);
  await page.key('F10', { keyCode: 121, modifiers: 8 });
  await choose(page, 'Take the group apart');
  await both(page, second, 'no group, and the folders still there', `!document.querySelector('${GROUP}') && (${shown(row(asks))}) && (${shown(row(quiet))})`);
  await page.click('#status-bar-note button', 'Undo');
  await both(page, second, 'the group again', `(${holds(2)}) && document.querySelector('${HEAD}').classList.contains('collapsed')`);
  await page.eval(`FolderGroups.dissolve(FolderGroups.all()[0].id)`);
  await both(page, second, 'no group', `!document.querySelector('${GROUP}')`);
}

module.exports = { checkFolderGroups };
