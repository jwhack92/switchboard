'use strict';

// The threads that read every transcript keep little memory when they wait.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { READING_THREAD } = require('../reading-thread');
const { createSearchStore } = require('../search-store');

/** What V8 holds for the thread after it made and dropped so many MB of small objects. */
async function heldAfter(mb, options) {
  const worker = new Worker(`
    const { parentPort } = require('worker_threads');
    let kept = [];
    for (let i = 0; i < ${mb} * 1024; i++) { kept.push(JSON.parse('{"text":"' + 'x'.repeat(900) + '"}')); if (kept.length > 6000) kept = []; }
    kept = null;
    parentPort.on('message', () => {});
    parentPort.postMessage(require('v8').getHeapSpaceStatistics().filter((s) => s.space_name === 'new_space')[0].space_size);`,
  { eval: true, ...options });
  try { return await new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); }); } finally { await worker.terminate(); }
}

test('a reading thread has little room for new objects, however much it has read', async () => {
  const [usual, reading] = await Promise.all([heldAfter(100, {}), heldAfter(100, READING_THREAD)]);
  assert.ok(reading <= 8 * 2 ** 20, `${reading} bytes, ${usual} without the limit`); // 4 MB as a rule, 4.5 and 6.3 once each on GitHub's computers; 64 without the limit
  assert.ok(usual > 2 * reading, `without the limit it would be ${usual}: is the limit still needed?`);
});

test('the search thread and the token scan are started as reading threads', () => {
  let given = null;
  const log = { info() {}, warn() {}, error() {} };
  const store = createSearchStore({ workerPath: 'w.js', workerData: { a: 1 }, log, spawn: (_file, options) => { given = options; return { on() {}, postMessage() {}, terminate() {} }; } });
  store.start();
  store.close();
  assert.deepEqual(given, { workerData: { a: 1 }, ...READING_THREAD });
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'token-usage.js'), 'utf8'), /new Worker\(ctx\.workerPath, \{ workerData: data, \.\.\.require\('\.\/reading-thread'\)\.READING_THREAD \}\)/);
});
