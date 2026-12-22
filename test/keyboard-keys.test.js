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
const { isScratchKey } = require('../public/view-menu');
const { viewHistoryStep } = require('../public/view-history');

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
  'editor-load': { Space: 'a letter that is kept, unless it presses a button' },
  'focus-watch': { Process: 'an input method', Dead: 'an accent that waits for its letter' },
  'quick-switcher': { Control: 'a held key', Shift: 'a held key', Alt: 'a held key', Meta: 'a held key' },
};
// Lines that handle a key without asking for one of their own.
const READS_ONLY = {
  'editor-load': [/CapsLock/, /e\.key\.length !== 1/, /typed \+= e\.key/], // letters for an editor that is on its way
  'editor-keys-setup': [/PASSES\.has/],
  'file-browser': [/keyAction\(event\.key/, /typeAhead\(typed, event\.key/], // read by name
  'focus-watch': [/MODIFIER_KEYS\.has/, /Array\.from\(e\.key\)\.length/],
  'from-anywhere': [/getModifierState\?\.\('AltGraph'\)/, /that types “/], // any key: the user chooses one
  'grid-view': [/Object\.hasOwn\(WINDOW_SHORTCUTS, e\.code\)/, /WINDOW_SHORTCUTS\[e\.code\]\(\)/, /dirMap\[e\.key\]/],
  'help-view': [/HELP_SEEN_KEY/],                         // a storage event
  speech: [/STORE_ENABLED|STORE_MUTED/],                  // storage events
  'terminal-diagnostics': [/^key: e\.key,/, /^code: e\.code,/],
  'terminal-manager': [/const typed = /, /typed\.length === 1/], // isLetterKey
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
  assert.deepEqual(found("[{ key: 'Mod-g', run }]"), ['Mod-g']);
  assert.deepEqual(found("{ role: 'reload' }, { accelerator: 'F5' }", { main: true }).sort(), ['F5', 'reload']);
  assert.deepEqual(found("const to = { Home: 0 }[key]; if (key === 'F5') x();", { byName: true }), ['Home', 'F5']);
  assert.deepEqual(found("// e.key === 'F9'\n/* e.key === 'F8' */"), []);
  assert.deepEqual(keysIn("switch (e.key) { case 'F7': }").left.length, 1);
});

// The scan sees no modifiers. The keys that work everywhere are few enough to try all.
test('the keys that work everywhere are the listed ones, with their modifiers', () => {
  const NAMES = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', BracketLeft: '[', BracketRight: ']' };
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => ({ code: `Key${letter}`, key: letter.toLowerCase(), name: letter }));
  const digits = [...'0123456789'].map((digit) => ({ code: `Digit${digit}`, key: digit, name: digit }));
  const fKeys = Array.from({ length: 12 }, (_, i) => ({ code: `F${i + 1}`, key: `F${i + 1}`, name: `F${i + 1}` }));
  const others = Object.entries(NAMES).map(([code, name]) => ({ code, name, key: code.startsWith('Bracket') ? name : code }));

  for (const isMac of [false, true]) {
    const page = load([ // two files in one scope, as in the page
      cut('public/grid-view.js', 'const WINDOW_SHORTCUTS = {', '// Returns true if the key combo is a session nav shortcut'),
      cut('public/grid-view.js', '// Returns true if the key combo is a session nav shortcut', 'function handleSessionNavKey(e) {'),
      cut('public/terminal-diagnostics.js', '  function isReportHotkey(e) {', '  // --- Focus watch ---'),
    ].join('\n'), {
      file: 'public/grid-view.js',
      globals: { isMac, isDialogOpen: () => false, window: { api: { platform: isMac ? 'darwin' : 'win32' } } },
    });
    const pressed = new Set();
    for (const { code, key, name } of [...letters, ...digits, ...fKeys, ...others]) {
      for (let bits = 0; bits < 16; bits++) {
        const e = { type: 'keyup', key, code, ctrlKey: !!(bits & 1), shiftKey: !!(bits & 2), altKey: !!(bits & 4), metaKey: !!(bits & 8), preventDefault() {} };
        if (e.ctrlKey && e.metaKey) continue; // the handlers do not look at the other one of the two
        const acts = helpKey(e, isMac) || quickSwitchKey(e, isMac) || viewHistoryStep(e) || isScratchKey(e, isMac) || page.handleWindowShortcut(e) || page.isSessionNavKey(e) || page.isReportHotkey(e);
        const names = [e.metaKey && 'Cmd', e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && (isMac ? 'Option' : 'Alt'), name];
        if (acts) pressed.add(names.filter(Boolean).join('+'));
      }
    }
    const listed = keysFor(isMac ? 'darwin' : 'win32').flatMap((group) => group.keys)
      .filter(({ id }) => rows.find((row) => row.id === id).global).flatMap(({ key }) => keysOfRow(key));
    assert.deepEqual([...pressed].sort(), listed.sort(), isMac ? 'Mac' : 'Windows and Linux');
  }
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
  assert.deepEqual([whereOf('win32'), whereOf('darwin')], ['Outside a terminal', 'Everywhere']);
  assert.equal(keyOf('darwin', 'Reload'), undefined);
  for (const platform of ['win32', 'linux']) for (const { key } of all(platform)) assert.doesNotMatch(key, /Cmd|Option|–/);
});
