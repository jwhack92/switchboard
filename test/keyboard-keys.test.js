'use strict';
// The one list of keys (public/keyboard-keys.js), which Help and the README show,
// against the code that takes the keys.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { KEY_GROUPS, keysFor } = require('../public/keyboard-keys');
const { helpKey } = require('../public/help-view');
const { withKeyTable } = require('../scripts/readme-keys');
const { scripts, keysIn, keysOf, ROOT } = require('../test-support/shortcut-scan');
const { cut, load } = require('../test-support/source-cut');
const { quickSwitchKey } = require('../public/quick-switcher');
const { ACTIONS, createAppKeys } = require('../public/app-keys');
const { viewHistoryStep } = require('../public/view-history');
const { isFullScreenKey } = require('../public/full-screen-key');

const rows = KEY_GROUPS.flatMap((group) => group.keys);
const keysOfRow = (key) => (key.match(/`[^`]+`/g) || []).map((one) => one.slice(1, -1));
const shortName = (file) => file.replace(/^public\//, '').replace(/\.js$/, '');

// Keys in the code that are none a user could want to know, and why.
const NOT_LISTED = {
  main: {
    r: 'keeps Ctrl+Shift+R and Cmd+R from reloading',
    forceReload: 'its key is the one kept back above',
    about: 'has no key', unhide: 'has no key',
  },
  'answer-box': { Control: 'a held key', Shift: 'a held key', Alt: 'a held key', Meta: 'a held key', AltGraph: 'a held key' },
  'editor-load': { Space: 'a letter that is kept, unless it presses a button' },
  'focus-watch': { Process: 'an input method', Dead: 'an accent that waits for its letter' },
  'typed-kept': { Enter: 'one that comes with a field is held back for a moment' },
  'quick-switcher': { Control: 'a held key', Shift: 'a held key', Alt: 'a held key', Meta: 'a held key' },
};
// Lines that handle a key without asking for one of their own.
const READS_ONLY = {
  'answer-box': [/now\.key !== e\.key/], // the key that is let go
  'complete-paths': [/\bheld\b/], // the key that has just done its work there, until it is up
  'jsonl-viewer': [/typedInTerminals\+\+/], // that somebody types, not what
  'editor-load': [/CapsLock/, /e\.key\.length !== 1/, /typed \+= e\.key/], // letters for an editor that is on its way
  'editor-keys-setup': [/PASSES\.has/],
  'file-browser': [/keyAction\(event\.key/, /typeAhead\(typed, event\.key/], // read by name
  'file-panel': [/e\.key\.length === 1 .* typed = true/], // that the user types, not what
  'focus-watch': [/MODIFIER_KEYS\.has/, /Array\.from\(e\.key\)\.length/],
  'from-anywhere': [/getModifierState\?\.\('AltGraph'\)/, /that types “/], // any key: the user chooses one
  'keys-settings': [/e\.code \|\| e\.key/],                 // any key: it is the new one
  'help-view': [/HELP_SEEN_KEY/],                         // a storage event
  'menu-keys': [/const isLetter = \[\.\.\.e\.key\]/, /plain\(e\.key\)/],                    // any letter: that of an entry
  'sidebar-keys': [/flowsKey\(stop, e\.key\)/],          // Left and Right, which are asked for right before it
  speech: [/STORE_ENABLED|STORE_MUTED/],                  // storage events
  'terminal-diagnostics': [/^key: e\.key,/, /^code: e\.code,/],
  'terminal-manager': [/const typed = /, /typed\.length === 1/], // isLetterKey
  'file-by-hand': [/const typed = /, /typed\.length === 1/], // the same
};

/** 'file key' for every key a row names. */
const claimed = new Set(rows.flatMap((entry) => entry.from.flatMap((from) => {
  const [file, keys] = from.split(': ');
  return keys.split(' ').map((key) => `${file} ${key}`);
})));

/** 'file key' for every key in the code. */
function inTheCode() {
  const found = new Set();
  for (const file of scripts()) {
    const name = shortName(file);
    for (const key of keysOf(file).keys) found.add(`${name} ${key === ' ' ? 'Space' : key}`);
  }
  return found;
}

test('every key in the code is in the list', () => {
  const missing = [...inTheCode()].filter((one) => {
    const [file, key] = one.split(' ');
    return !claimed.has(one) && !NOT_LISTED[file]?.[key];
  });
  assert.deepEqual(missing, [], 'name them in `from` of a row in public/keyboard-keys.js, then run: node scripts/readme-keys.js');
});

test('every key in the list is in the code', () => {
  const code = inTheCode();
  assert.deepEqual([...claimed].filter((one) => !code.has(one)), []);
  const exceptions = Object.entries(NOT_LISTED).flatMap(([file, keys]) => Object.keys(keys).map((key) => `${file} ${key}`));
  assert.deepEqual(exceptions.filter((one) => !code.has(one)), [], 'an exception that is gone leaves the list');
});

test('no row names a place twice, as two sides of a merge put behind each other do', () => {
  const twice = rows.filter(({ where = '' }) => { const places = where.split(/[,;] /); return new Set(places).size < places.length; });
  assert.deepEqual(twice.map((entry) => `${entry.id}: ${entry.where}`), []);
});

test('no script handles a key in a way the scan cannot read', () => {
  const unread = scripts().flatMap((file) => keysOf(file).left
    .filter((line) => !READS_ONLY[shortName(file)]?.some((known) => known.test(line)))
    .map((line) => `${file}: ${line}`));
  assert.deepEqual(unread, [], 'teach test-support/shortcut-scan.js this form');
});

test('the scan finds a key in each form it knows, and says when it does not', () => {
  const found = (source, options) => [...keysIn(source, options).keys];
  assert.deepEqual(found("if (e.key === 'Escape' || event.code !== \"KeyQ\") x();"), ['Escape', 'KeyQ']);
  assert.deepEqual(found("if (e.key.toLowerCase() === 'f') x();"), ['f']);
  assert.deepEqual(found("if (['Enter', ' '].includes(e.key)) x();"), ['Enter', ' ']);
  assert.deepEqual(found('const to = { ArrowDown: 1, End: 2 }[e.key];'), ['ArrowDown', 'End']);
  assert.deepEqual(found("isLetterKey(e, 'v')"), ['v']);
  assert.deepEqual(found("if (AppKeys.actionOf(e) === 'grid' || { back: 1, 'help-keys': 2 }[AppKeys.actionOf(e)]) x();"), ['grid', 'back', 'help-keys']);
  assert.deepEqual(found("[{ key: 'Mod-g', run }]"), ['Mod-g']);
  assert.deepEqual(found("{ role: 'reload' }, { accelerator: 'F5' }", { main: true }).sort(), ['F5', 'reload']);
  assert.deepEqual(found("const to = { Home: 0 }[key]; if (key === 'F5') x();", { byName: true }), ['Home', 'F5']);
  assert.deepEqual(found("// e.key === 'F9'\n/* e.key === 'F8' */"), []);
  assert.deepEqual(keysIn("switch (e.key) { case 'F7': }").left.length, 1);
});

// The scan sees no modifiers. The keys that work everywhere are few enough to try all.
const NAMES = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', BracketLeft: '[', BracketRight: ']' };
const EVERY_KEY = [
  ...[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => ({ code: `Key${letter}`, key: letter.toLowerCase(), name: letter })),
  ...[...'0123456789'].map((digit) => ({ code: `Digit${digit}`, key: digit, name: digit })),
  ...Array.from({ length: 12 }, (_, i) => ({ code: `F${i + 1}`, key: `F${i + 1}`, name: `F${i + 1}` })),
  ...Object.entries(NAMES).map(([code, name]) => ({ code, name, key: code.startsWith('Bracket') ? name : code })),
];

/** What the handlers do with every key there is, as labels. changes: what the user changed. */
function pressAll(isMac, changes = {}) {
  const AppKeys = global.AppKeys = createAppKeys({ mac: isMac });
  AppKeys.use(changes);
  const page = load([ // two files in one scope, as in the page
    cut('public/grid-view.js', 'const WINDOW_SHORTCUTS = {', '// Returns true if the key combo is a session nav shortcut'),
    cut('public/grid-view.js', '// Returns true if the key combo is a session nav shortcut', '// The last four: from card'),
    cut('public/terminal-diagnostics.js', '  function isReportHotkey(e) {', '  // --- Focus watch ---'),
    cut('public/view-menu.js', '  api.handleScratchKey = ', '\n})();'),
  ].join('\n'), {
    file: 'public/grid-view.js',
    globals: { AppKeys, api: {}, isDialogOpen: () => false, window: {} },
  });
  const pressed = new Set();
  for (const { code, key, name } of EVERY_KEY) {
    for (let bits = 0; bits < 16; bits++) {
      const e = { type: 'keyup', key, code, ctrlKey: !!(bits & 1), shiftKey: !!(bits & 2), altKey: !!(bits & 4), metaKey: !!(bits & 8), preventDefault() {} };
      const acts = helpKey(e) || quickSwitchKey(e) || viewHistoryStep(e) || page.api.handleScratchKey(e) || page.handleWindowShortcut(e) || page.isSessionNavKey(e) || page.isReportHotkey(e) || isFullScreenKey(e);
      const names = [e.ctrlKey && 'Ctrl', e.altKey && (isMac ? 'Option' : 'Alt'), e.metaKey && (isMac ? 'Cmd' : 'Win'), e.shiftKey && 'Shift', name];
      if (acts) pressed.add(names.filter(Boolean).join('+'));
    }
  }
  delete global.AppKeys;
  return { pressed: [...pressed].sort(), AppKeys };
}

/** The keys that Help shows for the actions the user can change. */
const listedFor = (isMac, AppKeys) => keysFor(isMac ? 'darwin' : 'win32', AppKeys).flatMap((group) => group.keys)
  .filter(({ id }) => rows.find((row) => row.id === id).acts).flatMap(({ key }) => keysOfRow(key)).sort();

test('the keys that work everywhere are the listed ones, with their modifiers', () => {
  for (const isMac of [false, true]) {
    const { pressed, AppKeys } = pressAll(isMac);
    assert.ok(pressed.length > 20);
    assert.deepEqual(pressed, listedFor(isMac, AppKeys), isMac ? 'Mac' : 'Windows and Linux');
    assert.deepEqual(listedFor(isMac, AppKeys), listedFor(isMac, null), 'the README has them as they are at first');
  }
});

test('no handler compares keys by itself: with other keys set only those act, and Help shows them', () => {
  const codes = EVERY_KEY.filter(({ code }) => /^(?:Key|Digit)/.test(code)).map(({ code }) => code);
  const changes = Object.fromEntries(ACTIONS.map(({ id }, i) => [id, `Ctrl+Alt+Shift+${codes[i]}`]));
  for (const isMac of [false, true]) {
    const { pressed, AppKeys } = pressAll(isMac, changes);
    assert.deepEqual(pressed, ACTIONS.map(({ id }) => AppKeys.label(id)).sort());
    assert.deepEqual(listedFor(isMac, AppKeys), pressed);
    assert.deepEqual(pressAll(isMac, Object.fromEntries(ACTIONS.map(({ id }) => [id, '']))).pressed, []);
  }
});

test('Help: a row with a key taken off, one with both, and the words that were about the old key', () => {
  const AppKeys = createAppKeys();
  AppKeys.use({ back: '', switcher: '', 'nav-left': '', 'nav-right': '', help: 'Ctrl+Shift+KeyF' });
  const row = (id) => keysFor('win32', AppKeys).flatMap((group) => group.keys).find((one) => one.id === id);
  assert.equal(row('back').key, 'no key, `Alt+Right`, side buttons of the mouse');
  assert.equal(row('switcher').key, 'No key');
  assert.equal(row('left-right').key, 'No key');
  assert.doesNotMatch(row('left-right').what, /word/);
  assert.equal(row('help').key, '`Ctrl+Shift+F`');
  assert.doesNotMatch(row('help').where, /terminal/);
});

test('every action is in one row of the list, and no script but app-keys.js asks for the key of one', () => {
  assert.deepEqual(rows.flatMap((row) => row.acts || []).sort(), ACTIONS.map(({ id }) => id).sort());
  // Letters by their place are only ever keys of actions; F1 and Alt with an arrow have one owner too.
  const own = new Set(['F1', 'KeyR', ...ACTIONS.map(({ key }) => key.split('+').at(-1)).filter((name) => !name.startsWith('Arrow'))]);
  const asking = scripts().filter((file) => file !== 'public/app-keys.js')
    .flatMap((file) => [...keysOf(file).keys].filter((key) => own.has(key) || /^Key[A-Z]$/.test(key)).map((key) => `${file} ${key}`));
  // With Option a Mac gives another letter, so Option+Cmd+F is asked for by its place.
  assert.deepEqual(asking.filter((one) => one !== 'public/replace-in-files.js KeyF'), [], 'ask AppKeys.actionOf(e)');
});

test('a row is whole, and its id is its own', () => {
  const NOT_IN_OUR_CODE = ['font-size', 'scroll', 'column']; // the wheel and a drag are no keys, and xterm.js scrolls
  for (const { id, key, mac, what, where, from } of rows) {
    assert.ok(id && key && typeof mac === 'string' && what && where, id || what);
    assert.ok(from.length || NOT_IN_OUR_CODE.includes(id), `${id} says where it is handled`);
  }
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
});

test('the README has the same keys', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(readme, withKeyTable(readme), 'change public/keyboard-keys.js, then run: node scripts/readme-keys.js');
});

test('no key does two things in one place', () => {
  const seen = new Set();
  for (const { key: keys, where } of rows) {
    for (const key of keysOfRow(keys)) {
      assert.ok(!seen.has(key + where), `${key} is there twice for: ${where}`);
      seen.add(key + where);
    }
  }
});

test('each computer sees its own keys', () => {
  const all = (platform) => keysFor(platform).flatMap((group) => group.keys);
  const keyOf = (platform, what) => all(platform).find((row) => row.what.startsWith(what))?.key;
  assert.equal(keyOf('win32', 'New window'), '`Ctrl+Shift+N`');
  assert.equal(keyOf('darwin', 'New window'), '`Cmd+Shift+N`');
  assert.equal(keyOf('darwin', 'New line'), '`Shift+Enter`');
  assert.equal(keyOf('darwin', 'Send it too'), '`Ctrl+Enter`, or `Cmd+Enter`');
  assert.equal(keyOf('win32', 'Quit'), undefined, 'Ctrl+Q is a key of Linux');
  assert.equal(keyOf('linux', 'Quit'), '`Ctrl+Q`');
  assert.equal(keyOf('win32', 'Hide the app'), undefined);
  const whereOf = (platform) => all(platform).find((row) => row.what === 'Full screen').where;
  assert.deepEqual([whereOf('win32'), whereOf('darwin')], ['Everywhere', 'Everywhere']);
  assert.equal(keyOf('darwin', 'Reload'), undefined);
  for (const platform of ['win32', 'linux']) for (const { key } of all(platform)) assert.doesNotMatch(key, /Cmd|Option|–/);
});
