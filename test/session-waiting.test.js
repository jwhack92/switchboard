'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionWaiting } = require('../session-waiting');

const QUESTION = { kind: 'attention', text: 'Which color?' };

function boot() {
  const activeSessions = new Map([['a', {}], ['b', {}]]);
  const sent = [];
  const waiting = createSessionWaiting({ activeSessions, broadcast: (...args) => { sent.push(args); } });
  return { waiting, sent, activeSessions, a: activeSessions.get('a'), b: activeSessions.get('b') };
}

test('session waiting: a question marks the session in every window until the CLI works again', () => {
  const h = boot();
  h.waiting.noticed(h.a, { kind: 'idle', text: 'Done.' });
  h.waiting.noticed(h.a, { kind: null, text: 'x' });
  h.waiting.working(h.a);
  assert.deepEqual(h.sent, [], 'nothing waits, nothing is sent');

  h.waiting.noticed(h.a, QUESTION);
  h.waiting.noticed(h.a, { kind: 'attention', text: 'Claude needs your permission' });
  assert.deepEqual(h.sent, [['waiting-sessions', ['a']]], 'said once');
  assert.deepEqual([...h.a._asked], ['Which color?', 'Claude needs your permission']);

  h.waiting.noticed(h.b, QUESTION);
  assert.deepEqual(h.waiting.ids(), ['a', 'b']);
  h.waiting.working(h.a);
  assert.deepEqual(h.sent.at(-1), ['waiting-sessions', ['b']]);
  assert.equal(h.a._asked, null, 'the same words can be an ordinary reply next time');
});

test('session waiting: the keys that answer or dismiss end it, moving about and typing do not', () => {
  for (const data of ['\x1b[A', '\x1b[B', '\t', ' ', 'x', 'some text', '\x1b[I', '']) {
    const h = boot();
    h.waiting.noticed(h.a, QUESTION);
    h.waiting.typed(h.a, data);
    assert.deepEqual(h.waiting.ids(), ['a'], JSON.stringify(data));
  }
  for (const [data, forgets] of [['\r', false], ['2', false], ['\x1b', true], ['\x03', true]]) {
    const h = boot();
    h.waiting.noticed(h.a, QUESTION);
    h.waiting.typed(h.a, data);
    assert.deepEqual(h.sent.at(-1), ['waiting-sessions', []], JSON.stringify(data));
    assert.equal(h.a._asked === null, forgets, `${JSON.stringify(data)}: only a dismissed question is forgotten; an answered one may have a next part`);
  }
});

test('session waiting: a session that ended waits no more', () => {
  const h = boot();
  h.waiting.noticed(h.a, QUESTION);
  h.a.exited = true;
  assert.deepEqual(h.waiting.ids(), []);
  h.waiting.ended(h.a);
  assert.deepEqual(h.sent.at(-1), ['waiting-sessions', []]);
  h.waiting.ended(h.b);
  assert.equal(h.sent.length, 2);
});

test('session waiting: a session that gets a new id with a question open is marked under that id', () => {
  const h = boot();
  h.waiting.rekeyed(h.a);
  assert.deepEqual(h.sent, [], 'nothing is open');
  h.waiting.noticed(h.a, QUESTION);
  h.activeSessions.delete('a');
  h.activeSessions.set('a2', h.a);
  h.waiting.rekeyed(h.a);
  assert.deepEqual(h.sent.at(-1), ['waiting-sessions', ['a2']]);
});
