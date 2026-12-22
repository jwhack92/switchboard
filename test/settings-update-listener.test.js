const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Found with `npm run smoke -- --endurance`: every opening of Settings added a
// listener for update events, and each one kept the form of its opening. The
// preload has no way to take a listener off, so there may only be one.

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'settings-panel.js'), 'utf8');

test('Settings opened many times listen for updates once, and the form on the page is told', async () => {
  const listeners = [];
  let form = {}; // the elements of the form that is on the page, made anew when it is written
  const fakeEl = () => ({ style: {}, addEventListener() {}, querySelector: () => fakeEl(), querySelectorAll: () => [] });
  const body = {
    ...fakeEl(),
    set innerHTML(_html) { form = {}; },
    querySelector: (selector) => (form[selector] ||= fakeEl()),
  };
  const elements = { 'settings-viewer-body': body };
  const window = {
    api: {
      getSetting: async () => ({}), getSettingDefaults: async () => ({}), getShellProfiles: async () => [], getAppVersion: async () => '0',
      onUpdaterEvent: (listener) => listeners.push(listener), updaterCheck() {},
    },
  };
  vm.runInContext(SOURCE, vm.createContext({
    ...require('../test-support/no-notify-settings'),
    window, document: { getElementById: (id) => (elements[id] ||= fakeEl()) },
    escapeHtml: String, shortProjectPath: String, TERMINAL_THEMES: {}, PERMISSION_MODES: [], notifySettings: { values: () => ({}), html: () => '', wire() {}, read: () => ({}) }, sessionStorage: { getItem: () => null },
  }), { filename: 'public/settings-panel.js' });

  await window.openSettingsViewer('global');
  const before = body.querySelector('#sv-update-status');
  for (let i = 0; i < 4; i++) await window.openSettingsViewer('global');
  assert.equal(listeners.length, 1);

  listeners[0]('update-available', { version: '9.9.9' });
  assert.match(body.querySelector('#sv-update-status').textContent, /v9\.9\.9 available/);
  assert.equal(before.textContent, undefined, 'the form of an earlier opening is not written to');
});
