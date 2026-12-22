'use strict';
// The faults that weigh most after a limit of the plan, for nobody looks then: the
// message sent twice, or into a session that is not where the limit left it; and a
// session that never goes on (plan-use.js, go-on-queue.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { AFTER_MS } = require('../plan-use');
const { boot, T0 } = require('../test-support/plan-use-boot');

const MIN = 60000;
const HOUR = 60 * MIN;
const OVER = T0 + HOUR + AFTER_MS + 300;

const noticeOf = (h) => h.heard.get('after-limit')();
const goAll = (h, ids = null) => h.heard.get('after-limit-continue')({}, ids);
const ids = (h) => h.typed().map(({ id }) => id);
const sent = (h) => { const { request, to } = h.typed().at(-1); return h.answer(request, { ok: true }, to); };
async function stopped(names, options) {
  const h = boot(options);
  for (const name of names) { h.add(name); await h.stopAt(name, T0 + HOUR); }
  return h;
}

test('one that got the message and has not begun yet does not get it again', async () => {
  const h = await stopped(['a', 'b']);
  await h.goTo(OVER);
  goAll(h);
  await sent(h);
  h.busy('a', true);
  await h.goTo(h.T + 24000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await sent(h); // b is slow to begin, and the list is still open in the other window
  assert.equal(goAll(h, ['b']).ok, false);
  assert.equal(h.plan.setGoOn('b', true).ok, false);
  await h.goTo(h.T + 10000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await h.goTo(h.T + MIN); // it was lost: the user may send it once more
  assert.equal(goAll(h, ['b']).ok, true);
});
