'use strict';
// What was chosen for a session at its start, and is used again when it is
// started again from its row (public/start-options.js, session-start-options.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const S = require('../public/start-options');
const SessionConfig = require('../public/session-config');
const { registerStartOptions } = require('../session-start-options');
const menu = require('../public/sidebar-menu');

const dialog = (settings, picked) => SessionConfig.resolveOptions('claude', settings, picked);

test('only what differs from the settings is kept, and it stays when the settings change', () => {
  const settings = { permissionMode: 'acceptEdits', chrome: true, addDirs: '/a' };
  assert.equal(S.chosenOf(dialog(settings, {}), settings), null, 'the dialog says every field: that is no choice');
  const chosen = S.chosenOf(dialog(settings, { permissionMode: 'plan', dangerouslySkipPermissions: false, model: 'opus', chrome: false }), settings);
  assert.deepEqual(chosen, { permissionMode: 'plan', dangerouslySkipPermissions: false, model: 'opus', chrome: false });
  assert.deepEqual(S.apply({ dangerouslySkipPermissions: true, chrome: true, addDirs: '/b', mcpEmulation: false }, chosen),
    { permissionMode: 'plan', dangerouslySkipPermissions: false, model: 'opus', chrome: false, addDirs: '/b', mcpEmulation: false });
});

test('skipping permissions out of the settings is no choice, though they hold a mode as well', () => {
  // A mode in the settings of a folder, and the skip in the global ones. A start leaves the mode out then (dialogs.js).
  const settings = { permissionMode: 'plan', dangerouslySkipPermissions: true };
  assert.equal(S.chosenOf(dialog(settings, {}), { dangerouslySkipPermissions: true }), null, 'kept, it would go on once the settings ask again');
  assert.deepEqual(S.chosenOf(dialog(settings, {}), {}), { permissionMode: null, dangerouslySkipPermissions: true });
});

test('asking for everything where the settings ask for nothing is kept too', () => {
  const settings = { dangerouslySkipPermissions: true };
  const chosen = S.chosenOf(dialog(settings, { permissionMode: null, dangerouslySkipPermissions: false }), settings);
  assert.deepEqual(chosen, { permissionMode: null, dangerouslySkipPermissions: false });
  assert.equal(S.apply(settings, chosen).dangerouslySkipPermissions, false);
});

test('a first prompt, a fork, a worktree and what no dialog offers are not kept', () => {
  const options = { initialPrompt: 'secret', forkFrom: 'x', worktree: true, worktreeName: 'w', projectId: 'p', effort: 'ultracode', model: 'a\nb', appendSystemPrompt: 'be\nbrief' };
  assert.deepEqual(S.chosenOf(options, {}), { appendSystemPrompt: 'be\nbrief' });
});

test('a damaged row is none, and a value that is no longer offered is left out', () => {
  for (const text of [null, '', '{', '[]', '7', '{"permissionMode":"gone"}']) assert.equal(S.read(text), null, text);
  assert.deepEqual(S.read('{"permissionMode":"gone","model":"opus"}'), { model: 'opus' });
});

test('the words of the menu: short in one line, whole in the title', () => {
  const { short, long } = S.describe({ permissionMode: 'plan', dangerouslySkipPermissions: false, model: 'opus', effort: 'high', addDirs: '/a, /b', chrome: false });
  assert.equal(short, 'Plan Mode, opus, High effort, no Chrome, 2 more folders');
  assert.match(long, /^Permission mode: Plan Mode\nModel: opus\nEffort: High\nChrome: off\nAdditional Directories: \/a, \/b$/);
  assert.equal(S.describe({ dangerouslySkipPermissions: true }).short, 'no permission questions');
  assert.equal(S.describe(null), null);
});

test('main keeps valid values only, and tells the lists only of a change', () => {
  const rows = new Map();
  const told = [];
  const calls = {};
  registerStartOptions({
    ipcMain: { handle: (name, fn) => { calls[name] = (...args) => fn({}, ...args); } },
    db: { getMeta: (id) => rows.get(id), setStartOptions: (id, startOptions) => rows.set(id, { startOptions }) }, changed: () => told.push(1),
  });
  calls['keep-start-options']('a', null);
  assert.deepEqual([rows.size, told.length], [0, 0], 'no row for a session without a choice');
  calls['keep-start-options']('a', { model: 'opus', evil: 'x', permissionMode: 'rm' });
  calls['keep-start-options']('a', { model: 'opus' });
  assert.deepEqual([rows.get('a').startOptions, told.length], ['{"model":"opus"}', 1]);
  assert.deepEqual(calls['get-start-options']('a'), { model: 'opus' });
  calls['keep-start-options']('a', null);
  assert.deepEqual([calls['get-start-options']('a'), told.length], [null, 2]);
  assert.equal(calls['get-start-options']({}), null);
});

test('the page: a session that is started again asks what was chosen; a new one goes by the settings', async () => {
  const page = vm.createContext({
    window: { addEventListener() {}, api: { getEffectiveSettings: async () => ({ permissionMode: 'acceptEdits', chrome: true }) } }, console,
    StartOptions: { ...S, of: async (id) => (id === 's1' ? { permissionMode: 'plan', dangerouslySkipPermissions: false } : null) },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'dialogs.js'), 'utf8'), page);
  const ask = async (...args) => JSON.parse(JSON.stringify(await page.resolveDefaultSessionOptions({ projectPath: '/w' }, ...args)));
  assert.deepEqual(await ask('s1'), { permissionMode: 'plan', dangerouslySkipPermissions: false, chrome: true });
  assert.deepEqual(await ask('s2'), { permissionMode: 'acceptEdits', chrome: true });
  assert.deepEqual(await ask(), { permissionMode: 'acceptEdits', chrome: true });
});

test('the menu says it, and leads to the dialog while the session does not run', () => {
  globalThis.StartOptions = S;
  try {
    const go = () => {};
    const item = menu.startedWithItem({ startOptions: { model: 'opus' } }, false, go);
    assert.deepEqual([item.label, item.onClick, item.disabled], ['Started with: opus', go, false]);
    assert.equal(menu.startedWithItem({ startOptions: { model: 'opus' } }, true, go).disabled, true);
    assert.equal(menu.startedWithItem({ startOptions: null }, false, go), null);
  } finally { delete globalThis.StartOptions; }
});
