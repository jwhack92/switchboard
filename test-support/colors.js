'use strict';
// The variables of public/colors.css, for tests that ask what a color is.

const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', 'public', 'colors.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const inBlock = (block) => Object.fromEntries([...(block || '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
const [first, second] = text.split('@media (prefers-color-scheme: light)');

const dark = inBlock(first);
/** What the light look says itself. */
const light = inBlock(second);

/** CSS with the values in place of the variables. rgb(1 2 3 / 0.5) stays as it is written. */
const resolve = (css, look = dark) => css.replace(/var\((--[\w-]+)\)/g, (as, name) => look[name] ?? dark[name] ?? as);

module.exports = { dark, light, resolve };
