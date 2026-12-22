'use strict';
// public/one-look.css: what is there at rest can be read, in both looks.
// Sizes and motion are measured in the real app (scripts/smoke/looks.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { dark, light } = require('../test-support/colors');

const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'one-look.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const channels = (color) => (color.startsWith('#') ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) : color.match(/[\d.]+/g).slice(0, 3).map(Number));
const brightness = (color) => color.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

/** Of a color this faint, on the ground of a card. */
function contrast(look, name, opacity) {
  const of = (one) => channels(look[one] || dark[one]);
  const ground = of('--c-raised-23e');
  const seen = of(name).map((v, i) => v * opacity + ground[i] * (1 - opacity));
  const [a, b] = [brightness(seen), brightness(ground)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

/** The opacity at rest of what a selector names. */
function atRest(selector) {
  let opacity = 1;
  for (const [, selectors, block] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/:hover|:focus/.test(selectors) && selectors.split(',').some((one) => one.trim() === selector)) opacity = Number(/opacity:\s*([\d.]+)/.exec(block)?.[1] ?? opacity);
  }
  return opacity;
}

test('a button with a word can be read without the pointer on it, one with a sign can be seen', () => {
  for (const look of [dark, light]) {
    for (const [selector, least] of [['.ws-item .ws-item-open', 4.5], ['.ws-phase-start', 4.5], ['.ws-item .ws-item-x', 3], ['.pane-row-archive', 3], ['.ws-item-start', 3]]) {
      const got = contrast(look, '--c-quiet-66b', atRest(selector));
      assert.ok(got >= least, `${selector}: ${got.toFixed(2)} to 1 in the ${look === dark ? 'dark' : 'light'} look`);
    }
  }
});
