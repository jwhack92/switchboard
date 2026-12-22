'use strict';
// README.md and docs/ name settings and keys of the app, and link to each other.
// This fails when a setting gets another name, a key goes, or a file moves, and
// the text still has the old one. How a sentence is put does not matter here:
// a setting is looked for only as "**Name** in **Global Settings**" or
// "In **Global Settings**, turn on **Name**", a key only in `backticks`.
// The table of keys has a test of its own (keyboard-keys.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SETTINGS } = require('../public/settings-list');
const { KEY_GROUPS } = require('../public/keyboard-keys');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const FILES = ['README.md', ...fs.readdirSync(path.join(ROOT, 'docs')).filter((name) => name.endsWith('.md')).map((name) => `docs/${name}`)];
/** Without code blocks and tables. */
const prose = (text) => text.replace(/^```[^]*?^```/gm, '').replace(/^\|.*$/gm, '');

/** The names that a text says are in Global Settings. */
function namedSettings(text) {
  const before = /((?:\*\*[^*\n]+\*\*(?:, | and )?)+) in \*\*Global Settings\*\*/g;
  const after = /In \*\*Global Settings\*\*, turn (?:on|off) (\*\*[^*\n]+\*\*)/g;
  return [before, after].flatMap((form) => [...text.matchAll(form)])
    .flatMap(([, names]) => [...names.matchAll(/\*\*([^*]+)\*\*/g)].map(([, name]) => name));
}

/** The keys in backticks: with a modifier, or F1 to F12. Not a click or the mouse wheel. */
const namedKeys = (text) => [...text.matchAll(/`((?:(?:Ctrl|Cmd|Alt|Option|Shift)\+)+(?!click|mouse)[^`]+|F\d+)`/g)].map(([, key]) => key);

/** The headings as GitHub makes links of them. */
const anchors = (text) => [...text.matchAll(/^#+ (.+)$/gm)]
  .map(([, title]) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-'));

test('a setting that the text names is in Global Settings under that name', () => {
  // A button of the form counts too: "Check for Updates" stands beside the version.
  const buttons = [...read('public/settings-panel.js').matchAll(/<button[^>]*>([^<$]+)<\/button>/g)].map(([, label]) => label);
  const known = new Set([...SETTINGS.filter((one) => one.only !== 'project').map((one) => one.label), ...buttons]);
  const named = FILES.flatMap((file) => namedSettings(prose(read(file))).map((name) => ({ file, name })));
  assert.ok(named.length >= 8, `only ${named.length} were read`);
  assert.deepEqual(named.filter(({ name }) => !known.has(name)), []);
});

test('a key that the text names is a key of the app', () => {
  const known = new Set(KEY_GROUPS.flatMap(({ keys }) => keys).flatMap(({ key, mac }) => [...`${key} ${mac}`.matchAll(/`([^`]+)`/g)].map(([, one]) => one)));
  const named = FILES.flatMap((file) => namedKeys(prose(read(file))).map((key) => ({ file, key })));
  assert.ok(named.length >= 10, `only ${named.length} were read`);
  assert.deepEqual(named.filter(({ key }) => !known.has(key)), []);
});

test('a link inside the repository leads to a file, and to a heading that is there', () => {
  const broken = [];
  let links = 0;
  for (const file of FILES) {
    for (const [, target] of read(file).replace(/^```[^]*?^```/gm, '').matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      links++;
      const [to, heading] = target.split('#');
      const at = to ? path.join(path.dirname(file), to) : file;
      if (!fs.existsSync(path.join(ROOT, at)) || (heading && !anchors(read(at)).includes(heading))) broken.push(`${file}: ${target}`);
    }
  }
  assert.ok(links >= 10, `only ${links} were read`);
  assert.deepEqual(broken, []);
});

test('what is looked for in a text', () => {
  assert.deepEqual(namedSettings('**A b** and **C** in **Global Settings** turn on. **D** in **Project Settings**. In **Global Settings**, turn on **E**.'), ['A b', 'C', 'E']);
  assert.deepEqual(namedKeys('`Ctrl+Shift+P`, `F1`, `Ctrl+click`, `Enter`, `claude -p` and Ctrl+X'), ['Ctrl+Shift+P', 'F1']);
});
