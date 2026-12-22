const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { KEY_GROUPS, keysFor, findKeys, keyTable } = require('../public/keyboard-keys');
const { quickSwitchKey } = require('../public/quick-switcher');

// The one list of keys (public/keyboard-keys.js), against the README and against
// the code that takes the keys. The dialog itself is in the smoke check.

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const rows = KEY_GROUPS.flatMap((group) => group.keys);
const listed = new Set(rows.flatMap(([key]) => key.match(/`[^`]+`/g) || []).map((key) => key.slice(1, -1)));

test('the table in the README is the list of the app', () => {
  const table = read('README.md').split(/\r?\n/).filter((line, i, all) => {
    const from = all.indexOf('| Key | Mac | What it does | Where |');
    return from >= 0 && i >= from && all.slice(from, i + 1).every((l) => l.startsWith('|'));
  });
  assert.equal(table.join('\n'), keyTable().join('\n'),
    `Change public/keyboard-keys.js, and put this into README.md:\n\n${keyTable().join('\n')}\n`);
});

test('every key with Ctrl+Shift that the pages take is in the list', () => {
  const grid = read('public/grid-view.js');
  const block = /const WINDOW_SHORTCUTS = \{([\s\S]*?)\n\};/.exec(grid)[1];
  const letters = [...block.matchAll(/^ {2}Key([A-Z]):/gm)].map((m) => m[1]);
  assert.ok(letters.length >= 5, 'the shortcuts of the window were found');
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (quickSwitchKey({ ctrlKey: true, shiftKey: true, code: 'Key' + letter }, false)) letters.push(letter);
  }
  letters.push(/e\.code === 'Key([A-Z])'/.exec(read('public/terminal-diagnostics.js'))[1]);
  for (const letter of letters) assert.ok(listed.has(`Ctrl+Shift+${letter}`), `Ctrl+Shift+${letter} is missing`);
});

test('no key does two things in one place', () => {
  const seen = new Set();
  for (const [keys, , , where] of rows) {
    for (const key of keys.match(/`[^`]+`/g) || []) {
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

test('the filter takes words of the key, the action and the place, in any order', () => {
  const find = (query) => findKeys(keysFor('win32'), query).flatMap((group) => group.keys.map((row) => row.what));
  assert.equal(find('').length, keysFor('win32').flatMap((g) => g.keys).length);
  assert.deepEqual(find('ctrl+shift+n'), ['New window']);
  assert.deepEqual(find('FOLD all'), ['Fold all, unfold all']);
  assert.ok(find('terminal new line').includes('New line'));
  assert.deepEqual(find('nothing like it'), []);
});
