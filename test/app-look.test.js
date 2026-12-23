'use strict';
// app-look.js: the look that is stored reaches Electron, and the windows have its ground.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAppLook, showWhenDrawn, GROUND } = require('../app-look');
const { dark, light } = require('../test-support/colors');

function start({ stored = {}, systemIsDark = true } = {}) {
  const theme = Object.assign(new EventEmitter(), { source: 'system', systemIsDark, sets: 0 });
  Object.defineProperties(theme, {
    shouldUseDarkColors: { get: () => (theme.source === 'system' ? theme.systemIsDark : theme.source === 'dark') },
    themeSource: { get: () => theme.source, set: (value) => { theme.source = value; theme.sets++; theme.emit('updated'); } },
  });
  const made = (gone = false) => ({ grounds: [], isDestroyed: () => gone, setBackgroundColor(color) { if (gone) throw new Error('destroyed'); this.grounds.push(color); } });
  const windows = [made(), made(), made(true)];
  return { theme, windows, look: createAppLook({ nativeTheme: theme, settings: () => stored, windows: () => windows }) };
}

test('nothing stored is dark, whatever the system is', () => {
  for (const stored of [{}, null, { look: null }, { look: 'purple' }, { look: 3 }]) {
    const { theme, look } = start({ stored, systemIsDark: false });
    assert.equal(theme.source, 'dark');
    assert.equal(look.ground(), GROUND.dark);
  }
});

test('the first window already has the ground of what is stored', () => {
  assert.equal(start({ stored: { look: 'light' } }).look.ground(), GROUND.light);
  assert.equal(start({ stored: { look: 'system' }, systemIsDark: false }).look.ground(), GROUND.light);
  assert.equal(start({ stored: { look: 'system' } }).look.ground(), GROUND.dark);
});

test('a saved look goes to every open window, another setting changes nothing', () => {
  const { theme, windows, look } = start();
  const before = theme.sets;
  look.settingsSaved({ uiScale: 1.2 });
  assert.equal(theme.sets, before);
  look.settingsSaved({ look: 'light' });
  assert.equal(theme.source, 'light');
  for (const win of windows.slice(0, 2)) assert.equal(win.grounds.at(-1), GROUND.light);
  look.settingsSaved({ look: undefined }); // put back to the default
  assert.equal(theme.source, 'dark');
});

test('as the system says: the windows go with it', () => {
  const { theme, windows } = start({ stored: { look: 'system' } });
  theme.systemIsDark = false;
  theme.emit('updated');
  assert.equal(windows[0].grounds.at(-1), GROUND.light);
});

test('the grounds are those of the page', () => {
  assert.deepEqual(GROUND, { dark: dark['--c-ground'], light: light['--c-ground'] });
});

function hidden(options) {
  const win = Object.assign(new EventEmitter(), {
    shows: 0, gone: false, webContents: Object.assign(new EventEmitter(), { ipc: new EventEmitter() }),
    isDestroyed() { return this.gone; }, isVisible() { return this.shows > 0; }, show() { this.shows++; }, showInactive() { this.behind = true; },
  });
  showWhenDrawn(win, options);
  return win;
}

test('a new window is shown when its page has drawn, and once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const win = hidden();
  t.mock.timers.tick(500);
  assert.equal(win.shows, 0);
  win.webContents.ipc.emit('page-drawn');
  t.mock.timers.tick(10000);
  win.webContents.emit('render-process-gone');
  assert.equal(win.shows, 1);
});

test('at a start with several windows one behind takes no keyboard, and does not lie over the one in front', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let raised = 0;
  const win = hidden({ isBehind: true, focused: () => ({ moveTop: () => { raised++; } }) });
  win.webContents.ipc.emit('page-drawn');
  assert.deepEqual([win.shows, win.behind, raised], [0, true, 1]);
  const alone = hidden({ isBehind: true }); // the user is in another program
  alone.webContents.ipc.emit('page-drawn');
  assert.equal(alone.behind, true);
});

test('a window whose page crashes or never draws is shown all the same, one that is closed is not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [crashed, slow, closed] = [hidden(), hidden(), hidden()];
  crashed.webContents.emit('render-process-gone');
  closed.gone = true;
  closed.emit('closed');
  t.mock.timers.tick(3000);
  assert.deepEqual([crashed.shows, slow.shows, closed.shows], [1, 1, 0]);
});

test('main makes its windows hidden and gives them to showWhenDrawn', () => {
  const main = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'main.js'), 'utf8');
  const made = main.slice(main.indexOf('const win = new BrowserWindow({'), main.indexOf('registry.register(win);'));
  assert.match(made, /show: false,/);
  assert.match(made, /showWhenDrawn\(win, /);
  const preload = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'preload.js'), 'utf8');
  assert.match(preload, /nextFrame\(\(\) => ipcRenderer\.send\('page-drawn'\)\)/, 'the page says so');
});
