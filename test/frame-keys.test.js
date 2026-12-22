'use strict';
// F11 and F6 while the keyboard is in a preview (frame-keys.js), with the keys the user set.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { createFrameKeys } = require('../frame-keys');
const { registerAppKeys } = require('../app-keys-ipc');

function boot(row = {}) {
  const store = { appKeys: row };
  const handlers = new Map();
  const { actionOf } = registerAppKeys({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, getSetting: (key) => store[key], setSetting: (key, value) => { store[key] = value; },
    broadcast() {}, log: { error() {} }, mac: false,
  });
  const did = [];
  let onKey = null;
  const mainFrame = {};
  const contents = { mainFrame, focusedFrame: {}, on: (name, fn) => { assert.equal(name, 'before-input-event'); onKey = fn; }, send: (...what) => did.push(what) };
  createFrameKeys({ actionOf, toggleFullScreen: (one) => { assert.equal(one, contents); did.push('full'); } }).attach(contents);
  const press = (key, more = {}) => {
    let taken = false;
    onKey({ preventDefault() { taken = true; } }, { type: 'keyDown', key, code: key, control: false, alt: false, meta: false, shift: false, isAutoRepeat: false, ...more });
    return taken;
  };
  return { press, did, contents, mainFrame, set: (id, key) => handlers.get('app-keys-set')(null, id, key) };
}

test('in a preview F11 is full screen, and F6 and Shift+F6 lead out of it, once for a key that is held', () => {
  const { press, did } = boot();
  assert.deepEqual([press('F11'), press('F11', { isAutoRepeat: true }), press('F6'), press('F6', { shift: true })], [true, true, true, true]);
  assert.deepEqual(did, ['full', ['window-part', 1], ['window-part', -1]]);
});

test('the preview keeps every other key, and the key going up does nothing', () => {
  const { press, did } = boot();
  assert.deepEqual([press('a', { code: 'KeyA' }), press('Tab'), press('P', { code: 'KeyP', control: true, shift: true }), press('F11', { type: 'keyUp' })], [false, false, false, false]);
  assert.deepEqual(did, []);
});

test('outside of a preview the page has the key, or both would act', () => {
  const { press, did, contents, mainFrame } = boot();
  contents.focusedFrame = mainFrame;
  assert.equal(press('F11'), false);
  contents.focusedFrame = null;
  assert.equal(press('F6'), false);
  assert.deepEqual(did, []);
});

test('it goes by the keys of the settings, from the moment they are changed', () => {
  const { press, did, set } = boot({ 'next-part': '' });
  assert.equal(press('F6'), false);
  assert.deepEqual(set('full-screen', 'F9'), { ok: true });
  assert.deepEqual([press('F11'), press('F9')], [false, true]);
  assert.deepEqual(did, ['full']);
});

// The smoke run cannot press these: keys of the debugger do not come by 'before-input-event'.
test('every window is listened to, and its page goes to the next part, but not from under a dialog', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.match(cut('main.js', "win.webContents.on('before-input-event'", "win.on('app-command'"), /frameKeys\.attach\(win\.webContents\)/);
  assert.match(read('preload.js'), /onWindowPart: \(cb\) => ipcRenderer\.on\('window-part', \(_e, step\) => cb\(step\)\)/);
  let told = null;
  let dialog = true;
  let closed = 0;
  const looked = [];
  load(read('public/window-parts.js'), { file: 'public/window-parts.js', globals: {
    window: { api: { onWindowPart: (cb) => { told = cb; } } }, isDialogOpen: () => dialog, closeOpenMenus: () => { closed++; },
    document: { activeElement: null, getElementById: (id) => { looked.push(id); return null; } },
  } });
  told(1);
  assert.deepEqual([closed, looked.length], [0, 0]);
  dialog = false;
  told(1);
  assert.equal(closed, 1);
  assert.ok(looked.includes('sidebar'));
});
