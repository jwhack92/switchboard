'use strict';
// The questions before sessions are stopped say the same in the same words: public/stop-words.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const words = require('../public/stop-words');

test('what ends unfinished, for one and for several, and nothing when all rest', () => {
  assert.equal(words.unfinished(0), '');
  assert.equal(words.unfinished(1), '1 session is working right now. What it is doing ends unfinished.');
  assert.equal(words.unfinished(2, 1), '2 sessions are working right now. What they are doing ends unfinished. 1 session waits for your answer. What it was doing ends unfinished.');
  assert.equal(words.unfinished(0, 3), '3 sessions wait for your answer. What they were doing ends unfinished.');
});

test('what stays, and a terminal has no conversation', () => {
  assert.equal(words.stays([]), '');
  assert.equal(words.stays([{ type: 'terminal' }]), '');
  assert.equal(words.stays([{}, { type: 'terminal' }]), 'Its conversation stays. The files of your project stay as they are.');
  assert.equal(words.stays([undefined, {}]), 'Their conversations stay. The files of your project stay as they are.');
});

/** What the page knows of the sessions, and the paragraphs for each. */
function inPage(globals) {
  const context = require('vm').createContext({ activePtyIds: new Set(['a']), pendingSessions: new Map(), sessionBusyState: new Map(), sessionSignals: new Map(), sessionsElsewhere: {}, ...globals });
  const page = require('../test-support/stop-words-in')(context);
  return (session = {}) => [...page.ofOne({ sessionId: 'a', ...session }, 'a')];
}
const STAYS = 'Its conversation stays. The files of your project stay as they are.';

test('one session: what is said is true for one that works, asks, rests, has said nothing, and for a terminal', () => {
  assert.deepEqual(inPage({})(), [STAYS]);
  assert.deepEqual(inPage({ sessionBusyState: new Map([['a', true]]) })(), ['It is working right now. What it is doing ends unfinished.', STAYS]);
  assert.deepEqual(inPage({ sessionSignals: new Map([['a', { needsYou: true }]]) })(), ['It waits for your answer. What it was doing ends unfinished.', STAYS]);
  assert.deepEqual(inPage({ pendingSessions: new Map([['a', {}]]) })(), ['What was said in it stays. If that is nothing yet, it leaves the list. The files of your project stay as they are.']);
  assert.deepEqual(inPage({ sessionBusyState: new Map([['a', true]]) })({ type: 'terminal' }), ['What runs in it ends.']);
});

test('a session of the background service and one in the cloud go on: nothing of them ends unfinished', () => {
  const works = { sessionBusyState: new Map([['a', true]]) };
  assert.deepEqual(inPage({ ...works, sessionsElsewhere: { a: { background: true } } })(), ['Only this view is closed. The session goes on in the background.']);
  assert.deepEqual(inPage({ ...works, sessionsElsewhere: { a: { background: false } } })().length, 2, 'in another program: the one here is stopped');
  assert.deepEqual(inPage(works)({ type: 'terminal', cloud: { attach: 'x' } }), ['Only this terminal ends. The cloud session goes on.']);
});

test('a session that works in another window, and one whose agents go on after its turn, end unfinished too', () => {
  const SessionState = require('../public/session-state');
  const page = (signals) => inPage({ SessionState, sessionSignals: new Map([['a', signals]]) })();
  assert.equal(page({ busy: true, busySinceMs: 5 })[0], 'It is working right now. What it is doing ends unfinished.');
  assert.equal(page({ busy: true, busySinceMs: 5, needsYou: true })[0], 'It waits for your answer. What it was doing ends unfinished.');
  for (const one of [{ work: { agents: 2, list: [] } }, { workflows: { count: 1 } }]) assert.deepEqual(page(one), ['What it started still works in the background, and ends unfinished.', STAYS]);
  assert.deepEqual(page({ work: { agents: 0, list: [] }, workflows: { count: 0 } }), [STAYS]);
});

test('of several: each kind is counted, and one that is only shown here goes on', () => {
  const context = require('vm').createContext({
    activePtyIds: new Set(['works', 'asks', 'agents', 'view']), sessionBusyState: new Map([['view', true]]), SessionState: require('../public/session-state'), sessionsElsewhere: { view: { background: true } },
    sessionSignals: new Map([['works', { busy: true, busySinceMs: 5 }], ['asks', { needsYou: true }], ['agents', { work: { agents: 1, list: [] } }]]),
  });
  const page = require('../test-support/stop-words-in')(context);
  const all = ['works', 'asks', 'agents', 'view'].map((sessionId) => ({ sessionId }));
  assert.equal(page.unfinishedOf(all), '1 session is working right now. What it is doing ends unfinished. 1 session waits for your answer. What it was doing ends unfinished. What 1 session started still works in the background, and ends unfinished.');
  assert.equal(page.stays(all), 'Their conversations stay. The files of your project stay as they are. 1 of them goes on in the background: only its view is closed.');
  assert.equal(page.stays([all[3]]), 'Its conversation stays. The files of your project stay as they are. It goes on in the background: only its view is closed.');
  assert.equal(page.unfinishedOf([all[3]]), '');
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
    assert.match(words.stays([{ sessionId: 'a' }]), /^The text at its prompt was not sent, and is lost\. Its conversation stays\./);
    assert.match(words.stays([{ sessionId: 'a' }, { sessionId: 'c' }]), /^The text at the prompt of one of them was not sent, and is lost\. Their/);
    assert.match(words.stays([{ sessionId: 'a' }, { sessionId: 'b' }]), /^The text at the prompt of 2 of them/);
    assert.doesNotMatch(words.stays([{ sessionId: 'c' }]), /lost/);
  } finally { delete globalThis.UnsentText; }
});
