const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');

// The Shell option for "auto" on the Settings page names the shell Auto picks, once the
// shells are found: the list has its place before that. The page runs whole in a vm
// context against a fake window and document, so what is tested is the text that ships.

async function renderPanel(profiles) {
  const fakeEl = () => ({
    style: {},
    textContent: '',
    innerHTML: '',
    value: '',
    addEventListener() {},
    focus() {},
    querySelector() { return fakeEl(); },
    querySelectorAll() { return []; },
  });
  const parts = {};
  const body = { ...fakeEl(), querySelector: (selector) => (parts[selector] ||= fakeEl()) };
  const elements = { 'settings-viewer-body': body };
  const window = {
    api: {
      getSetting: async () => ({}),
      getSettingDefaults: async () => ({ shellProfile: 'auto' }),
      getShellProfiles: async () => profiles,
      getAppVersion: async () => '0.0.0',
      onUpdaterEvent() {},
      updaterCheck() {},
    },
  };
  const context = vm.createContext({
    window,
    document: { getElementById: (id) => elements[id] || (elements[id] = fakeEl()) },
    escapeHtml: (s) => String(s),
    nameFields() {},
    shortProjectPath: (p) => String(p),
    ...require('../test-support/no-notify-settings'),
    TERMINAL_THEMES: {},
    PERMISSION_MODES: [],
    sessionStorage: { getItem: () => null },
  });
  require('../test-support/settings-files').runSettings(context);
  await window.openSettingsViewer('global');
  const first = body.innerHTML;
  await new Promise((resolve) => { setImmediate(resolve); });
  return { first, html: parts['#sv-shell-profile'].innerHTML };
}

test('settings-auto-label: the Auto option reads "Auto (PowerShell 7)" when a profile has autoPick', async () => {
  const { first, html } = await renderPanel([
    { id: 'git-bash', name: 'Git Bash', path: 'C:\\Git\\bin\\bash.exe' },
    { id: 'pwsh', name: 'PowerShell 7', path: 'C:\\pwsh.exe', autoPick: true },
  ]);
  assert.match(html, /<option value="auto"[^>]*>Auto \(PowerShell 7\)<\/option>/);
  assert.doesNotMatch(html, /Auto \(detect\)/);
  assert.match(first, /<select[^>]*id="sv-shell-profile"[^>]*><option value="auto" selected>/, 'the page did not wait for them');
});

test('settings-auto-label: the Auto option reads "Auto (detect)" when no profile has autoPick', async () => {
  const { first, html } = await renderPanel([
    { id: 'bash', name: 'bash', path: '/bin/bash' },
    { id: 'zsh', name: 'zsh', path: '/bin/zsh' },
  ]);
  assert.match(html, /<option value="auto"[^>]*>Auto \(detect\)<\/option>/);
  assert.doesNotMatch(html + first, /Auto \(PowerShell 7\)/);
});
