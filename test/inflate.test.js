'use strict';
// inflate.js, in the Electron binary run as Node: what it relies on may change with Electron.

const test = require('node:test');
const assert = require('node:assert/strict');
const { inSearchIndex } = require('../test-support/in-search-index');

test('the same texts as zlib gives, all from one engine, and damage is an error that harms no later text', () => {
  const out = inSearchIndex(`
    const { createInflate } = require('./inflate');
    const made = [], warned = [];
    let slow = 0;
    process.on('warning', (w) => warned.push(w.name));
    const { createInflateRaw, inflateRawSync } = zlib;
    const replace = (name, value) => Object.defineProperty(zlib, name, { value, configurable: true });
    replace('createInflateRaw', (options) => { made.push(createInflateRaw(options)); return made.at(-1); });
    replace('inflateRawSync', (bytes) => { slow++; return inflateRawSync(bytes); });
    const inflate = createInflate();
    const text = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(32 + (i * i * 7 + i * 31) % 400)).join('');
    const texts = [0, 1, 5, 100, 3000, 70000, 300000].map(text).concat('ab'.repeat(200000), 'one', 'two', 'three', 'four');
    const same = () => texts.every((t) => inflate(zlib.deflateRawSync(t)) === t);
    const before = [same(), same(), made.length, slow, made[0].listenerCount('error')];
    const errors = [Buffer.from('no such thing'), zlib.deflateRawSync(text(3000)).subarray(0, 100), Buffer.alloc(0)].map((bytes) => {
      try { inflate(bytes); return 'no error'; } catch (err) { return isDamage(err); }
    });
    await new Promise(setImmediate);
    return { before, errors, after: same(), warned };`);
  assert.deepEqual(out, { before: [true, true, 1, 0, 0], errors: [true, true, true], after: true, warned: [] });
});
