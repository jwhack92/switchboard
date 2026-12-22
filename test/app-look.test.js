'use strict';
// app-look.js: the look that is stored reaches Electron, and the windows have its ground.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAppLook, GROUND } = require('../app-look');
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
