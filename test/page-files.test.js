'use strict';
// Every script and style sheet of public/ is loaded by somebody. A merge can
// drop the one line of index.html that names a file: its page then stands there
// without its looks, or without its script, and nothing says so.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8');
const files = fs.readdirSync(PUBLIC);
const pages = files.filter((name) => name.endsWith('.html'));

/** The files a page names in its tags, without the comments. */
const namedBy = (html) => [...html.replace(/<!--[^]*?-->/g, '').matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
/** The files a script of the page starts as a worker, or that one loads: by their name, in quotes. */
const startedBy = (source) => [...source.matchAll(/(?:_WORKER = |importScripts\()'([\w-]+\.js)'/g)].map((m) => m[1]);
/** The files a module of the bundle takes in. */
const takenBy = (source) => [...source.matchAll(/(?:\bfrom|\brequire\(|\bimport)\s*['"]\.\/([\w-]+)(?:\.js)?['"]/g)].map((m) => `${m[1]}.js`);

test('every script and style sheet of public/ is loaded by a page or a bundle', () => {
  const loaded = new Set(pages.flatMap((page) => namedBy(read(page))));
  // What package.json gives to esbuild, and what that takes in.
  const { scripts } = require('../package.json');
  const waiting = Object.values(scripts).flatMap((line) => [...line.matchAll(/esbuild public\/([\w-]+\.js)/g)].map((m) => m[1]));
  assert.ok(waiting.length > 1, 'the bundles were found');
  while (waiting.length) {
    const name = waiting.pop();
    if (loaded.has(name)) continue;
    loaded.add(name);
    waiting.push(...takenBy(read(name)));
  }
  for (const name of loaded) if (name.endsWith('.js') && files.includes(name)) for (const one of startedBy(read(name))) loaded.add(one);
  const alone = files.filter((name) => /\.(js|css)$/.test(name) && !/-bundle\.js$/.test(name) && !loaded.has(name));
  assert.deepEqual(alone, [], 'nobody loads this');
});

test('no page names a file twice, or a style sheet that is not there', () => {
  for (const page of pages) {
    const named = namedBy(read(page));
    assert.deepEqual(named.filter((name, i) => named.indexOf(name) !== i), [], `${page} names a file twice`);
    for (const name of named.filter((one) => one.endsWith('.css'))) assert.ok(fs.existsSync(path.join(PUBLIC, name)), `${page} names ${name}, which is not there`);
  }
});
