'use strict';
// stop-rest.js: what main finds to lose in the moment a session is stopped without a question.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStopRest } = require('../stop-rest');
const { createTypingTurns } = require('../typing-turns');
const StopWords = require('../public/stop-words');

function rig({ signals = {}, word = 'idle', isRead = true, goesOn = false, hasNext = false, session = {}, during = () => {}, ...more } = {}) {
  const record = { exited: false, _saidAt: 10, ...session };
  const turns = createTypingTurns();
  const live = { busy: false, needsYou: false, ...signals };
  const whyAsk = createStopRest({
    findSession: (id) => ({ id, session: record }), signalsOf: () => live, turns, hasNext: () => hasNext, log: { warn() {} },
    wordNow: async () => { during(live, record); return word; }, work: { readNow: async () => isRead, goesOn: () => goesOn }, ...more,
  });
  return { whyAsk, turns, record };
}
const why = (options) => rig(options).whyAsk('a');

test('one that rests loses nothing, with a status file or without one', async () => {
  assert.equal(await why(), '');
  assert.equal(await why({ word: null }), '');
  assert.equal(await why({ session: { _keyAt: 5 } }), '', 'its keys are drawn');
  assert.equal(await why({ session: { exited: true }, word: 'busy' }), '', 'it has ended: there is nothing to ask');
});

test('what no window can know, or not yet, is a reason to ask, and each has a sentence', async () => {
  const reasons = [
    [{ word: 'shell' }, 'behind'], [{ goesOn: true }, 'behind'], [{ signals: { work: { agents: 1 } } }, 'behind'], [{ signals: { workflows: { count: 1 } } }, 'behind'],
    [{ signals: { busy: true, turnOverMs: 5 }, word: 'busy' }, 'behind'],
    [{ word: 'busy' }, 'working'], [{ signals: { busy: true } }, 'working'],
    [{ word: 'waiting' }, 'asking'], [{ signals: { needsYou: true } }, 'asking'],
    [{ hasNext: true }, 'next'], [{ signals: { limit: { goOn: true } } }, 'next'],
    [{ session: { _keyAt: 11 } }, 'typed'],
    [{ word: '' }, 'unseen'], [{ word: 'a new word' }, 'unseen'], [{ isRead: false }, 'unseen'],
  ];
  for (const [state, reason] of reasons) {
    assert.equal(await why(state), reason, JSON.stringify(state));
    assert.match(StopWords[reason], /^[A-Z].*\.$/);
  }
});

test('what begins while main looks counts, and a part of the app that types into it does', async () => {
  assert.equal(await why({ during: (live) => { live.busy = true; } }), 'working');
  assert.equal(await why({ during: (_live, record) => { record._keyAt = 20; } }), 'typed');
  const { whyAsk, turns, record } = rig();
  turns.take(record, 'next messages');
  assert.equal(await whyAsk('a'), 'typed');
});

test('a disk that does not answer, or an error, is asked about, and not waited for', async () => {
  assert.equal(await why({ wordNow: () => new Promise(() => {}), lookMs: 5 }), 'unseen');
  assert.equal(await why({ wordNow: async () => { throw new Error('no'); } }), 'unseen');
});
