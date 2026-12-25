'use strict';
// A saved setting in every window, at once and after a restart: main's
// 'merge-setting', and useSettings() of public/app.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT, cut, load } = require('../test-support/source-cut');

const { recolorTerminals } = require('../public/look-change');

const DEFAULTS = cut('main.js', 'const SETTING_DEFAULTS = {', '// The settings panel needs the app') + 'this.defaults = SETTING_DEFAULTS;';

/** The state useSettings works on, as the page declares it. */
function page() {
  const zoom = [];
  const drawn = [];
  const window = { api: { setZoomFactor: (f) => { if (!(f > 0)) throw new Error('bad zoom'); zoom.push(f); } } };
  const context = vm.createContext({ window, taskLogViews: new Map(), activeSessionId: 'a', recolorTerminals, openSessions: new Map([['a', { terminal: { options: {} }, element: { style: {}, getClientRects: () => [1] } }]]), refreshSidebar: () => drawn.push(1) });
  vm.runInContext(cut('public/terminal-themes.js', '// --- Terminal themes ---', null), context);
  vm.runInContext(cut('public/app.js', 'let visibleSessionCount = ', 'const pendingSessions'), context);
  vm.runInContext(cut('public/app.js', '// Bridge functions for settings-panel.js', 'let searchMatchIds'), context);
  return { zoom, drawn, get: (name) => vm.runInContext(name, context), use: (settings) => context.useSettings(settings), context };
}

test('the defaults Settings shows are the ones a new page uses', () => {
  const context = vm.createContext({});
  vm.runInContext(DEFAULTS, context);
  const p = page();
  assert.equal(context.defaults.visibleSessionCount, p.get('visibleSessionCount'));
  assert.equal(context.defaults.terminalTheme, p.get('currentThemeName'));
});

test('main tells every window what was saved for all of them', () => {
  const sent = [];
  const handlers = new Map();
  load(cut('main.js', "ipcMain.handle('merge-setting'", '// --- IPC: project order ---'), {
    file: 'main.js',
    globals: { ipcMain: { handle: (name, cb) => handlers.set(name, cb) }, mergeSetting: (_key, patch) => patch, isOwnSetting: () => false, registry: { broadcast: (...args) => sent.push(args) }, sessionOutside: { settingsSaved() {} }, keepAwake: { settingsSaved() {} }, sessionKeep: { settingsSaved() {} }, appLook: { settingsSaved() {} }, fromAnywhere: { settingsSaved() {} }, planUse: { settingsSaved() {} }, linkAgain: { settingsSaved() {} }, pullChecks: { settingsSaved() {} }, cardTexts: { settingsSaved() {} }, taskbar: { update() {} }, sessionSignals: { snapshot() {} }, SETTING_DEFAULTS: { uiScale: 1 } },
  });
  const merge = handlers.get('merge-setting');
  merge(null, 'project:/p', { chrome: true }, ['worktree']);
  assert.deepEqual(sent.splice(0), [['folder-settings-changed', 'project:/p', { chrome: true }, ['worktree']]], 'for the pages with the settings of that folder');
  merge(null, 'global', {});
  merge(null, 'other', { a: 1 });
  assert.deepEqual(sent, []);
  merge(null, 'global', { uiScale: 1.2 });
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['settings-changed', { uiScale: 1.2 }]]);
  merge(null, 'global', {}, ['uiScale']);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[1])), ['settings-changed', { uiScale: 1 }], 'put back to the default');
});

test('a window takes over the settings saved in another one', () => {
  const p = page();
  p.use({ uiScale: 1.2, visibleSessionCount: 4, sessionMaxAgeDays: 9, terminalTheme: 'nord' });
  assert.deepEqual([p.zoom, p.get('visibleSessionCount'), p.get('sessionMaxAgeDays'), p.get('currentThemeName')], [[1.2], 4, 9, 'nord']);
  assert.equal(p.get('openSessions').get('a').terminal.options.theme, p.get('TERMINAL_THEMES.nord'));
  p.use({ uiScale: 1 });
  assert.deepEqual([p.zoom, p.get('visibleSessionCount')], [[1.2, 1], 4], 'what was not saved stays');
});

test('a damaged value leaves the default and the other settings alone', () => {
  const p = page();
  const [count, age, theme] = ['visibleSessionCount', 'sessionMaxAgeDays', 'currentThemeName'].map(p.get);
  p.use({ uiScale: 'big', visibleSessionCount: -5, sessionMaxAgeDays: 'x', terminalTheme: 'constructor' });
  assert.deepEqual([p.zoom, p.get('visibleSessionCount'), p.get('sessionMaxAgeDays'), p.get('currentThemeName')], [[], count, age, theme]);
  p.use('not json');
  p.use(null);
  p.use({ uiScale: 0, terminalTheme: 'nord' });
  assert.equal(p.get('currentThemeName'), 'nord');
});

test('no page writes the whole row of global settings back: what another window saved meanwhile would be gone', () => {
  const dir = path.join(ROOT, 'public');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.js') && fs.readFileSync(path.join(dir, name), 'utf8').includes("setSetting('global'"));
  assert.deepEqual(files, []);
});
