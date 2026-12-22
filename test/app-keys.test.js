'use strict';
// The keys the user can change (public/app-keys.js), who else has a key (taken-keys.js),
// how main keeps them (app-keys-ipc.js), and the table in the settings (keys-settings.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ACTIONS, createAppKeys, chordOf, typedChord, resolveKeys, keyLabel, keyFromLabel, isKey } = require('../public/app-keys');
const { takenKey, fixedKeys } = require('../public/taken-keys');
const { registerAppKeys } = require('../app-keys-ipc');
const { helpMatches } = require('../public/help-view');
const { keyPage } = require('../test-support/key-page');
const { cut } = require('../test-support/source-cut');
const { ELEMENTS } = require('../test-support/page-elements');

const press = (key, code, held = '', target) => ({
  type: 'keydown', key, code, ctrlKey: held.includes('C'), altKey: held.includes('A'), metaKey: held.includes('M'), shiftKey: held.includes('S'), target,
});
const target = (tagName, more = {}) => ({ tagName, classList: { contains: (name) => name === more.cls }, ...more });
const TERMINAL = target('TEXTAREA', { cls: 'xterm-helper-textarea' });

test('letters and signs go by their place, keys with a name by it, and a modifier alone is none', () => {
  assert.equal(chordOf(press('з', 'KeyP', 'CS')), 'Ctrl+Shift+KeyP', 'a Cyrillic layout');
  assert.equal(chordOf(press('{', 'BracketLeft', 'CS')), 'Ctrl+Shift+BracketLeft');
  assert.equal(chordOf(press('Dead', 'BracketLeft', 'CS')), 'Ctrl+Shift+BracketLeft', 'an accent of a German keyboard');
  assert.equal(chordOf(press('ArrowLeft', 'Numpad4', 'A')), 'Alt+ArrowLeft', 'the number block without Num Lock');
  assert.equal(chordOf(press('Control', 'ControlLeft', 'C')), null);
  assert.equal(chordOf({ ...press('@', 'KeyQ', 'CA'), getModifierState: (name) => name === 'AltGraph' }), null, 'AltGr types');
});

test('one answer for a key: what the user set, the default for the rest, and no key at two actions', () => {
  const keys = createAppKeys();
  assert.equal(keys.actionOf(press('G', 'KeyG', 'CS')), 'grid');
  keys.use({ grid: 'Ctrl+Shift+KeyU', prompts: '', scratch: 'Ctrl+Shift+KeyG' });
  assert.equal(keys.actionOf(press('U', 'KeyU', 'CS')), 'grid');
  assert.equal(keys.actionOf(press('G', 'KeyG', 'CS')), 'scratch');
  assert.equal(keys.actionOf(press('E', 'KeyE', 'CS')), null);
  assert.deepEqual([keys.label('grid'), keys.inBrackets('grid'), keys.inBrackets('prompts')], ['Ctrl+Shift+U', ' (Ctrl+Shift+U)', '']);
  keys.hold(true);
  assert.equal(keys.actionOf(press('U', 'KeyU', 'CS')), null, 'while a new key is asked for');

  // A later version brings an action whose default the user already uses.
  assert.equal(resolveKeys({ grid: 'Ctrl+Shift+KeyP' }, false).get('switcher'), '');
  for (const damaged of [null, 'x', { grid: 5 }, { grid: '<b>' }, { nobody: 'Ctrl+KeyA' }]) assert.equal(resolveKeys(damaged, false).get('grid'), 'Ctrl+Shift+KeyG');
  assert.equal(resolveKeys({}, true).get('grid'), 'Meta+Shift+KeyG');
});

test('a page that has not heard the changes yet takes no key for an action', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/app-keys.js'), 'utf8');
  const G = press('G', 'KeyG', 'CS');
  for (const [answer, now] of [[{ grid: 'Ctrl+Shift+KeyU', scratch: 'Ctrl+Shift+KeyG' }, 'scratch'], [null, 'grid']]) {
    let reply;
    const window = { api: { platform: 'win32', onAppKeysChanged() {}, getAppKeys: () => new Promise((yes, no) => { reply = () => (answer ? yes(answer) : no(new Error('x'))); }) } };
    vm.runInNewContext(source, { window });
    assert.equal(window.AppKeys.actionOf(G), null);
    reply();
    await new Promise((done) => setImmediate(done));
    assert.equal(window.AppKeys.actionOf(G), now);
  }
});

test('a damaged row takes no key that types, nor Enter and Esc', () => {
  for (const key of ['KeyA', 'Shift+KeyA', 'Enter', 'Escape', 'Space', 'Ctrl+Enter', 'ArrowUp']) {
    assert.equal(isKey(key), false, key);
    assert.equal(resolveKeys({ grid: key }, false).get('grid'), 'Ctrl+Shift+KeyG', key);
  }
  for (const key of ['F2', 'Shift+F3', 'Ctrl+Tab', 'Alt+ArrowLeft', 'Meta+Shift+KeyG']) assert.equal(isKey(key), true, key);
});

test('what has the keyboard keeps the keys it needs, and only as long as they are these', () => {
  const keys = createAppKeys({ inGrid: () => grid });
  let grid = false;
  const left = (held, on) => keys.actionOf(press('ArrowLeft', 'ArrowLeft', held, on));
  assert.deepEqual([left('A', TERMINAL), left('A', target('INPUT', { type: 'text' })), left('A', target('DIV'))], [null, null, 'back']);
  assert.equal(left('A', target('INPUT', { type: 'checkbox' })), 'back', 'it has no text');
  assert.equal(left('C', TERMINAL), null, 'one word back');
  grid = true;
  assert.equal(left('C', TERMINAL), 'nav-left', 'from card to card');
  assert.equal(left('A', TERMINAL), null);
  assert.equal(keys.actionOf(press('F1', 'F1', '', TERMINAL)), null);
  const editor = target('DIV', { isContentEditable: true });
  assert.equal(keys.actionOf(press('{', 'BracketLeft', 'CS', editor)), null, 'it folds');
  assert.equal(keys.actionOf(press('{', 'BracketLeft', 'CS', TERMINAL)), 'session-prev');
  assert.equal(left('A', editor), null);
  assert.equal(keys.actionOf(press('ArrowLeft', 'ArrowLeft', 'A', editor), { anywhere: true }), 'back');
  keys.use({ back: 'Ctrl+Shift+KeyU', help: 'F2' });
  assert.equal(keys.actionOf(press('U', 'KeyU', 'CS', TERMINAL)), 'back');
  assert.equal(keys.actionOf(press('U', 'KeyU', 'CS', editor)), 'back');
  assert.equal(keys.actionOf(press('F2', 'F2', '', TERMINAL)), 'help');
});

test('a key in words and back', () => {
  assert.equal(keyLabel('Ctrl+Alt+Meta+Shift+ArrowUp', true), 'Ctrl+Option+Cmd+Shift+Up');
  assert.deepEqual(['Digit4', 'Numpad4', 'F12', 'Minus', 'KeyA', ''].map((key) => keyLabel(key, false)), ['4', 'Num 4', 'F12', '-', 'A', '']);
  for (const [label, key] of [['Ctrl+F', 'Ctrl+KeyF'], ['Ctrl+-', 'Ctrl+Minus'], ['Option+Cmd+[', 'Alt+Meta+BracketLeft'], ['Shift+F10', 'Shift+F10'], ['Ctrl+mouse wheel', null]]) assert.equal(keyFromLabel(label), key);
  for (const { key } of ACTIONS) for (const mac of [false, true]) { const one = key.replace('Mod', mac ? 'Meta' : 'Ctrl'); assert.equal(keyFromLabel(keyLabel(one, mac)), one); }
});

const ask = (key, { platform = 'win32', id = 'grid', changes = {} } = {}) => {
  const keys = createAppKeys({ mac: platform === 'darwin' });
  keys.use(changes);
  return takenKey(key, { id, keyOf: keys.keyOf, platform });
};

test('a key somebody else needs is refused, with who has it', () => {
  for (const [key, who, how] of [
    ['Ctrl+Shift+KeyP', /“Quick switcher” has it/], ['Ctrl+KeyF', /“Find” has it/], ['F11', /“Full screen”/], ['Ctrl+Shift+KeyI', /“Developer tools”/], ['Ctrl+Shift+KeyR', /held back/],
    ['Ctrl+KeyC', /terminal has it/], ['Ctrl+KeyD', /terminal has it/], ['Ctrl+KeyZ', /terminal has it/], ['Ctrl+KeyR', /terminal has it/], ['Ctrl+KeyM', /same as Enter/],
    ['Alt+F4', /^Windows has it/], ['Meta+KeyE', /^Windows has the keys with Win/], ['Meta+KeyW', /^macOS has it/, { platform: 'darwin' }], ['Meta+KeyF', /“Find”/, { platform: 'darwin' }],
    ['KeyU', /would type/], ['Shift+KeyU', /would type/], ['ArrowUp', /would type, or move/], ['Shift+Tab', /permission mode/], ['Ctrl+Enter', /answer questions/], ['Ctrl+Shift+BracketLeft', /“Fold, unfold” has it/, { changes: { 'session-prev': '' } }], ['Escape', /answer questions/],
  ]) {
    const answer = ask(key, how);
    assert.equal(answer?.refuse, true, key);
    assert.match(answer.text, who, key);
  }
});

test('others go by what a key types: on another layout it is looked up by that', () => {
  const typed = (e, how = {}) => {
    const keys = createAppKeys();
    return takenKey(chordOf(e), { id: 'grid', keyOf: keys.keyOf, platform: 'win32', typed: typedChord(e), ...how });
  };
  for (const [e, who] of [
    [press('z', 'KeyW', 'C'), /terminal has it: it suspends/],    // French
    [press('m', 'Semicolon', 'C'), /same as Enter/],
    [press('z', 'KeyY', 'C'), /terminal has it: it suspends/],    // German
    [press('a', 'KeyQ', 'C'), /“Select all/],
    [press('c', 'KeyI', 'C'), /interrupts/],                      // Dvorak
    [press('с', 'KeyC', 'C'), /interrupts/],                      // Russian: by the place
  ]) {
    assert.equal(typed(e)?.refuse, true, e.key);
    assert.match(typed(e).text, who);
  }
  assert.equal(typed(press(',', 'KeyM', 'C')).refuse, false, 'no Enter there');
  assert.match(typed(press('P', 'KeyP', 'CS')).text, /Quick switcher/, 'an action goes by the place');
  assert.equal(typedChord(press('Dead', 'BracketLeft', 'CS')), 'Ctrl+Shift+BracketLeft');
  assert.equal(typedChord(press('F2', 'F2')), 'F2');
});

test('a key others can do without is only warned about, and a free one is not', () => {
  for (const [key, who, how] of [
    ['Ctrl+KeyT', /Claude Code has it: it shows its to-do list/], ['Alt+KeyP', /chooses the model/], ['Ctrl+Shift+KeyC', /copies the selected/], ['Ctrl+KeyQ', /Programs in a terminal/],
    ['Ctrl+Shift+Backslash', /matching bracket/], ['F8', /F keys/], ['Ctrl+Alt+KeyE', /AltGr/], ['Ctrl+Shift+ArrowLeft', /Text fields/], ['Alt+KeyZ', /Alt/], ['Alt+KeyZ', /types a sign/, { platform: 'darwin' }],
  ]) {
    const answer = ask(key, how);
    assert.equal(answer?.refuse, false, key);
    assert.match(answer.text, who, key);
  }
  for (const key of ['Ctrl+Shift+KeyU', 'Ctrl+Shift+Digit1', 'Ctrl+Alt+Shift+F5', 'Ctrl+Shift+KeyG']) assert.ok([null, false].includes(ask(key)?.refuse ?? null), key);
  assert.equal(ask('Ctrl+Shift+KeyU'), null);
  assert.equal(ask('Meta+Shift+KeyU', { platform: 'darwin' }), null);
});

test('every action may have its default back, and the keys of the app come from its one list', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    const usual = resolveKeys({}, platform === 'darwin');
    for (const [id, key] of usual) assert.equal(ask(key, { platform, id }), null, `${platform} ${id}`);
    const fixed = fixedKeys(platform === 'darwin', platform);
    for (const key of usual.values()) if (!/Bracket/.test(key)) assert.equal(fixed.has(key), false, `${platform} ${key}`);
  }
  assert.equal(fixedKeys(false, 'win32').has('Ctrl+KeyQ'), false, 'a key of Linux');
  assert.equal(fixedKeys(false, 'linux').get('Ctrl+KeyQ').what, 'Quit');
});

function main(row) {
  const handlers = {};
  const told = [];
  let stored = row;
  registerAppKeys({
    ipcMain: { handle: (name, fn) => { handlers[name] = (...args) => fn({}, ...args); } }, mac: false, log: { error() {} },
    getSetting: () => stored, setSetting: (_key, value) => { stored = value; }, broadcast: (...args) => told.push(args),
  });
  return { get: handlers['app-keys-get'], set: handlers['app-keys-set'], told, stored: () => stored };
}

test('main keeps only what was changed, refuses a key twice, and tells every window', () => {
  const m = main();
  assert.deepEqual(m.get(), {});
  assert.deepEqual(m.set('grid', 'Ctrl+Shift+KeyU'), { ok: true });
  assert.deepEqual(m.told, [['app-keys-changed', { grid: 'Ctrl+Shift+KeyU' }]]);
  assert.match(m.set('scratch', 'Ctrl+Shift+KeyU').error, /“Show or leave the session grid” has this key/, 'two windows at once');
  m.set('scratch', 'Ctrl+Shift+KeyG');
  assert.match(m.set('grid', null).error, /Scratch/, 'its default is taken by now');
  m.set('scratch', '');
  assert.deepEqual(m.set('grid', 'Ctrl+Shift+KeyG'), { ok: true });
  assert.deepEqual(m.stored(), { scratch: '' }, 'the default is no change');
  for (const bad of [['nobody', 'F2'], ['grid', '<img>'], ['grid', 7], ['grid', undefined]]) assert.ok(m.set(...bad).error);
  m.set(null, null);
  assert.deepEqual(m.stored(), {});
  assert.deepEqual(main({ grid: 'F2', scratch: 3, other: 'F3' }).get(), { grid: 'F2' }, 'a row of another version');
  assert.equal(isKey('Ctrl+Shift+KeyP'), true);
});

test('what a newer version wrote stays, until every key is set to its default', () => {
  const m = main({ grid: 'F2', later: 'F3', scratch: { keys: ['F4'] } });
  m.set('switcher', 'F5');
  assert.deepEqual(m.stored(), { grid: 'F2', later: 'F3', scratch: { keys: ['F4'] }, switcher: 'F5' });
  assert.deepEqual(m.told.at(-1), ['app-keys-changed', { grid: 'F2', switcher: 'F5' }]);
  m.set('scratch', null);
  assert.deepEqual(m.stored(), { grid: 'F2', later: 'F3', switcher: 'F5' });
  m.set(null, null);
  assert.deepEqual(m.stored(), {});
  const list = main(['x']);
  list.set('grid', 'F2');
  assert.deepEqual(list.stored(), { grid: 'F2' });
});

/** The table in a small page, with main behind it. */
function table(platform = 'win32', layout = null) {
  const page = keyPage();
  const m = main();
  const AppKeys = Object.assign(createAppKeys({ mac: platform === 'darwin' }), { chordOf, typedChord, keyLabel });
  const input = page.make('input');
  const window = Object.assign(page.window, {
    TakenKeys: { takenKey }, api: { platform, setAppKey: async (...args) => { const reply = m.set(...args); if (reply.ok) AppKeys.use(m.stored()); return reply; } },
  });
  const navigator = layout ? { keyboard: { getLayoutMap: async () => new Map(layout) } } : {};
  const ctx = vm.createContext({ ...page.globals, window, AppKeys, navigator, helpMatches, confirmDialog: async () => true, console });
  vm.runInContext(cut('public/quick-switcher.js', 'let ignoringHeldKey = false;', 'let quickSwitcher = null;'), ctx);
  vm.runInContext(ELEMENTS + fs.readFileSync(path.join(__dirname, '../public/keys-settings.js'), 'utf8'), ctx);
  window.KeysSettings.attach(input);
  const row = (name) => [...page.document.querySelectorAll('.ks-row')].find((one) => one.querySelector('.ks-name').textContent === name);
  return { page, m, AppKeys, input, row, settle: async () => { for (let i = 0; i < 30; i++) await null; } };
}

test('a row takes the next key; one that is taken is refused by name, and one with a warning asks', async () => {
  const { page, m, AppKeys, row, settle } = table();
  const grid = row('Show or leave the session grid');
  const main = grid.querySelector('.ks-main');
  main.click();
  assert.match(grid.textContent, /Press the new key/);
  page.press('p', { code: 'KeyP', ctrlKey: true, shiftKey: true });
  assert.match(grid.querySelector('.ks-say').textContent, /Ctrl\+Shift\+P cannot be set. “Quick switcher” has it/);
  page.press('U', { code: 'KeyU', ctrlKey: true, shiftKey: true });
  await settle();
  assert.deepEqual(m.stored(), { grid: 'Ctrl+Shift+KeyU' });
  assert.equal(grid.querySelector('.ks-key').textContent, 'Ctrl+Shift+U');
  assert.equal(AppKeys.actionOf(press('U', 'KeyU', 'CS')), 'grid', 'it is let go of');

  main.click();
  page.press('Escape', { code: 'Escape' });
  assert.equal(grid.querySelector('.ks-key').textContent, 'Ctrl+Shift+U');
  main.click();
  page.press('t', { code: 'KeyT', ctrlKey: true });
  assert.match(grid.querySelector('.ks-say').textContent, /Claude Code has it/);
  assert.deepEqual(m.stored(), { grid: 'Ctrl+Shift+KeyU' }, 'not before the answer');
  grid.querySelector('.ks-say').querySelectorAll('.ks-btn')[0].click();
  await settle();
  assert.deepEqual(m.stored(), { grid: 'Ctrl+KeyT' });

  const [usual, none] = [...grid.querySelectorAll('.ks-btn')].filter((one) => /^(Default|None)$/.test(one.textContent));
  none.click();
  await settle();
  assert.equal(grid.querySelector('.ks-key').textContent, 'None');
  usual.click();
  await settle();
  assert.deepEqual(m.stored(), {});
  assert.match(grid.querySelector('.ks-say').textContent, /Ctrl\+Shift\+G works now/);
});

test('what was done and what was refused stands at its row, one at a time, also when the search no longer finds it', async () => {
  const { page, m, input, row, settle } = table();
  const shown = [];
  page.window.SettingsSay = { show: (el) => shown.push(el) };
  const [help, grid] = [row('Help'), row('Show or leave the session grid')];
  const say = (one) => one.querySelector('.ks-say');
  input.value = 'ctrl+shift+g';
  page.dispatch(input, { type: 'input' });
  grid.querySelector('.ks-main').click();
  page.press('p', { code: 'KeyP', ctrlKey: true, shiftKey: true });
  assert.equal(say(grid).getAttribute('role'), 'alert');
  assert.equal(shown.at(-1), say(grid));
  page.press('U', { code: 'KeyU', ctrlKey: true, shiftKey: true });
  await settle();
  assert.equal(say(grid).textContent, 'Ctrl+Shift+U works now, in every window.');
  assert.equal(say(grid).getAttribute('role'), 'status');
  assert.equal(grid.hidden, false);
  help.querySelector('.ks-none').click();
  await settle();
  assert.equal(say(help).textContent, 'It has no key now, in every window.');
  assert.equal(say(grid).textContent, '');
  // The button below the table answers there, not above the table.
  page.document.querySelector('.ks-all').click();
  await settle();
  assert.deepEqual(m.stored(), {});
  const below = page.document.querySelector('.ks-all-say');
  assert.match(below.textContent, /Every key has its default/);
  assert.equal(shown.at(-1), below);
});

test('the table opens with its first rows and the changed ones, and the search looks through all', async () => {
  const { page, m, AppKeys, input, row, settle } = table();
  const shown = () => page.document.querySelectorAll('.ks-row').filter((one) => !one.hidden);
  const more = page.document.querySelector('.ks-more');
  assert.equal(shown().length, 6);
  assert.equal(more.textContent, `Show all ${AppKeys.actions.length} keys`);
  m.set('full-screen', 'F9');
  AppKeys.use(m.stored());
  assert.equal(row('Full screen').hidden, false);
  more.click();
  assert.equal(shown().length, AppKeys.actions.length);
  assert.equal(page.document.activeElement.className, 'ks-main', 'not a button that is below them all');
  more.focus();
  more.click();
  assert.equal(shown().length, 7);
  // The search of the whole page, which leaves alone what was typed here.
  const { KeysSettings } = page.window;
  assert.equal(KeysSettings.has((text) => /^Help, at the keys/.test(text)), true);
  KeysSettings.search('at the keys');
  assert.deepEqual([shown().map((one) => one.querySelector('.ks-name').textContent), more.hidden], [['Help, at the keys'], true]);
  KeysSettings.search('');
  assert.equal(shown().length, 7);
  // One that is in use does not go with the search, nor when it is no longer a changed one.
  KeysSettings.search('scratch');
  row('New Scratch session').querySelector('.ks-main').focus();
  KeysSettings.search('');
  assert.equal(row('New Scratch session').hidden, false);
  const usual = row('Full screen').querySelectorAll('.ks-btn').find((one) => one.textContent === 'Default');
  usual.focus();
  usual.click();
  await settle();
  assert.equal(row('Full screen').hidden, false);
  assert.equal(page.document.activeElement, usual);
  input.value = 'grid';
  KeysSettings.search('');
  assert.equal(input.value, 'grid');
});

test('a new key that is still held does not act, and a held Esc goes no further', async () => {
  const { page, AppKeys, row, settle } = table();
  const acted = [];
  page.document.addEventListener('keydown', (e) => { acted.push(AppKeys.actionOf(e) || e.key); });
  const X = { code: 'KeyU', ctrlKey: true, shiftKey: true };
  row('Next open session').querySelector('.ks-main').click();
  page.press('U', X);
  await settle();
  assert.equal(AppKeys.keyOf('session-next'), 'Ctrl+Shift+KeyU');
  page.press('U', { ...X, repeat: true });
  assert.deepEqual(acted, []);
  page.press('U', X);
  assert.deepEqual(acted, ['session-next'], 'the next press does');
  row('Help').querySelector('.ks-main').click();
  page.press('Escape', { code: 'Escape' });
  page.press('Escape', { code: 'Escape', repeat: true });
  assert.deepEqual(acted, ['session-next']);
});

test('the words for another layout say what is on the key', async () => {
  const { page, AppKeys, row, settle } = table('win32', [['KeyI', 'ı'], ['Minus', 'ß'], ['KeyP', 'з'], ['KeyG', 'g']]);
  AppKeys.use({ help: 'Ctrl+Shift+Minus', scratch: 'Ctrl+Shift+KeyI' });
  await settle();
  const place = (name) => row(name).querySelector('.ks-place').textContent;
  assert.equal(place('Help'), 'on your keyboard: ß');
  assert.equal(place('New Scratch session'), 'on your keyboard: ı');
  assert.equal(place('Quick switcher'), 'on your keyboard: З');
  assert.equal(place('Show or leave the session grid'), '');
  assert.ok(page);
});

test('a row that lost the keyboard without a blur lets every key go again', () => {
  const { page, AppKeys, row } = table();
  row('Help').querySelector('.ks-main').click();
  const other = page.make('textarea');
  other.focus();
  assert.equal(page.press('a', { code: 'KeyA' }).defaultPrevented, false);
  assert.equal(AppKeys.actionOf(press('G', 'KeyG', 'CS')), 'grid');
});

test('the table is searched by the action and by the key', () => {
  assert.equal(helpMatches('Show or leave the session grid\nCtrl+Shift+G\n', 'grid ctrl+shift+g'), true);
  assert.equal(helpMatches('Show or leave the session grid\nCtrl+Shift+G\n', 'grid F1'), false);
  assert.equal(helpMatches('x', '  '), true);
});
