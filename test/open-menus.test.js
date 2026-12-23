'use strict';
// The menu of the + buttons (public/dialogs.js) with its keys, and closing the
// small menus when something opens over the page (public/open-menus.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { layerKeys } = require('../test-support/layer-keys');

const SOURCE = [
  cut('public/menu-keys.js', 'function holdMenuKeys('),
  cut('public/dialogs.js', 'function showNewSessionPopover(', 'async function launchTerminalSession('),
  cut('public/open-menus.js', 'function closeOpenMenus('),
].join('\n');

function boot() {
  const page = keyPage();
  const calls = [];
  page.globals.window.RecentFiles = { close: () => calls.push('recent files') };
  page.globals.window.SidebarDetails = { close: () => calls.push('details') };
  const app = load(SOURCE, {
    file: 'public/dialogs.js',
    globals: {
      ...page.globals, ...layerKeys(), setTimeout: (cb) => cb(), ICONS: { claude: () => '', cloud: () => '' }, PICONS: { fork: () => '' },
      ignoreHeldKey() {}, restoreFocusAfterAppDialog: (previous) => previous.focus(),
      closeContextMenu: () => calls.push('context'), closeTaskPopover: () => calls.push('tasks'), closeMoveMenu: () => calls.push('move'),
      launchTerminalSession: () => calls.push('terminal'),
    },
  });
  const button = page.make('button', { text: '+' });
  button.matches = (list) => list.includes('button:focus-visible'); // the page knows no pseudo-classes
  button.focus();
  app.showNewSessionPopover({ projectPath: '/work/p' }, button);
  const at = () => page.document.querySelectorAll('.popover-option').indexOf(page.document.activeElement);
  return { ...page, app, calls, button, at, menu: () => page.document.querySelector('.new-session-popover') };
}

test('the menu of a + button is gone through with the arrows, and one key moves one step', () => {
  const { press, at, calls, menu, document } = boot();
  assert.equal(at(), 0);
  press('ArrowDown');
  assert.equal(at(), 1);
  press('ArrowUp');
  press('ArrowUp');
  assert.equal(at(), document.querySelectorAll('.popover-option').length - 1);
  press('Enter');
  assert.deepEqual(calls, ['terminal']);
  assert.equal(menu(), null);
});

test('Escape closes it and goes back to the button, and nothing behind hears that key', () => {
  const { press, menu, button, document } = boot();
  const heard = [];
  document.addEventListener('keydown', (e) => heard.push(e.key));
  press('Escape');
  assert.equal(menu(), null);
  assert.equal(document.activeElement, button);
  press('Escape');
  assert.deepEqual(heard, ['Escape'], 'only the second one: a menu that is gone keeps no key');
});

test('all small menus close together, and leave the page its keys', () => {
  const { app, press, menu, calls, document } = boot();
  app.closeOpenMenus();
  assert.equal(menu(), null);
  assert.deepEqual(calls, ['context', 'tasks', 'move', 'recent files', 'details']);
  let heard = 0;
  document.addEventListener('keydown', () => { heard += 1; });
  press('ArrowDown');
  assert.equal(heard, 1);
});
