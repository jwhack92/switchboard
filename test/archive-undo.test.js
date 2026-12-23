'use strict';
// public/archive-undo.js: when archiving a running session is asked first.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const SessionState = require('../public/session-state');

const CODE = cut('public/archive-undo.js', 'function archiveAsks({ sessionId }) {', 'function archiveRunningQuestion(session) {');

function asks(signals, { screen = 'empty', busy = false } = {}) {
  const { archiveAsks } = load(CODE, { file: 'public/archive-undo.js', globals: {
    SessionState, sessionSignals: new Map(signals ? [['s', { live: true, ...signals }]] : []), sessionBusyState: new Map([['s', busy]]),
    handoffScreenRead: () => screen, window: { PromptScreen: { promptScreen: (read) => ({ state: read }) } },
  } });
  return archiveAsks({ sessionId: 's' });
}

test('a session that rests at an empty prompt is archived without a question', () => {
  assert.equal(asks({}), false);
  assert.equal(asks({ work: { agents: 0, more: 0, list: [{ kind: 'shell', endMs: 5 }] } }), false, 'what has ended holds nobody');
});

test('one that does something, asks, has text at its prompt or cannot be seen is asked about', () => {
  assert.equal(asks(null), true, 'nothing is known of it');
  assert.equal(asks({ busy: true, busySinceMs: 1 }), true);
  assert.equal(asks({}, { busy: true }), true);
  assert.equal(asks({ needsYou: true }), true);
  assert.equal(asks({ workflows: { count: 1 } }), true);
  assert.equal(asks({ work: { agents: 0, more: 0, list: [{ kind: 'shell', endMs: null }] } }), true, 'a server it started');
  assert.equal(asks({ isTerminal: true }), true);
  for (const screen of ['draft', 'question', 'working', 'unknown']) assert.equal(asks({}, { screen }), true, screen);
});
