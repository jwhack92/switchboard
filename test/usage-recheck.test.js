'use strict';
// The usage gauge of public/app.js: after a missing or refused sign-in it looks
// again before the five-minute poll.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const GAUGE = cut('public/app.js', '// A sign-in that is missing or was refused usually clears', 'whileVisible(refreshQuotaGauge, 5 * 60 * 1000);');

/** The gauge with its first read done; answers are taken in order, the last one again and again. */
async function boot(answers) {
  const h = { asked: 0, timers: new Map(), chip: null, title: null, listeners: new Set() };
  h.document = { hidden: false, addEventListener: (_name, fn) => h.listeners.add(fn) };
  let ids = 0;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  load(GAUGE, {
    file: 'public/app.js',
    globals: {
      document: h.document,
      window: { api: { getUsage: async () => { h.asked++; return answers.length > 1 ? answers.shift() : answers[0]; } } },
      setTimeout: (fn, ms) => { h.timers.set(++ids, { fn, ms }); return ids; },
      clearTimeout: (id) => h.timers.delete(id),
      quotaGaugeEl: { style: {}, replaceChildren: (...children) => { h.chip = children[0]; } },
      billingChips: () => [],
      buildQuotaBar: (row) => row.label,
      buildStateChip: ({ text, title }) => { h.title = title; return text; },
    },
  });
  await settle();
  h.fire = async () => { const [[id, timer]] = h.timers; h.timers.delete(id); timer.fn(); await settle(); };
  h.show = async (seen) => { h.document.hidden = !seen; for (const fn of [...h.listeners]) { h.listeners.delete(fn); fn(); } await settle(); };
  h.waits = () => [...h.timers.values()].map((t) => t.ms);
  return h;
}

test('usage gauge: a refused or missing sign-in is read again after 45 s until it clears', async () => {
  const ok = { _verdict: 'ok', limits: [{ label: 'Current session' }] };
  const h = await boot([{ _verdict: 'unknown', _reason: 'http_401' }, { _verdict: 'unknown', _reason: 'no_token' }, ok]);
  assert.equal(h.chip, 'Usage: sign-in expired');
  assert.match(h.title, /looks for a new sign-in every 45 seconds\.$/);
  assert.deepEqual(h.waits(), [45000]);
  await h.fire();
  assert.equal(h.chip, 'Usage: not signed in');
  assert.deepEqual(h.waits(), [45000], 'one timer at a time');
  await h.fire();
  assert.equal(h.chip, 'Current session');
  assert.deepEqual(h.waits(), []);
  assert.equal(h.asked, 3);
});

test('usage gauge: a window that cannot be seen does not look for the sign-in, and does so when it is back', async () => {
  const h = await boot([{ _verdict: 'unknown', _reason: 'no_token' }, { _verdict: 'ok', limits: [{ label: 'Current session' }] }]);
  h.document.hidden = true;
  await h.fire();
  assert.deepEqual([h.asked, h.waits()], [1, []]);
  await h.show(true);
  assert.deepEqual([h.asked, h.chip], [2, 'Current session']);
  await h.show(false);
  assert.equal(h.asked, 2);
});

test('usage gauge: a rate limit or a lost network waits for the next poll', async () => {
  for (const _reason of ['http_429', 'network']) {
    const h = await boot([{ _verdict: 'unknown', _reason, _rateLimited: _reason === 'http_429' }]);
    assert.deepEqual(h.waits(), [], _reason);
  }
});
