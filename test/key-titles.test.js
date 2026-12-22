'use strict';
// The key in the title of a button (public/key-titles.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { createAppKeys } = require('../public/app-keys');
const { createKeyTitles } = require('../public/key-titles');
const { KEY_GROUPS } = require('../public/keyboard-keys');
const { scripts, ROOT } = require('../test-support/shortcut-scan');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const button = () => ({ title: '', dataset: {} });
const rows = new Map(KEY_GROUPS.flatMap(({ keys }) => keys.map((row) => [row.id, row])));

function page(platform = 'win32') {
  const buttons = [];
  const AppKeys = createAppKeys({ mac: platform === 'darwin' });
  return { AppKeys, titles: createKeyTitles({ platform, AppKeys, all: () => buttons }), add: () => { buttons.push(button()); return buttons.at(-1); } };
}

test('a title has the key behind its words, and follows one that is changed or taken away', () => {
  const { AppKeys, titles, add } = page();
  const scratch = add(), save = add(), forward = add();
  titles.put(scratch, 'New Scratch session', 'scratch');
  titles.put(save, 'Save changes', 'save');
  titles.put(forward, 'Forward', 'back', 1);
  const all = () => [scratch, save, forward].map((el) => el.title);
  assert.deepEqual(all(), ['New Scratch session (Ctrl+Shift+T)', 'Save changes (Ctrl+S)', 'Forward (Alt+Right)']);
  AppKeys.use({ scratch: 'F9', forward: '' });
  assert.deepEqual(all(), ['New Scratch session (F9)', 'Save changes (Ctrl+S)', 'Forward']);
  titles.put(scratch, 'Another name', 'scratch');
  assert.equal(scratch.title, 'Another name (F9)');
});

test('of a row with two keys each keeps its place when the other one is taken away', () => {
  for (const platform of ['win32', 'darwin']) {
    const { AppKeys, titles, add } = page(platform);
    const back = add(), forward = add();
    titles.put(back, 'Back', 'back');
    titles.put(forward, 'Forward', 'back', 1);
    const alt = platform === 'darwin' ? 'Option' : 'Alt';
    AppKeys.use({ back: '' });
    assert.deepEqual([back.title, forward.title], ['Back', `Forward (${alt}+Right)`]);
    AppKeys.use({ back: 'F8', forward: '' });
    assert.deepEqual([back.title, forward.title], ['Back (F8)', 'Forward']);
    AppKeys.use({ back: '', forward: '' });
    assert.deepEqual([back.title, forward.title], ['Back', 'Forward']);
    AppKeys.use({});
    assert.deepEqual([back.title, forward.title], [`Back (${alt}+Left)`, `Forward (${alt}+Right)`]);
  }
});

test('on a Mac it is the key of a Mac', () => {
  const { titles, add } = page('darwin');
  const save = add();
  titles.put(save, 'Save changes', 'save');
  assert.equal(save.title, 'Save changes (Cmd+S)');
});

test('every row a button names is in the list of keys', () => {
  const named = [...read('public/index.html').matchAll(/data-key-of="([\w-]+)"/g)].map((m) => m[1]);
  for (const file of scripts()) named.push(...[...read(file).matchAll(/KeyTitles\.put\(.*, '([\w-]+)'(?:, \d)?\);/g)].map((m) => m[1]), ...[...read(file).matchAll(/window\.ICONS\.\w+, '([\w-]+)'(?:, \d)?\)/g)].map((m) => m[1]));
  assert.ok(named.length > 15, String(named.length));
  assert.deepEqual(named.filter((id) => !rows.has(id)), []);
});

test('a key that is written in a title is in the list, and none is written for two systems', () => {
  const known = new Set([...rows.values()].flatMap(({ key }) => (key.match(/`[^`]+`/g) || []).map((one) => one.slice(1, -1))));
  const wrong = [];
  for (const file of ['public/index.html', ...scripts()]) {
    if (/help-news|keyboard-keys/.test(file)) continue;
    for (const line of read(file).split('\n')) {
      if (/title(?:=|:| =).{0,200}Ctrl\/Cmd/.test(line)) wrong.push(`${file}: ${line.trim()}`);
      for (const [, key] of line.matchAll(/ \(((?:(?:Ctrl|Alt|Shift)\+)+[^\s()]+|F\d+|[A-Z]|Esc|Escape|Enter)\)['"`.]/g)) if (!known.has(key)) wrong.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(wrong, []);
});
