'use strict';
// "Use global default" in a project's settings: ticking it has to take the
// project's own value away, and the box has to show what the project stores.
// public/settings-panel.js runs whole against a fake window; the row is then
// written by db.js's real mergeSetting, under Electron run as Node.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const APP_DIR = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(APP_DIR, 'public', 'settings-panel.js'), 'utf8');
const FIELDS = ['permissionMode', 'worktree', 'worktreeName', 'chrome', 'preLaunchCmd', 'addDirs'];
const KEY = 'project:/work/app';

/** The project panel drawn for one stored row. */
async function openProject(row, global = {}) {
  const elements = {};
  const fakeEl = () => ({
    style: {}, textContent: '', innerHTML: '', value: '', checked: false, disabled: false, handlers: {},
    addEventListener(name, fn) { this.handlers[name] = fn; }, focus() {}, contains: () => true,
    querySelector() { return null; },
    querySelectorAll() { return []; },
  });
  const byId = (id) => elements[id] || (elements[id] = fakeEl());
  const body = byId('settings-viewer-body');
  const boxes = FIELDS.map((field) => ({ ...fakeEl(), dataset: { field } }));
  // The fake page does not parse the markup: what it says goes into the boxes.
  let html = '';
  Object.defineProperty(body, 'innerHTML', {
    get: () => html,
    set(text) {
      html = text;
      for (const box of boxes) box.checked = new RegExp(`data-field="${box.dataset.field}" class="use-global-cb" checked`).test(html);
    },
  });
  body.querySelector = (selector) => {
    const box = /data-field="(\w+)"/.exec(selector);
    if (box) return boxes.find((b) => b.dataset.field === box[1]);
    return selector === '#sv-ctx-limits-section' || selector === '#sv-check-updates-btn' ? null : byId(selector.slice(1));
  };
  body.querySelectorAll = () => boxes;
  const saves = [];
  const window = {
    api: {
      getSetting: async (key) => (key === 'global' ? global : row),
      getSettingDefaults: async () => ({ permissionMode: null, dangerouslySkipPermissions: false }),
      getShellProfiles: async () => [], notifyAllowed: async () => true, everywhereKey: async () => ({ key: '', held: false }),
      mergeSetting: async (...args) => { saves.push(JSON.parse(JSON.stringify(args))); },
    },
  };
  const context = vm.createContext({
    window, document: { getElementById: byId },
    nameFields() {}, escapeHtml: (s) => String(s), shortProjectPath: (p) => String(p), TERMINAL_THEMES: {},
    PERMISSION_MODES: [{ value: null, label: 'Default (none)' }, { value: 'plan', label: 'Plan' }],
    sessionStorage: { getItem: () => null }, setTimeout() {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'notify-settings.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'from-anywhere.js'), 'utf8'), context);
  vm.runInContext(SOURCE, context, { filename: 'public/settings-panel.js' });
  await window.openSettingsViewer('project', '/work/app');
  return { html, boxes, byId, saves, box: (field) => boxes.find((b) => b.dataset.field === field), save: () => byId('sv-save-btn').handlers.click() };
}

test('settings: a ticked "Use global default" is sent as a key to remove, both keys for the permission mode', async () => {
  const p = await openProject({ permissionMode: null, dangerouslySkipPermissions: true, chrome: true, worktree: true });
  assert.equal(p.box('permissionMode').checked, false, 'a stored --dangerously-skip-permissions is the project\'s own choice');
  p.box('permissionMode').checked = true;
  p.box('chrome').checked = true;
  p.byId('sv-pre-launch').value = 'aws-vault exec work --';
  p.box('preLaunchCmd').checked = false;
  await p.save();
  assert.equal(p.saves.length, 1);
  const [key, patch, unset] = p.saves[0];
  assert.equal(key, KEY);
  assert.deepEqual(patch, { preLaunchCmd: 'aws-vault exec work --' });
  assert.deepEqual(unset.sort(), ['chrome', 'dangerouslySkipPermissions', 'permissionMode'], 'and nothing that was not touched');
});

test('settings: the permission box is drawn from both stored keys, and "Default (none)" stays a choice of its own', async () => {
  const none = await openProject({}, { permissionMode: 'plan' });
  assert.equal(none.box('permissionMode').checked, true);
  assert.match(none.html, /value="plan" selected/);
  const own = await openProject({ permissionMode: null, dangerouslySkipPermissions: false }, { permissionMode: 'plan' });
  assert.equal(own.box('permissionMode').checked, false);
  assert.doesNotMatch(own.html, /value="plan" selected/);
  await own.save();
  const [, patch, unset] = own.saves[0];
  assert.deepEqual([patch, unset], [{}, []], 'nothing was edited');
});

test('mergeSetting: unset removes keys in the same write and keeps the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-unset-'));
  try {
    const code = `
      const db = require(${JSON.stringify(path.join(APP_DIR, 'db.js'))});
      db.setSetting('project:x', { permissionMode: 'plan', chrome: true, shellProfile: 'pwsh' });
      db.mergeSetting('project:x', { chrome: false }, ['permissionMode', 'neverThere']);
      console.log(JSON.stringify(db.getSetting('project:x')));
      db.mergeSetting('project:x', { worktree: true });
      console.log(JSON.stringify(db.getSetting('project:x')));
      db.closeDb();`;
    const r = spawnSync(require('electron'), ['-e', code], {
      cwd: APP_DIR, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir },
    });
    assert.equal(r.status, 0, r.stderr);
    const [first, second] = r.stdout.trim().split('\n').slice(-2).map((line) => JSON.parse(line));
    assert.deepEqual(first, { chrome: false, shellProfile: 'pwsh' });
    assert.deepEqual(second, { chrome: false, shellProfile: 'pwsh', worktree: true });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
