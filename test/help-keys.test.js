'use strict';
// The list of keys in Help and in the README (public/help-keys.js) against the code.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { HELP_KEYS, HELP_KEY_GROUPS, helpKeysOn } = require('../public/help-keys');
const { withKeyTable } = require('../scripts/readme-keys');
const { scripts, keysIn, readScript, ROOT } = require('../test-support/shortcut-scan');
const { cut, load } = require('../test-support/source-cut');
const { quickSwitchKey } = require('../public/quick-switcher');
const { viewHistoryStep } = require('../public/view-history');

const shortName = (file) => file.replace(/^public\//, '').replace(/\.js$/, '');

// Keys in the code that are none a user could want to know, and why.
const NOT_LISTED = {
  main: {
    r: 'keeps Ctrl+Shift+R and Cmd+R from reloading',
    forceReload: 'its key is the one kept back above',
    about: 'has no key', unhide: 'has no key',
  },
  'focus-watch': { Process: 'an input method', Dead: 'an accent that waits for its letter' },
  'quick-switcher': { Control: 'a held key', Shift: 'a held key', Alt: 'a held key', Meta: 'a held key' },
};
// Lines that handle a key without asking for one of their own.
const READS_ONLY = {
  'focus-watch': [/MODIFIER_KEYS\.has/, /Array\.from\(e\.key\)\.length/],
  'grid-view': [/Object\.hasOwn\(WINDOW_SHORTCUTS, e\.code\)/, /WINDOW_SHORTCUTS\[e\.code\]\(\)/, /dirMap\[e\.key\]/],
  'help-view': [/HELP_SEEN_KEY/],                         // a storage event
  speech: [/STORE_MUTED/],                                // a storage event
  'terminal-diagnostics': [/^key: e\.key,/, /^code: e\.code,/],
  'terminal-manager': [/const typed = /, /typed\.length === 1/], // isLetterKey
};

/** 'file key' for every key an entry names. */
const claimed = new Set(HELP_KEYS.flatMap((entry) => entry.from.flatMap((from) => {
  const [file, keys] = from.split(': ');
  return keys.split(' ').map((key) => `${file} ${key}`);
})));

/** 'file key' for every key in the code. */
function inTheCode() {
  const found = new Set();
  for (const file of scripts()) {
    const name = shortName(file);
    for (const key of keysIn(readScript(file), { main: name === 'main' }).keys) found.add(`${name} ${key === ' ' ? 'Space' : key}`);
  }
  return found;
}

test('every key in the code is in Help', () => {
  const missing = [...inTheCode()].filter((one) => {
    const [file, key] = one.split(' ');
    return !claimed.has(one) && !NOT_LISTED[file]?.[key];
  });
  assert.deepEqual(missing, [], 'name them in `from` of an entry in public/help-keys.js, then run: node scripts/readme-keys.js');
});

test('every key in Help is in the code', () => {
  const code = inTheCode();
  assert.deepEqual([...claimed].filter((one) => !code.has(one)), []);
  const exceptions = Object.entries(NOT_LISTED).flatMap(([file, keys]) => Object.keys(keys).map((key) => `${file} ${key}`));
  assert.deepEqual(exceptions.filter((one) => !code.has(one)), [], 'an exception that is gone leaves the list');
});

test('no script handles a key in a way the scan cannot read', () => {
  const unread = scripts().flatMap((file) => keysIn(readScript(file), { main: file === 'main.js' }).left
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
        const acts = quickSwitchKey(e, isMac) || viewHistoryStep(e) || page.handleWindowShortcut(e) || page.isSessionNavKey(e) || page.isReportHotkey(e);
        const names = [e.metaKey && 'Cmd', e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && (isMac ? 'Option' : 'Alt'), name];
        if (acts) pressed.add(names.filter(Boolean).join('+'));
      }
    }
    const listed = HELP_KEYS.filter((entry) => entry.global).flatMap((entry) => helpKeysOn(entry, isMac));
    assert.deepEqual([...pressed].sort(), listed.sort(), isMac ? 'Mac' : 'Windows and Linux');
  }
});

test('an entry is whole, and its id is its own', () => {
  const groups = new Set(HELP_KEY_GROUPS.map((group) => group.id));
  for (const entry of HELP_KEYS) {
    assert.ok(entry.what && entry.where && Array.isArray(entry.keys) && groups.has(entry.group), entry.id);
    assert.ok(entry.from.length || entry.id === 'font-size', `${entry.id} says where it is handled`); // the wheel is no key
  }
  assert.equal(new Set(HELP_KEYS.map((entry) => entry.id)).size, HELP_KEYS.length);
});

test('on a Mac Cmd stands for Ctrl, unless the entry says otherwise', () => {
  const of = (id) => helpKeysOn(HELP_KEYS.find((entry) => entry.id === id), true);
  assert.deepEqual(of('switcher'), ['Cmd+Shift+P']);
  assert.deepEqual(of('back'), ['Option+Left', 'Option+Right']);
  assert.deepEqual(of('reload'), []);
});

test('the README has the same keys', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(readme, withKeyTable(readme), 'change public/help-keys.js, then run: node scripts/readme-keys.js');
});
