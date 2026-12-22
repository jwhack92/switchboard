'use strict';
// public/colors.css has every color of the pages, for both looks. One that is
// written out elsewhere stays as it is when the look changes, and nobody sees
// that in the dark look.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dark } = require('../test-support/colors');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8');
const names = fs.readdirSync(PUBLIC).filter((name) => /\.(css|js)$/.test(name) && !name.endsWith('-bundle.js'));
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (all) => all.replace(/[^\n]/g, ' '));

test('no style sheet but colors.css writes a color out', () => {
  const found = [];
  for (const name of names.filter((one) => one.endsWith('.css') && one !== 'colors.css')) {
    const css = withoutComments(read(name));
    for (const block of css.matchAll(/\{([^{}]*)\}/g)) {
      // A picture in the sheet cannot use a variable, and a mask has no color.
      const plain = block[1].replace(/url\("[^"]*"\)|mask-image:[^;]*/g, (all) => ' '.repeat(all.length));
      for (const color of plain.matchAll(/(?:rgb|hsl)a?\(\s*\d[^)]*\)|#[\da-f]{3,8}\b/gi)) {
        found.push(`${name}:${css.slice(0, block.index + 1 + color.index).split('\n').length} ${color[0]}`);
      }
    }
  }
  assert.deepEqual(found, [], 'take a variable of colors.css that says the same, or add one there with a value for each look');
});

test('every color that is asked for is there', () => {
  const missing = new Set();
  for (const name of names) for (const [, asked] of read(name).matchAll(/var\((--c-[\w-]*\w)\)/g)) if (!(asked in dark)) missing.add(`${name}: ${asked}`);
  const editor = read('editor-colors-setup.js');
  for (const [, part] of editor.matchAll(/color\('([\w-]+)'\)/g)) if (!(`--c-code-${part}` in dark)) missing.add(`the editor: ${part}`);
  assert.deepEqual([...missing], []);
});

test('colors.css comes before the sheets that use it', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('href="colors.css"') > 0 && html.indexOf('href="colors.css"') < html.indexOf('href="style.css"'));
});
