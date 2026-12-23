'use strict';
// public/archive-undo.js: when archiving a running session is asked first.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const SessionState = require('../public/session-state');

const CODE = cut('public/archive-undo.js', 'const JUST_TYPED_MS', 'function archiveRunningQuestion(');

function asks(signals, { screen = 'empty', busy = false, typedAgoMs = 60000, how, look = {}, mayBeTyped = false, isDrawn = true, entry = {} } = {}) {
  const { archiveAsks } = load(CODE, { file: 'public/archive-undo.js', globals: {
    SessionState, sessionSignals: new Map(signals ? [['s', { live: true, ...signals }]] : []), sessionBusyState: new Map([['s', busy]]),
    handoffScreenRead: () => screen, window: { PromptScreen: { promptScreen: (read) => ({ state: read, ...look }) }, UnsentText: { mayBeTyped: () => mayBeTyped }, PromptTyping: { typedAt: () => Date.now() - typedAgoMs } }, openSessions: new Map([['s', entry]]), catchUpTerminal: () => isDrawn, Date,
  } });
  return archiveAsks({ sessionId: 's' }, how);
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
  assert.equal(asks({ limit: { goOn: true } }), true, 'it goes on by itself after the limit');
  assert.equal(asks({ limit: { goOn: false } }), false);
  assert.equal(asks({}, { typedAgoMs: 300 }), true, 'what was typed is not drawn yet, and a turn it began is not told yet');
  assert.equal(asks({}, { typedAgoMs: 300, how: { typed: false } }), false, 'who looks again later need not refuse');
  for (const screen of ['draft', 'question', 'working', 'unknown']) assert.equal(asks({}, { screen }), true, screen);
});

test('an empty prompt that need not be one is asked about', () => {
  assert.equal(asks({}, { look: { isShown: true } }), false, 'an example, and nobody has typed');
  assert.equal(asks({}, { look: { isShown: true }, mayBeTyped: true }), true, 'typed text can look like the example');
  assert.equal(asks({}, { mayBeTyped: true }), false, 'it was typed and deleted, or sent');
  assert.equal(asks({}, { look: { isPutAside: true } }), true, 'a draft was put aside with Ctrl+S');
  assert.equal(asks({}, { isDrawn: false }), true, 'more has arrived than is drawn');
  assert.equal(asks({}, { entry: { history: {} } }), true, 'its page has just been loaded');
});
