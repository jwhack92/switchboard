'use strict';
// What a click on a row does with a session that ended by an error (public/read-first.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { openFromRow } = require('../public/read-first');

function click({ entry, active = 'other', session = {} }) {
  const did = [];
  Object.assign(globalThis, {
    openSessions: new Map(entry ? [['a', entry]] : []), activeSessionId: active,
    openSession: () => { did.push('open'); }, showSession: (id) => { did.push(`show ${id}`); }, takeViewTurn: () => { did.push('turn'); },
  });
  openFromRow({ sessionId: 'a', ...session });
  return did;
}

test('the first click shows what a session that failed has printed, and the next one starts it', () => {
  const failed = { closed: true, exitBanner: 'exited' };
  assert.deepEqual(click({ entry: failed }), ['turn', 'show a']);
  assert.deepEqual(click({ entry: failed, active: 'a' }), ['open']);
});

test('every other session opens at once', () => {
  assert.deepEqual(click({}), ['open']);
  assert.deepEqual(click({ entry: { closed: false } }), ['open']);
  assert.deepEqual(click({ entry: { closed: true } }), ['open'], 'nothing is left to read');
  assert.deepEqual(click({ entry: { closed: true, exitBanner: 'x' }, session: { cloud: true } }), ['open'], 'it has a rule of its own');
});
