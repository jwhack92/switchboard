'use strict';
// The questions before sessions are stopped say the same in the same words: public/stop-words.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const words = require('../public/stop-words');

test('what ends unfinished, for one and for several, and nothing when all rest', () => {
  assert.equal(words.unfinished(0), '');
  assert.equal(words.unfinished(1), '1 session is working. What it is doing ends unfinished.');
  assert.equal(words.unfinished(2, 1), '2 sessions are working, 1 waits for your answer. What they are doing ends unfinished.');
  assert.equal(words.unfinished(0, 3), '3 sessions wait for your answer. What they are doing ends unfinished.');
});

test('nothing is said where nothing is lost: that conversations and files stay is so of every stop', () => {
  for (const stopped of [[], [{ type: 'terminal' }], [{}, { type: 'terminal' }], [undefined, {}]]) assert.equal(words.lost(stopped), '');
});

/** What the page knows of the sessions, and what is said of one. */
function inPage(globals) {
  const context = require('vm').createContext({ activePtyIds: new Set(['a']), sessionBusyState: new Map(), sessionSignals: new Map(), sessionsElsewhere: {}, ...globals });
  const page = require('../test-support/stop-words-in')(context);
  return (session = {}) => page.ofOne({ sessionId: 'a', ...session }, 'a');
}
const WORKS = 'It is working, and that ends unfinished.';
const ASKS = 'It waits for your answer, and what it was doing ends unfinished.';

test('one session: what is said is true for one that works, asks, rests, and for a terminal', () => {
  assert.equal(inPage({})(), '');
  assert.equal(inPage({ sessionBusyState: new Map([['a', true]]) })(), WORKS);
  assert.equal(inPage({ sessionSignals: new Map([['a', { needsYou: true }]]) })(), ASKS);
  assert.deepEqual(inPage({ sessionBusyState: new Map([['a', true]]) })({ type: 'terminal' }), 'What runs in it ends.');
});

test('one whose turn is over while a workflow keeps it busy works in the background, whether that is seen here or not', () => {
  const said = (signals) => inPage({ sessionBusyState: new Map([['a', true]]), sessionSignals: new Map([['a', { busy: true, turnOverMs: 5, ...signals }]]) })();
  const behind = inPage({ sessionSignals: new Map([['a', { workflows: { count: 1 } }]]) })();
  assert.notEqual(behind, WORKS);
  assert.deepEqual([said({ workflows: { count: 1 } }), said({}), said({ turnOverMs: undefined })], [behind, behind, WORKS]);
});

test('a session of the background service and one in the cloud go on: nothing of them ends unfinished', () => {
  const works = { sessionBusyState: new Map([['a', true]]) };
  assert.deepEqual(inPage({ ...works, sessionsElsewhere: { a: { background: true } } })(), 'Only this view closes. The session goes on in the background.');
  assert.deepEqual(inPage({ ...works, sessionsElsewhere: { a: { background: false } } })(), WORKS, 'in another program: the one here is stopped');
  assert.deepEqual(inPage(works)({ type: 'terminal', cloud: { attach: 'x' } }), 'Only this terminal ends. The cloud session goes on.');
});

test('a session that works in another window, and one whose agents go on after its turn, end unfinished too', () => {
  const SessionState = require('../public/session-state');
  const page = (signals) => inPage({ SessionState, sessionSignals: new Map([['a', signals]]) })();
  assert.equal(page({ busy: true, busySinceMs: 5 }), WORKS);
  assert.equal(page({ busy: true, busySinceMs: 5, needsYou: true }), ASKS);
  for (const one of [{ work: { agents: 2, list: [] } }, { workflows: { count: 1 } }, { work: { agents: 0, more: 0, list: [{ kind: 'shell', endMs: null }] } }]) assert.equal(page(one), 'What it started in the background ends unfinished.');
  assert.deepEqual(page({ work: { agents: 0, more: 0, list: [{ kind: 'shell', endMs: 5 }] }, workflows: { count: 0 } }), '');
});

test('of several: each kind is counted, and one that is only shown here goes on', () => {
  const context = require('vm').createContext({
    activePtyIds: new Set(['works', 'asks', 'agents', 'view']), sessionBusyState: new Map([['view', true]]), SessionState: require('../public/session-state'), sessionsElsewhere: { view: { background: true } },
    sessionSignals: new Map([['works', { busy: true, busySinceMs: 5 }], ['asks', { needsYou: true }], ['agents', { work: { agents: 1, list: [] } }]]),
  });
  const page = require('../test-support/stop-words-in')(context);
  const all = ['works', 'asks', 'agents', 'view'].map((sessionId) => ({ sessionId }));
  assert.equal(page.unfinishedOf(all), '1 session is working, 1 waits for your answer, 1 works in the background. What they are doing ends unfinished.');
  assert.equal(page.lost(all), '1 of them goes on in the background.');
  assert.equal(page.lost([all[3]]), 'Only its view closes: it goes on in the background.');
  assert.equal(page.unfinishedOf([all[3]]), '');
});

test('a stop loses nothing only where that was seen: at an empty prompt at rest, or where nothing but a view closes', () => {
  const loses = (globals, session = {}) => {
    const context = require('vm').createContext({ activePtyIds: new Set(['a']), sessionsElsewhere: {}, ...globals });
    return require('../test-support/stop-words-in')(context).loses({ sessionId: 'a', ...session }, 'a');
  };
  assert.equal(loses({}), true, 'nobody can say it');
  assert.equal(loses({ archiveAsks: ({ sessionId }) => sessionId !== 'a' }), false);
  assert.equal(loses({ archiveAsks: () => true }), true);
  assert.equal(loses({ archiveAsks: () => true, sessionsElsewhere: { a: { background: true } } }), false);
  assert.equal(loses({ archiveAsks: () => true }, { type: 'terminal', cloud: { attach: 'x' } }), false);
});

test('no page has these sentences in words of its own, or another word for what is done', () => {
  const dir = path.join(__dirname, '..', 'public');
  const own = /ends unfinished|stays unfinished|will be stopped first|[Dd]elete (?:it anyway|(?:the )?worktree)|(?:confirm|label): '(?:End|Stop it|Stop them and|Delete worktree)|[Tt]ook out of the archive/;
  const found = fs.readdirSync(dir).filter((name) => name.endsWith('.js') && name !== 'stop-words.js' && !name.endsWith('-bundle.js')).flatMap((name) => (
    fs.readFileSync(path.join(dir, name), 'utf8').split('\n').flatMap((line, i) => (own.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line) ? [`${name}:${i + 1} ${line.trim().slice(0, 120)}`] : []))));
  assert.deepEqual(found, []);
});

test('text at a prompt that was not sent is lost with a stop, and that is said', () => {
  globalThis.UnsentText = { holds: (id) => id === 'a' || id === 'b' };
  try {
    assert.equal(words.lost([{ sessionId: 'a' }]), 'The text at its prompt is lost.');
    assert.equal(words.lost([{ sessionId: 'a' }, { sessionId: 'c' }]), 'The text at the prompt of one of them is lost.');
    assert.equal(words.lost([{ sessionId: 'a' }, { sessionId: 'b' }]), 'The text at the prompt of 2 of them is lost.');
    assert.equal(words.lost([{ sessionId: 'c' }]), '');
  } finally { delete globalThis.UnsentText; }
});

test('one that was to go on after the limit does not, and that is said', () => {
  const limit = { limit: { goOn: true } };
  assert.equal(inPage({ sessionSignals: new Map([['a', limit]]) })(), 'It does not go on by itself after the limit.');
  const context = require('vm').createContext({ activePtyIds: new Set(), sessionsElsewhere: {}, sessionSignals: new Map([['a', limit], ['b', {}]]) });
  assert.equal(require('../test-support/stop-words-in')(context).lost([{ sessionId: 'a' }, { sessionId: 'b' }]), '1 of them does not go on by itself after the limit.');
});
