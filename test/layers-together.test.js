'use strict';
// What lies over the page and was built apart: the list of recent files, the
// quick switcher, Help, the side buttons of the mouse and the question before
// a quit. One press has one answer, and nothing stays behind for another session.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load, peek } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { layerKeys } = require('../test-support/layer-keys');

const SOURCE = [
  ELEMENTS,
  cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS =', ".task-confirm-overlay';", { includeEnd: true }),
  cut('public/quick-switcher.js', 'function quickSwitchKey(', '/** Every session the switcher offers'),
  cut('public/quick-switcher.js', 'function handleQuickSwitchKey(', 'function openQuickSwitcher('),
  cut('public/quick-switcher.js', 'function showFocusedSession(', 'let ignoringHeldKey ='),
  cut('public/dialogs.js', 'function isDialogOpen(', '/** launch(project, options)'),
  cut('public/view-history.js', 'const SAME_PRESS_MS =', '/** -1 for the key of Back'),
  cut('public/view-history.js', 'function goInViewHistory(', '/** True when the key is that of Back'),
  cut('public/view-history.js', 'function startViewHistory(', 'if (typeof module'),
  cut('public/recent-files.js', '(function (root) {', "})(typeof window !== 'undefined' ? window : globalThis);", { includeEnd: true }),
].join('\n');

function boot() {
  const page = keyPage();
  const calls = [];
  page.onScreen = 'a';
  const note = (name) => () => { calls.push(name); };
  Object.assign(page.window, { api: { platform: 'win32', onViewHistory: (cb) => { page.command = cb; } }, ICONS: { fileIcon: () => '' }, FileBrowser: { breadcrumbFor: () => null } });

  const app = load(`var quickSwitcher = null, historyPanel = null, processView = null, noteGraph = null;\n${SOURCE}`, {
    file: 'public/recent-files.js',
    globals: {
      ...page.globals, ...layerKeys(), isMac: false, terminalsEl: page.make('div'),
      localStorage: { getItem: () => JSON.stringify([{ id: 'a', files: ['/w/one.js', '/w/two.js'] }]), setItem() {} },
      MutationObserver: class { observe() {} },
      viewHistory: { changed() {}, go: async (step) => { calls.push(`go ${step}`); } },
      sessionOnScreen: () => page.onScreen, openFileInPanel: async (id, file) => { calls.push(`file ${id} ${file}`); }, focusPanel() {}, sessionRoots: () => [], fileOnScreen: () => null,
      filterQuickSwitchItems: (items) => items, ignoreHeldKey() {}, closeOpenMenus: note('menus'),
      restoreFocusAfterAppDialog: (previous) => previous.focus(),
      closeCoveringViews: note('uncover'), openQuickSwitcher: note('switcher'), goToNextNeedingYou: note('next'),
      openSessions: new Map(), sessionMap: new Map([['b', { sessionId: 'b' }]]), openSessionHere: (one) => calls.push(`open ${one.sessionId}`),
      jsonlViewer: { style: { display: 'none' } }, isViewShown: () => false,
    },
  });
  page.document.getElementById = (id) => (id === 'history-close-btn' ? page.make('button') : null);
  const terminal = page.make('textarea');
  terminal.focus();
  app.startViewHistory();
  const button = (which, target) => {
    for (const type of ['mousedown', 'mouseup']) page.dispatch(target, { type, button: which });
  };
  return { ...page, app, calls, terminal, button, page, list: () => page.document.querySelector('.quick-switch') };
}

test('a notification takes the list of recent files away with the session it is about', () => {
  const { app, window, list, calls } = boot();
  window.RecentFiles.toggle();
  assert.ok(list());
  app.showFocusedSession('b');
  assert.equal(list(), null);
  assert.ok(calls.includes('open b'));
});

test('a notification takes Needs you and the New session field away too', () => {
  const { app, window, calls } = boot();
  window.AnswerOutside = { close: () => calls.push('answers') };
  window.StartBox = { close: () => calls.push('start box') };
  app.showFocusedSession('b');
  assert.deepEqual(calls.filter((call) => ['answers', 'start box', 'open b'].includes(call)), ['start box', 'answers', 'open b']);
});

test('the keys of the quick switcher work in the list of recent files, which makes room', () => {
  for (const [code, does] of [['KeyP', 'switcher'], ['KeyJ', 'next']]) {
    const { window, press, list, calls, document, terminal } = boot();
    window.RecentFiles.toggle();
    press(code.at(-1), { code, ctrlKey: true, shiftKey: true });
    assert.equal(list(), null);
    assert.equal(document.activeElement, terminal, 'where the switcher goes back to');
    assert.ok(calls.includes(does), does);
  }
});

test('a side button closes the list and goes nowhere, on its backdrop too', () => {
  for (const at of ['.quick-switch', '.quick-switch-overlay']) {
    const { window, button, document, list, calls } = boot();
    window.RecentFiles.toggle();
    button(3, document.querySelector(at));
    assert.equal(list(), null, at);
    assert.ok(!calls.some((call) => call.startsWith('go')), `${at}: ${calls}`);
    button(3, document.body);
    assert.ok(calls.includes('go -1'), 'the next press goes back');
  }
});

test('nothing on the page hears a side button go down: a backdrop would close, and the same press go back', () => {
  const { make, button } = boot();
  const heard = [];
  const overlay = make('div');
  overlay.addEventListener('mousedown', (e) => heard.push(e.button));
  for (const which of [0, 3, 4]) button(which, overlay);
  assert.deepEqual(heard, [0]);
});

test('no way back and no key of the switcher under the question before a quit', () => {
  const { make, button, press, calls, document, page, app } = boot();
  make('dialog', { className: 'quit-question' });
  button(3, document.body);
  page.command(-1);
  press('P', { code: 'KeyP', ctrlKey: true, shiftKey: true });
  app.handleQuickSwitchKey({ type: 'keydown', code: 'KeyP', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, preventDefault() {} });
  assert.deepEqual(calls, []);
  assert.equal(peek(app, 'isDialogOpen()'), true);
});

test('a file is opened in the session under the id it has by then: /clear gives it another', () => {
  const { window, press, page, calls } = boot();
  window.RecentFiles.toggle();
  page.onScreen = 'after-clear';
  press('Enter');
  assert.ok(calls.includes('file after-clear /w/one.js'), calls.join());
});
