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
    inflate(kept);
    slow = 0;   // each engine is compared with zlib's own function before its first text, not later
    const before = [same(), same(), made.length, slow, made.map((e) => e.listenerCount('error'))];
    const errors = [Buffer.from('no such thing'), deflateRawSync(text(3000)).subarray(0, 100), Buffer.alloc(0)].map((bytes) => {
      try { inflate(bytes); return 'no error'; } catch (err) { return isDamage(err); }
    });
    await new Promise(setImmediate);
    return { before, errors, after: same(), kept: inflate(kept), warned };`);
  assert.deepEqual(out, { before: [true, true, 2, 0, [0, 0]], errors: [true, true, true], after: true, kept: 'kept', warned: [] });
});

test('when the undocumented function is gone or answers something else, zlib itself does the work, and nothing wrong is kept', async () => {
  const out = await inSearchIndex(`
    const { createInflateRaw, createDeflateRaw } = zlib;
    const ways = {
      gone: null, nothing: () => undefined, text: () => 'hello', list: () => [1, 2], empty: () => Buffer.alloc(0),
      half: (right) => right.subarray(0, right.length >> 1), 'the first answer again': (right, first) => first,
    };
    const wrong = [];
    for (const [what, answer] of Object.entries(ways)) {
      let made = 0;
      for (const [name, create] of [['createInflateRaw', createInflateRaw], ['createDeflateRaw', createDeflateRaw]]) {
        Object.defineProperty(zlib, name, { configurable: true, value: (options) => {
          made++;
          const engine = create(options), real = engine._processChunk;
          let first;
          engine._processChunk = answer && function (...args) { const right = real.apply(this, args); first ||= Buffer.from(right); return answer(right, first); };
          return engine;
        } });
      }
      delete require.cache[require.resolve('./small-zlib')];
      const { createDeflate, createInflate } = require('./small-zlib');
      const deflate = createDeflate(), inflate = createInflate();
      for (let i = 0; i < 20; i++) {
        const text = 'text ' + 'ab'.repeat(i * i) + i;
        let got;
        try { got = zlib.inflateRawSync(deflate(text)).toString() === text && inflate(zlib.deflateRawSync(text)) === text; } catch (err) { got = err.code || err.message; }
        if (got !== true) { wrong.push([what, i, got]); break; }
      }
      if (made !== 2) wrong.push([what, made + ' engines']);
    }
    return wrong;`);
  assert.deepEqual(out, []);
});

test('an engine that failed is closed at once, not when memory is cleared away', async () => {
  const out = await inSearchIndex(`
    const { createInflateRaw } = zlib;
    let closed = 0;
    Object.defineProperty(zlib, 'createInflateRaw', { value: (options) => {
      const engine = createInflateRaw(options), proto = Object.getPrototypeOf(engine._handle);
      if (!proto.counted) { const close = proto.close; proto.counted = true; proto.close = function () { closed++; return close.call(this); }; }
      return engine;
    } });
    const { createInflate } = require('./small-zlib');
    const inflate = createInflate();
    inflate(zlib.deflateRawSync('good'));
    closed = 0;
    let errors = 0;
    for (let i = 0; i < 5; i++) { try { inflate(Buffer.from('no such thing')); } catch { errors++; } }
    return { errors, closed, good: inflate(zlib.deflateRawSync('good')) };`);
  // Ours and the one zlib makes for its error, each time.
  assert.deepEqual(out, { errors: 5, closed: 10, good: 'good' });
});
