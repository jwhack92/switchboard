'use strict';
// small-zlib.js, in the Electron binary run as Node: what it relies on may change with Electron.

const test = require('node:test');
const assert = require('node:assert/strict');
const { inSearchIndex } = require('../test-support/in-search-index');

test('what one packs zlib unpacks, and the other way round, each from one engine, and damage is an error that harms no later text', async () => {
  const out = await inSearchIndex(`
    const made = [], warned = [];
    let slow = 0;
    process.on('warning', (w) => warned.push(w.name));
    const { createInflateRaw, createDeflateRaw, inflateRawSync, deflateRawSync } = zlib;
    const replace = (name, value) => Object.defineProperty(zlib, name, { value, configurable: true });
    replace('createInflateRaw', (options) => { made.push(createInflateRaw(options)); return made.at(-1); });
    replace('createDeflateRaw', (options) => { made.push(createDeflateRaw(options)); return made.at(-1); });
    replace('inflateRawSync', (bytes) => { slow++; return inflateRawSync(bytes); });
    replace('deflateRawSync', (text) => { slow++; return deflateRawSync(text); });
    const { createDeflate, createInflate } = require('./small-zlib');
    const deflate = createDeflate(), inflate = createInflate();
    const text = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(32 + (i * i * 7 + i * 31) % 400)).join('');
    const noise = Array.from({ length: 200000 }, (_, i) => String.fromCharCode(33 + Math.floor(Math.abs(Math.sin(i) * 1e6)) % 90)).join('');
    const texts = [0, 1, 5, 100, 3000, 70000, 300000].map(text).concat('ab'.repeat(200000), noise, 'one', 'two', 'three', 'four');
    const same = () => texts.every((t) => inflateRawSync(deflate(t)).toString() === t && inflate(deflateRawSync(t)) === t);
    const kept = deflate('kept');
    const before = [same(), same(), made.length, slow, made.map((e) => e.listenerCount('error'))];
    const errors = [Buffer.from('no such thing'), deflateRawSync(text(3000)).subarray(0, 100), Buffer.alloc(0)].map((bytes) => {
      try { inflate(bytes); return 'no error'; } catch (err) { return isDamage(err); }
    });
    await new Promise(setImmediate);
    return { before, errors, after: same(), kept: inflate(kept), warned };`);
  assert.deepEqual(out, { before: [true, true, 2, 0, [0, 0]], errors: [true, true, true], after: true, kept: 'kept', warned: [] });
});
