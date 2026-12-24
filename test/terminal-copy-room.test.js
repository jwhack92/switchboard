'use strict';
// The packed lines that main keeps of a terminal take as much memory as they have bytes
// (terminal-copy.js). Buffer.from() puts a small copy into a block that others share, and
// one that is kept holds all of it: 8 KB in Electron 41, 64 KB in 44. With twenty
// sessions that print, main grew by five megabytes a minute.

const test = require('node:test');
const assert = require('node:assert/strict');
const terminalCopy = require('../terminal-copy');

const piece = (text) => {
  const bytes = new Uint8Array(Buffer.from(text));
  return { bytes, at: new Uint32Array([bytes.length]), wrapped: new Uint8Array(1), some: [], more: [], links: [] };
};

test('terminal copy: packed lines hold no memory but their own', async () => {
  const session = {};
  const pieces = Array.from({ length: 5 }, (_, i) => piece(`a line of the run ${i} `.repeat(300)));
  const message = { isNew: true, had: 0, gone: 0, same: 0, pieces, lengths: [[80, pieces.length]], text: '', mark: 1,
    rows: { ...piece(''), lengths: new Uint32Array(1), cols: 80, rows: 1 } };
  assert.equal(terminalCopy.takeIn(session, message, ''), true);
  for (let i = 0; i < 500 && session.copy.pieces.some((one) => !one.packed); i++) await new Promise((done) => { setTimeout(done, 10); });
  for (const { packed } of session.copy.pieces) {
    assert.ok(packed.length > 0 && packed.length < 2000, String(packed?.length));
    assert.equal(packed.buffer.byteLength, packed.length);
  }
});
